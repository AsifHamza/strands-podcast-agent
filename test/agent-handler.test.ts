import { test } from 'node:test'
import assert from 'node:assert/strict'
import { runAgent } from '../src/handlers/agent.js'
import type { RunState } from '../src/lib/podcast-agent.js'

class ModelThrottledError extends Error {
  name = 'ModelThrottledError'
}

// A stand-in for the Strands agent: runs a "tool" step, then either replies or throws.
const fakeAgent = (run: RunState, opts: { startJob: boolean; fail?: Error; reply?: string }) => ({
  async invoke() {
    if (opts.startJob) run.transcriptionJob = 'podcast-1'
    if (opts.fail) throw opts.fail
    return { toString: () => opts.reply ?? 'done' }
  },
})

test('returns the job when the agent starts it', async () => {
  const run: RunState = { s3Uri: 's3://b/audio/1.mp3' }
  const out = await runAgent(fakeAgent(run, { startJob: true }), run, '1', 'go')
  assert.deepEqual(out, { jobId: '1', transcriptionJob: 'podcast-1', audio: 's3://b/audio/1.mp3' })
})

test('still succeeds if the agent fails after starting the job', async (t) => {
  const warn = t.mock.method(console, 'warn', () => {})
  const run: RunState = {}
  const out = await runAgent(fakeAgent(run, { startJob: true, fail: new ModelThrottledError('slow down') }), run, '1', 'go')
  assert.equal(out.transcriptionJob, 'podcast-1')
  assert.equal(warn.mock.callCount(), 1)
})

test('rethrows the original error, so Step Functions can retry on its name, if no job started', async () => {
  const run: RunState = {}
  await assert.rejects(
    runAgent(fakeAgent(run, { startJob: false, fail: new ModelThrottledError('slow down') }), run, '1', 'go'),
    { name: 'ModelThrottledError' }
  )
})

test('fails with what the agent said if it never started a job', async () => {
  const run: RunState = {}
  await assert.rejects(
    runAgent(fakeAgent(run, { startJob: false, reply: 'The feed returned HTTP 404' }), run, '1', 'go'),
    /did not start a transcription job\. Agent said: The feed returned HTTP 404/
  )
})
