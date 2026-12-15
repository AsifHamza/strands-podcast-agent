import { ListObjectsV2Command, type ListObjectsV2CommandOutput } from '@aws-sdk/client-s3'
import { MediaFormat } from '@aws-sdk/client-transcribe'

const FORMATS: readonly string[] = Object.values(MediaFormat)

type Lister = { send(command: ListObjectsV2Command): Promise<ListObjectsV2CommandOutput> }

export type StoredAudio = { s3Uri: string; mediaFormat?: MediaFormat }

// Finds audio that an earlier attempt of this job already downloaded.
// A Step Functions retry starts the agent with an empty RunState, so this is how it knows.
// S3 only creates the object when the upload completes, so an object here is a whole file.
export async function findDownloadedAudio(s3: Lister, bucket: string, jobId: string): Promise<StoredAudio | undefined> {
  const prefix = `audio/${jobId}.`
  const { Contents } = await s3.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: prefix, MaxKeys: 1 }))
  const key = Contents?.[0]?.Key
  if (!key) return undefined
  const extension = key.slice(prefix.length)
  return {
    s3Uri: `s3://${bucket}/${key}`,
    mediaFormat: FORMATS.includes(extension) ? (extension as MediaFormat) : undefined,
  }
}
