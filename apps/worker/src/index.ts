import crypto from 'node:crypto';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Job, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import {
  ExportRequest,
  PromptToVideoInput,
  getDimensionsForExport,
  msToTicks,
} from '@framenex/shared';
import {
  applyOperation,
  exportCaptionsToSRT,
  exportCaptionsToVTT,
  getTimelineDurationTicks,
} from '@framenex/timeline-engine';
import {
  detectScenes,
  detectSilences,
  generateAmbientMusicBed,
  generateProxyVideo,
  generateThumbnail,
  generateWaveformPeaks,
  probeMediaFile,
  renderTimeline,
  runDeterministicQA,
} from '@framenex/media-engine';
import {
  generatePromptToVideoPlan,
  synthesizeSpeech,
  transcribeMediaFile,
} from '@framenex/ai-engine';
import {
  MediaAssetModel,
  NotificationModel,
  ProcessingJobModel,
  ProjectModel,
  RenderOutputModel,
  TimelineVersionModel,
  TranscriptModel,
  connectDatabase,
} from '@framenex/api/db';
import { env } from '@framenex/api/env';
import { storage } from '@framenex/api/storage';
import { editInputSchema, runProjectEdit } from '@framenex/api/ai-edit';

const EVENTS_CHANNEL = 'framenex:events';
const CANCEL_CHANNEL = 'framenex:cancel';

const concurrency = Math.max(1, Number(process.env.WORKER_CONCURRENCY || 2));
const redisConn = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });
const pubRedis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });
const cancelSub = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });

const activeControllers = new Map<string, AbortController>();

async function emitUserEvent(userId: string, type: string, payload: unknown) {
  await pubRedis.publish(EVENTS_CHANNEL, JSON.stringify({ userId, type, payload }));
}

async function updateJobState(
  processingJobId: string,
  userId: string,
  patch: {
    status?: 'queued' | 'active' | 'completed' | 'failed' | 'cancelled';
    progress?: number;
    stage?: string;
    errorMessage?: string | null;
    result?: unknown;
    startedAt?: Date;
    finishedAt?: Date;
  }
) {
  const doc = await ProcessingJobModel.findByIdAndUpdate(
    processingJobId,
    { $set: patch },
    { new: true }
  ).lean();
  if (doc) {
    await emitUserEvent(userId, 'job:progress', doc);
  }
  return doc;
}

async function isJobCancelled(processingJobId: string): Promise<boolean> {
  const doc = await ProcessingJobModel.findById(processingJobId).select('status').lean() as { status?: string } | null;
  return doc?.status === 'cancelled';
}

