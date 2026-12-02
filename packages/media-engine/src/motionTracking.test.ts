import assert from 'node:assert/strict';
import { test } from 'node:test';
import { trackFramePatch } from './index.js';

test('template correlation follows a translated region and stops after track loss', () => {
  const width = 40, height = 30;
  const sample = (cx: number, cy: number) => {
    const frame = new Uint8Array(width * height).fill(20);
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
      frame[(cy + dy) * width + cx + dx] = ((dy + 4) * 29 + (dx + 4) * 61 + dx * dy * 17) & 255;
    }
    return frame;
  };
  const path = trackFramePatch([sample(12, 12), sample(15, 14), sample(20, 14), new Uint8Array(width * height)],
    width, height, 12 / (width - 1), 12 / (height - 1), 250);
  assert.deepEqual(path.map((point) => [point.timestampMs, Math.round(point.x * (width - 1)), Math.round(point.y * (height - 1))]),
    [[0, 12, 12], [250, 15, 14], [500, 20, 14]]);
  assert.ok(path.every((point) => point.similarity > 0.99));
});
