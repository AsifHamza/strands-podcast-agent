import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseSubmitBody, requestBody, isJobId, DEFAULT_REQUEST, MAX_REQUEST_CHARS } from '../src/lib/validate.js'

test('requestBody decodes a base64 body and passes plain ones through', () => {
  const json = '{"feedUrl":"https://example.com/feed"}'
  assert.equal(requestBody({ body: Buffer.from(json).toString('base64'), isBase64Encoded: true }), json)
  assert.equal(requestBody({ body: json, isBase64Encoded: false }), json)
  assert.equal(requestBody({ isBase64Encoded: true }), undefined)
})

const errorOf = (body: string | undefined) => {
  const parsed = parseSubmitBody(body)
  return parsed.ok ? undefined : parsed.error
}

test('parseSubmitBody accepts a feed URL and fills in the default request', () => {
  assert.deepEqual(parseSubmitBody('{"feedUrl":"https://example.com/feed.xml"}'), {
    ok: true,
    value: { feedUrl: 'https://example.com/feed.xml', request: DEFAULT_REQUEST },
  })
  assert.deepEqual(parseSubmitBody('{"feedUrl":"https://example.com/f","request":"  Summarise episode 4 "}'), {
    ok: true,
    value: { feedUrl: 'https://example.com/f', request: 'Summarise episode 4' },
  })
})

test('parseSubmitBody rejects bodies that are not a JSON object', () => {
  assert.match(errorOf('not json')!, /must be JSON/)
  assert.match(errorOf('null')!, /JSON object/)
  assert.match(errorOf('[1]')!, /JSON object/)
  assert.match(errorOf('"https://example.com"')!, /JSON object/)
})

test('parseSubmitBody requires an https feed URL', () => {
  assert.match(errorOf(undefined)!, /feedUrl/)
  assert.match(errorOf('{"feedUrl":"http://example.com/feed"}')!, /feedUrl/)
  assert.match(errorOf('{"feedUrl":"https://"}')!, /feedUrl/)
  assert.match(errorOf(JSON.stringify({ feedUrl: `https://example.com/${'a'.repeat(2100)}` }))!, /feedUrl/)
})

test('parseSubmitBody limits the request text', () => {
  assert.match(errorOf(JSON.stringify({ feedUrl: 'https://e.com/f', request: 42 }))!, /request/)
  assert.match(errorOf(JSON.stringify({ feedUrl: 'https://e.com/f', request: 'a'.repeat(MAX_REQUEST_CHARS + 1) }))!, /request/)
})

test('isJobId accepts UUIDs only', () => {
  assert.equal(isJobId('6f1c2a7e-3b9d-4c1e-9a55-0d2f8e4b7c10'), true)
  assert.equal(isJobId('../etc'), false)
  assert.equal(isJobId(undefined), false)
})
