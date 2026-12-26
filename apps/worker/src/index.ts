import crypto from 'node:crypto';
import { AvatarRequestSchema, generateAvatarVideo } from '@framenex/ai-engine';
import { inspectMagicBytes } from '@framenex/media-engine';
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
  ticksToMs,
  MotionTrackInputSchema,
  MulticamSyncInputSchema,
  ThumbnailInputSchema,
  DubbingInputSchema,
  TimelineDocumentSchema,
} from '@framenex/shared';
import {
  applyOperation,
  appendDubbingTrack,
  exportCaptionsToSRT,
  exportCaptionsToVTT,
  exportOpenTimelineIO,
  getTimelineDurationTicks,
  isolateClipForExport,
} from '@framenex/timeline-engine';
import {
  buildAssSubtitles,
  detectScenes,
  detectSilences,
  generateAmbientMusicBed,
  generateProxyVideo,
  generateThumbnail,
  generateWaveformPeaks,
  probeMediaFile,
  renderTimeline,
  runDeterministicQA,
  sampleVisualFrames,
  trackVideoPatch,
  alignMulticamAudio,
  renderThumbnailImage,
  renderForegroundCutout,
  renderForegroundVideo,
} from '@framenex/media-engine';
import {
  generatePromptToVideoPlan,
  synthesizeSpeech,
  transcribeMediaFile,
  indexVisualFrames,
  findPexelsClip,
  downloadPexelsClip,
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
import { getPrivateDerivativeStorage, getPrivateExportStorage, getPrivateSourceStorage, hashFileSha256, mirrorGeneratedSource, materializeMediaSource, storage, withMediaSource } from '@framenex/api/storage';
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
  },
  queueJobId?: string,
) {
  const doc = await ProcessingJobModel.findOneAndUpdate(
    {
      _id: processingJobId, ownerId: userId,
      ...(queueJobId ? { bullJobId: queueJobId } : {}),
      status: { $nin: patch.status === 'active' ? ['cancelled', 'completed'] : ['cancelled', 'completed', 'failed'] },
    },
    { $set: patch },
    { new: true }
  ).select('-payload.renderSnapshot').lean();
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
      const { jobId, queueJobId } = JSON.parse(msg) as { jobId?: string; queueJobId?: string };
      if (jobId) activeControllers.get(queueJobId ? jobId + '/' + queueJobId : jobId)?.abort();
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
      const scratch = await fs.mkdtemp(path.join(os.tmpdir(), 'framenex-ingest-'));
      const unpublished: Array<() => Promise<void>> = [];
      const priorDerivatives = [
        { kind: 'proxies' as const, key: asset.proxyStorageKey, size: asset.proxyCloudBytes },
        { kind: 'thumbnails' as const, key: asset.thumbnailStorageKey, size: asset.thumbnailCloudBytes },
      ];
      try {
        const inputPath = await materializeMediaSource(asset, scratch, 'original');

        async function publishDerivative(kind: 'proxies' | 'thumbnails', file: string) {
          const objects = getPrivateDerivativeStorage(kind);
          if (!objects) return null;
          const key = `${kind}/${userId}/${mediaAssetId}-${crypto.randomUUID()}${path.extname(file)}`;
          const size = (await fs.stat(file)).size;
          await objects.upload(key, file, AbortSignal.timeout(10 * 60_000));
          unpublished.push(() => objects.remove(key));
          return { key, size };
        }

        if (asset.kind === 'video' || asset.kind === 'image') {
          const thumbKey = `thumbnails/${userId}/${asset._id}.jpg`;
          const thumbPath = path.join(scratch, 'thumbnail.jpg');
          const ts = asset.metadata?.durationMs ? Math.min(1, asset.metadata.durationMs / 2000) : 0;
          await generateThumbnail(inputPath, thumbPath, ts).catch(() => undefined);
          if (await fs.stat(thumbPath).catch(() => null)) {
            const published = await publishDerivative('thumbnails', thumbPath);
            if (!published) await storage.storeFromTemp(thumbPath, thumbKey).catch(async (error) => { if (error.code !== 'EEXIST') throw error; });
            asset.thumbnailStorageKey = published?.key ?? thumbKey;
            asset.thumbnailCloudBytes = published?.size ?? null;
          }
        }

        if (asset.metadata?.hasAudio || asset.kind === 'audio') {
          await updateJobState(processingJobId, userId, { progress: 40, stage: 'Extracting audio waveform' });
          asset.waveformPeaks = await generateWaveformPeaks(inputPath, 100);
        }

        if (asset.kind === 'video' && (asset.metadata?.durationMs || 0) > 4000) {
          await updateJobState(processingJobId, userId, { progress: 55, stage: 'Generating 540p editing proxy' });
          const proxyKey = `proxies/${userId}/${asset._id}.mp4`;
          const proxyPath = path.join(scratch, 'proxy.mp4');
          await generateProxyVideo(inputPath, proxyPath, asset.metadata?.durationMs || 5000, (pct) => {
            void updateJobState(processingJobId, userId, {
              progress: Math.min(95, 55 + Math.round(pct * 0.4)),
              stage: `Generating editing proxy (${pct}%)`,
            });
          }).catch(() => undefined);
          if (await fs.stat(proxyPath).catch(() => null)) {
            const published = await publishDerivative('proxies', proxyPath);
            if (!published) await storage.storeFromTemp(proxyPath, proxyKey).catch(async (error) => { if (error.code !== 'EEXIST') throw error; });
            asset.proxyStorageKey = published?.key ?? proxyKey;
            asset.proxyCloudBytes = published?.size ?? null;
          }
        }

        asset.status = 'ready';
        await asset.save();
        if (asset.projectId && asset.thumbnailStorageKey) {
          await ProjectModel.updateOne(
            { _id: asset.projectId, ownerId: userId, thumbnailMediaId: null },
            { $set: { thumbnailMediaId: asset._id } },
          );
        }
        unpublished.length = 0;
        await Promise.allSettled(priorDerivatives.map(async ({ kind, key, size }) => {
          const current = kind === 'proxies' ? asset.proxyStorageKey : asset.thumbnailStorageKey;
          if (key && key !== current && typeof size === 'number') await getPrivateDerivativeStorage(kind)?.remove(key);
        }));
        await emitUserEvent(userId, 'media:updated', asset.toObject());
        await updateJobState(processingJobId, userId, {
          status: 'completed',
          progress: 100,
          stage: 'Media ready',
          finishedAt: new Date(),
        });
      } finally {
        await Promise.allSettled(unpublished.map((remove) => remove()));
        await fs.rm(scratch, { recursive: true, force: true });
      }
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
      return withMediaSource(asset, async (inputPath) => {
        const silences = asset.metadata?.hasAudio ? await detectSilences(inputPath, -32, 0.55) : [];
        await updateJobState(processingJobId, userId, { progress: 45, stage: 'Detecting scene cuts' });
        const scenes = asset.kind === 'video' ? await detectScenes(inputPath, 0.35) : [];

        await updateJobState(processingJobId, userId, { progress: 60, stage: 'Measuring sampled video frames' });
        const durationMs = asset.metadata?.durationMs ?? 0;
        const visualSamples = asset.kind === 'video' ? await sampleVisualFrames(inputPath, durationMs).catch(() => []) : [];
        const vision = asset.kind === 'video' ? await indexVisualFrames(inputPath, durationMs, () => isJobCancelled(processingJobId), scenes) : null;
        if (await isJobCancelled(processingJobId)) return;
        await updateJobState(processingJobId, userId, { progress: 70, stage: 'Running speech-to-text transcription' });
        const controller = new AbortController();
        activeControllers.set(processingJobId, controller);
        const transcriptRes = await (async () => {
          try {
            if (await isJobCancelled(processingJobId)) controller.abort();
            return await transcribeMediaFile(inputPath, asset.metadata?.durationMs || 5000, 'auto', {
              signal: controller.signal,
              onChunk: async (completed, total) => {
                if (await isJobCancelled(processingJobId)) controller.abort();
                controller.signal.throwIfAborted();
                await updateJobState(processingJobId, userId, {
                  progress: 70 + Math.round(24 * completed / total), stage: `Transcribed window ${completed} of ${total}`,
                });
              },
            });
          } finally {
            activeControllers.delete(processingJobId);
          }
        })();
        if (await isJobCancelled(processingJobId)) return;

        const refreshed = await TranscriptModel.updateOne(
          { mediaAssetId: asset._id, ownerId: asset.ownerId, manuallyEdited: { $ne: true } },
          {
            $set: {
              ownerId: asset.ownerId,
              language: transcriptRes.language,
              provider: transcriptRes.provider,
              segments: transcriptRes.segments,
            },
            $inc: { __v: 1 },
          },
        );
        if (!refreshed.matchedCount && !await TranscriptModel.exists({ mediaAssetId: asset._id, ownerId: asset.ownerId })) {
          await TranscriptModel.create({
            mediaAssetId: asset._id, ownerId: asset.ownerId, language: transcriptRes.language,
            provider: transcriptRes.provider, segments: transcriptRes.segments,
          }).catch(async (error: unknown) => {
            if ((error as { code?: number }).code !== 11000 ||
                !await TranscriptModel.exists({ mediaAssetId: asset._id, ownerId: asset.ownerId })) throw error;
          });
        }

        if (await isJobCancelled(processingJobId)) return;
        asset.analysis = {
          status: 'ready', silences, scenes, visualSamples,
          visualLabels: vision?.entries.length ? vision.entries : asset.analysis?.visualLabels ?? [],
          visualLabelStatus: vision?.status ?? 'not_configured',
        };
        await asset.save();
        await emitUserEvent(userId, 'media:updated', asset.toObject());
        await updateJobState(processingJobId, userId, {
          status: 'completed',
          progress: 100,
          stage: `Analyzed ${silences.length} silence(s), ${scenes.length} scene cut(s), ${visualSamples.length} frame sample(s), ${transcriptRes.segments.length} ${transcriptRes.provider === 'speech_activity_fallback' ? 'activity marker(s)' : 'transcript segment(s)'}`,
          finishedAt: new Date(),
        });
      });
    },
    { connection: redisConn, concurrency }
  );

  // 3. AI Prompt-to-Video Worker
  const aiWorker = new Worker(
    'ai-tasks',
    async (job: Job<{ processingJobId: string; projectId: string; userId: string; input: PromptToVideoInput }>) => {
      const { processingJobId, projectId, userId, input } = job.data;
      if (job.name === 'avatar-studio') {
        const settings = AvatarRequestSchema.parse(input);
        const claimed = await ProcessingJobModel.findOneAndUpdate(
          { _id: processingJobId, projectId, ownerId: userId, type: 'avatar-studio', status: 'queued' },
          { $set: { status: 'active', stage: 'Generating avatar with HeyGen', startedAt: new Date() } },
        );
        if (!claimed) return;
        const controller = new AbortController();
        activeControllers.set(processingJobId, controller);
        const key = `generated/${userId}/avatar-${crypto.randomUUID()}.mp4`;
        let remote = false;
        let assetId: unknown;
        let saved = false;
        try {
          const project = await ProjectModel.findOne({ _id: projectId, ownerId: userId, trashedAt: null });
          if (!project || await isJobCancelled(processingJobId)) throw new Error('Avatar project is unavailable');
          const output = storage.resolveSafePath(key);
          await fs.mkdir(path.dirname(output), { recursive: true });
          await generateAvatarVideo(settings, userId, processingJobId, output, async (stage) => {
            if (await isJobCancelled(processingJobId)) controller.abort();
            controller.signal.throwIfAborted();
            await updateJobState(processingJobId, userId, { stage });
          }, controller.signal);
          const [info, magic, file, checksum] = await Promise.all([
            probeMediaFile(output), inspectMagicBytes(output), fs.stat(output), hashFileSha256(output),
          ]);
          if (!magic.valid || magic.detectedFamily !== 'isobmff' || !info.hasVideo || !info.hasAudio || info.durationMs <= 0) {
            throw new Error('Avatar result did not contain valid MP4 video and speech');
          }
          if (await isJobCancelled(processingJobId)) return;
          const backend = await mirrorGeneratedSource(key, output, file.size, checksum, controller.signal);
          remote = backend === 's3';
          const asset = await MediaAssetModel.create({
            projectId, workspaceId: project.workspaceId, ownerId: userId, storageKey: key,
            sourceStorageBackend: backend, originalFilename: settings.title + '.mp4', mimeType: 'video/mp4',
            kind: 'video', sizeBytes: file.size, sha256: checksum, metadata: info, status: 'ready',
            license: { source: 'heygen-avatar', attribution: settings.profileId, commercialUseAllowed: false },
          });
          assetId = asset._id;
          const completed = await ProcessingJobModel.findOneAndUpdate(
            { _id: processingJobId, ownerId: userId, status: 'active' },
            { $set: { status: 'completed', progress: 100, stage: 'Avatar video ready', finishedAt: new Date(),
              result: { assetId: String(asset._id), durationMs: info.durationMs, title: settings.title, provider: 'HeyGen' } } }, { new: true },
          );
          if (completed) {
            saved = true;
            await emitUserEvent(userId, 'media:updated', asset.toObject());
            await emitUserEvent(userId, 'job:progress', completed.toObject());
          }
        } finally {
          activeControllers.delete(processingJobId);
          if (!saved) {
            if (assetId) await MediaAssetModel.deleteOne({ _id: assetId, ownerId: userId });
            if (remote) await getPrivateSourceStorage(key)?.remove(key).catch(() => undefined);
            await storage.deleteKey(key);
          }
        }
        return;
      }
      if (job.name === 'dubbing-studio') {
        const settings = DubbingInputSchema.parse(input);
        const record = await ProcessingJobModel.findOneAndUpdate(
          { _id: processingJobId, projectId, ownerId: userId, type: 'dubbing-studio', status: 'queued' },
          { $set: { status: 'active', progress: 10, stage: 'Preparing dubbing', startedAt: new Date() } },
          { new: true },
        );
        if (!record) return;
        await emitUserEvent(userId, 'job:progress', record.toObject());
        const project = await ProjectModel.findOne({ _id: projectId, ownerId: userId });
        if (!project || (project.__v ?? 0) !== settings.expectedRevision) throw new Error('The project revision has changed');
        if (msToTicks(settings.lines.at(-1)!.endMs) > getTimelineDurationTicks(project.timeline)) throw new Error('Dub lines exceed the timeline');
        const trackId = `dub-${crypto.randomUUID()}`;
        const assets: { id: string; storageKey: string }[] = [];
        const files = new Set<string>();
        const cloudFiles = new Set<string>();
        const lines: Parameters<typeof appendDubbingTrack>[3] = [];
        let saved = false;
        try {
          for (const [index, line] of settings.lines.entries()) {
            if (await isJobCancelled(processingJobId)) return;
            const prefix = `generated/${userId}/${trackId}-${index + 1}`;
            const wav = prefix + '.wav';
            const mp3 = prefix + '.mp3';
            files.add(wav);
            files.add(mp3);
            const output = storage.resolveSafePath(wav);
            const speech = await synthesizeSpeech(line.text, output, settings.language, { localOnly: !settings.allowHostedSpeech });
            if (!speech.filePath || !Number.isFinite(speech.durationMs) || speech.durationMs <= 0) {
              throw new Error('No permitted speech provider is available for this language');
            }
            if (await isJobCancelled(processingJobId)) return;
            const storageKey = speech.filePath === output ? wav : mp3;
            if (speech.filePath !== storage.resolveSafePath(storageKey)) throw new Error('Unexpected speech output');
            const [stat, sha256] = await Promise.all([fs.stat(speech.filePath), hashFileSha256(speech.filePath)]);
            const sourceStorageBackend = await mirrorGeneratedSource(storageKey, speech.filePath, stat.size, sha256);
            if (sourceStorageBackend === 's3') cloudFiles.add(storageKey);
            const asset = await MediaAssetModel.create({
              sourceStorageBackend, ownerId: userId, workspaceId: project.workspaceId, projectId: project._id,
              originalFilename: path.basename(storageKey), storageKey, kind: 'audio',
              mimeType: storageKey.endsWith('.wav') ? 'audio/wav' : 'audio/mpeg', sizeBytes: stat.size, sha256, status: 'ready',
              metadata: { durationMs: speech.durationMs, hasAudio: true, hasVideo: false },
              license: { source: 'dubbing', attribution: speech.provider, commercialUseAllowed: false },
            });
            const assetId = String(asset._id);
            assets.push({ id: assetId, storageKey });
            lines.push({ ...line, durationMs: speech.durationMs, assetId });
            const progress = await ProcessingJobModel.findOneAndUpdate(
              { _id: processingJobId, ownerId: userId, status: 'active' },
              { $set: { progress: 10 + Math.floor(75 * (index + 1) / settings.lines.length), stage: `Synthesized line ${index + 1} of ${settings.lines.length}` } },
              { new: true },
            ).lean();
            if (!progress) return;
            await emitUserEvent(userId, 'job:progress', progress);
          }
          const timeline = appendDubbingTrack(project.timeline, trackId, settings.language, lines);
          if (await isJobCancelled(processingJobId)) return;
          project.timeline = timeline;
          project.activeVersionNumber = (project.activeVersionNumber || 1) + 1;
          project.markModified('timeline');
          await project.save();
          saved = true;
          await TimelineVersionModel.create({
            ownerId: userId, projectId: project._id, versionNumber: project.activeVersionNumber,
            label: 'Add alternate dub', source: 'ai', operationSummary: 'Created a muted alternate speech track',
            timelineSnapshot: timeline,
          });
          const completed = await ProcessingJobModel.findOneAndUpdate(
            { _id: processingJobId, ownerId: userId, status: 'active' },
            { $set: { status: 'completed', progress: 100, stage: 'Dub saved as a muted alternate track',
              result: { trackId, language: settings.language }, finishedAt: new Date() } },
            { new: true },
          ).lean();
          await emitUserEvent(userId, 'project:updated', project.toObject());
          if (completed) await emitUserEvent(userId, 'job:progress', completed);
        } finally {
          const keep = saved ? new Set(assets.map((asset) => asset.storageKey)) : new Set<string>();
          if (!saved) await Promise.allSettled([...cloudFiles].map((key) => getPrivateSourceStorage(key)?.remove(key)));
          if (!saved && assets.length) await MediaAssetModel.deleteMany({ ownerId: userId, _id: { $in: assets.map((asset) => asset.id) } });
          await Promise.all([...files].filter((file) => !keep.has(file)).map((file) => storage.deleteKey(file)));
        }
        return;
      }
      if (job.name === 'thumbnail-studio') {
        const settings = ThumbnailInputSchema.parse(input);
        const record = await ProcessingJobModel.findOneAndUpdate(
          { _id: processingJobId, projectId, ownerId: userId, type: 'thumbnail-studio', status: 'queued' },
          { $set: { status: 'active', progress: 20, stage: 'Composing thumbnail', startedAt: new Date() } },
          { new: true },
        );
        if (!record) return;
        await emitUserEvent(userId, 'job:progress', record.toObject());
        const project = await ProjectModel.findOne({ _id: projectId, ownerId: userId });
        if (!project || (project.__v ?? 0) !== settings.expectedRevision) throw new Error('The project revision has changed');
        const clip = project.timeline.clips.find((item: { id: string }) => item.id === settings.clipId);
        if (!clip?.mediaAssetId || clip.reversed || !['video', 'image'].includes(clip.kind) || settings.offsetTicks >= clip.durationTicks) {
          throw new Error('The selected frame is unavailable');
        }
        const asset = await MediaAssetModel.findOne({
          _id: clip.mediaAssetId, ownerId: userId, workspaceId: project.workspaceId, kind: clip.kind,
        });
        if (!asset) throw new Error('The selected source is unavailable');
        const timestampMs = clip.kind === 'image' ? 0 : ticksToMs(clip.sourceStartTicks + Math.round(settings.offsetTicks * (clip.speed || 1)));
        const video = settings.foregroundVideo;
        if (video && clip.kind !== 'video') throw new Error('Choose a video clip');
        const suffix = video ? 'webm' : settings.foregroundCutout || settings.format === 'png' ? 'png' : 'jpg';
        const filename = `${settings.foregroundCutout ? 'cutout' : 'thumbnail'}-${crypto.randomUUID()}.${suffix}`;
        const storageKey = `generated/${userId}/${filename}`;
        const outputPath = storage.resolveSafePath(storageKey);
        const workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'framenex-thumbnail-'));
        let assetId: string | undefined;
        let saved = false;
        let cloudStored = false;
        const objects = getPrivateSourceStorage(storageKey);
        try {
          if (await isJobCancelled(processingJobId)) return;
          const controller = new AbortController();
          activeControllers.set(processingJobId, controller);
          const sourcePath = await materializeMediaSource(asset, workDir, 'source', controller.signal);
          let dimensions = { width: 1280, height: 720 };
          let durationMs = 0;
          if (video) {
            const availableMs = ticksToMs(Math.round((clip.durationTicks - settings.offsetTicks) * (clip.speed || 1)));
            await updateJobState(processingJobId, userId, { stage: 'Segmenting video frames on this device' });
            let lastReported = 20;
            let progressWrite = Promise.resolve();
            try {
              const info = await renderForegroundVideo(sourcePath, {
                timestampMs, durationMs: Math.min(settings.foregroundDurationMs, availableMs), outputPath, workDir,
                signal: controller.signal, quality: settings.foregroundQuality,
                onProgress: (fraction) => {
                  const progress = 20 + Math.round(fraction * 72);
                  if (progress - lastReported < 4) return;
                  lastReported = progress;
                  progressWrite = progressWrite.then(async () => {
                    if (await isJobCancelled(processingJobId)) controller.abort();
                    if (!controller.signal.aborted) await updateJobState(processingJobId, userId, { progress });
                  }).catch(() => undefined);
                },
              });
              dimensions = { width: info.width, height: info.height };
              durationMs = info.durationMs;
            } finally {
              await progressWrite;
            }
          } else if (settings.foregroundCutout) {
            await updateJobState(processingJobId, userId, { stage: 'Extracting foreground on this device' });
            const info = await renderForegroundCutout(sourcePath, { timestampMs, outputPath, workDir, signal: controller.signal });
            dimensions = { width: info.width, height: info.height };
          } else {
            await renderThumbnailImage(sourcePath, { ...settings, timestampMs, outputPath, workDir });
          }
          if (await isJobCancelled(processingJobId)) return;
          const [file, sha256] = await Promise.all([fs.stat(outputPath), hashFileSha256(outputPath)]);
          if (objects) {
            await objects.putOriginal(storageKey, outputPath, file.size, sha256,
              AbortSignal.any([controller.signal, AbortSignal.timeout(10 * 60_000)]));
            cloudStored = true;
          }
          const thumbnail = await MediaAssetModel.create({
            ownerId: userId, workspaceId: project.workspaceId, projectId: project._id, originalFilename: filename,
            storageKey, sourceStorageBackend: cloudStored ? 's3' : 'local', kind: video ? 'video' : 'image', mimeType: video ? 'video/webm' : suffix === 'png' ? 'image/png' : 'image/jpeg',
            sizeBytes: file.size, sha256, status: 'ready',
            license: {
              source: video ? 'foreground-video' : settings.foregroundCutout ? 'foreground-cutout' : 'thumbnail', attribution: asset.license?.attribution || '',
              sourceUrl: asset.license?.sourceUrl || '', commercialUseAllowed: asset.license?.commercialUseAllowed === true,
            },
            metadata: { ...dimensions, durationMs, hasAudio: false, hasVideo: video },
          });
          assetId = String(thumbnail._id);
          const completed = await ProcessingJobModel.findOneAndUpdate(
            { _id: processingJobId, ownerId: userId, status: 'active' },
            { $set: { status: 'completed', progress: 100, stage: settings.foregroundCutout || video ? 'Foreground cutout ready' : 'Thumbnail ready', result: { assetId, filename, foregroundCutout: settings.foregroundCutout, foregroundVideo: video }, finishedAt: new Date() } },
            { new: true },
          ).lean();
          if (completed) {
            saved = true;
            await emitUserEvent(userId, 'media:updated', thumbnail.toObject());
            await emitUserEvent(userId, 'job:progress', completed);
          }
        } finally {
          activeControllers.delete(processingJobId);
          if (!saved) {
            if (cloudStored && objects) await objects.remove(storageKey).catch(() => undefined);
            if (assetId) await MediaAssetModel.deleteOne({ _id: assetId, ownerId: userId });
            await storage.deleteKey(storageKey);
          }
          await fs.rm(workDir, { recursive: true, force: true });
        }
        return;
      }
      if (job.name === 'multicam-sync') {
        const settings = MulticamSyncInputSchema.parse(input);
        const record = await ProcessingJobModel.findOneAndUpdate(
          { _id: processingJobId, projectId, ownerId: userId, type: 'multicam-sync', status: 'queued' },
          { $set: { status: 'active', progress: 20, stage: 'Comparing camera audio', startedAt: new Date() } },
        );
        if (!record) return;
        const project = await ProjectModel.findOne({ _id: projectId, ownerId: userId, trashedAt: null });
        if (!project || (project.__v ?? 0) !== settings.expectedRevision) throw new Error('The project revision has changed');
        const timeline = TimelineDocumentSchema.parse(project.timeline);
        const reference = timeline.clips.find(({ id }) => id === settings.referenceClipId);
        const candidate = timeline.clips.find(({ id }) => id === settings.candidateClipId);
        if (!reference || !candidate || reference.kind !== 'video' || candidate.kind !== 'video' ||
          !reference.mediaAssetId || !candidate.mediaAssetId || reference.mediaAssetId === candidate.mediaAssetId ||
          reference.trackId === candidate.trackId || reference.reversed || candidate.reversed || reference.speed !== 1 || candidate.speed !== 1) {
          throw new Error('Select two forward camera sources on different tracks at normal speed');
        }
        const assets = await MediaAssetModel.find({
          _id: { $in: [reference.mediaAssetId, candidate.mediaAssetId] },
          ownerId: userId, workspaceId: project.workspaceId, 'metadata.hasAudio': true,
        });
        const origin = assets.find(({ _id }) => String(_id) === reference.mediaAssetId);
        const angle = assets.find(({ _id }) => String(_id) === candidate.mediaAssetId);
        if (!origin || !angle) throw new Error('Both camera sources need an audio track');
        const controller = new AbortController();
        activeControllers.set(processingJobId, controller);
        try {
          if (await isJobCancelled(processingJobId)) return;
          const alignment = await withMediaSource(origin, (originPath) => withMediaSource(angle, (anglePath) =>
            alignMulticamAudio(originPath, anglePath, { signal: controller.signal })));
          if (await isJobCancelled(processingJobId)) return;
          const startTicks = alignment && reference.timelineStartTicks - reference.sourceStartTicks +
            msToTicks(alignment.offsetMs) + candidate.sourceStartTicks;
          const result = alignment && startTicks !== null && startTicks >= 0 ? {
            ...alignment, startTicks, clipId: candidate.id, revision: settings.expectedRevision,
          } : null;
          await updateJobState(processingJobId, userId, {
            status: 'completed', progress: 100, stage: result ? 'Camera alignment ready' : 'No usable camera alignment',
            result, finishedAt: new Date(),
          });
        } finally {
          activeControllers.delete(processingJobId);
        }
        return;
      }
      if (job.name === 'motion-track') {
        const settings = MotionTrackInputSchema.parse(input);
        const record = await ProcessingJobModel.findOneAndUpdate(
          { _id: processingJobId, projectId, ownerId: userId, type: 'motion-track', status: 'queued' },
          { $set: { status: 'active', progress: 20, stage: 'Reading video frames', startedAt: new Date() } },
          { new: true },
        );
        if (!record) return;
        await emitUserEvent(userId, 'job:progress', record.toObject());
        const project = await ProjectModel.findOne({ _id: projectId, ownerId: userId });
        if (!project || (project.__v ?? 0) !== settings.expectedRevision) throw new Error('The project revision has changed');
        const clip = project.timeline.clips.find((item: { id: string }) => item.id === settings.clipId);
        if (!clip || clip.kind !== 'video' || !clip.mediaAssetId || clip.reversed || settings.offsetTicks >= clip.durationTicks) {
          throw new Error('The selected video range is unavailable');
        }
        const asset = await MediaAssetModel.findOne({ _id: clip.mediaAssetId, ownerId: userId, workspaceId: project.workspaceId });
        if (!asset) throw new Error('The selected media is unavailable');
        const speed = clip.speed || 1;
        const startMs = Math.round(ticksToMs(clip.sourceStartTicks + Math.round(settings.offsetTicks * speed)));
        const durationMs = Math.min(settings.durationMs, Math.floor(ticksToMs(Math.round((clip.durationTicks - settings.offsetTicks) * speed))));
        if (durationMs < 500) throw new Error('At least half a second of source video is required');
        if (await isJobCancelled(processingJobId)) return;
        const points = await withMediaSource(asset, (file) => trackVideoPatch(file, { ...settings, startMs, durationMs }));
        const completed = await ProcessingJobModel.findOneAndUpdate(
          { _id: processingJobId, ownerId: userId, status: 'active' },
          { $set: { status: 'completed', progress: 100,
            stage: points.length > 1 ? 'Motion track ready' : 'No reliable motion track',
            result: { points, startMs, durationMs, clipId: clip.id, revision: settings.expectedRevision,
              sourceWidth: asset.metadata?.width, sourceHeight: asset.metadata?.height },
            finishedAt: new Date(),
          } }, { new: true },
        ).lean();
        if (completed) await emitUserEvent(userId, 'job:progress', completed);
        return;
      }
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
      const claimed = await ProcessingJobModel.findOneAndUpdate({ _id: processingJobId, ownerId: userId, projectId, status: 'queued' },
        { $set: { status: 'active', progress: 10, stage: 'Generating script & storyboard', startedAt: new Date() } }, { new: true }).lean();
      if (!claimed) return;

      const controller = new AbortController();
      activeControllers.set(processingJobId, controller);
      const generatedKeys = new Set<string>();
      const cloudKeys = new Set<string>();
      async function mirror(key: string, file: string, size: number, sha256: string) {
        const backend = await mirrorGeneratedSource(key, file, size, sha256, controller.signal);
        if (backend === 's3') cloudKeys.add(key);
        return backend;
      }
      const generatedIds: unknown[] = [];
      const speechProviders = new Set<string>();
      let published = false;
      try {
        const project = await ProjectModel.findOne({ _id: projectId, ownerId: userId });
        if (!project) throw new Error('Project not found');

        const plan = await generatePromptToVideoPlan(input);
        let timeline = structuredClone(project.timeline);
        let cursorTicks = 0;
        const stockCredits: { scene: number; attribution: string; url: string }[] = [];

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
            if (!tts.filePath || tts.durationMs <= 0) throw new Error(`Narration could not be generated for scene ${i + 1}. Check speech provider availability.`);
            generatedKeys.add(path.relative(env.LOCAL_STORAGE_PATH, tts.filePath));
            speechProviders.add(tts.provider);
            if (tts.filePath && tts.durationMs > 0) {
              sceneDurationMs = Math.max(sceneDurationMs, tts.durationMs + 400);
              const actualKey = path.relative(env.LOCAL_STORAGE_PATH, tts.filePath);
              const stat = await fs.stat(tts.filePath);
              const sha256 = await hashFileSha256(tts.filePath);
              const sourceStorageBackend = await mirror(actualKey, tts.filePath, stat.size, sha256);
              const voAsset = await MediaAssetModel.create({
                sourceStorageBackend,
                workspaceId: project.workspaceId,
                ownerId: userId,
                projectId: project._id,
                originalFilename: `narration-scene-${i + 1}${path.extname(tts.filePath)}`,
                storageKey: actualKey,
                kind: 'audio',
                mimeType: tts.filePath.endsWith('.mp3') ? 'audio/mpeg' : 'audio/wav',
                sizeBytes: stat.size,
                sha256,
                license: { source: 'generated', attribution: `TTS (${tts.provider})`, commercialUseAllowed: true },
                metadata: { durationMs: tts.durationMs, hasVideo: false, hasAudio: true },
                status: 'ready',
              });

              generatedIds.push(voAsset._id);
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

          let stock: { id: string; durationMs: number } | null = null;
          if (input.useStockFootage && i < 8 && !await isJobCancelled(processingJobId)) {
            const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)]);
            const storageKey = `generated/${userId}/stock-${crypto.randomUUID()}`.concat('.mp4');
            const outputPath = storage.resolveSafePath(storageKey);
            try {
              const orientation = input.aspectRatio === '9:16' || input.aspectRatio === '4:5' ? 'portrait' :
                input.aspectRatio === '1:1' ? 'square' : 'landscape';
              const match = await findPexelsClip(scene.visualPrompt, sceneDurationMs, orientation, signal);
              if (match) {
                await fs.mkdir(path.dirname(outputPath), { recursive: true });
                const info = await downloadPexelsClip(match.source, outputPath, sceneDurationMs, signal);
                if (await isJobCancelled(processingJobId)) throw new Error('Cancelled by user');
                const sha256 = await hashFileSha256(outputPath);
                const sourceStorageBackend = await mirror(storageKey, outputPath, info.sizeBytes, sha256);
                const asset = await MediaAssetModel.create({
                  sourceStorageBackend, workspaceId: project.workspaceId, ownerId: userId, projectId: project._id,
                  originalFilename: `Pexels ${match.id}.mp4`, storageKey, kind: 'video', mimeType: 'video/mp4',
                  sizeBytes: info.sizeBytes, sha256,
                  license: { source: 'pexels', attribution: match.credit, sourceUrl: match.page, commercialUseAllowed: true },
                  metadata: info, status: 'ready',
                });
                generatedKeys.add(storageKey);
                generatedIds.push(asset._id);
                stock = { id: String(asset._id), durationMs: info.durationMs };
                stockCredits.push({ scene: i + 1, attribution: match.credit, url: match.page });
              }
            } catch {
              if (cloudKeys.has(storageKey)) {
                await getPrivateSourceStorage(storageKey)?.remove(storageKey).catch(() => undefined);
                cloudKeys.delete(storageKey);
              }
              await storage.deleteKey(storageKey);
            }
          }
          if (await isJobCancelled(processingJobId)) throw new Error('Cancelled by user');

          // Keep an editable procedural visual when no approved stock clip is available.
          timeline = applyOperation(timeline, {
            type: 'ADD_CLIP',
            clip: {
              id: `scene-${i + 1}`,
              trackId: 'track-video-1',
              mediaAssetId: stock?.id ?? null,
              kind: stock ? 'video' : 'procedural',
              ...(stock ? { sourceDurationTicks: msToTicks(stock.durationMs) } : {}),
              label: scene.title,
              timelineStartTicks: cursorTicks,
              durationTicks: durTicks,
              sourceStartTicks: 0,
              speed: 1,
              reversed: false,
              proceduralBgColor: scene.bgColor,
              transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1, cropTop: 0, cropBottom: 0, cropLeft: 0, cropRight: 0 },
              audio: { volume: 1, muted: Boolean(stock), fadeInTicks: 0, fadeOutTicks: 0, normalizeLoudness: false, denoise: false, pan: 0 },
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
          generatedKeys.add(bgmKey);
          const mood = input.style === 'motivational' ? 'motivational' : input.style === 'corporate' ? 'corporate' : 'cinematic';
          await generateAmbientMusicBed(bgmPath, totalSec, mood);
          const bgmMeta = await probeMediaFile(bgmPath);
          const bgmStat = await fs.stat(bgmPath);
          const sha256 = await hashFileSha256(bgmPath);
          const sourceStorageBackend = await mirror(bgmKey, bgmPath, bgmStat.size, sha256);
          const bgmAsset = await MediaAssetModel.create({
            sourceStorageBackend,
            workspaceId: project.workspaceId,
            ownerId: userId,
            projectId: project._id,
            originalFilename: `framenex-${mood}-bed.wav`,
            storageKey: bgmKey,
            kind: 'audio',
            mimeType: 'audio/wav',
            sizeBytes: bgmStat.size,
            sha256,
            license: { source: 'procedural', attribution: 'Synthesized by FrameNex Audio Engine', commercialUseAllowed: true },
            metadata: { durationMs: bgmMeta.durationMs, hasVideo: false, hasAudio: true },
            status: 'ready',
          });

          generatedIds.push(bgmAsset._id);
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

        if (controller.signal.aborted || await isJobCancelled(processingJobId)) throw new Error('Cancelled by user');
        project.title = plan.title;
        project.description = `${plan.compositionNotice} Script: ${plan.script.slice(0, 260)}`;
        project.timeline = timeline;
        project.activeVersionNumber = (project.activeVersionNumber || 1) + 1;
        project.markModified('timeline');
        await project.save();
        published = true;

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
          result: {
            projectId: String(project._id), scenes: plan.scenes.length, stockRequested: Boolean(input.useStockFootage), stockCredits, speechProviders: [...speechProviders],
            storyboard: { title: plan.title, script: plan.script, providerUsed: plan.providerUsed,
              scenes: plan.scenes.map(({ index, title, narration, durationSeconds }) => ({ index, title, narration, durationSeconds })) },
          },
          finishedAt: new Date(),
        });
      } finally {
        activeControllers.delete(processingJobId);
        if (!published) {
          await MediaAssetModel.deleteMany({ _id: { $in: generatedIds }, projectId, ownerId: userId });
          await Promise.allSettled([...cloudKeys].map((key) => getPrivateSourceStorage(key)?.remove(key)));
          await Promise.allSettled([...generatedKeys].map((key) => storage.deleteKey(key)));
        }
      }
    },
    { connection: redisConn, concurrency }
  );

  // 4. Render & Export Worker
  const objectStorage = getPrivateExportStorage();
  const renderWorker = new Worker(
    'render-export',
    async (job: Job<{ processingJobId: string; projectId: string; userId: string; options: ExportRequest }>) => {
      const { processingJobId, projectId, userId, options } = job.data;
      const controller = new AbortController();
      const queueJobId = job.id;
      if (!queueJobId) throw new Error('Render queue ID missing');
      const controllerId = processingJobId + '/' + queueJobId;
      activeControllers.set(controllerId, controller);
      const writeState = (patch: Parameters<typeof updateJobState>[2]) => updateJobState(processingJobId, userId, patch, queueJobId);
      const staleOrCancelled = async () => !await ProcessingJobModel.exists({
        _id: processingJobId, ownerId: userId, bullJobId: queueJobId, status: { $in: ['queued', 'active'] },
      });
      let workDir: string | undefined;
      let unpublishedPath: string | undefined;
      let unpublishedObject: string | undefined;

      try {
        if (await staleOrCancelled()) {
          throw new Error('Render job cancelled before start');
        }
        const existing = await RenderOutputModel.findOne({ projectId, ownerId: userId, jobId: processingJobId });
        if (existing) {
          await writeState({
            status: 'completed', progress: 100, stage: 'Export complete',
            result: { exportId: String(existing._id), qaPassed: existing.qaReport?.passed }, finishedAt: new Date(),
          });
          return;
        }
        workDir = await fs.mkdtemp(path.join(os.tmpdir(), `framenex-render-${processingJobId}-`));
        await writeState({
          status: 'active',
          progress: 2,
          stage: 'Preparing project & media assets',
          startedAt: new Date(),
        });

        const project = await ProjectModel.findOne({ _id: projectId, ownerId: userId });
        if (!project) throw new Error('Project not found');
        const request = await ProcessingJobModel.findOne({
          _id: processingJobId, projectId, ownerId: userId, type: 'render',
        }).select('payload');
        if (!request) throw new Error('Render request not found');
        const snapshot = TimelineDocumentSchema.parse(request.payload?.renderSnapshot ?? project.timeline);
        const timeline = options.clipId ? isolateClipForExport(snapshot, options.clipId) : snapshot;

        const aspectRatio = options.aspectRatio || timeline.aspectRatio || '16:9';
        const { width, height } = getDimensionsForExport(aspectRatio, options.resolution || '1080p');

        const exportKey = `exports/${userId}/${project._id}-${path.basename(workDir)}.${options.format}`;
        const outputPath = objectStorage ? path.join(workDir, `output.${options.format}`) : storage.resolveSafePath(exportKey);
        unpublishedPath = outputPath;
        await fs.mkdir(path.dirname(outputPath), { recursive: true });

        async function publishArtifact() {
          if (controller.signal.aborted || await staleOrCancelled()) throw new Error('Export cancelled before publication');
          if (!objectStorage) return;
          unpublishedObject = exportKey;
          await writeState({ progress: 98, stage: 'Uploading private export' });
          await objectStorage.upload(exportKey, outputPath, AbortSignal.any([controller.signal, AbortSignal.timeout(30 * 60_000)]));
          if (controller.signal.aborted || await staleOrCancelled()) throw new Error('Export cancelled before publication');
        }

        if (options.format === 'srt' || options.format === 'vtt' || options.format === 'ass' || options.format === 'otio' || options.format === 'json') {
          const references = options.format === 'otio' ? await MediaAssetModel.find({
            _id: { $in: [...new Set<string>(timeline.clips.flatMap((clip) => clip.mediaAssetId ? [clip.mediaAssetId] : []))] },
            ownerId: userId, workspaceId: project.workspaceId,
          }).select('originalFilename').lean() : [];
          const textData =
            options.format === 'srt'
              ? exportCaptionsToSRT(timeline)
              : options.format === 'vtt'
                ? exportCaptionsToVTT(timeline)
                : options.format === 'ass' ? buildAssSubtitles(timeline)
                  : options.format === 'otio' ? exportOpenTimelineIO(timeline,
                    new Map(references.map((asset) => [String(asset._id), String(asset.originalFilename)])))
                    : JSON.stringify(timeline, null, 2);
          await fs.writeFile(outputPath, textData, 'utf8');
          const stat = await fs.stat(outputPath);
          await publishArtifact();
          const outputDoc = await RenderOutputModel.create({
            _id: processingJobId,
            projectId: project._id,
            ownerId: userId,
            jobId: processingJobId,
            format: options.format,
            preset: options.preset,
            resolution: options.resolution,
            aspectRatio,
            storageKey: exportKey,
            storageBackend: objectStorage ? 's3' : 'local',
            sizeBytes: stat.size,
            durationMs: Math.round((getTimelineDurationTicks(timeline) / 30000) * 1000),
            encoderUsed: 'text',
            qaReport: { passed: true, checks: [{ name: 'Format Export', passed: true, severity: 'info', message: `Exported ${options.format.toUpperCase()}` }] },
          });
          unpublishedPath = undefined;
          unpublishedObject = undefined;
          await emitUserEvent(userId, 'export:completed', outputDoc.toObject());
          await writeState({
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
        const assets = await MediaAssetModel.find({ _id: { $in: mediaIds }, ownerId: userId, workspaceId: project.workspaceId });
        if (assets.length !== mediaIds.length) throw new Error('An export source is unavailable');
        const assetFileMap = new Map<string, { path: string; hasAudio: boolean; hasVideo: boolean; vp9Alpha?: boolean }>();
        for (const asset of assets) {
          const fullPath = await materializeMediaSource(asset, workDir, String(asset._id), controller.signal);
          assetFileMap.set(String(asset._id), {
            path: fullPath,
            vp9Alpha: asset.license?.source === 'foreground-video',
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
            void writeState({ progress: pct, stage });
          }
        );

        await writeState({ progress: 96, stage: 'Running deterministic QA audit' });
        const expectedMs = Math.round((getTimelineDurationTicks(timeline) / 30000) * 1000);
        const qaReport = await runDeterministicQA(
          outputPath,
          expectedMs,
          width,
          height,
          options.format === 'mp3' || options.format === 'wav'
        );

        const stat = await fs.stat(outputPath);
        await publishArtifact();
        const outputDoc = await RenderOutputModel.create({
          _id: processingJobId,
          projectId: project._id,
          ownerId: userId,
          jobId: processingJobId,
          format: options.format,
          preset: options.preset,
          resolution: options.resolution,
          aspectRatio,
          storageKey: exportKey,
          storageBackend: objectStorage ? 's3' : 'local',
          sizeBytes: stat.size,
          durationMs: renderRes.durationMs,
          encoderUsed: renderRes.encoderUsed,
          qaReport,
        });

        unpublishedPath = undefined;
        unpublishedObject = undefined;
        await NotificationModel.create({
          userId,
          title: 'Export Ready',
          message: `"${project.title}" (${options.format.toUpperCase()} ${options.resolution}) rendered via ${renderRes.encoderUsed}.`,
          projectId: project._id,
        });

        await emitUserEvent(userId, 'export:completed', outputDoc.toObject());
        await writeState({
          status: 'completed',
          progress: 100,
          stage: 'Export complete',
          result: { exportId: String(outputDoc._id), qaPassed: qaReport.passed },
          finishedAt: new Date(),
        });
      } catch (err: unknown) {
        const cancelled = controller.signal.aborted || (await staleOrCancelled());
        if (!cancelled && (err as { code?: number } | null)?.code === 11000) {
          const published = await RenderOutputModel.findOne({ _id: processingJobId, projectId, ownerId: userId });
          if (published) {
            await writeState({
              status: 'completed', progress: 100, stage: 'Export complete',
              result: { exportId: String(published._id), qaPassed: published.qaReport?.passed },
              finishedAt: new Date(),
            });
            return;
          }
        }
        if (!cancelled && job.attemptsMade + 1 < (job.opts.attempts ?? 1)) {
          await writeState({ status: 'queued', stage: 'Waiting to retry render' });
          throw err;
        }
        await writeState({
          status: cancelled ? 'cancelled' : 'failed',
          stage: cancelled ? 'Cancelled by user' : 'Render failed',
          errorMessage: err instanceof Error ? err.message : 'Unknown worker error',
          finishedAt: new Date(),
        });
        if (!cancelled) throw err;
      } finally {
        activeControllers.delete(controllerId);
        if (unpublishedObject && objectStorage) await objectStorage.remove(unpublishedObject).catch(() => undefined);
        if (unpublishedPath) await fs.rm(unpublishedPath, { force: true }).catch(() => undefined);
        if (workDir) await fs.rm(workDir, { recursive: true, force: true }).catch(() => undefined);
      }
    },
    { connection: redisConn, concurrency }
  );

  for (const w of [ingestWorker, analyzeWorker, aiWorker, renderWorker]) {
    w.on('failed', async (job, err) => {
      const data = job?.data as { processingJobId?: string; userId?: string } | undefined;
      if (job && data?.processingJobId && data?.userId) {
        try {
          if (await job.getState() !== 'failed') return;
          await updateJobState(data.processingJobId, data.userId, {
            status: 'failed',
            stage: 'Job failed',
            errorMessage: err.message,
            finishedAt: new Date(),
          }, w === renderWorker ? job.id : undefined);
        } catch (error) {
          console.error('Unable to publish processing job failure', error);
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
