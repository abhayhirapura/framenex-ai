import assert from 'node:assert/strict';
import { test } from 'node:test';
import { detectEditorialInsights } from './editorialInsights.js';

test('proposes repeated takes and timestamped fillers from genuine transcripts', () => {
  const findings = detectEditorialInsights([
    { mediaAssetId: 'a', provider: 'local_whisper', segments: [
      { id: 'first', text: 'Um connect the camera before recording this demo', startMs: 0, endMs: 2000,
        words: [{ word: 'Um', startMs: 0, endMs: 120, confidence: 0.95 }] },
      { id: 'clean', text: 'Connect the camera before recording this demo', startMs: 3000, endMs: 5000 },
    ] },
    { mediaAssetId: 'b', provider: 'speech_activity_fallback', segments: [
      { id: 'marker', text: 'Connect the camera before recording this demo', startMs: 0, endMs: 2000 },
    ] },
  ]);
  assert.equal(findings.analyzedSegmentCount, 2);
  assert.equal(findings.repeatedTakes[0].preferred?.segmentId, 'clean');
  assert.deepEqual(findings.fillerCandidates, [{ mediaAssetId: 'a', segmentId: 'first', startMs: 0, endMs: 120, text: 'Um' }]);
});
