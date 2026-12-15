import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { ListObjectsV2Command, ListObjectsV2CommandOutput } from '@aws-sdk/client-s3'
import { findDownloadedAudio } from '../src/lib/audio-store.js'

// A fake S3 client that records the ListObjectsV2 input and returns the given keys.
function fakeS3(keys: string[]) {
  const inputs: ListObjectsV2Command['input'][] = []
  const client = {
    async send(command: ListObjectsV2Command): Promise<ListObjectsV2CommandOutput> {
      inputs.push(command.input)
      return { Contents: keys.map((Key) => ({ Key })), $metadata: {} }
    },
  }
  return { client, inputs }
}

const JOB = '6f1c2a7e-3b9d-4c1e-9a55-0d2f8e4b7c10'

test('finds audio an earlier attempt downloaded, with its media format', async () => {
  const { client, inputs } = fakeS3([`audio/${JOB}.mp3`])
  assert.deepEqual(await findDownloadedAudio(client, 'bucket', JOB), {
    s3Uri: `s3://bucket/audio/${JOB}.mp3`,
    mediaFormat: 'mp3',
  })
  assert.deepEqual(inputs, [{ Bucket: 'bucket', Prefix: `audio/${JOB}.`, MaxKeys: 1 }])
})

test('leaves the media format unset for a file saved with an unknown format', async () => {
  const { client } = fakeS3([`audio/${JOB}.audio`])
  assert.deepEqual(await findDownloadedAudio(client, 'bucket', JOB), {
    s3Uri: `s3://bucket/audio/${JOB}.audio`,
    mediaFormat: undefined,
  })
})

test('returns undefined when nothing has been downloaded yet', async () => {
  const { client } = fakeS3([])
  assert.equal(await findDownloadedAudio(client, 'bucket', JOB), undefined)
})
