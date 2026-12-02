import assert from 'node:assert/strict';
import { test } from 'node:test';
import { selectHighlights, selectProjectHighlights } from './highlights.js';

test('ranks speech and scene candidates and stays inside the source trim', () => {
  const hits = selectHighlights({
    source: { startMs: 10000, endMs: 30000 }, durationMs: 5000, count: 2,
    speech: [{ startMs: 0, endMs: 8000 }, { startMs: 21000, endMs: 25000 }],
    sceneCutsMs: [1000, 20750, 29000],
  });
  assert.equal(hits[0].startMs, 20750);
  assert.ok(hits[0].beginsNearSpeech && hits[0].startsNearCut);
  assert.ok(hits.every((hit) => hit.startMs >= 10000 && hit.startMs + hit.durationMs <= 30000));
});

test('uses the bounded source when it is shorter than the requested duration', () => {
  const hits = selectHighlights({ source: { startMs: 4500, endMs: 7000 },
    durationMs: 12000, count: 3, speech: [], sceneCutsMs: [] });
  assert.deepEqual(hits, [{ startMs: 4500, durationMs: 2500, score: 0,
    beginsNearSpeech: false, startsNearCut: false }]);
});

test('topic evidence can select a later asset and suppress repeated cuts of the same source', () => {
  const first = { mediaAssetId: 'asset-a', clipId: 'opening', source: { startMs: 0, endMs: 5000 },
    sceneCutsMs: [100], speech: [{ startMs: 0, endMs: 4800, text: 'intro and greetings' }] };
  const second = { mediaAssetId: 'asset-b', clipId: 'demo', source: { startMs: 2000, endMs: 15000 },
    sceneCutsMs: [], speech: [{ startMs: 7500, endMs: 9500, text: 'camera autofocus demonstration' }] };
  const selected = selectProjectHighlights([first, second, { ...second, clipId: 'duplicate' }], {
    durationMs: 5000, count: 2, topic: 'autofocus demonstration',
  });
  assert.equal(selected[0].clipId, 'demo');
  assert.equal(selected[0].topicMatches, 2);
  assert.equal(selected[1].mediaAssetId, 'asset-a');
});
