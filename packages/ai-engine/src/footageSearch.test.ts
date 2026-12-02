import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rankWithLocalEmbeddings, searchTranscriptSegments, searchWithLocalEmbeddings } from './footageSearch.js';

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

test('local embeddings rank nonliteral transcript and frame label matches', async (t) => {
  const previousUrl = process.env.FRAMENEX_EMBEDDING_URL;
  const previousModel = process.env.FRAMENEX_EMBEDDING_MODEL;
  process.env.FRAMENEX_EMBEDDING_URL = 'http://127.0.0.1:11434';
  process.env.FRAMENEX_EMBEDDING_MODEL = 'test-local-model';
  t.after(() => {
    if (previousUrl === undefined) delete process.env.FRAMENEX_EMBEDDING_URL;
    else process.env.FRAMENEX_EMBEDDING_URL = previousUrl;
    if (previousModel === undefined) delete process.env.FRAMENEX_EMBEDDING_MODEL;
    else process.env.FRAMENEX_EMBEDDING_MODEL = previousModel;
  });
  t.mock.method(globalThis, 'fetch', async (url: URL, init: RequestInit) => {
    assert.equal(url.href, 'http://127.0.0.1:11434/api/embed');
    assert.equal(init.redirect, 'error');
    const input = JSON.parse(String(init.body)).input;
    assert.deepEqual(input, input[0] === 'early morning' ? ['early morning', 'afternoon', 'sunrise'] :
      ['cooking space', 'grass outdoor ball', 'frying pan indoor countertop']);
    return Response.json({ embeddings: [[1, 0], [0, 1], [2, 0]] });
  });
  const entries = [
    { mediaAssetId: 'one', provider: 'local_whisper', segments: [{ id: 'a', startMs: 0, endMs: 500, text: 'afternoon' }] },
    { mediaAssetId: 'two', provider: 'groq_whisper', segments: [{ id: 'b', startMs: 1500, endMs: 3000, text: 'sunrise' }] },
    { mediaAssetId: 'three', provider: 'speech_activity_fallback', segments: [{ id: 'c', startMs: 0, endMs: 500, text: 'marker' }] },
  ];
  const result = await searchWithLocalEmbeddings('early morning', entries);
  assert.equal(result?.candidateCount, 2);
  assert.equal(result?.results[0].id, 'b');
  const frame = await rankWithLocalEmbeddings('cooking space', [
    [{ id: 'pitch', text: 'grass outdoor ball' }],
    [{ id: 'kitchen', text: 'frying pan indoor countertop' }],
  ], ({ text }) => text);
  assert.equal(frame?.results[0].id, 'kitchen');
  process.env.FRAMENEX_EMBEDDING_URL = 'https://remote.example';
  assert.equal(await searchWithLocalEmbeddings('early morning', entries), null);
});
