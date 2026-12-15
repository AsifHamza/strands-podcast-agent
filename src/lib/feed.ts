import type { MediaFormat } from '@aws-sdk/client-transcribe'

// A small RSS reader for the list_episodes tool. It handles what real podcast
// feeds contain: CDATA titles, XML entities such as &amp; in enclosure URLs,
// and attributes in single or double quotes. Use a full XML parser if you need more.

export type Episode = { title?: string; published?: string; audioUrl: string }

const NAMED_ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }

export function decodeXml(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#[0-9]+|amp|lt|gt|quot|apos);/gi, (match, entity: string) => {
    const name = entity.toLowerCase()
    if (!name.startsWith('#')) return NAMED_ENTITIES[name] ?? match
    const code = name.startsWith('#x') ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10)
    try {
      return String.fromCodePoint(code)
    } catch {
      return match
    }
  })
}

function tagText(item: string, tag: string): string | undefined {
  const match = item.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`))
  if (!match) return undefined
  const raw = match[1].trim()
  const cdata = raw.match(/^<!\[CDATA\[([\s\S]*?)\]\]>$/)
  const text = (cdata ? cdata[1] : decodeXml(raw)).trim()
  return text || undefined
}

function enclosureUrl(item: string): string | undefined {
  const match = item.match(/<enclosure\b[^>]*?\burl\s*=\s*(["'])(.*?)\1/i)
  return match ? decodeXml(match[2].trim()) : undefined
}

// Returns up to `limit` episodes that have an audio enclosure, in feed order (newest first in most feeds).
export function parseFeed(xml: string, limit = 10): Episode[] {
  const episodes: Episode[] = []
  for (const item of xml.split(/<item[\s>]/).slice(1)) {
    const audioUrl = enclosureUrl(item)
    if (!audioUrl) continue
    episodes.push({ title: tagText(item, 'title'), published: tagText(item, 'pubDate'), audioUrl })
    if (episodes.length === limit) break
  }
  return episodes
}

const EXTENSION_FORMATS: Record<string, MediaFormat> = {
  mp3: 'mp3', mp4: 'mp4', m4a: 'm4a', wav: 'wav', flac: 'flac', ogg: 'ogg', oga: 'ogg', opus: 'ogg', webm: 'webm', amr: 'amr',
}

const CONTENT_TYPE_FORMATS: Record<string, MediaFormat> = {
  'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/m4a': 'm4a',
  'video/mp4': 'mp4', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/wave': 'wav', 'audio/flac': 'flac',
  'audio/x-flac': 'flac', 'audio/ogg': 'ogg', 'audio/webm': 'webm', 'audio/amr': 'amr',
}

// Picks the Transcribe MediaFormat from the URL's file extension, then the Content-Type.
// Returns undefined when neither is recognised, so the caller can leave MediaFormat unset.
export function audioFormat(url: string, contentType?: string | null): MediaFormat | undefined {
  const extension = new URL(url).pathname.split('/').pop()?.split('.').slice(1).pop()?.toLowerCase()
  if (extension && EXTENSION_FORMATS[extension]) return EXTENSION_FORMATS[extension]
  const type = contentType?.split(';')[0].trim().toLowerCase()
  return type ? CONTENT_TYPE_FORMATS[type] : undefined
}
