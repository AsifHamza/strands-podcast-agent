import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

type State = {
  Type: string
  Next?: string
  Default?: string
  End?: boolean
  Choices?: { Next: string; Variable?: string; NumericGreaterThanEquals?: number }[]
  Catch?: { ErrorEquals: string[]; Next: string; ResultPath?: string }[]
  Retry?: { ErrorEquals: string[] }[]
}

const definition = JSON.parse(readFileSync(new URL('../statemachine/podcast.asl.json', import.meta.url), 'utf8')) as {
  StartAt: string
  States: Record<string, State>
}
const states = definition.States

test('every transition points at a state that exists', () => {
  const targets = [definition.StartAt]
  for (const state of Object.values(states)) {
    if (state.Next) targets.push(state.Next)
    if (state.Default) targets.push(state.Default)
    for (const choice of state.Choices ?? []) targets.push(choice.Next)
    for (const c of state.Catch ?? []) targets.push(c.Next)
  }
  for (const target of targets) assert.ok(states[target], `missing state ${target}`)
})

test('every Task except MarkFailed catches all errors and sends them to MarkFailed', () => {
  for (const [name, state] of Object.entries(states)) {
    if (state.Type !== 'Task' || name === 'MarkFailed') continue
    const catchAll = state.Catch?.find((c) => c.ErrorEquals.includes('States.ALL'))
    assert.equal(catchAll?.Next, 'MarkFailed', `${name} has no catch-all to MarkFailed`)
    assert.equal(catchAll?.ResultPath, '$.error', `${name} must keep jobId by catching into $.error`)
  }
})

test('the agent and summary steps retry on the error name the Strands SDK throws for throttling', () => {
  for (const name of ['RunAgent', 'Summarise']) {
    const names = (states[name].Retry ?? []).flatMap((r) => r.ErrorEquals)
    assert.ok(names.includes('ModelThrottledError'), `${name} does not retry ModelThrottledError`)
    assert.ok(!names.includes('ModelThrottledException') && !names.includes('ThrottlingException'))
  }
})

test('the wait loop is bounded and ends in MarkFailed', () => {
  const limit = states.IsDone.Choices?.find((c) => c.Variable === '$.polls')
  assert.equal(limit?.NumericGreaterThanEquals, 240)
  assert.equal(states[limit!.Next].Next, 'MarkFailed')
  assert.equal(states.IsDone.Default, 'CountPoll')
  assert.equal(states.CountPoll.Next, 'WaitForTranscript')
})
