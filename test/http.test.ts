import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buffer } from 'node:stream/consumers'
import { requireHttps, fetchHttps, readTextLimited, assertContentLength, limitedStream, MAX_REDIRECTS } from '../src/lib/http.js'

// A fake fetch that serves canned responses by URL and records what was requested.
function fakeFetch(routes: Record<string, () => Response>) {
  const requested: string[] = []
  const impl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input)
    requested.push(url)
    assert.equal(init?.redirect, 'manual')
    const route = routes[url]
    if (!route) throw new Error(`unexpected request ${url}`)
    return route()
  }) as typeof fetch
  return { impl, requested }
}

const redirect = (location: string) => () => new Response(null, { status: 302, headers: { location } })

test('requireHttps rejects other schemes and malformed URLs', () => {
  assert.equal(requireHttps('https://example.com/feed').hostname, 'example.com')
  assert.throws(() => requireHttps('http://example.com/feed'), /Only https/)
  assert.throws(() => requireHttps('file:///etc/passwd'), /Only https/)
  assert.throws(() => requireHttps('not a url'), /Not a valid URL/)
})

test('fetchHttps follows https redirects, including relative ones', async () => {
  const { impl, requested } = fakeFetch({
    'https://a.example/ep': redirect('https://b.example/x'),
    'https://b.example/x': redirect('/audio.mp3'),
    'https://b.example/audio.mp3': () => new Response('ok'),
  })
  const res = await fetchHttps('https://a.example/ep', { timeoutMs: 1000, fetchImpl: impl })
  assert.equal(await res.text(), 'ok')
  assert.deepEqual(requested, ['https://a.example/ep', 'https://b.example/x', 'https://b.example/audio.mp3'])
})

test('fetchHttps refuses a redirect to http before requesting it', async () => {
  const { impl, requested } = fakeFetch({ 'https://a.example/ep': redirect('http://b.example/audio.mp3') })
  await assert.rejects(fetchHttps('https://a.example/ep', { timeoutMs: 1000, fetchImpl: impl }), /Only https/)
  assert.deepEqual(requested, ['https://a.example/ep'])
})

test('fetchHttps gives up after too many redirects', async () => {
  const { impl } = fakeFetch({ 'https://a.example/loop': redirect('https://a.example/loop') })
  await assert.rejects(fetchHttps('https://a.example/loop', { timeoutMs: 1000, fetchImpl: impl }), new RegExp(`More than ${MAX_REDIRECTS}`))
})

test('fetchHttps reports HTTP errors', async () => {
  const { impl } = fakeFetch({ 'https://a.example/feed': () => new Response('gone', { status: 404 }) })
  await assert.rejects(fetchHttps('https://a.example/feed', { timeoutMs: 1000, fetchImpl: impl }), /HTTP 404/)
})

test('assertContentLength rejects a declared size over the limit', () => {
  assert.throws(() => assertContentLength(new Response('x', { headers: { 'content-length': '11' } }), 10), /over the 10 byte limit/)
  assert.doesNotThrow(() => assertContentLength(new Response('x'), 10))
})

test('readTextLimited reads small bodies and rejects large ones', async () => {
  assert.equal(await readTextLimited(new Response('héllo'), 10), 'héllo')
  await assert.rejects(readTextLimited(new Response('x'.repeat(11)), 10), /over the 10 byte limit/)
})

test('limitedStream passes data under the limit and errors over it', async () => {
  const small = await buffer(limitedStream(new Response('12345').body!, 5))
  assert.equal(small.toString(), '12345')
  await assert.rejects(buffer(limitedStream(new Response('123456').body!, 5)), /over the 5 byte limit/)
})
