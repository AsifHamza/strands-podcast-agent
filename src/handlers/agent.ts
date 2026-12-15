import { createPodcastAgent, type RunState } from '../lib/podcast-agent.js'

type Input = { jobId: string; request: string }
type Invokable = { invoke(prompt: string): Promise<{ toString(): string }> }

// Invoked by Step Functions. Returns the Transcribe job name for the wait loop.
export const handler = async ({ jobId, request }: Input) => {
  const run: RunState = {}
  return runAgent(createPodcastAgent(jobId, run), run, jobId, request)
}

export async function runAgent(agent: Invokable, run: RunState, jobId: string, request: string) {
  let said = ''
  try {
    said = (await agent.invoke(request)).toString()
  } catch (err) {
    // Once the Transcribe job is running, a failure in the agent's closing turn
    // (Bedrock throttling, for example) must not fail the workflow.
    if (!run.transcriptionJob) throw err
    console.warn('Agent failed after starting the transcription job', err)
  }

  if (!run.transcriptionJob) {
    // Surface what the agent said, so the failure is readable in the console and in DynamoDB
    throw new Error(`The agent did not start a transcription job. Agent said: ${said.slice(0, 500)}`)
  }
  return { jobId, transcriptionJob: run.transcriptionJob, audio: run.s3Uri }
}
