// Input checks for the API handlers.

export const MAX_FEED_URL_CHARS = 2048
export const MAX_REQUEST_CHARS = 1000
export const DEFAULT_REQUEST = 'Transcribe the latest episode of this podcast.'

export type SubmitInput = { feedUrl: string; request: string }
type Parsed = { ok: true; value: SubmitInput } | { ok: false; error: string }

// An HTTP API base64-encodes bodies whose content-type it doesn't treat as text,
// for example curl -d without a header (application/x-www-form-urlencoded).
export function requestBody(event: { body?: string; isBase64Encoded?: boolean }): string | undefined {
  if (event.body === undefined || !event.isBase64Encoded) return event.body
  return Buffer.from(event.body, 'base64').toString('utf8')
}

export function parseSubmitBody(body: string | undefined): Parsed {
  let data: unknown
  try {
    data = JSON.parse(body ?? '{}')
  } catch {
    return { ok: false, error: 'Body must be JSON' }
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    return { ok: false, error: 'Body must be a JSON object' }
  }
  const { feedUrl, request } = data as Record<string, unknown>

  if (typeof feedUrl !== 'string' || feedUrl.length > MAX_FEED_URL_CHARS || !isHttpsUrl(feedUrl)) {
    return { ok: false, error: `feedUrl must be an https URL of at most ${MAX_FEED_URL_CHARS} characters` }
  }
  if (request !== undefined && (typeof request !== 'string' || request.length > MAX_REQUEST_CHARS)) {
    return { ok: false, error: `request must be a string of at most ${MAX_REQUEST_CHARS} characters` }
  }
  const text = typeof request === 'string' && request.trim() ? request.trim() : DEFAULT_REQUEST
  return { ok: true, value: { feedUrl, request: text } }
}

function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === 'https:'
  } catch {
    return false
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function isJobId(value: string | undefined): value is string {
  return typeof value === 'string' && UUID.test(value)
}
