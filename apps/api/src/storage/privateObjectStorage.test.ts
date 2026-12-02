import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { S3Client } from '@aws-sdk/client-s3';
import { PrivateObjectStorage, StoragePathError } from './storageAdapter.js';

test('private export adapter validates keys and streams an object via the SDK', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'framenex-private-export-'));
  const client = new S3Client({ region: 'us-east-1', credentials: { accessKeyId: 'test', secretAccessKey: 'test' } });
  const commands: string[] = [];
  const expected = Buffer.from('frame export');
  const key = 'exports/0123456789abcdef01234567/example.mp4';
  try {
    client.middlewareStack.add(() => async (args) => {
      const input = args.input as { Key: string; Bucket: string; Body?: Buffer };
      assert.equal(input.Key, key);
      assert.equal(input.Bucket, 'private-test');
      const response = { statusCode: 200, headers: {} };
      const operation = args.input as object;
      if ('Body' in operation) {
        assert.deepEqual(input.Body, expected);
        commands.push('upload');
        return { response, output: { ETag: 'mock-etag', $metadata: {} } };
      }
      if (commands.includes('open')) {
        commands.push('delete');
        return { response, output: { $metadata: {} } };
      }
      commands.push('open');
      return { response, output: { Body: Readable.from([expected]), ContentLength: expected.length, $metadata: {} } };
    }, { step: 'initialize' });
    const objects = new PrivateObjectStorage(client, 'private-test');
    await assert.rejects(objects.open('exports/../../secret'), StoragePathError);
    const file = join(dir, 'example.mp4');
    await writeFile(file, expected);
    await objects.upload(key, file);
    const { stream, size } = await objects.open(key);
    assert.equal(size, expected.length);
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(chunk);
    assert.deepEqual(Buffer.concat(chunks), expected);
    await objects.remove(key);
    assert.deepEqual(commands, ['upload', 'open', 'delete']);
  } finally {
    client.destroy();
    await rm(dir, { recursive: true, force: true });
  }
});

test('source storage requires immutable checksummed uploads and rejects corrupt staged media', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'framenex-cloud-source-'));
  const client = new S3Client({ region: 'us-east-1', credentials: { accessKeyId: 'test', secretAccessKey: 'test' } });
  const bytes = Buffer.from('original sample');
  const checksum = createHash('sha256').update(bytes).digest('hex');
  const key = 'originals/0123456789abcdef01234567/test.mov';
  let uploaded = false;
  let responseBytes = bytes;
  try {
    client.middlewareStack.add(() => async (args) => {
      const input = args.input as { Key: string; IfNoneMatch?: string; ChecksumSHA256?: string };
      assert.equal(input.Key, key);
      const response = { statusCode: 200, headers: {} };
      if ('Body' in args.input) {
        assert.equal(input.IfNoneMatch, '*');
        assert.equal(input.ChecksumSHA256, Buffer.from(checksum, 'hex').toString('base64'));
        const source = args.input.Body as Readable;
        for await (const _chunk of source) { /* consume the upload stream */ }
        uploaded = true;
        return { response, output: { $metadata: {} } };
      }
      return { response, output: { Body: Readable.from([responseBytes]), ContentLength: bytes.length, $metadata: {} } };
    }, { step: 'initialize' });
    const objects = new PrivateObjectStorage(client, 'sources', 'originals');
    const input = join(dir, 'upload.mov');
    const target = join(dir, 'worker.mov');
    await writeFile(input, bytes);
    await objects.putOriginal(key, input, bytes.length, checksum);
    assert.equal(uploaded, true);
    await objects.stageVerified(key, target, checksum, bytes.length);
    assert.deepEqual(await readFile(target), bytes);
    await assert.rejects(objects.stageVerified(key, target, checksum, bytes.length), { code: 'EEXIST' });
    assert.deepEqual(await readFile(target), bytes);
    const corrupt = join(dir, 'corrupt.mov');
    await assert.rejects(objects.stageVerified(key, corrupt, '0'.repeat(64), bytes.length), /checksum mismatch/);
    await assert.rejects(readFile(corrupt), { code: 'ENOENT' });
    for (const invalid of [bytes.subarray(1), Buffer.concat([bytes, Buffer.from('extra')])]) {
      responseBytes = invalid;
      await assert.rejects(objects.stageVerified(key, corrupt, checksum, bytes.length), /size mismatch/);
      await assert.rejects(readFile(corrupt), { code: 'ENOENT' });
    }
  } finally {
    client.destroy();
    await rm(dir, { recursive: true, force: true });
  }
});
