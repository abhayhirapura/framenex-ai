import test from 'node:test';
import assert from 'node:assert/strict';
import { TimelineClipSchema, TICKS_PER_SECOND, msToTicks } from '@framenex/shared';
import {
  applyOperation,
  applyOperations,
  appendDubbingTrack,
  canRebaseClipEdits,
  createDefaultTimeline,
  exportCaptionsToSRT,
  exportCaptionsToVTT,
  parseCaptionCues,
  getTimelineDurationTicks,
  getClipPositionAt,
  findThumbnailSuggestions,
  removeTimeRangesFromTrack,
  TimelineValidationError,
} from './index.js';

test('batch operations match sequential replay and leave the original untouched on a late failure', () => {
  const original = createDefaultTimeline();
  const clip = TimelineClipSchema.parse({
    id: 'batch-clip', trackId: 'track-video-1', label: 'Batch clip', kind: 'procedural',
    timelineStartTicks: 0, durationTicks: TICKS_PER_SECOND,
  });
  const added = { type: 'ADD_CLIP', clip } as const;
  const moved = { type: 'MOVE_CLIP', clipId: clip.id, timelineStartTicks: TICKS_PER_SECOND } as const;
  assert.deepEqual(applyOperations(original, [added, moved]), applyOperation(applyOperation(original, added), moved));
  assert.throws(() => applyOperations(original, [added, moved, { ...moved, clipId: 'missing' }]), TimelineValidationError);
  assert.equal(original.clips.length, 0);
  assert.equal(clip.timelineStartTicks, 0);
});

test('partial clip patches preserve previously configured properties', () => {
  const doc = createDefaultTimeline();
  doc.clips.push(TimelineClipSchema.parse({ id: 'patch', kind: 'procedural', trackId: 'track-video-1',
    label: 'Patch', timelineStartTicks: 0, durationTicks: TICKS_PER_SECOND,
    transform: { scale: 1.5, rotation: 45 }, audio: { muted: true, pan: -0.5 },
  }));
  const updated = applyOperations(doc, [
    { type: 'UPDATE_CLIP_TRANSFORM', clipId: 'patch', transform: { x: 25 } },
    { type: 'UPDATE_CLIP_AUDIO', clipId: 'patch', audio: { volume: 0.5 } },
  ]).clips[0];
  assert.deepEqual([updated.transform.x, updated.transform.scale, updated.transform.rotation], [25, 1.5, 45]);
  assert.deepEqual([updated.audio.volume, updated.audio.muted, updated.audio.pan], [0.5, true, -0.5]);
});

test('createDefaultTimeline initializes expected tracks and tick duration', () => {
  const doc = createDefaultTimeline({ aspectRatio: '16:9', fps: 30 });
  assert.equal(doc.width, 1920);
  assert.equal(doc.height, 1080);
  assert.equal(getTimelineDurationTicks(doc), 0);
  assert.ok(doc.tracks.some((t) => t.id === 'track-video-1'));
  assert.ok(doc.tracks.some((t) => t.id === 'track-captions'));
});

