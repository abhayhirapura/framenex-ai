import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { assembleUpload, chunkBytes, createUploadSession, receivedChunks, storeChunk, withUploadSession } from './uploadSessions.js';

test('resumable sessions handle gaps, retries, conflicting chunks, and verify the assembled checksum', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'framenex-upload-test-'));
  try {
    const first = Buffer.alloc(chunkBytes, 7);
    const last = Buffer.from('final-part');
    const expected = { filename: 'test.mp4', sizeBytes: first.length + last.length,
      sha256: createHash('sha256').update(first).update(last).digest('hex') };
    const session = await createUploadSession(root, expected);
    const firstPath = path.join(root, 'first');
    const lastPath = path.join(root, 'last');
    const conflictPath = path.join(root, 'conflict');
    const assembled = path.join(root, 'assembled');
    await Promise.all([fs.writeFile(firstPath, first), fs.writeFile(lastPath, last),
      fs.writeFile(conflictPath, Buffer.alloc(last.length))]);
    await withUploadSession(root, session.uploadId, async (dir, manifest) => {
      await storeChunk(dir, manifest, 1, lastPath, last.length);
      await storeChunk(dir, manifest, 1, lastPath, last.length);
      await assert.rejects(storeChunk(dir, manifest, 1, conflictPath, last.length), { status: 409 });
      await assert.rejects(storeChunk(dir, manifest, 2, lastPath, last.length), { status: 400 });
      await assert.rejects(assembleUpload(dir, manifest, assembled), { status: 409 });
    });
    await withUploadSession(root, session.uploadId, async (dir, manifest) => {
      assert.deepEqual(await receivedChunks(dir, manifest), [1]);
      await storeChunk(dir, manifest, 0, firstPath, first.length);
      await assert.rejects(assembleUpload(dir, { ...manifest, sha256: '0'.repeat(64) }, assembled), { status: 422 });
      await assert.rejects(fs.stat(assembled), { code: 'ENOENT' });
      await assembleUpload(dir, manifest, assembled);
    });
    assert.equal(createHash('sha256').update(await fs.readFile(assembled)).digest('hex'), expected.sha256);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
