import assert from 'node:assert/strict';
import { test } from 'node:test';
import { searchTranscriptSegments } from './footageSearch.js';

test('Hinglish transcript search ranks matches and excludes speech-activity markers', () => {
  const hits = searchTranscriptSegments('कैमरा setup', [
    { mediaAssetId: 'a', provider: 'local_whisper', segments: [
      { id: 'one', startMs: 1500, endMs: 2500, text: 'कैमरा Setup तैयार है' },
      { id: 'two', startMs: 0, endMs: 500, text: 'setup' },
    ] },
    { mediaAssetId: 'b', provider: 'speech_activity_fallback', segments: [
      { id: 'one', startMs: 0, endMs: 500, text: 'कैमरा setup' },
    ] },
  ]);
  assert.deepEqual(hits.map(({ id, startMs, matchedFraction }) => [id, startMs, matchedFraction]), [
    ['one', 1500, 1], ['two', 0, 0.5],
  ]);
});