test('ADD_CLIP, SPLIT_CLIP, REORDER_CLIPS, and REMOVE_CLIP ripple behave deterministically', () => {
  let doc = createDefaultTimeline();
  doc = applyOperation(doc, {
    type: 'ADD_CLIP',
    clip: {
      id: 'clip-1',
      trackId: 'track-video-1',
      mediaAssetId: 'media-1',
      kind: 'video',
      label: 'Intro.mp4',
      timelineStartTicks: 0,
      durationTicks: 10 * TICKS_PER_SECOND,
      sourceStartTicks: 0,
      sourceDurationTicks: 10 * TICKS_PER_SECOND,
      speed: 1,
      reversed: false,
      transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1, cropTop: 0, cropBottom: 0, cropLeft: 0, cropRight: 0 },
      audio: { volume: 1, muted: false, fadeInTicks: 0, fadeOutTicks: 0, normalizeLoudness: false, denoise: false, pan: 0 },
      colorGrade: { preset: 'none', brightness: 0, contrast: 1, saturation: 1, warmth: 0, vignette: 0 },
      transitionIn: { type: 'none', durationTicks: 0 },
      transitionOut: { type: 'none', durationTicks: 0 },
      keyframes: [],
      groupId: null,
    },
  });

  // Split at 4 seconds
  doc = applyOperation(doc, {
    type: 'SPLIT_CLIP',
    clipId: 'clip-1',
    splitTick: 4 * TICKS_PER_SECOND,
    newClipId: 'clip-2',
  });
  assert.equal(doc.clips.length, 2);
  assert.equal(doc.clips[0].durationTicks, 4 * TICKS_PER_SECOND);
  assert.equal(doc.clips[1].durationTicks, 6 * TICKS_PER_SECOND);
  assert.equal(doc.clips[1].sourceStartTicks, 4 * TICKS_PER_SECOND);

  // Reorder clip-2 before clip-1
  doc = applyOperation(doc, {
    type: 'REORDER_CLIPS',
    trackId: 'track-video-1',
    orderedClipIds: ['clip-2', 'clip-1'],
  });
  const c2 = doc.clips.find((c) => c.id === 'clip-2')!;
  const c1 = doc.clips.find((c) => c.id === 'clip-1')!;
  assert.equal(c2.timelineStartTicks, 0);
  assert.equal(c1.timelineStartTicks, 6 * TICKS_PER_SECOND);

  // Ripple delete clip-2 shifts clip-1 back to 0
  doc = applyOperation(doc, {
    type: 'REMOVE_CLIP',
    clipId: 'clip-2',
    ripple: true,
  });
  assert.equal(doc.clips.length, 1);
  assert.equal(doc.clips[0].timelineStartTicks, 0);
});

test('DUPLICATE_CLIP clones the clip and ripples later clips on the same track', () => {
  const clip = {
    id: 'clip-source',
    trackId: 'track-video-1',
    mediaAssetId: 'media-1',
    kind: 'video' as const,
    label: 'Source',
    timelineStartTicks: 0,
    durationTicks: 2 * TICKS_PER_SECOND,
    sourceStartTicks: 0,
    sourceDurationTicks: 2 * TICKS_PER_SECOND,
    speed: 1,
    reversed: false,
    transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1, cropTop: 0, cropBottom: 0, cropLeft: 0, cropRight: 0 },
    audio: { volume: 1, muted: false, fadeInTicks: 0, fadeOutTicks: 0, normalizeLoudness: false, denoise: false, pan: 0 },
    colorGrade: { preset: 'none' as const, brightness: 0, contrast: 1, saturation: 1, warmth: 0, vignette: 0 },
    transitionIn: { type: 'none' as const, durationTicks: 0 },
    transitionOut: { type: 'none' as const, durationTicks: 0 },
    keyframes: [],
    groupId: null,
  };
  let doc = applyOperation(createDefaultTimeline(), { type: 'ADD_CLIP', clip });
  doc = applyOperation(doc, {
    type: 'ADD_CLIP',
    clip: { ...clip, id: 'clip-later', timelineStartTicks: 2 * TICKS_PER_SECOND },
  });
  doc = applyOperation(doc, { type: 'DUPLICATE_CLIP', clipId: 'clip-source', newClipId: 'clip-copy', ripple: true });
  const copy = doc.clips.find((item) => item.id === 'clip-copy')!;
  const later = doc.clips.find((item) => item.id === 'clip-later')!;
  assert.equal(copy.timelineStartTicks, 2 * TICKS_PER_SECOND);
  assert.equal(copy.durationTicks, 2 * TICKS_PER_SECOND);
  assert.equal(later.timelineStartTicks, 4 * TICKS_PER_SECOND);
  assert.equal(copy.mediaAssetId, clip.mediaAssetId);
});

