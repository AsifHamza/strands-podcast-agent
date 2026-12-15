import { Readable, Transform, pipeline } from 'node:stream'
import type { ReadableStream as WebReadableStream } from 'node:stream/web'

// The agent's tools fetch URLs that come from the model, and so indirectly from
// whoever calls the API. These helpers keep every hop on https, bound the time
// spent and cap the number of bytes read.

export const MAX_REDIRECTS = 10

export function requireHttps(url: string): URL {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    throw new Error('Not a valid URL')
  }
  if (parsed.protocol !== 'https:') throw new Error(`Only https URLs are allowed, got ${parsed.protocol}`)
  return parsed
}

type FetchOptions = { timeoutMs: number; fetchImpl?: typeof fetch }

// Follows redirects by hand so that a redirect to http (or any other scheme) is refused
// before it is requested. fetch's own redirect: 'follow' only checks the first URL.
export async function fetchHttps(url: string, { timeoutMs, fetchImpl = fetch }: FetchOptions): Promise<Response> {
  const signal = AbortSignal.timeout(timeoutMs)
  let current = requireHttps(url).href
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const res = await fetchImpl(current, { redirect: 'manual', signal })
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location')
      await res.body?.cancel()
      if (!location) throw new Error(`HTTP ${res.status} redirect without a Location header`)
      current = requireHttps(new URL(location, current).href).href
      continue
    }
    if (!res.ok) throw new Error(`Request failed with HTTP ${res.status}`)
    return res
  }
  throw new Error(`More than ${MAX_REDIRECTS} redirects`)
}

export function assertContentLength(res: Response, maxBytes: number): void {
  const length = Number(res.headers.get('content-length'))
  if (Number.isFinite(length) && length > maxBytes) {
    throw new Error(`The file is ${length} bytes, over the ${maxBytes} byte limit`)
  }
}

export async function readTextLimited(res: Response, maxBytes: number): Promise<string> {
  assertContentLength(res, maxBytes)
  if (!res.body) return ''
  const chunks: Uint8Array[] = []
  let total = 0
  for await (const chunk of res.body) {
    total += chunk.byteLength
    if (total > maxBytes) throw new Error(`The response is over the ${maxBytes} byte limit`)
    chunks.push(chunk)
  }
  return Buffer.concat(chunks).toString('utf8')
}

// A Readable for an S3 upload that errors once more than maxBytes have passed through.
// Content-Length can be missing or wrong, so this counts the bytes as they stream.
export function limitedStream(body: ReadableStream<Uint8Array>, maxBytes: number): Readable {
  let total = 0
  const limiter = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      total += chunk.length
      if (total > maxBytes) callback(new Error(`The download is over the ${maxBytes} byte limit`))
      else callback(null, chunk)
    },
  })
  // pipeline destroys every stream on error, so the upload sees the failure.
  return pipeline(Readable.fromWeb(body as WebReadableStream), limiter, () => {})
}
