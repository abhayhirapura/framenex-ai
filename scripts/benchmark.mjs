import { performance } from 'node:perf_hooks';
import os from 'node:os';
import path from 'node:path';
import { promises as fs } from 'node:fs';
import { TICKS_PER_SECOND } from '../packages/shared/dist/index.js';
import { applyOperation, createDefaultTimeline } from '../packages/timeline-engine/dist/index.js';
import { detectMediaCapabilities, renderTimeline } from '../packages/media-engine/dist/index.js';

async function runBenchmarks() {
  const results = {};

  // 1. Timeline Engine Throughput: 300 sequential operations (add + split + color + move)
  let doc = createDefaultTimeline();
  const t0 = performance.now();
  for (let i = 0; i < 100; i++) {
    doc = applyOperation(doc, {
      type: 'ADD_CLIP',
      clip: {
        id: `bench-${i}`,
        trackId: 'track-video-1',
        mediaAssetId: null,
        kind: 'procedural',
        label: `Scene ${i}`,
        timelineStartTicks: i * TICKS_PER_SECOND,
        durationTicks: TICKS_PER_SECOND,
        sourceStartTicks: 0,
        speed: 1,
        reversed: false,
      },
    });
    doc = applyOperation(doc, {
      type: 'UPDATE_CLIP_COLOR',
      clipId: `bench-${i}`,
      colorGrade: { preset: 'cinematic' },
    });
    doc = applyOperation(doc, {
      type: 'MOVE_CLIP',
      clipId: `bench-${i}`,
      timelineStartTicks: i * TICKS_PER_SECOND,
    });
  }
  const t1 = performance.now();
  results.timelineOps300Ms = Math.round((t1 - t0) * 100) / 100;

  // 2. FFmpeg Render Benchmark (5s 720p procedural + captions)
  const caps = await detectMediaCapabilities();
  results.capabilities = {
    arch: process.arch,
    cpus: os.cpus().length,
    videoToolbox: caps.hasVideoToolbox,
    ffmpegAvailable: caps.ffmpegAvailable,
  };

  let renderDoc = createDefaultTimeline({ aspectRatio: '16:9', fps: 30 });
  renderDoc = { ...renderDoc, width: 1280, height: 720 };
  renderDoc = applyOperation(renderDoc, {
    type: 'ADD_CLIP',
    clip: {
      id: 'b-scene',
      trackId: 'track-video-1',
      mediaAssetId: null,
      kind: 'procedural',
      label: 'Bench Scene',
      timelineStartTicks: 0,
      durationTicks: 5 * TICKS_PER_SECOND,
      sourceStartTicks: 0,
      speed: 1,
      reversed: false,
      proceduralBgColor: '#1E1B4B',
    },
  });

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'framenex-bench-'));
  try {
    const outPath = path.join(tmpDir, 'bench-720p.mp4');
    const r0 = performance.now();
    const res = await renderTimeline(renderDoc, new Map(), {
      outputPath: outPath,
      format: 'mp4',
      width: 1280,
      height: 720,
      fps: 30,
      burnCaptions: false,
      workDir: path.join(tmpDir, 'work'),
    });
    const r1 = performance.now();
    const stat = await fs.stat(outPath);
    results.render5s720pMs = Math.round(r1 - r0);
    results.encoderUsed = res.encoderUsed;
    results.outputSizeBytes = stat.size;
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }

  // 3. API Health Latency (if API is running)
  try {
    const a0 = performance.now();
    const resp = await fetch('http://localhost:4000/health');
    if (resp.ok) {
      results.apiHealthLatencyMs = Math.round((performance.now() - a0) * 100) / 100;
    }
  } catch {
    results.apiHealthLatencyMs = null;
  }

  console.log(JSON.stringify(results, null, 2));
}

runBenchmarks().catch((err) => {
  console.error(err);
  process.exit(1);
});