test('TRIM_CLIP rejects exceeding source duration', () => {
  let doc = createDefaultTimeline();
  doc = applyOperation(doc, {
    type: 'ADD_CLIP',
    clip: {
      id: 'clip-1',
      trackId: 'track-video-1',
      mediaAssetId: 'media-1',
      kind: 'video',
      label: 'Clip',
      timelineStartTicks: 0,
      durationTicks: 5 * TICKS_PER_SECOND,
      sourceStartTicks: 0,
      sourceDurationTicks: 5 * TICKS_PER_SECOND,
      speed: 1,
      reversed: false,
      transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1, cropTop: 0, cropBottom: 0, cropLeft: 0, cropRight: 0 },
      audio: { volume: 1, muted: false, fadeInTicks: 0, fadeOutTicks: 0, normalizeLoudness: false, denoise: false, pan: 0 },
      colorGrade: { preset: 'none', brightness: 0, contrast: 1, saturation: 1, warmth: 0, vignette: 0 },
      transitionIn: { type: 'none', durationTicks: 0 },
      transitionOut: { type: 'none', durationTicks: 0 },
      keyframes: [],
      groupId: null,
    },
  });

  assert.throws(() => {
    applyOperation(doc, {
      type: 'TRIM_CLIP',
      clipId: 'clip-1',
      durationTicks: 8 * TICKS_PER_SECOND,
    });
  }, TimelineValidationError);
});

test('removeTimeRangesFromTrack cuts silences and compacts timeline', () => {
  let doc = createDefaultTimeline();
  doc = applyOperation(doc, {
    type: 'ADD_CLIP',
    clip: {
      id: 'clip-1',
      trackId: 'track-video-1',
      mediaAssetId: 'media-1',
      kind: 'video',
      label: 'Talk.mp4',
      timelineStartTicks: 0,
      durationTicks: msToTicks(10_000),
      sourceStartTicks: 0,
      sourceDurationTicks: msToTicks(10_000),
      speed: 1,
      reversed: false,
      transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1, cropTop: 0, cropBottom: 0, cropLeft: 0, cropRight: 0 },
      audio: { volume: 1, muted: false, fadeInTicks: 0, fadeOutTicks: 0, normalizeLoudness: false, denoise: false, pan: 0 },
      colorGrade: { preset: 'none', brightness: 0, contrast: 1, saturation: 1, warmth: 0, vignette: 0 },
      transitionIn: { type: 'none', durationTicks: 0 },
      transitionOut: { type: 'none', durationTicks: 0 },
      keyframes: [],
      groupId: null,
    },
  });

  const { timeline, removedCount, savedMs } = removeTimeRangesFromTrack(
    doc,
    'track-video-1',
    [{ startMs: 3000, endMs: 5000 }],
    100
  );
  assert.equal(removedCount, 1);
  assert.ok(savedMs >= 1700);
  assert.equal(timeline.clips.length, 2);
  assert.ok(getTimelineDurationTicks(timeline) < msToTicks(8500));
});

test('exportCaptionsToSRT and exportCaptionsToVTT produce valid subtitle tracks', () => {
  let doc = createDefaultTimeline();
  doc = applyOperation(doc, {
    type: 'ADD_CLIP',
    clip: {
      id: 'cap-1',
      trackId: 'track-captions',
      mediaAssetId: null,
      kind: 'caption',
      label: 'Caption 1',
      timelineStartTicks: 0,
      durationTicks: msToTicks(2500),
      sourceStartTicks: 0,
      speed: 1,
      reversed: false,
      transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1, cropTop: 0, cropBottom: 0, cropLeft: 0, cropRight: 0 },
      audio: { volume: 1, muted: false, fadeInTicks: 0, fadeOutTicks: 0, normalizeLoudness: false, denoise: false, pan: 0 },
      colorGrade: { preset: 'none', brightness: 0, contrast: 1, saturation: 1, warmth: 0, vignette: 0 },
      transitionIn: { type: 'none', durationTicks: 0 },
      transitionOut: { type: 'none', durationTicks: 0 },
      textOverlay: {
        text: 'Welcome to FrameNex AI',
        fontFamily: 'Inter',
        fontSize: 44,
        color: '#FFFFFF',
        backgroundColor: '#000000B0',
        position: 'bottom',
        bold: true,
        highlightColor: '#FACC15',
        animation: 'none',
      },
      keyframes: [],
      groupId: null,
    },
  });
  const srt = exportCaptionsToSRT(doc);
  const vtt = exportCaptionsToVTT(doc);
  assert.match(srt, /00:00:00,000 --> 00:00:02,500/);
  assert.match(vtt, /^WEBVTT/);
});

