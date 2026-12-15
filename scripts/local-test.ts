// Runs the agent step locally against your AWS account, without Step Functions.
// Usage: AUDIO_BUCKET=<bucket> FEED_URL=<https feed> npm run local
import { randomUUID } from 'node:crypto'
import { createPodcastAgent, type RunState } from '../src/lib/podcast-agent.js'

const feed = process.env.FEED_URL
if (!process.env.AUDIO_BUCKET || !feed) {
  console.error('Set AUDIO_BUCKET and FEED_URL')
  process.exit(1)
}

const jobId = randomUUID()
const run: RunState = {}
const agent = createPodcastAgent(jobId, run)
const result = await agent.invoke(`Transcribe the latest episode of this podcast. RSS feed: ${feed}`)

console.log('Agent said:', result.toString())
console.log('Run state:', { jobId, ...run })
console.log(run.transcriptionJob
  ? `Check progress: aws transcribe get-transcription-job --transcription-job-name ${run.transcriptionJob}`
  : 'No transcription job was started')
