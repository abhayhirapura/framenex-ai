import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { promises as fs } from 'node:fs';
import { TICKS_PER_SECOND } from '@framenex/shared';
import { applyOperation, createDefaultTimeline } from '@framenex/timeline-engine';
import {
  buildAssSubtitles,
  detectMediaCapabilities,
  generateAmbientMusicBed,
  renderTimeline,
  runDeterministicQA,
} from './index.js';

test('media-engine detects FFmpeg capabilities and renders procedural video + QA', async () => {
  const caps = await detectMediaCapabilities();
  assert.equal(caps.ffmpegAvailable, true, 'ffmpeg must be installed');
  assert.equal(caps.ffprobeAvailable, true, 'ffprobe must be installed');

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'framenex-media-test-'));
  try {
    const musicPath = path.join(tmpDir, 'bed.wav');
    await generateAmbientMusicBed(musicPath, 3, 'cinematic');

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
    const res = await renderTimeline(doc, new Map(), {
      outputPath: outPath,
      format: 'mp4',
      width: 640,
      height: 360,
      fps: 30,
      burnCaptions: true,
      workDir: path.join(tmpDir, 'work'),
    });

    assert.ok(res.durationMs >= 2500 && res.durationMs <= 3500);
    const qa = await runDeterministicQA(outPath, 3000, 640, 360, false);
    assert.equal(qa.passed, true);
    assert.equal(qa.width, 640);
    assert.equal(qa.height, 360);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
