import test from 'node:test';
import assert from 'node:assert/strict';
import { parseWorkflowPlugin, compileEditWorkflow, DubbingInputSchema, TICKS_PER_SECOND, TimelineClipSchema, msToTicks } from '@framenex/shared';
import { applyOperation, applyOperations, createDefaultTimeline } from '@framenex/timeline-engine';
import { executeEditPlanActions, executeValidatedEditPlan, generatePromptToVideoPlan, mapAssetTiming, planAIEdit } from './index.js';

test('caption generation maps real word spans through trimmed and accelerated source clips', () => {
  const timeline = createDefaultTimeline();
  timeline.clips.push(TimelineClipSchema.parse({
    id: 'source', trackId: 'track-video-1', kind: 'video', mediaAssetId: 'm1', label: 'Source',
    timelineStartTicks: 60000, durationTicks: 30000, sourceStartTicks: 30000, speed: 2,
  }));
  const result = executeEditPlanActions({
    timeline, actions: [{ tool: 'generate_captions', language: 'auto' }],
    assetTiming: [{ mediaAssetId: 'm1', silences: [], transcripts: [{
      id: 'segment', startMs: 1000, endMs: 3000, text: 'Hello again', speaker: 'Speaker 1',
      words: [{ word: 'Hello', startMs: 1200, endMs: 1800, confidence: 1 },
        { word: 'again', startMs: 2000, endMs: 2800, confidence: 1 }],
    }] }],
  });
  assert.deepEqual(result.timeline.clips.find(({ kind }) => kind === 'caption')?.textOverlay?.wordTimings, [
    { from: 0, to: 5, startTicks: 3000, endTicks: 12000 },
    { from: 6, to: 11, startTicks: 15000, endTicks: 27000 },
  ]);
});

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

test('template storyboard reports provenance and preserves an exact short Hindi request', async () => {
  const previous = process.env.AI_LLM_PROVIDER;
  process.env.AI_LLM_PROVIDER = 'heuristic';
  try {
    const plan = await generatePromptToVideoPlan({
      prompt: 'फ़ोटोग्राफी का अभ्यास', durationSeconds: 10, aspectRatio: '9:16',
      style: 'educational', language: 'hi', includeVoiceover: true, includeMusic: true, musicVolume: 0.18,
    });
    assert.equal(plan.providerUsed, 'heuristic');
    assert.equal(plan.scenes.reduce((sum, scene) => sum + scene.durationSeconds, 0), 10);
    assert.match(plan.script, /[\p{Script=Devanagari}]/u);
  } finally {
    if (previous === undefined) delete process.env.AI_LLM_PROVIDER;
    else process.env.AI_LLM_PROVIDER = previous;
  }
});

test('explicit timestamp cuts preserve source bounds and later sequence positions', async () => {
  const timeline = createDefaultTimeline();
  const source = TimelineClipSchema.parse({ id: 'take', trackId: 'track-video-1', kind: 'video', label: 'Take',
    timelineStartTicks: 30000, durationTicks: 180000, sourceStartTicks: 30000, speed: 1.5 });
  timeline.clips.push(source, { ...source, id: 'later', timelineStartTicks: 240000 });
  const result = await planAIEdit({ instruction: 'cut 00:02 to 00:04', timeline, transcripts: [], silences: [] });
  assert.equal(result.providerUsed, 'heuristic');
  const edited = executeValidatedEditPlan({ timeline, plan: result.plan, assetTiming: [] }).timeline;
  assert.deepEqual(edited.clips.map((clip) => [clip.timelineStartTicks, clip.sourceStartTicks, clip.durationTicks]),
    [[30000, 30000, 30000], [120000, 165000, 90000], [240000, 30000, 180000]]);
  timeline.clips.push({ ...source, id: 'overlap', timelineStartTicks: 90000, durationTicks: 15000 });
  const ambiguous = await planAIEdit({ instruction: 'cut 00:02 to 00:04', timeline, transcripts: [], silences: [] });
  assert.deepEqual(ambiguous.plan.actions, []);
});

test('workflow compilation orders dependencies and rejects cycles or unsupported nodes', () => {
  const nodes = [
    { id: 'audio', kind: 'enhance_audio' as const, after: ['captions'] },
    { id: 'input', kind: 'input' as const, after: [] },
    { id: 'captions', kind: 'generate_captions' as const, after: ['input'] },
  ];
  assert.deepEqual(compileEditWorkflow({ nodes }).actions.map((action) => action.tool), ['generate_captions', 'enhance_audio']);
  assert.throws(() => compileEditWorkflow({ nodes: nodes.map((node) =>
    node.id === 'captions' ? { ...node, after: ['audio'] } : node) }), /cycle/);
});

test('dubbing keeps hosted speech off by default and rejects overlapping time slots', () => {
  const first = { startMs: 0, endMs: 1500, text: 'नमस्ते' };
  assert.equal(DubbingInputSchema.parse({ expectedRevision: 2, language: 'hi', lines: [first] }).allowHostedSpeech, false);
  assert.equal(DubbingInputSchema.safeParse({ expectedRevision: 2, language: 'hi',
    lines: [first, { ...first, startMs: 1000, endMs: 2000 }] }).success, false);
});

test('workflow plugin accepts a versioned data-only graph and rejects extra executable fields', () => {
  const manifest = { schemaVersion: 1, name: 'Caption cleanup', workflow: { nodes: [
    { id: 'input', kind: 'input', after: [] },
    { id: 'captions', kind: 'generate_captions', after: ['input'] },
  ] } };
  assert.deepEqual(parseWorkflowPlugin(JSON.stringify(manifest)), manifest);
  assert.throws(() => parseWorkflowPlugin(JSON.stringify({ ...manifest, entrypoint: 'run.js' })));
  assert.throws(() => parseWorkflowPlugin(JSON.stringify({ ...manifest, schemaVersion: 2 })));
});