test('splitting an animated clip preserves the join position and rebases the remaining keyframes', () => {
  const base = createDefaultTimeline();
  base.clips.push(TimelineClipSchema.parse({ id: 'clip', trackId: 'track-video-1', label: 'Graphic', kind: 'procedural',
    timelineStartTicks: 0, durationTicks: 4 * TICKS_PER_SECOND }));
  const animated = applyOperation(base, { type: 'UPSERT_POSITION_KEYFRAME', clipId: 'clip',
    keyframe: { id: 'end', property: 'x', offsetTicks: 4 * TICKS_PER_SECOND, value: 400, easing: 'linear' } });
  const split = applyOperation(animated, { type: 'SPLIT_CLIP', clipId: 'clip',
    splitTick: 2 * TICKS_PER_SECOND, newClipId: 'right' });
  const [left, right] = split.clips;
  assert.equal(getClipPositionAt(left, 'x', 2 * TICKS_PER_SECOND), 200);
  assert.equal(getClipPositionAt(right, 'x', 0), 200);
  assert.equal(getClipPositionAt(right, 'x', TICKS_PER_SECOND), 300);
  assert.equal(right.keyframes[0].offsetTicks, 2 * TICKS_PER_SECOND);
});

test('stepped speed ramps preserve source order and produce contiguous editable clips', () => {
  const doc = createDefaultTimeline();
  doc.clips.push(TimelineClipSchema.parse({ id: 'source', kind: 'video', trackId: 'track-video-1',
    mediaAssetId: 'camera-a', label: 'Camera A', timelineStartTicks: 0, durationTicks: 120_000,
    sourceStartTicks: 30_000, sourceDurationTicks: 150_000 }));
  const result = applyOperation(doc, { type: 'APPLY_STEPPED_SPEED_RAMP', clipId: 'source',
    startSpeed: 1, endSpeed: 2, steps: 2, segmentIdPrefix: 'ramp' });
  assert.deepEqual(result.clips.map(({ timelineStartTicks, durationTicks, sourceStartTicks, speed }) =>
    [timelineStartTicks, durationTicks, sourceStartTicks, speed]), [[0, 60_000, 30_000, 1], [60_000, 30_000, 90_000, 2]]);
  assert.equal(doc.clips.length, 1);
});

test('camera cut applies the alternate angle source offset and preserves the sequence end', () => {
  const doc = createDefaultTimeline();
  doc.clips.push(
    TimelineClipSchema.parse({ id: 'primary', kind: 'video', trackId: 'track-video-1',
      mediaAssetId: 'camera-a', label: 'Camera A', timelineStartTicks: 0, durationTicks: 120_000 }),
    TimelineClipSchema.parse({ id: 'angle', kind: 'video', trackId: 'track-broll', mediaAssetId: 'camera-b',
      label: 'Camera B', timelineStartTicks: 0, durationTicks: 150_000, sourceStartTicks: 15_000 }),
  );
  const edited = applyOperation(doc, { type: 'SWITCH_CAMERA_ANGLE', clipId: 'primary', angleClipId: 'angle',
    switchTick: 60_000, newClipId: 'cut' });
  const switched = edited.clips.find((clip) => clip.id === 'cut')!;
  assert.equal(switched.mediaAssetId, 'camera-b');
  assert.equal(switched.sourceStartTicks, 75_000);
  assert.equal(switched.timelineStartTicks + switched.durationTicks, 120_000);
  assert.equal(edited.clips.find((clip) => clip.id === 'angle')?.sourceStartTicks, 15_000);
});

test('attachment offsets an overlay relative to tracker displacement and maps source time through clip speed', () => {
  const timeline = { ...createDefaultTimeline(), width: 640, height: 360 };
  timeline.clips.push(
    TimelineClipSchema.parse({ id: 'source', kind: 'video', trackId: 'track-video-1', label: 'Source',
      timelineStartTicks: 30000, durationTicks: 60000, sourceStartTicks: 30000, speed: 2 }),
    TimelineClipSchema.parse({ id: 'overlay', kind: 'image', trackId: 'track-broll', label: 'Overlay',
      timelineStartTicks: 30000, durationTicks: 60000, transform: { x: 25 } }),
  );
  const edited = applyOperation(timeline, { type: 'ATTACH_MOTION_PATH', clipId: 'overlay', sourceClipId: 'source',
    sourceWidth: 1000, sourceHeight: 500, points: [
      { timestampMs: 1000, x: 0.25, y: 0.25 },
      { timestampMs: 2000, x: 0.5, y: 0.5 },
    ],
  });
  const overlay = edited.clips[1];
  assert.equal(getClipPositionAt(overlay, 'x', 15000), 185);
  assert.equal(getClipPositionAt(overlay, 'y', 15000), 80);
  assert.equal(timeline.clips[1].keyframes.length, 0);
});

