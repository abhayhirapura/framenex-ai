import assert from 'node:assert/strict';
import test from 'node:test';
import { TimelineClipSchema, TICKS_PER_SECOND } from '@framenex/shared';
import { createDefaultTimeline, isolateClipForExport } from './index.js';
import { exportOpenTimelineIO } from './openTimelineIO.js';

test('OTIO export preserves gaps and source trims without leaking local paths', () => {
  const doc = createDefaultTimeline();
  const clip = TimelineClipSchema.parse({
    id: 'clip', trackId: 'track-video-1', kind: 'video', mediaAssetId: 'source', label: 'Shot',
    timelineStartTicks: TICKS_PER_SECOND, sourceStartTicks: 2 * TICKS_PER_SECOND, durationTicks: 3 * TICKS_PER_SECOND,
  });
  doc.clips.push(clip);
  const references = new Map([['source', '/private/media/shot one.mov']]);
  const exported = exportOpenTimelineIO(doc, references);
  const children = JSON.parse(exported).tracks.children[0].children;
  assert.equal(children[0].source_range.duration.value, TICKS_PER_SECOND);
  assert.equal(children[1].source_range.start_time.value, 2 * TICKS_PER_SECOND);
  assert.equal(children[1].source_range.duration.value, 3 * TICKS_PER_SECOND);
  assert.equal(children[1].media_references.DEFAULT_MEDIA.target_url, './source-shot%20one.mov');
  assert.ok(!exported.includes('/private/media'));
  const selected = isolateClipForExport(doc, clip.id);
  assert.equal(selected.clips[0].timelineStartTicks, 0);
  assert.equal(selected.clips[0].sourceStartTicks, 2 * TICKS_PER_SECOND);
  assert.equal(selected.tracks.length, 1);
  assert.equal(doc.clips[0].timelineStartTicks, TICKS_PER_SECOND);
  doc.clips.push({ ...clip, id: 'overlap' });
  assert.throws(() => exportOpenTimelineIO(doc, references), /overlapping/);
});
