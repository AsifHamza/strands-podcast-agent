import { Agent, tool } from '@strands-agents/sdk'
import z from 'zod'
import { S3Client } from '@aws-sdk/client-s3'
import { Upload } from '@aws-sdk/lib-storage'
import {
  TranscribeClient,
  StartTranscriptionJobCommand,
  ConflictException,
  type MediaFormat,
} from '@aws-sdk/client-transcribe'
import { parseFeed, audioFormat } from './feed.js'
import { fetchHttps, readTextLimited, assertContentLength, limitedStream } from './http.js'
import { findDownloadedAudio } from './audio-store.js'

const s3 = new S3Client({})
const transcribe = new TranscribeClient({})
const BUCKET = process.env.AUDIO_BUCKET!
const MODEL_ID = process.env.MODEL_ID // unset: the SDK's default Bedrock model
const MAX_AUDIO_BYTES = Number(process.env.MAX_AUDIO_BYTES ?? 500_000_000)
const MAX_FEED_BYTES = 5 * 1024 * 1024
const FEED_TIMEOUT_MS = 15_000
const DOWNLOAD_TIMEOUT_MS = 8 * 60_000

export type RunState = { transcriptionJob?: string; s3Uri?: string; mediaFormat?: MediaFormat }

export const transcriptionJobName = (jobId: string) => `podcast-${jobId}`

export function createPodcastAgent(jobId: string, run: RunState) {
  const listEpisodes = tool({
    name: 'list_episodes',
    description:
      'List the 10 most recent episodes in a podcast RSS feed, with title, publish date and audio URL.',
    inputSchema: z.object({
      feedUrl: z.url().describe('The podcast RSS feed URL'),
    }),
    callback: async ({ feedUrl }) => {
      const res = await fetchHttps(feedUrl, { timeoutMs: FEED_TIMEOUT_MS })
      const episodes = parseFeed(await readTextLimited(res, MAX_FEED_BYTES))
      if (episodes.length === 0) throw new Error('No episodes with audio found in the feed')
      return JSON.stringify(episodes)
    },
  })

  const downloadEpisode = tool({
    name: 'download_episode',
    description: 'Download an episode audio file to S3. Returns the S3 URI of the audio. Call it once.',
    inputSchema: z.object({
      audioUrl: z.url().describe('The audioUrl from list_episodes'),
    }),
    callback: async ({ audioUrl }) => {
      if (run.s3Uri) return `The episode is already downloaded to ${run.s3Uri}.`
      // On a Step Functions retry, reuse audio that an earlier attempt finished downloading.
      const stored = await findDownloadedAudio(s3, BUCKET, jobId)
      if (stored) {
        run.s3Uri = stored.s3Uri
        run.mediaFormat = stored.mediaFormat
        return `The episode is already downloaded to ${run.s3Uri}.`
      }
      // Podcast audio is usually served from a CDN on a different host to the feed,
      // so this sample does not pin the host. Add an allow-list for production.
      const res = await fetchHttps(audioUrl, { timeoutMs: DOWNLOAD_TIMEOUT_MS })
      assertContentLength(res, MAX_AUDIO_BYTES)
      if (!res.body) throw new Error('The download returned no body')
      const contentType = res.headers.get('content-type')
      const format = audioFormat(res.url || audioUrl, contentType)
      const key = `audio/${jobId}.${format ?? 'audio'}`
      // Streams straight to S3 as a multipart upload, so the file never sits in memory or /tmp
      await new Upload({
        client: s3,
        params: {
          Bucket: BUCKET,
          Key: key,
          Body: limitedStream(res.body, MAX_AUDIO_BYTES),
          ContentType: contentType ?? 'audio/mpeg',
        },
      }).done()
      run.s3Uri = `s3://${BUCKET}/${key}`
      run.mediaFormat = format
      return run.s3Uri
    },
  })

  const startTranscription = tool({
    name: 'start_transcription',
    description:
      'Start an Amazon Transcribe job for the episode that download_episode saved. Call it once, after download_episode.',
    inputSchema: z.object({}),
    callback: async () => {
      const name = transcriptionJobName(jobId)
      if (run.transcriptionJob) return `Transcription job ${name} is already running.`
      // Use the URI the download tool recorded, not one the model supplies.
      if (!run.s3Uri) throw new Error('Call download_episode first')
      try {
        await transcribe.send(
          new StartTranscriptionJobCommand({
            TranscriptionJobName: name,
            Media: { MediaFileUri: run.s3Uri },
            MediaFormat: run.mediaFormat,
            IdentifyLanguage: true,
            OutputBucketName: BUCKET,
            OutputKey: `transcripts/${jobId}.json`,
          })
        )
      } catch (err) {
        // Job names are unique. If Step Functions retried this Lambda after an earlier
        // attempt started the job, the job already exists and is the one we want.
        if (!(err instanceof ConflictException)) throw err
      }
      run.transcriptionJob = name
      return `Started transcription job ${name}. The transcript will be ready in a few minutes.`
    },
  })

  return new Agent({
    model: MODEL_ID,
    tools: [listEpisodes, downloadEpisode, startTranscription],
    printer: false,
  })
}