test('thumbnail suggestions favor exposed frames and stay within the trimmed source at playback speed', () => {
  const clip = TimelineClipSchema.parse({ id: 'video', kind: 'video', trackId: 'track-video-1', label: 'Clip',
    timelineStartTicks: 0, sourceStartTicks: 30000, durationTicks: 30000, speed: 2 });
  const sample = (timestampMs: number, meanLuma: number, darkFraction: number) =>
    ({ timestampMs, meanLuma, darkFraction, brightFraction: 0, meanEdgeDifference: 10 });
  assert.deepEqual(findThumbnailSuggestions(clip, [sample(4000, 128, 0), sample(1500, 15, 0.8), sample(2000, 130, 0.05)]),
    [15000, 7500]);
});

test('dubbing keeps original clips intact and fits translated speech onto a muted alternate track', () => {
  const doc = createDefaultTimeline();
  doc.clips.push(TimelineClipSchema.parse({ id: 'original', kind: 'video', mediaAssetId: 'source', trackId: 'track-video-1',
    label: 'Source', timelineStartTicks: 0, durationTicks: 120000 }));
  const dub = appendDubbingTrack(doc, 'dub-hi', 'hi', [
    { startMs: 500, endMs: 1500, text: 'नमस्ते', assetId: 'speech', durationMs: 1400 },
  ]);
  assert.deepEqual(dub.clips[0], doc.clips[0]);
  assert.equal(dub.tracks.at(-1)?.muted, true);
  assert.equal(dub.clips[1].timelineStartTicks, 15000);
  assert.equal(dub.clips[1].durationTicks, 30000);
  assert.equal(dub.clips[1].speed, 1.4);
  assert.throws(() => appendDubbingTrack(doc, 'dub-too-long', 'en', [
    { startMs: 500, endMs: 1000, text: 'Too long', assetId: 'speech', durationMs: 2000 },
  ]), /too long/);
});

test('imports SRT and WebVTT cue timing and rejects malformed intervals', () => {
  assert.deepEqual(parseCaptionCues('\uFEFF1\r\n00:00:01,250 --> 00:00:03,750\r\nFirst\r\nSecond'), [
    { startMs: 1250, endMs: 3750, text: 'First\nSecond' },
  ]);
  assert.deepEqual(parseCaptionCues('WEBVTT\n\nNOTE ignored\n\nchapter-one\n01:09.000 --> 01:11.100 align:start\nHello'), [
    { startMs: 69000, endMs: 71100, text: 'Hello' },
  ]);
  assert.throws(() => parseCaptionCues('00:04.000 --> 00:01.000\nReversed'), TimelineValidationError);
});

test('a stale clip-local edit rebases only if its clip and track are unchanged', () => {
  const base = createDefaultTimeline();
  base.clips.push(...['a', 'b'].map((id, index) => TimelineClipSchema.parse({
    id, trackId: 'track-video-1', label: id, kind: 'procedural',
    timelineStartTicks: index * 30000, durationTicks: 30000,
  })));
  const local = { type: 'UPDATE_CLIP_COLOR', clipId: 'a', colorGrade: { saturation: 1.5 } } as const;
  const other = applyOperation(base, { ...local, clipId: 'b' });
  assert.equal(canRebaseClipEdits(base, other, [local]), true);
  assert.equal(canRebaseClipEdits(base, applyOperation(base, local), [local]), false);
  assert.equal(canRebaseClipEdits(base, applyOperation(base, { type: 'UPDATE_TRACK', trackId: 'track-video-1', patch: { locked: true } }), [local]), false);
  assert.equal(canRebaseClipEdits(base, other, [{ type: 'REMOVE_CLIP', clipId: 'a', ripple: true }]), false);
});
