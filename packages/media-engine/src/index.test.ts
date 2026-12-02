import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { promises as fs } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { TimelineClipSchema, TICKS_PER_SECOND } from '@framenex/shared';
import { applyOperation, createDefaultTimeline } from '@framenex/timeline-engine';
import {
  buildAssSubtitles,
  detectMediaCapabilities,
  generateAmbientMusicBed,
  extractWhisperAudio,
  probeMediaFile,
  renderTimeline,
  runDeterministicQA,
  sampleVisualFrames,
  trackVideoPatch,
  renderThumbnailImage,
  inspectMagicBytes,
} from './index.js';

function timedDisplayTimeline() {
  let timeline = createDefaultTimeline();
  timeline = applyOperation(timeline, { type: 'UPDATE_CAPTION_STYLE', captionStyle: { mode: 'word_highlight' } });
  timeline.clips.push(TimelineClipSchema.parse({
    id: 'words', trackId: 'track-captions', kind: 'caption', label: 'One Two',
    timelineStartTicks: 0, durationTicks: 2 * TICKS_PER_SECOND,
    textOverlay: { text: 'One Two', fontSize: 96, fontFamily: 'Arial', highlightColor: '#FF0000', wordTimings: [
      { from: 0, to: 3, startTicks: 0, endTicks: TICKS_PER_SECOND },
      { from: 4, to: 7, startTicks: TICKS_PER_SECOND, endTicks: 2 * TICKS_PER_SECOND },
    ] },
  }));
  return timeline;
}

test('ASS captions use native word timings and preserve text across mode changes', () => {
  const timeline = timedDisplayTimeline();
  const first = buildAssSubtitles(timeline).split('\n').filter((line) => line.startsWith('Dialogue:'));
  assert.equal(first.length, 2);
  assert.match(first[0], /0:00:00\.00,0:00:01\.00/);
  assert.match(first[1], /0:00:01\.00,0:00:02\.00/);
  assert.ok(first[0].includes('{\\c&H000000FF&}One'));
  assert.ok(!first[0].includes('{\\c&H000000FF&}Two'));
  assert.ok(first[1].includes('{\\c&H000000FF&}Two'));
  const karaoke = applyOperation(timeline, { type: 'UPDATE_CAPTION_STYLE', captionStyle: { mode: 'karaoke' } });
  const last = buildAssSubtitles(karaoke).split('\n').filter((line) => line.startsWith('Dialogue:')).at(-1)!;
  assert.ok(last.includes('{\\c&H000000FF&}One') && last.includes('{\\c&H000000FF&}Two'));
  const edited = applyOperation(timeline, { type: 'UPDATE_CLIP_TEXT', clipId: 'words', textOverlay: { text: 'New cue' } });
  assert.match(buildAssSubtitles(edited), /New cue/);
  assert.equal(edited.clips[0].textOverlay?.wordTimings, undefined);
});

