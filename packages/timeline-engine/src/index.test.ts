import test from 'node:test';
import assert from 'node:assert/strict';
import { TICKS_PER_SECOND, msToTicks } from '@framenex/shared';
import {
  applyOperation,
  createDefaultTimeline,
  exportCaptionsToSRT,
  exportCaptionsToVTT,
  getTimelineDurationTicks,
  removeTimeRangesFromTrack,
  TimelineValidationError,
} from './index.js';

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
