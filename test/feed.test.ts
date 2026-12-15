import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseFeed, decodeXml, audioFormat } from '../src/lib/feed.js'

const FEED = `<?xml version="1.0"?><rss><channel><title>Show</title><itunes:title>Show</itunes:title>
<item><title>Ep 3 &amp; friends</title><pubDate> Mon, 01 Dec 2026 </pubDate>
  <enclosure url="https://cdn.example.com/ep3.mp3?src=rss&amp;id=3" length="1" type="audio/mpeg"/></item>
<item><title><![CDATA[Ep 2 <live>]]></title><enclosure type="audio/x-m4a" url='https://cdn.example.com/ep2.m4a'/></item>
<item><title>Trailer, no audio</title></item>
<item id="1"><title>Ep 1 &#8211; pilot</title><enclosure url="https://cdn.example.com/ep1.mp3"/></item>
</channel></rss>`

test('parseFeed decodes entities, reads CDATA and both quote styles, and skips items without audio', () => {
  assert.deepEqual(parseFeed(FEED), [
    { title: 'Ep 3 & friends', published: 'Mon, 01 Dec 2026', audioUrl: 'https://cdn.example.com/ep3.mp3?src=rss&id=3' },
    { title: 'Ep 2 <live>', published: undefined, audioUrl: 'https://cdn.example.com/ep2.m4a' },
    { title: 'Ep 1 \u2013 pilot', published: undefined, audioUrl: 'https://cdn.example.com/ep1.mp3' },
  ])
})

test('parseFeed stops at the limit', () => {
  assert.equal(parseFeed(FEED, 2).length, 2)
})

test('parseFeed returns nothing for a page that is not a feed', () => {
  assert.deepEqual(parseFeed('<html><body>Not found</body></html>'), [])
})

test('decodeXml handles named, decimal and hex entities and leaves unknown ones alone', () => {
  assert.equal(decodeXml('a &amp; b &lt;c&gt; &#39;d&#x27; &nbsp; &#99999999;'), "a & b <c> 'd' &nbsp; &#99999999;")
})

test('audioFormat prefers the extension, then the content type, else undefined', () => {
  assert.equal(audioFormat('https://x.example/a/b.M4A?x=1'), 'm4a')
  assert.equal(audioFormat('https://x.example/episode', 'audio/mpeg; charset=binary'), 'mp3')
  assert.equal(audioFormat('https://x.example/v1.2/episode', 'application/octet-stream'), undefined)
  assert.equal(audioFormat('https://x.example/episode.php', 'audio/ogg'), 'ogg')
})
