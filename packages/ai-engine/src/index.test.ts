import test from 'node:test';
import assert from 'node:assert/strict';
import { TICKS_PER_SECOND, TimelineClipSchema, msToTicks } from '@framenex/shared';
import { applyOperation, applyOperations, createDefaultTimeline } from '@framenex/timeline-engine';
import { executeEditPlanActions, generatePromptToVideoPlan, mapAssetTiming, planAIEdit } from './index.js';

test('AI planner handles conversational edit and follow-up style/volume changes', async () => {
  let doc = createDefaultTimeline();
  doc = applyOperation(doc, {
    type: 'ADD_CLIP',
    clip: {
      id: 'v1',
      trackId: 'track-video-1',
      mediaAssetId: 'm1',
      kind: 'video',
      label: 'Raw.mp4',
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

  const first = await planAIEdit({
    instruction: 'Remove unnecessary pauses, add subtitles and improve the audio.',
    timeline: doc,
    transcripts: [
      { id: 's1', startMs: 0, endMs: 2500, text: 'Hello creators', speaker: 'Speaker 1', words: [] },
      { id: 's2', startMs: 4500, endMs: 7000, text: 'Welcome to FrameNex', speaker: 'Speaker 1', words: [] },
    ],
    silences: [{ startMs: 2500, endMs: 4500, durationMs: 2000 }],
  });

  assert.ok(first.plan.actions.some((a) => a.tool === 'remove_silence'));
  assert.ok(first.plan.actions.some((a) => a.tool === 'generate_captions'));
  assert.ok(first.plan.actions.some((a) => a.tool === 'enhance_audio'));

  const applied = executeEditPlanActions({
    timeline: doc,
    actions: first.plan.actions,
    assetTiming: [{ mediaAssetId: 'm1', silences: [{ startMs: 2500, endMs: 4500, durationMs: 2000 }],
    transcripts: [
      { id: 's1', startMs: 0, endMs: 2500, text: 'Hello creators', speaker: 'Speaker 1', words: [] },
      { id: 's2', startMs: 4500, endMs: 7000, text: 'Welcome to FrameNex', speaker: 'Speaker 1', words: [] },
    ], }],
  });

  const revisedCaption = applied.timeline.clips.find((clip) => clip.textOverlay?.text === 'Welcome to FrameNex');
  assert.ok(revisedCaption);
  assert.equal(revisedCaption.timelineStartTicks, 82200, 'captions map after the preceding silence cut');

  // Follow-up: Make subtitles yellow and reduce background music to 20%
  const followup = await planAIEdit({
    instruction: 'Make subtitles yellow and reduce background music to 20%',
    timeline: applied.timeline,
    transcripts: [],
    silences: [],
  });

  const applied2 = executeEditPlanActions({
    timeline: applied.timeline,
    actions: followup.plan.actions,
    assetTiming: [],
  });

  assert.equal(applied2.timeline.captionStyle.color, '#FACC15');
});

test('Prompt-to-video planner produces multi-scene storyboard matching requested duration', async () => {
  const plan = await generatePromptToVideoPlan({
    prompt: 'Create a thirty-second motivational video about discipline',
    durationSeconds: 30,
    aspectRatio: '16:9',
    style: 'motivational',
    language: 'en',
    includeVoiceover: true,
    includeMusic: true,
    musicVolume: 0.2,
  });
  assert.ok(plan.scenes.length >= 3);
  const sum = plan.scenes.reduce((acc, s) => acc + s.durationSeconds, 0);
  assert.equal(sum, 30);
});

test('source intervals stay associated with the right assets after trim, split, reorder and speed changes', () => {
  const trackId = 'track-video-1';
  const clip = (id: string, mediaAssetId: string, startMs: number) => TimelineClipSchema.parse({
    id, mediaAssetId, trackId, label: id, kind: 'video',
    timelineStartTicks: msToTicks(startMs), durationTicks: msToTicks(4000),
    sourceDurationTicks: msToTicks(8000),
  });
  const doc = applyOperations(createDefaultTimeline(), [
    { type: 'ADD_CLIP', clip: clip('a', 'asset-a', 0) },
    { type: 'ADD_CLIP', clip: clip('b', 'asset-b', 4000) },
    { type: 'TRIM_CLIP', clipId: 'a', sourceStartTicks: msToTicks(1000), durationTicks: msToTicks(3000) },
    { type: 'SPLIT_CLIP', clipId: 'a', splitTick: msToTicks(1500), newClipId: 'a-tail' },
    { type: 'REORDER_CLIPS', trackId, orderedClipIds: ['b', 'a-tail', 'a'] },
    { type: 'UPDATE_CLIP_SPEED', clipId: 'b', speed: 2 },
    { type: 'REORDER_CLIPS', trackId, orderedClipIds: ['b', 'a-tail', 'a'] },
  ]);
  const entries = [
    { mediaAssetId: 'asset-a', silences: [{ startMs: 2000, endMs: 3000, durationMs: 1000 }], transcripts: [] },
    { mediaAssetId: 'asset-b', silences: [{ startMs: 1000, endMs: 2000, durationMs: 1000 }], transcripts: [] },
  ];
  assert.deepEqual(mapAssetTiming(doc, entries, (entry) => entry.silences).map(({ clipId, startMs, endMs }) =>
    [clipId, startMs, endMs]
  ), [['b', 500, 1000], ['a-tail', 2000, 2500], ['a', 4500, 5000]]);
});
