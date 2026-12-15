import { Agent } from '@strands-agents/sdk'
import { S3Client, GetObjectCommand } from '@aws-sdk/client-s3'

const s3 = new S3Client({})
const BUCKET = process.env.AUDIO_BUCKET!
const MODEL_ID = process.env.MODEL_ID // unset: the SDK's default Bedrock model
// Rough guard so a very long episode doesn't blow the model context.
// For long episodes, chunk the transcript with a Map state instead.
const MAX_CHARS = Number(process.env.MAX_TRANSCRIPT_CHARS ?? 200000)

export const handler = async ({ jobId }: { jobId: string }) => {
  const obj = await s3.send(new GetObjectCommand({ Bucket: BUCKET, Key: `transcripts/${jobId}.json` }))
  const data = JSON.parse(await obj.Body!.transformToString())
  const full: string = data?.results?.transcripts?.[0]?.transcript ?? ''
  if (!full) throw new Error('Transcript is empty')

  const transcript = full.slice(0, MAX_CHARS)
  const truncated = full.length > MAX_CHARS

  const agent = new Agent({ model: MODEL_ID, printer: false })
  const result = await agent.invoke(
    `Summarise this podcast episode in five bullet points. Then list any AWS services mentioned.` +
      (truncated ? ' The transcript was cut short, so say so in the summary.' : '') +
      `\n\n${transcript}`
  )

  // toString() returns the text of the final message. The state machine writes it to DynamoDB as a string.
  return { jobId, summary: result.toString(), truncated }
}
