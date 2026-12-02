import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { detectScenes, renderTimeline } from '@framenex/media-engine';
import { TimelineClipSchema } from '@framenex/shared';
import { createDefaultTimeline } from '@framenex/timeline-engine';
import { indexVisualFrames, selectVisualIndexTimestamps } from './visualIndex.js';

test('visual samples cover scenes without letting nearby or invalid cuts dominate', () => {
  const cuts = [
    { timestampMs: 2450, score: 0.4 }, { timestampMs: 2600, score: 0.8 },
    { timestampMs: 4600, score: 0.9 }, { timestampMs: 9950, score: 1 },
    { timestampMs: -1, score: 1 }, { timestampMs: 8000, score: NaN },
  ];
  assert.deepEqual(selectVisualIndexTimestamps(10000, cuts), [1300, 3600, 7300]);
  assert.deepEqual(selectVisualIndexTimestamps(10000), [2000, 5000, 8000]);
  assert.equal(selectVisualIndexTimestamps(10000, Array.from({ length: 12 },
    (_, index) => ({ timestampMs: (index + 1) * 750, score: 1 }))).length, 8);
});

test('visual indexing sends three real frames to the configured loopback model contract', async (t) => {
  const previousUrl = process.env.FRAMENEX_VISION_URL;
  const previousModel = process.env.FRAMENEX_VISION_MODEL;
  process.env.FRAMENEX_VISION_URL = 'http://127.0.0.1:11434';
  process.env.FRAMENEX_VISION_MODEL = 'fixture-vision';
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'framenex-visual-test-'));
  t.after(async () => {
    if (previousUrl === undefined) delete process.env.FRAMENEX_VISION_URL;
    else process.env.FRAMENEX_VISION_URL = previousUrl;
    if (previousModel === undefined) delete process.env.FRAMENEX_VISION_MODEL;
    else process.env.FRAMENEX_VISION_MODEL = previousModel;
    await fs.rm(dir, { recursive: true, force: true });
  });
  const doc = createDefaultTimeline();
  doc.clips.push(TimelineClipSchema.parse({ id: 'card', trackId: 'track-video-1', kind: 'procedural', label: 'Card',
    timelineStartTicks: 0, durationTicks: 60_000, proceduralBgColor: '#334455' }));
  const file = path.join(dir, 'frame-source.mp4');
  await renderTimeline(doc, new Map(), { outputPath: file, format: 'mp4', width: 320, height: 240,
    fps: 30, burnCaptions: false, workDir: path.join(dir, 'render') });
  const mock = t.mock.method(globalThis, 'fetch', async (url: URL, options: RequestInit) => {
    assert.equal(url.href, 'http://127.0.0.1:11434/api/chat');
    assert.equal(options.redirect, 'error');
    const payload = JSON.parse(String(options.body));
    assert.equal(payload.model, 'fixture-vision');
    const image = Buffer.from(payload.messages[0].images[0], 'base64');
    assert.deepEqual([...image.subarray(0, 2)], [0xff, 0xd8]);
    const content = JSON.stringify({ scene: 'graphic', description: 'A color card', objects: [] });
    return Response.json({ message: { content } });
  });
  const index = await indexVisualFrames(file, 2000);
  assert.equal(mock.mock.callCount(), 3);
  assert.equal(index.status, 'complete');
  assert.deepEqual(index.entries.map(({ timestampMs }) => timestampMs), [400, 1000, 1600]);
  assert.equal((await indexVisualFrames(file, 2000, async () => true)).entries.length, 0);

  doc.clips[0].durationTicks = 30_000;
  doc.clips.push(TimelineClipSchema.parse({ id: 'second-card', trackId: 'track-video-1', kind: 'procedural',
    label: 'Second card', timelineStartTicks: 30_000, durationTicks: 30_000, proceduralBgColor: '#FFFFFF' }));
  const cutFile = path.join(dir, 'scene-cut.mp4');
  await renderTimeline(doc, new Map(), { outputPath: cutFile, format: 'mp4', width: 320, height: 240,
    fps: 30, burnCaptions: false, workDir: path.join(dir, 'render') });
  const cuts = await detectScenes(cutFile);
  assert.ok(cuts.some(({ timestampMs, score }) => timestampMs === 1000 && score > 0.35));
  const sceneIndex = await indexVisualFrames(cutFile, 2000, undefined, cuts);
  assert.deepEqual(sceneIndex.entries.map(({ timestampMs }) => timestampMs), [500, 1500]);
});
