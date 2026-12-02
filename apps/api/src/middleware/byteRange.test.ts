import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseByteRange } from './byteRange.js';

test('normalizes explicit, open-ended and suffix media ranges', () => {
  assert.deepEqual(parseByteRange('bytes=0-0', 100), { start: 0, end: 0 });
  assert.deepEqual(parseByteRange('bytes=80-200', 100), { start: 80, end: 99 });
  assert.deepEqual(parseByteRange('bytes=80-', 100), { start: 80, end: 99 });
  assert.deepEqual(parseByteRange('bytes=-20', 100), { start: 80, end: 99 });
  assert.deepEqual(parseByteRange('BYTES=-120', 100), { start: 0, end: 99 });
});

test('rejects unsatisfiable, malformed and unsafe byte ranges', () => {
  for (const header of ['bytes=100-', 'bytes=80-79', 'bytes=-0', 'bytes=-', 'bytes=0-9,20-30',
    'bytes=0-9007199254740992', 'bytes=9007199254740992-', 'pages=0-5']) {
    assert.equal(parseByteRange(header, 100), null, header);
  }
  assert.equal(parseByteRange('bytes=0-', 0), null);
});