test('timed caption export moves the visible highlight between words', async (context) => {
  const caps = await detectMediaCapabilities();
  if (!caps.hasAssFilter) { context.skip('FFmpeg ASS filter unavailable'); return; }
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'framenex-word-caption-'));
  try {
    const timeline = timedDisplayTimeline();
    const out = path.join(dir, 'caption.mp4');
    await renderTimeline(timeline, new Map(), {
      outputPath: out, format: 'mp4', width: 640, height: 360, fps: 30, burnCaptions: true, workDir: dir,
    });
    async function redCenter(seconds: string) {
      const { stdout } = await promisify(execFile)(caps.ffmpegPath, [
        '-v', 'error', '-ss', seconds, '-i', out, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1',
      ], { encoding: 'buffer', maxBuffer: 2_000_000 });
      let total = 0;
      let count = 0;
      for (let i = 0; i < stdout.length; i += 3) {
        if (stdout[i] > 130 && stdout[i + 1] < 85 && stdout[i + 2] < 85) { total += (i / 3) % 640; count++; }
      }
      assert.ok(count > 5, 'render contains visible highlight pixels');
      return total / count;
    }
    assert.ok((await redCenter('1.5')) - (await redCenter('0.5')) > 25);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('media-engine detects FFmpeg capabilities and renders procedural video + QA', async () => {
  const caps = await detectMediaCapabilities();
  assert.equal(caps.ffmpegAvailable, true, 'ffmpeg must be installed');
  assert.equal(caps.ffprobeAvailable, true, 'ffprobe must be installed');

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'framenex-media-test-'));
  try {
    const musicPath = path.join(tmpDir, 'bed.wav');
    await generateAmbientMusicBed(musicPath, 3, 'cinematic');
    const whisperWav = path.join(tmpDir, 'whisper.wav');
    await extractWhisperAudio(musicPath, whisperWav);
    const whisperInput = await probeMediaFile(whisperWav);
    assert.equal(whisperInput.channels, 1);
    assert.equal(whisperInput.sampleRate, 16000);
    assert.equal(whisperInput.audioCodec, 'pcm_s16le');

    let doc = createDefaultTimeline({ aspectRatio: '16:9', fps: 30 });
    doc = { ...doc, width: 640, height: 360 };
    doc = applyOperation(doc, {
      type: 'ADD_CLIP',
      clip: {
        id: 'proc-1',
        trackId: 'track-video-1',
        mediaAssetId: null,
        kind: 'procedural',
        label: 'Scene 1',
        timelineStartTicks: 0,
        durationTicks: 3 * TICKS_PER_SECOND,
        sourceStartTicks: 0,
        speed: 1,
        reversed: false,
        proceduralBgColor: '#1E1B4B',
        transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1, cropTop: 0, cropBottom: 0, cropLeft: 0, cropRight: 0 },
        audio: { volume: 1, muted: false, fadeInTicks: 0, fadeOutTicks: 0, normalizeLoudness: false, denoise: false, pan: 0 },
        colorGrade: { preset: 'none', brightness: 0, contrast: 1, saturation: 1, warmth: 0, vignette: 0 },
        transitionIn: { type: 'fade_black', durationTicks: 10000 },
        transitionOut: { type: 'fade_black', durationTicks: 10000 },
        keyframes: [],
        groupId: null,
      },
    });
    doc = applyOperation(doc, {
      type: 'ADD_CLIP',
      clip: {
        id: 'cap-1',
        trackId: 'track-captions',
        mediaAssetId: null,
        kind: 'caption',
        label: 'Caption 1',
        timelineStartTicks: 15_000,
        durationTicks: 2 * TICKS_PER_SECOND,
        sourceStartTicks: 0,
        speed: 1,
        reversed: false,
        textOverlay: {
          text: 'FrameNex AI Engine Test',
          fontFamily: 'Arial',
          fontSize: 32,
          color: '#FFFFFF',
          backgroundColor: '#000000B0',
          position: 'bottom',
          bold: true,
          highlightColor: '#FACC15',
          animation: 'none',
        },
        transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1, cropTop: 0, cropBottom: 0, cropLeft: 0, cropRight: 0 },
        audio: { volume: 1, muted: false, fadeInTicks: 0, fadeOutTicks: 0, normalizeLoudness: false, denoise: false, pan: 0 },
        colorGrade: { preset: 'none', brightness: 0, contrast: 1, saturation: 1, warmth: 0, vignette: 0 },
        transitionIn: { type: 'none', durationTicks: 0 },
        transitionOut: { type: 'none', durationTicks: 0 },
        keyframes: [],
        groupId: null,
      },
    });

    const ass = buildAssSubtitles(doc);
    assert.match(ass, /FrameNex AI Engine Test/);

    const outPath = path.join(tmpDir, 'out.mp4');
    const renderConfig = {
      outputPath: outPath,
      format: 'mp4' as const,
      width: 640,
      height: 360,
      fps: 30,
      burnCaptions: true,
      workDir: path.join(tmpDir, 'work'),
    };
    if (!caps.hasAssFilter) {
      await assert.rejects(renderTimeline(doc, new Map(), renderConfig), /cannot burn in captions/);
    }
    const res = await renderTimeline(doc, new Map(), { ...renderConfig, burnCaptions: caps.hasAssFilter });

    assert.ok(res.durationMs >= 2500 && res.durationMs <= 3500);
    const qa = await runDeterministicQA(outPath, 3000, 640, 360, false);
    assert.equal(qa.passed, true);
    assert.equal(qa.width, 640);
    assert.equal(qa.height, 360);
    const samples = await sampleVisualFrames(outPath, res.durationMs);
    assert.ok(samples.length >= 2);
    assert.ok(samples.every((sample) => sample.meanLuma > 0 && sample.meanLuma < 255 && sample.timestampMs < res.durationMs));
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('renders overlapping layers with centered scale, rotation and opacity', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'framenex-layer-test-'));
  try {
    const timeline = createDefaultTimeline();
    timeline.clips.push(
      TimelineClipSchema.parse({ id: 'base', trackId: 'track-video-1', kind: 'procedural', label: 'Black',
        timelineStartTicks: 0, durationTicks: 3 * TICKS_PER_SECOND, proceduralBgColor: '#000000' }),
      TimelineClipSchema.parse({ id: 'overlay', trackId: 'track-broll', kind: 'procedural', label: 'White',
        timelineStartTicks: 0, durationTicks: 3 * TICKS_PER_SECOND, proceduralBgColor: '#FFFFFF',
        transform: { scale: 1.5, opacity: 0.5, rotation: 90 },
        transitionIn: { type: 'crossfade', durationTicks: TICKS_PER_SECOND },
      }),
    );
    const output = path.join(dir, 'layers.mp4');
    await renderTimeline(timeline, new Map(), { outputPath: output, format: 'mp4', width: 320, height: 240,
      fps: 30, burnCaptions: false, workDir: dir });
    const [early, settled] = await sampleVisualFrames(output, 3000, 2);
    assert.ok(early.meanLuma > 60 && early.meanLuma < 115, `Crossfade luma: ${early.meanLuma}`);
    assert.ok(settled.meanLuma > 110 && settled.meanLuma < 145, `Settled luma: ${settled.meanLuma}`);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('position keyframes move a visible layer off the output canvas over time', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'framenex-keyframe-test-'));
  try {
    let timeline = { ...createDefaultTimeline(), width: 320, height: 240 };
    timeline.clips.push(TimelineClipSchema.parse({ id: 'card', trackId: 'track-video-1', kind: 'procedural', label: 'White',
      timelineStartTicks: 0, durationTicks: 3 * TICKS_PER_SECOND, proceduralBgColor: '#FFFFFF' }));
    timeline = applyOperation(timeline, { type: 'UPSERT_POSITION_KEYFRAME', clipId: 'card',
      keyframe: { id: 'x-out', property: 'x', value: 480, offsetTicks: 2 * TICKS_PER_SECOND, easing: 'ease_in' } });
    const output = path.join(dir, 'move.mp4');
    await renderTimeline(timeline, new Map(), { outputPath: output, format: 'mp4', width: 320, height: 240,
      fps: 30, burnCaptions: false, workDir: dir });
    const [early, late] = await sampleVisualFrames(output, 3000, 2);
    assert.ok(early.meanLuma > 150, `Early visible frame: ${early.meanLuma}`);
    assert.ok(late.meanLuma < 25, `Late frame off canvas: ${late.meanLuma}`);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('chroma key reveals the lower layer while opacity keyframes animate another layer', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'framenex-chroma-test-'));
  try {
    let timeline = { ...createDefaultTimeline(), width: 320, height: 240 };
    timeline.clips.push(
      TimelineClipSchema.parse({ id: 'white', trackId: 'track-video-1', kind: 'procedural', label: 'White',
        timelineStartTicks: 0, durationTicks: 3 * TICKS_PER_SECOND, proceduralBgColor: '#FFFFFF' }),
      TimelineClipSchema.parse({ id: 'green', trackId: 'track-broll', kind: 'procedural', label: 'Green',
        timelineStartTicks: 0, durationTicks: 3 * TICKS_PER_SECOND, proceduralBgColor: '#00FF00' }),
      TimelineClipSchema.parse({ id: 'black', trackId: 'track-text', kind: 'procedural', label: 'Black',
        timelineStartTicks: 0, durationTicks: 3 * TICKS_PER_SECOND, proceduralBgColor: '#000000', transform: { opacity: 0 } }),
    );
    timeline = applyOperation(timeline, { type: 'SET_CHROMA_KEY', clipId: 'green',
      settings: { color: '#00FF00', similarity: 0.25, blend: 0.05 } });
    timeline = applyOperation(timeline, { type: 'UPSERT_OPACITY_KEYFRAME', clipId: 'black',
      keyframe: { id: 'fade', property: 'opacity', value: 1, offsetTicks: 2 * TICKS_PER_SECOND, easing: 'linear' } });
    const output = path.join(dir, 'chroma.mp4');
    await renderTimeline(timeline, new Map(), { outputPath: output, format: 'mp4', width: 320, height: 240,
      fps: 30, burnCaptions: false, workDir: dir });
    const [early, late] = await sampleVisualFrames(output, 3000, 2);
    assert.ok(early.meanLuma > 145 && early.meanLuma < 180, `Keyed and partially obscured frame: ${early.meanLuma}`);
    assert.ok(late.meanLuma < 15, `Opaque black foreground: ${late.meanLuma}`);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('wipe and slide expose lower layers at the start of their entrance', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'framenex-transition-test-'));
  try {
    for (const type of ['wipe_left', 'slide_up'] as const) {
      const timeline = { ...createDefaultTimeline(), width: 320, height: 240 };
      timeline.clips.push(
        TimelineClipSchema.parse({ id: 'base', trackId: 'track-video-1', kind: 'procedural', label: 'Black',
          timelineStartTicks: 0, durationTicks: 90000, proceduralBgColor: '#000000' }),
        TimelineClipSchema.parse({ id: 'top', trackId: 'track-broll', kind: 'procedural', label: 'White',
          timelineStartTicks: 0, durationTicks: 90000, proceduralBgColor: '#FFFFFF',
          transitionIn: { type, durationTicks: 45000 } }),
      );
      const output = path.join(dir, type + '.mp4');
      await renderTimeline(timeline, new Map(), { outputPath: output, format: 'mp4', width: 320, height: 240,
        fps: 30, burnCaptions: false, workDir: dir });
      const [early, settled] = await sampleVisualFrames(output, 3000, 2);
      assert.ok(early.meanLuma > 105 && early.meanLuma < 150, type + ' early luma ' + early.meanLuma);
      assert.ok(settled.meanLuma > 235, type + ' settled luma ' + settled.meanLuma);
    }
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('region tracker follows translated foreground in a decoded FFmpeg video', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'framenex-motion-video-'));
  try {
    const timeline = { ...createDefaultTimeline(), width: 320, height: 240 };
    timeline.clips.push(
      TimelineClipSchema.parse({ id: 'base', trackId: 'track-video-1', kind: 'procedural', label: 'Black',
        timelineStartTicks: 0, durationTicks: 60000, proceduralBgColor: '#000000' }),
      TimelineClipSchema.parse({ id: 'target', trackId: 'track-broll', kind: 'procedural', label: 'White',
        timelineStartTicks: 0, durationTicks: 60000, proceduralBgColor: '#FFFFFF', transform: { scale: 0.08 },
        keyframes: [{ id: 'move', offsetTicks: 60000, property: 'x', value: 80, easing: 'linear' }] }),
    );
    const output = path.join(dir, 'motion.mp4');
    await renderTimeline(timeline, new Map(), { outputPath: output, format: 'mp4', width: 320, height: 240,
      fps: 30, burnCaptions: false, workDir: dir });
    const points = await trackVideoPatch(output, { startMs: 0, durationMs: 2000, x: 0.5, y: 0.5 });
    assert.ok(points.length >= 6, JSON.stringify(points));
    assert.ok(points.at(-1)!.x - points[0].x > 0.14);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('quarter-speed audio remains present late in export and hard-right pan silences the left channel', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'framenex-audio-ramp-'));
  try {
    const source = path.join(dir, 'src.wav');
    await generateAmbientMusicBed(source, 2, 'cinematic');
    let timeline = createDefaultTimeline();
    timeline.clips.push(TimelineClipSchema.parse({ id: 'audio', mediaAssetId: 'asset', label: 'Audio',
      trackId: 'track-audio-1', kind: 'audio', timelineStartTicks: 0, durationTicks: 240000, speed: 0.25,
      sourceDurationTicks: 60000, audio: { pan: 1, volume: 0 } }));
    timeline = applyOperation(timeline, { type: 'UPSERT_VOLUME_KEYFRAME', clipId: 'audio',
      keyframe: { id: 'hold', property: 'volume', offsetTicks: 60000, value: 0, easing: 'linear' } });
    timeline = applyOperation(timeline, { type: 'UPSERT_VOLUME_KEYFRAME', clipId: 'audio',
      keyframe: { id: 'audible', property: 'volume', offsetTicks: 120000, value: 1, easing: 'ease_in' } });
    const output = path.join(dir, 'pan.wav');
    await renderTimeline(timeline, new Map([['asset', { path: source, hasAudio: true, hasVideo: false }]]), {
      outputPath: output, format: 'wav', width: 320, height: 240, fps: 30, burnCaptions: false, workDir: dir,
    });
    const buffer = await fs.readFile(output);
    let cursor = 12, sampleRate = 0, channels = 0, data = 0;
    while (cursor + 8 < buffer.length) {
      const chunk = buffer.toString('ascii', cursor, cursor + 4);
      const size = buffer.readUInt32LE(cursor + 4);
      if (chunk === 'fmt ') {
        channels = buffer.readUInt16LE(cursor + 10);
        sampleRate = buffer.readUInt32LE(cursor + 12);
      }
      if (chunk === 'data') { data = cursor + 8; break; }
      cursor += 8 + size + (size % 2);
    }
    assert.equal(channels, 2);
    assert.ok(data && sampleRate > 0);
    let early = 0;
    for (let frame = sampleRate; frame < Math.round(sampleRate * 1.2); frame++) {
      early += Math.abs(buffer.readInt16LE(data + frame * 4 + 2));
    }
    assert.equal(early, 0, 'volume automation should start muted');
    let left = 0, right = 0;
    for (let frame = Math.round(sampleRate * 5.3); frame < Math.round(sampleRate * 5.7); frame++) {
      left += Math.abs(buffer.readInt16LE(data + frame * 4));
      right += Math.abs(buffer.readInt16LE(data + frame * 4 + 2));
    }
    assert.ok(right > 10000, 'slowed audio should still be audible after five seconds');
    assert.ok(left < right / 500, 'right pan should mute the left channel');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('creates real 1280 by 720 PNG and JPEG thumbnails from a selected frame', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'framenex-thumbnail-test-'));
  try {
    const timeline = { ...createDefaultTimeline(), width: 320, height: 240 };
    timeline.clips.push(TimelineClipSchema.parse({ id: 'card', kind: 'procedural', trackId: 'track-video-1',
      label: 'Source frame', timelineStartTicks: 0, durationTicks: 60000, proceduralBgColor: '#16243D' }));
    const video = path.join(dir, 'source.mp4');
    await renderTimeline(timeline, new Map(), { outputPath: video, format: 'mp4', width: 320, height: 240,
      fps: 30, burnCaptions: false, workDir: dir });
    const hasAss = (await detectMediaCapabilities()).hasAssFilter;
    for (const format of ['png', 'jpeg'] as const) {
      const file = path.join(dir, 'poster.' + format);
      await renderThumbnailImage(video, { timestampMs: 750, title: hasAss ? 'Title, {safe}' : '',
        color: '#FFDD22', template: 'center', format, outputPath: file, workDir: dir });
      assert.equal((await inspectMagicBytes(file)).detectedFamily, format);
      const probe = await probeMediaFile(file);
      assert.equal(probe.width, 1280);
      assert.equal(probe.height, 720);
    }
    if (hasAss) assert.match(await fs.readFile(path.join(dir, 'thumbnail.ass'), 'utf8'), /Title, safe/);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('rotation keyframes change the visible footprint in a real rendered clip', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'framenex-rotation-test-'));
  try {
    let timeline = { ...createDefaultTimeline(), width: 320, height: 240 };
    timeline.clips.push(TimelineClipSchema.parse({ id: 'white', kind: 'procedural', trackId: 'track-video-1', label: 'White',
      timelineStartTicks: 0, durationTicks: 90000, proceduralBgColor: '#FFFFFF' }));
    for (const [offsetTicks, value] of [[30000, 0], [60000, 90]]) {
      timeline = applyOperation(timeline, { type: 'UPSERT_ROTATION_KEYFRAME', clipId: 'white',
        keyframe: { id: String(offsetTicks), property: 'rotation', easing: 'linear', offsetTicks, value } });
    }
    const output = path.join(dir, 'rotated.mp4');
    await renderTimeline(timeline, new Map(), { outputPath: output, format: 'mp4', width: 320, height: 240,
      fps: 30, burnCaptions: false, workDir: dir });
    const [early, late] = await sampleVisualFrames(output, 3000, 2);
    assert.ok(early.meanLuma > 240, JSON.stringify(early));
    assert.ok(late.meanLuma > 175 && late.meanLuma < 212, JSON.stringify(late));
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('scale keyframes change the visible footprint in a real rendered clip', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'framenex-scale-test-'));
  try {
    let timeline = { ...createDefaultTimeline(), width: 320, height: 240 };
    timeline.clips.push(TimelineClipSchema.parse({ id: 'white', kind: 'procedural', trackId: 'track-video-1', label: 'White',
      timelineStartTicks: 0, durationTicks: 90000, proceduralBgColor: '#FFFFFF' }));
    for (const [offsetTicks, value] of [[30000, 1], [60000, 0.5]]) {
      timeline = applyOperation(timeline, { type: 'UPSERT_SCALE_KEYFRAME', clipId: 'white',
        keyframe: { id: String(offsetTicks), property: 'scale', easing: 'linear', offsetTicks, value } });
    }
    const output = path.join(dir, 'rotated.mp4');
    await renderTimeline(timeline, new Map(), { outputPath: output, format: 'mp4', width: 320, height: 240,
      fps: 30, burnCaptions: false, workDir: dir });
    const [early, late] = await sampleVisualFrames(output, 3000, 2);
    assert.ok(early.meanLuma > 240, JSON.stringify(early));
    assert.ok(late.meanLuma > 45 && late.meanLuma < 85, JSON.stringify(late));
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('independent green correction changes a real exported neutral frame', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'framenex-color-test-'));
  try {
    const timeline = { ...createDefaultTimeline(), width: 320, height: 240 };
    timeline.clips.push(TimelineClipSchema.parse({ id: 'neutral', kind: 'procedural', trackId: 'track-video-1',
      label: 'Neutral', timelineStartTicks: 0, durationTicks: 30000, proceduralBgColor: '#808080' }));
    const corrected = applyOperation(timeline, { type: 'UPDATE_CLIP_COLOR', clipId: 'neutral', colorGrade: { greenGain: 0.5 } });
    const sample = async (doc: typeof timeline, name: string) => {
      const outputPath = path.join(dir, name + '.mp4');
      await renderTimeline(doc, new Map(), { outputPath, format: 'mp4', width: 320, height: 240,
        fps: 30, burnCaptions: false, workDir: dir });
      return (await sampleVisualFrames(outputPath, 1000, 1))[0].meanLuma;
    };
    assert.ok(await sample(corrected, 'corrected') < await sample(timeline, 'original') - 20);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('feathered ellipse masks expose the lower layer in a real export', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'framenex-ellipse-mask-'));
  try {
    let timeline = { ...createDefaultTimeline(), width: 320, height: 240 };
    timeline.clips.push(TimelineClipSchema.parse({ id: 'white', kind: 'procedural', trackId: 'track-broll',
      label: 'White', timelineStartTicks: 0, durationTicks: 30000, proceduralBgColor: '#FFFFFF' }));
    timeline = applyOperation(timeline, { type: 'SET_ELLIPSE_MASK', clipId: 'white',
      settings: { x: 0.5, y: 0.5, radiusX: 0.35, radiusY: 0.35, feather: 0.25 } });
    const output = path.join(dir, 'mask.mp4');
    await renderTimeline(timeline, new Map(), { outputPath: output, format: 'mp4', width: 320, height: 240,
      fps: 30, burnCaptions: false, workDir: dir });
    const [frame] = await sampleVisualFrames(output, 1000, 1);
    assert.ok(frame.meanLuma > 45 && frame.meanLuma < 95, JSON.stringify(frame));
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('dialogue sidechain attenuates music and lets it recover in a real WAV export', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'framenex-duck-'));
  try {
    const source = path.join(dir, 'source.wav');
    await generateAmbientMusicBed(source, 6, 'cinematic');
    const timeline = { ...createDefaultTimeline(), duckMusic: true };
    timeline.clips.push(
      TimelineClipSchema.parse({ id: 'music', mediaAssetId: 'source', label: 'Music', trackId: 'track-music',
        kind: 'audio', timelineStartTicks: 0, durationTicks: 180000, audio: { pan: -1 } }),
      TimelineClipSchema.parse({ id: 'voice', mediaAssetId: 'source', label: 'Dialogue', trackId: 'track-audio-1',
        kind: 'audio', timelineStartTicks: 60000, sourceStartTicks: 60000, durationTicks: 60000, audio: { pan: 1, volume: 2 } }),
    );
    const file = path.join(dir, 'duck.wav');
    await renderTimeline(timeline, new Map([['source', { path: source, hasAudio: true, hasVideo: false }]]), {
      outputPath: file, format: 'wav', width: 320, height: 240, fps: 30, burnCaptions: false, workDir: dir,
    });
    const buffer = await fs.readFile(file);
    let cursor = 12, rate = 0;
    while (buffer.toString('ascii', cursor, cursor + 4) !== 'data' && cursor < buffer.length - 8) {
      if (buffer.toString('ascii', cursor, cursor + 4) === 'fmt ') rate = buffer.readUInt32LE(cursor + 12);
      const size = buffer.readUInt32LE(cursor + 4);
      cursor += 8 + size + size % 2;
    }
    assert.ok(rate && cursor < buffer.length - 8);
    const level = (start: number) => {
      let sum = 0;
      for (let i = Math.round(start * rate); i < Math.round((start + 0.2) * rate); i++) {
        sum += Math.abs(buffer.readInt16LE(cursor + 8 + i * 4));
      }
      return sum;
    };
    assert.ok(level(3) < level(1.5) * 0.85, `music must attenuate while sidechain audio is present (${level(3)} versus ${level(1.5)})`);
    assert.ok(level(3) < level(4.6) * 0.85, 'music must recover after dialogue ends');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