async function startWorkers() {
  await storage.ensureInitialized();
  await connectDatabase(env.MONGODB_URI);

  await cancelSub.subscribe(CANCEL_CHANNEL);
  cancelSub.on('message', (_ch: string, msg: string) => {
    try {
      const { jobId } = JSON.parse(msg) as { jobId?: string };
      if (jobId && activeControllers.has(jobId)) {
        activeControllers.get(jobId)!.abort();
      }
    } catch {
      // ignore
    }
  });

  // 1. Media Ingest Worker
  const ingestWorker = new Worker(
    'media-ingest',
    async (job: Job<{ processingJobId: string; mediaAssetId: string; userId: string }>) => {
      const { processingJobId, mediaAssetId, userId } = job.data;
      await updateJobState(processingJobId, userId, {
        status: 'active',
        progress: 10,
        stage: 'Generating thumbnail & waveform',
        startedAt: new Date(),
      });

      const asset = await MediaAssetModel.findOne({ _id: mediaAssetId, ownerId: userId });
      if (!asset) throw new Error('MediaAsset not found');
      const inputPath = storage.resolveSafePath(asset.storageKey);

      if (asset.kind === 'video' || asset.kind === 'image') {
        const thumbKey = `thumbnails/${userId}/${asset._id}.jpg`;
        const thumbPath = storage.resolveSafePath(thumbKey);
        const ts = asset.metadata?.durationMs ? Math.min(1, asset.metadata.durationMs / 2000) : 0;
        await generateThumbnail(inputPath, thumbPath, ts).catch(() => undefined);
        if (await storage.exists(thumbKey)) {
          asset.thumbnailStorageKey = thumbKey;
        }
      }

      if (asset.metadata?.hasAudio || asset.kind === 'audio') {
        await updateJobState(processingJobId, userId, { progress: 40, stage: 'Extracting audio waveform' });
        asset.waveformPeaks = await generateWaveformPeaks(inputPath, 100);
      }

      if (asset.kind === 'video' && (asset.metadata?.durationMs || 0) > 4000) {
        await updateJobState(processingJobId, userId, { progress: 55, stage: 'Generating 540p editing proxy' });
        const proxyKey = `proxies/${userId}/${asset._id}.mp4`;
        const proxyPath = storage.resolveSafePath(proxyKey);
        await generateProxyVideo(inputPath, proxyPath, asset.metadata?.durationMs || 5000, (pct) => {
          void updateJobState(processingJobId, userId, {
            progress: Math.min(95, 55 + Math.round(pct * 0.4)),
            stage: `Generating editing proxy (${pct}%)`,
          });
        }).catch(() => undefined);
        if (await storage.exists(proxyKey)) {
          asset.proxyStorageKey = proxyKey;
        }
      }

      asset.status = 'ready';
      await asset.save();
      await emitUserEvent(userId, 'media:updated', asset.toObject());
      await updateJobState(processingJobId, userId, {
        status: 'completed',
        progress: 100,
        stage: 'Media ready',
        finishedAt: new Date(),
      });
    },
    { connection: redisConn, concurrency }
  );

  // 2. Media Analysis Worker (Silence + Scenes + Transcription)
  const analyzeWorker = new Worker(
    'media-analyze',
    async (job: Job<{ processingJobId: string; mediaAssetId: string; projectId?: string; userId: string }>) => {
      const { processingJobId, mediaAssetId, userId } = job.data;
      await updateJobState(processingJobId, userId, {
        status: 'active',
        progress: 15,
        stage: 'Detecting silences & pauses',
        startedAt: new Date(),
      });

      const asset = await MediaAssetModel.findOne({ _id: mediaAssetId, ownerId: userId });
      if (!asset) throw new Error('MediaAsset not found');
      const inputPath = storage.resolveSafePath(asset.storageKey);

      const silences = asset.metadata?.hasAudio ? await detectSilences(inputPath, -32, 0.55) : [];
      await updateJobState(processingJobId, userId, { progress: 45, stage: 'Detecting scene cuts' });
      const scenes = asset.kind === 'video' ? await detectScenes(inputPath, 0.35) : [];

      await updateJobState(processingJobId, userId, { progress: 70, stage: 'Running speech-to-text transcription' });
      const transcriptRes = await transcribeMediaFile(inputPath, asset.metadata?.durationMs || 5000, 'auto');

      await TranscriptModel.findOneAndUpdate(
        { mediaAssetId: asset._id },
        {
          $set: {
            ownerId: asset.ownerId,
            language: transcriptRes.language,
            provider: transcriptRes.provider,
            segments: transcriptRes.segments,
          },
        },
        { upsert: true, new: true }
      );

      asset.analysis = { status: 'ready', silences, scenes };
      await asset.save();
      await emitUserEvent(userId, 'media:updated', asset.toObject());
      await updateJobState(processingJobId, userId, {
        status: 'completed',
        progress: 100,
        stage: `Analyzed ${silences.length} silence(s), ${scenes.length} scene cut(s), ${transcriptRes.segments.length} transcript segment(s)`,
        finishedAt: new Date(),
      });
    },
    { connection: redisConn, concurrency }
  );

  // 3. AI Prompt-to-Video Worker
  const aiWorker = new Worker(
    'ai-tasks',
    async (job: Job<{ processingJobId: string; projectId: string; userId: string; input: PromptToVideoInput }>) => {
      const { processingJobId, projectId, userId, input } = job.data;
      if (job.name === 'project-edit') {
        const record = await ProcessingJobModel.findOneAndUpdate(
          { _id: processingJobId, projectId, ownerId: userId, type: 'ai-edit', status: 'queued' },
          { $set: { status: 'active', startedAt: new Date() } },
          { new: true },
        );
        if (!record) return;
        const controller = new AbortController();
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(60_000)]);
        activeControllers.set(processingJobId, controller);
        const checkCancellation = async () => {
          if (await isJobCancelled(processingJobId)) controller.abort();
          signal.throwIfAborted();
        };
        const updateActive = async (progress: number, stage: string) => {
          await checkCancellation();
          const updated = await ProcessingJobModel.findOneAndUpdate(
            { _id: processingJobId, ownerId: userId, status: 'active' },
            { $set: { progress, stage } }, { new: true },
          ).lean();
          if (!updated) throw new Error('AI edit is no longer active');
          await emitUserEvent(userId, 'job:progress', updated);
        };
        try {
          const project = await ProjectModel.findOne({ _id: projectId, ownerId: userId });
          if (!project) throw new Error('Project not found');
          const result = await runProjectEdit(project, userId, editInputSchema.parse(input), {
            signal, cachedOnly: true, onProgress: updateActive,
            beforeCommit: () => updateActive(95, 'Saving AI edit'),
          });
          const completed = await ProcessingJobModel.findOneAndUpdate(
            { _id: processingJobId, ownerId: userId, status: 'active' },
            { $set: {
              status: 'completed', progress: 100, stage: 'AI edit completed', finishedAt: new Date(),
              result: {
                conversationId: String(result.conversation._id), providerUsed: result.providerUsed,
                fallbackReason: result.fallbackReason, applied: result.applied, plan: result.plan,
                appliedNotes: result.appliedNotes,
              },
            } }, { new: true },
          ).lean();
          if (completed) {
            await emitUserEvent(userId, 'job:progress', completed);
            if (result.applied) await emitUserEvent(userId, 'project:updated', result.project);
          }
        } finally {
          activeControllers.delete(processingJobId);
        }
        return;
      }
      await updateJobState(processingJobId, userId, {
        status: 'active',
        progress: 10,
        stage: 'Generating script & storyboard',
        startedAt: new Date(),
      });

      const project = await ProjectModel.findOne({ _id: projectId, ownerId: userId });
      if (!project) throw new Error('Project not found');

      const plan = await generatePromptToVideoPlan(input);
      let timeline = structuredClone(project.timeline);
      let cursorTicks = 0;

      for (let i = 0; i < plan.scenes.length; i++) {
        if (await isJobCancelled(processingJobId)) {
          throw new Error('Cancelled by user');
        }
        const scene = plan.scenes[i];
        await updateJobState(processingJobId, userId, {
          progress: 20 + Math.round(((i + 1) / plan.scenes.length) * 55),
          stage: `Generating scene ${i + 1}/${plan.scenes.length}: ${scene.title}`,
        });

        let sceneDurationMs = scene.durationSeconds * 1000;

        // Synthesize voiceover audio if requested
        if (input.includeVoiceover) {
          const voiceKey = `generated/${userId}/vo-${project._id}-${i + 1}-${crypto.randomUUID()}.wav`;
          const voicePath = storage.resolveSafePath(voiceKey);
          const tts = await synthesizeSpeech(scene.narration, voicePath, input.language);
          if (tts.filePath && tts.durationMs > 0) {
            sceneDurationMs = Math.max(sceneDurationMs, tts.durationMs + 400);
            const actualKey = path.relative(env.LOCAL_STORAGE_PATH, tts.filePath);
            const stat = await fs.stat(tts.filePath);
            const voAsset = await MediaAssetModel.create({
              workspaceId: project.workspaceId,
              ownerId: userId,
              projectId: project._id,
              originalFilename: `narration-scene-${i + 1}${path.extname(tts.filePath)}`,
              storageKey: actualKey,
              kind: 'audio',
              mimeType: tts.filePath.endsWith('.mp3') ? 'audio/mpeg' : 'audio/wav',
              sizeBytes: stat.size,
              sha256: crypto.createHash('sha256').update(actualKey).digest('hex'),
              license: { source: 'generated', attribution: `TTS (${tts.provider})`, commercialUseAllowed: true },
              metadata: { durationMs: tts.durationMs, hasVideo: false, hasAudio: true },
              status: 'ready',
            });

            timeline = applyOperation(timeline, {
              type: 'ADD_CLIP',
              clip: {
                id: `vo-${i + 1}`,
                trackId: 'track-audio-1',
                mediaAssetId: String(voAsset._id),
                kind: 'audio',
                label: `Narration: ${scene.title}`,
                timelineStartTicks: cursorTicks,
                durationTicks: msToTicks(tts.durationMs),
                sourceStartTicks: 0,
                sourceDurationTicks: msToTicks(tts.durationMs),
                speed: 1,
                reversed: false,
                transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1, cropTop: 0, cropBottom: 0, cropLeft: 0, cropRight: 0 },
                audio: { volume: 1, muted: false, fadeInTicks: 0, fadeOutTicks: 0, normalizeLoudness: true, denoise: false, pan: 0 },
                colorGrade: { preset: 'none', brightness: 0, contrast: 1, saturation: 1, warmth: 0, vignette: 0 },
                transitionIn: { type: 'none', durationTicks: 0 },
                transitionOut: { type: 'none', durationTicks: 0 },
                keyframes: [],
                groupId: null,
              },
            });
          }
        }

        const durTicks = msToTicks(sceneDurationMs);

        // Add visual procedural scene clip
        timeline = applyOperation(timeline, {
          type: 'ADD_CLIP',
          clip: {
            id: `scene-${i + 1}`,
            trackId: 'track-video-1',
            mediaAssetId: null,
            kind: 'procedural',
            label: scene.title,
            timelineStartTicks: cursorTicks,
            durationTicks: durTicks,
            sourceStartTicks: 0,
            speed: 1,
            reversed: false,
            proceduralBgColor: scene.bgColor,
            transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1, cropTop: 0, cropBottom: 0, cropLeft: 0, cropRight: 0 },
            audio: { volume: 1, muted: false, fadeInTicks: 0, fadeOutTicks: 0, normalizeLoudness: false, denoise: false, pan: 0 },
            colorGrade: { preset: 'none', brightness: 0, contrast: 1, saturation: 1, warmth: 0, vignette: 0 },
            transitionIn: { type: 'fade_black', durationTicks: 9000 },
            transitionOut: { type: 'fade_black', durationTicks: 9000 },
            keyframes: [],
            groupId: null,
          },
        });

        // Add scene title overlay
        timeline = applyOperation(timeline, {
          type: 'ADD_CLIP',
          clip: {
            id: `title-${i + 1}`,
            trackId: 'track-text',
            mediaAssetId: null,
            kind: 'text',
            label: scene.title,
            timelineStartTicks: cursorTicks + 6000,
            durationTicks: Math.min(durTicks - 6000, msToTicks(2200)),
            sourceStartTicks: 0,
            speed: 1,
            reversed: false,
            textOverlay: {
              text: scene.title.toUpperCase(),
              fontFamily: 'Inter',
              fontSize: 54,
              color: '#FFFFFF',
              backgroundColor: 'rgba(0,0,0,0.5)',
              position: 'center',
              bold: true,
              highlightColor: '#FACC15',
              animation: 'fade',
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

        // Add scene caption
        timeline = applyOperation(timeline, {
          type: 'ADD_CLIP',
          clip: {
            id: `cap-ptv-${i + 1}`,
            trackId: 'track-captions',
            mediaAssetId: null,
            kind: 'caption',
            label: scene.caption.slice(0, 24),
            timelineStartTicks: cursorTicks,
            durationTicks: durTicks,
            sourceStartTicks: 0,
            speed: 1,
            reversed: false,
            textOverlay: {
              text: scene.caption,
              fontFamily: timeline.captionStyle.fontFamily,
              fontSize: timeline.captionStyle.fontSize,
              color: input.captionStyle?.color || '#FFFFFF',
              backgroundColor: timeline.captionStyle.backgroundColor,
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

        cursorTicks += durTicks;
      }

      // Add ambient music bed if requested
      if (input.includeMusic) {
        await updateJobState(processingJobId, userId, { progress: 84, stage: 'Synthesizing ambient music bed' });
        const totalSec = Math.max(5, Math.ceil(getTimelineDurationTicks(timeline) / 30000));
        const bgmKey = `generated/${userId}/bgm-${project._id}-${crypto.randomUUID()}.wav`;
        const bgmPath = storage.resolveSafePath(bgmKey);
        const mood = input.style === 'motivational' ? 'motivational' : input.style === 'corporate' ? 'corporate' : 'cinematic';
        await generateAmbientMusicBed(bgmPath, totalSec, mood);
        const bgmMeta = await probeMediaFile(bgmPath);
        const bgmStat = await fs.stat(bgmPath);
        const bgmAsset = await MediaAssetModel.create({
          workspaceId: project.workspaceId,
          ownerId: userId,
          projectId: project._id,
          originalFilename: `framenex-${mood}-bed.wav`,
          storageKey: bgmKey,
          kind: 'audio',
          mimeType: 'audio/wav',
          sizeBytes: bgmStat.size,
          sha256: crypto.createHash('sha256').update(bgmKey).digest('hex'),
          license: { source: 'procedural', attribution: 'Synthesized by FrameNex Audio Engine', commercialUseAllowed: true },
          metadata: { durationMs: bgmMeta.durationMs, hasVideo: false, hasAudio: true },
          status: 'ready',
        });

        timeline = applyOperation(timeline, {
          type: 'ADD_CLIP',
          clip: {
            id: 'bgm-ptv-1',
            trackId: 'track-music',
            mediaAssetId: String(bgmAsset._id),
            kind: 'audio',
            label: `${mood} Background Music`,
            timelineStartTicks: 0,
            durationTicks: Math.min(getTimelineDurationTicks(timeline), msToTicks(bgmMeta.durationMs)),
            sourceStartTicks: 0,
            sourceDurationTicks: msToTicks(bgmMeta.durationMs),
            speed: 1,
            reversed: false,
            transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1, cropTop: 0, cropBottom: 0, cropLeft: 0, cropRight: 0 },
            audio: { volume: input.musicVolume ?? 0.18, muted: false, fadeInTicks: 15000, fadeOutTicks: 20000, normalizeLoudness: false, denoise: false, pan: 0 },
            colorGrade: { preset: 'none', brightness: 0, contrast: 1, saturation: 1, warmth: 0, vignette: 0 },
            transitionIn: { type: 'none', durationTicks: 0 },
            transitionOut: { type: 'none', durationTicks: 0 },
            keyframes: [],
            groupId: null,
          },
        });
      }

      project.title = plan.title;
      project.description = `${plan.compositionNotice} Script: ${plan.script.slice(0, 260)}`;
      project.timeline = timeline;
      project.activeVersionNumber = (project.activeVersionNumber || 1) + 1;
      project.markModified('timeline');
      await project.save();

      await TimelineVersionModel.create({
        projectId: project._id,
        ownerId: userId,
        versionNumber: project.activeVersionNumber,
        label: 'Prompt-to-Video Assembly',
        source: 'ai',
        operationSummary: `${plan.scenes.length} scenes assembled with narration & captions`,
        timelineSnapshot: timeline,
      });

      await NotificationModel.create({
        userId,
        title: 'Prompt-to-Video Timeline Ready',
        message: `"${project.title}" has been assembled and is ready to preview or export.`,
        projectId: project._id,
      });

      await emitUserEvent(userId, 'project:updated', project.toObject());
      await updateJobState(processingJobId, userId, {
        status: 'completed',
        progress: 100,
        stage: 'Prompt-to-Video timeline assembled',
        result: { projectId: String(project._id), scenes: plan.scenes.length },
        finishedAt: new Date(),
      });
    },
    { connection: redisConn, concurrency }
  );

  // 4. Render & Export Worker
  const renderWorker = new Worker(
    'render-export',
    async (job: Job<{ processingJobId: string; projectId: string; userId: string; options: ExportRequest }>) => {
      const { processingJobId, projectId, userId, options } = job.data;
      const controller = new AbortController();
      activeControllers.set(processingJobId, controller);
      const workDir = await fs.mkdtemp(path.join(os.tmpdir(), `framenex-render-${processingJobId}-`));

      try {
        if (await isJobCancelled(processingJobId)) {
          throw new Error('Render job cancelled before start');
        }
        await updateJobState(processingJobId, userId, {
          status: 'active',
          progress: 2,
          stage: 'Preparing project & media assets',
          startedAt: new Date(),
        });

        const project = await ProjectModel.findOne({ _id: projectId, ownerId: userId });
        if (!project) throw new Error('Project not found');
        const timeline = project.timeline;

        const aspectRatio = options.aspectRatio || timeline.aspectRatio || '16:9';
        const { width, height } = getDimensionsForExport(aspectRatio, options.resolution || '1080p');

        const exportKey = `exports/${userId}/${project._id}-${Date.now()}.${options.format}`;
        const outputPath = storage.resolveSafePath(exportKey);
        await fs.mkdir(path.dirname(outputPath), { recursive: true });

        if (options.format === 'srt' || options.format === 'vtt' || options.format === 'json') {
          const textData =
            options.format === 'srt'
              ? exportCaptionsToSRT(timeline)
              : options.format === 'vtt'
                ? exportCaptionsToVTT(timeline)
                : JSON.stringify(timeline, null, 2);
          await fs.writeFile(outputPath, textData, 'utf8');
          const stat = await fs.stat(outputPath);
          const outputDoc = await RenderOutputModel.create({
            projectId: project._id,
            ownerId: userId,
            jobId: processingJobId,
            format: options.format,
            preset: options.preset,
            resolution: options.resolution,
            aspectRatio,
            storageKey: exportKey,
            sizeBytes: stat.size,
            durationMs: Math.round((getTimelineDurationTicks(timeline) / 30000) * 1000),
            encoderUsed: 'text',
            qaReport: { passed: true, checks: [{ name: 'Format Export', passed: true, severity: 'info', message: `Exported ${options.format.toUpperCase()}` }] },
          });
          await emitUserEvent(userId, 'export:completed', outputDoc.toObject());
          await updateJobState(processingJobId, userId, {
            status: 'completed',
            progress: 100,
            stage: 'Export complete',
            result: { exportId: String(outputDoc._id) },
            finishedAt: new Date(),
          });
          return;
        }

        // Resolve all referenced media assets
        const mediaIds = Array.from(
          new Set((timeline.clips || []).map((c: any) => c.mediaAssetId).filter(Boolean))
        );
        const assets = await MediaAssetModel.find({ _id: { $in: mediaIds }, ownerId: userId });
        const assetFileMap = new Map<string, { path: string; hasAudio: boolean; hasVideo: boolean }>();
        for (const asset of assets) {
          const fullPath = storage.resolveSafePath(asset.storageKey);
          assetFileMap.set(String(asset._id), {
            path: fullPath,
            hasAudio: Boolean(asset.metadata?.hasAudio || asset.kind === 'audio'),
            hasVideo: Boolean(asset.metadata?.hasVideo || asset.kind === 'video' || asset.kind === 'image'),
          });
        }

        const renderRes = await renderTimeline(
          timeline,
          assetFileMap,
          {
            outputPath,
            format: options.format,
            width,
            height,
            fps: options.fps || timeline.fps || 30,
            burnCaptions: options.burnCaptions !== false,
            workDir,
            signal: controller.signal,
          },
          (pct, stage) => {
            void updateJobState(processingJobId, userId, { progress: pct, stage });
          }
        );

        await updateJobState(processingJobId, userId, { progress: 96, stage: 'Running deterministic QA audit' });
        const expectedMs = Math.round((getTimelineDurationTicks(timeline) / 30000) * 1000);
        const qaReport = await runDeterministicQA(
          outputPath,
          expectedMs,
          width,
          height,
          options.format === 'mp3' || options.format === 'wav'
        );

        const stat = await fs.stat(outputPath);
        const outputDoc = await RenderOutputModel.create({
          projectId: project._id,
          ownerId: userId,
          jobId: processingJobId,
          format: options.format,
          preset: options.preset,
          resolution: options.resolution,
          aspectRatio,
          storageKey: exportKey,
          sizeBytes: stat.size,
          durationMs: renderRes.durationMs,
          encoderUsed: renderRes.encoderUsed,
          qaReport,
        });

        await NotificationModel.create({
          userId,
          title: 'Export Ready',
          message: `"${project.title}" (${options.format.toUpperCase()} ${options.resolution}) rendered via ${renderRes.encoderUsed}.`,
          projectId: project._id,
        });

        await emitUserEvent(userId, 'export:completed', outputDoc.toObject());
        await updateJobState(processingJobId, userId, {
          status: 'completed',
          progress: 100,
          stage: 'Export complete',
          result: { exportId: String(outputDoc._id), qaPassed: qaReport.passed },
          finishedAt: new Date(),
        });
      } catch (err: unknown) {
        const cancelled = controller.signal.aborted || (await isJobCancelled(processingJobId));
        await updateJobState(processingJobId, userId, {
          status: cancelled ? 'cancelled' : 'failed',
          stage: cancelled ? 'Cancelled by user' : 'Render failed',
          errorMessage: err instanceof Error ? err.message : 'Unknown worker error',
          finishedAt: new Date(),
        });
        if (!cancelled) throw err;
      } finally {
        activeControllers.delete(processingJobId);
        await fs.rm(workDir, { recursive: true, force: true }).catch(() => undefined);
      }
    },
    { connection: redisConn, concurrency }
  );

  for (const w of [ingestWorker, analyzeWorker, aiWorker, renderWorker]) {
    w.on('failed', async (job, err) => {
      const data = job?.data as { processingJobId?: string; userId?: string } | undefined;
      if (data?.processingJobId && data?.userId) {
        const cancelled = await isJobCancelled(data.processingJobId);
        if (!cancelled) {
          await updateJobState(data.processingJobId, data.userId, {
            status: 'failed',
            stage: 'Job failed',
            errorMessage: err.message,
            finishedAt: new Date(),
          });
        }
      }
    });
  }

  console.log(`FrameNex AI Worker started (concurrency=${concurrency})`);

  const shutdown = async () => {
    console.log('Shutting down FrameNex AI Workers...');
    await Promise.all([
      ingestWorker.close(),
      analyzeWorker.close(),
      aiWorker.close(),
      renderWorker.close(),
    ]);
    await redisConn.quit();
    await pubRedis.quit();
    await cancelSub.quit();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

startWorkers().catch((err) => {
  console.error('Worker startup failed:', err);
  process.exit(1);
});
