import crypto from 'node:crypto';
import { Router, Response } from 'express';
import { AvatarRequestSchema, getAvatarProfiles } from '@framenex/ai-engine';
import { z } from 'zod';
import {
  AIEditPlanSchema,
  AutopilotModeSchema,
  PromptToVideoInputSchema,
  MotionTrackInputSchema,
  MulticamSyncInputSchema,
  ThumbnailInputSchema,
  DubbingInputSchema,
  msToTicks,
  ticksToMs,
} from '@framenex/shared';
import {
  getLLMProviderStatus,
  mapAssetTiming,
  planPodcastEpisode,
  executeValidatedEditPlan,
  searchTranscriptSegments,
  searchWithLocalEmbeddings,
  rankWithLocalEmbeddings,
  detectEditorialInsights,
  type TranscriptWord,
  type VisualIndexEntry,
  selectProjectHighlights,
  type AssetTiming,
} from '@framenex/ai-engine';
import { applyOperation, createDefaultTimeline, getTimelineDurationTicks, TimelineValidationError } from '@framenex/timeline-engine';
import {
  AIConversationModel,
  MediaAssetModel,
  ProcessingJobModel,
  ProjectModel,
  TimelineVersionModel,
  TranscriptModel,
  UserModel,
  WorkspaceModel,
} from '../db/models.js';
import { editInputSchema, executePlanWithAssets, runProjectEdit } from '../services/aiEdit.js';
import { AuthedRequest, requireAuth, requireOwnedProject } from '../middleware/auth.js';
import { QUEUE_NAMES, aiTasksQueue, mediaAnalyzeQueue } from '../queues/queues.js';
import { storage } from '../storage/storageAdapter.js';
import { consumeAIRequest, getAIRequestBudget } from '../middleware/aiBudget.js';

export const aiRouter = Router();
aiRouter.use(requireAuth);
aiRouter.get('/budget', getAIRequestBudget);

aiRouter.post('/projects/:id/podcast-notes', requireOwnedProject, consumeAIRequest, async (req: AuthedRequest, res: Response, next) => {
  const controller = new AbortController();
  res.once('close', () => controller.abort());
  try {
    const project = req.project!;
    const ownerId = req.user!.id;
    const revision = project.__v ?? 0;
    if (String(project.ownerId) !== ownerId) { res.status(403).json({ error: 'Only the owner can create episode notes' }); return; }
    if (req.body?.consent !== true) { res.status(400).json({ error: 'Consent to share transcript excerpts is required' }); return; }
    if (req.body?.revision !== revision) { res.status(409).json({ error: 'Reload the latest timeline before generating notes' }); return; }
    const ids = [...new Set<string>((project.timeline.clips || []).flatMap((clip: { mediaAssetId?: string }) =>
      typeof clip.mediaAssetId === 'string' && /^[a-f0-9]{24}$/i.test(clip.mediaAssetId) ? [clip.mediaAssetId] : []))].slice(0, 48);
    const tracks = await TranscriptModel.find({ mediaAssetId: { $in: ids }, ownerId,
      provider: { $exists: true, $ne: 'speech_activity_fallback' },
    }).select('mediaAssetId segments').lean();
    const cues = mapAssetTiming(project.timeline, tracks.map((track) => ({
      mediaAssetId: String(track.mediaAssetId), transcripts: track.segments ?? [], silences: [],
    })), (asset) => asset.transcripts);
    if (!cues.length) { res.status(422).json({ error: 'Transcribe an audio or video clip in this timeline first' }); return; }
    const episode = await planPodcastEpisode(cues, controller.signal);
    if (controller.signal.aborted) return;
    if (!episode) { res.status(503).json({ error: 'Episode notes require a working AI Director provider' }); return; }
    res.json({ episode, revision });
  } catch (error) {
    if (!controller.signal.aborted) next(error);
  }
});

aiRouter.get('/avatar/profiles', (req: AuthedRequest, res) => {
  res.json({ profiles: getAvatarProfiles(req.user!.id) });
});

aiRouter.post('/projects/:id/avatar', requireOwnedProject, consumeAIRequest, async (req: AuthedRequest, res: Response) => {
  const input = AvatarRequestSchema.safeParse(req.body);
  if (!input.success) { res.status(400).json({ error: 'Choose an avatar profile, provide a script and confirm consent' }); return; }
  if (!getAvatarProfiles(req.user!.id).some(({ id }) => id === input.data.profileId)) {
    res.status(503).json({ error: 'Avatar generation is unavailable for this profile' });
    return;
  }
  const project = req.project!;
  if (String(project.ownerId) !== req.user!.id || project.trashedAt) { res.status(404).json({ error: 'Project unavailable' }); return; }
  const jobId = crypto.randomBytes(12).toString('hex');
  try {
    const job = await ProcessingJobModel.create({
      _id: jobId, bullJobId: jobId, ownerId: req.user!.id, projectId: project._id,
      type: 'avatar-studio', queueName: QUEUE_NAMES.AI_TASKS, stage: 'Queued for Avatar Studio',
      payload: { input: input.data },
    });
    await aiTasksQueue.add('avatar-studio', {
      processingJobId: jobId, projectId: String(project._id), userId: req.user!.id, input: input.data,
    }, { jobId, attempts: 1 });
    res.status(202).json({ job: { _id: job._id, status: job.status, stage: job.stage } });
  } catch {
    await ProcessingJobModel.updateOne({ _id: jobId, status: 'queued' }, {
      $set: { status: 'failed', stage: 'Avatar queue unavailable', finishedAt: new Date() },
    }).catch(() => undefined);
    res.status(503).json({ error: 'Avatar queue unavailable' });
  }
});

aiRouter.get('/providers', (_req, res: Response) => {
  res.json({
    llm: getLLMProviderStatus(),
    stt: process.env.GROQ_API_KEY
      ? 'groq_whisper'
      : process.env.OPENAI_API_KEY
        ? 'openai_whisper'
        : process.env.WHISPER_BIN_PATH
          ? 'local_whisper'
          : 'speech_activity_fallback',
    tts: process.env.ELEVENLABS_API_KEY
      ? 'elevenlabs'
      : process.env.OPENAI_API_KEY
        ? 'openai'
        : 'macos_say',
    stock: {
      pexels: Boolean(process.env.PEXELS_API_KEY),
      pixabay: Boolean(process.env.PIXABAY_API_KEY),
    },
    generativeVideo: {
      runway: Boolean(process.env.RUNWAY_API_KEY),
      replicate: Boolean(process.env.REPLICATE_API_TOKEN),
    },
  });
});

aiRouter.get('/projects/:id/footage-search', requireOwnedProject, async (req: AuthedRequest, res: Response) => {
  const parsed = z.object({ q: z.string().trim().min(1).max(300), insights: z.literal('1').optional(), mode: z.enum(['transcript', 'visual']).default('transcript') }).safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: 'A search query is required' });
    return;
  }

  const project = req.project!;
  const clipAssetIds = Array.from(new Set<string>(project.timeline.clips
    .flatMap((clip: { mediaAssetId?: string }) => clip.mediaAssetId && /^[a-f0-9]{24}$/i.test(clip.mediaAssetId)
      ? [clip.mediaAssetId] : []))).slice(0, 40);
  const assets = await MediaAssetModel.find({
    ownerId: req.user!.id, workspaceId: project.workspaceId,
    $or: [{ projectId: project._id }, { _id: { $in: clipAssetIds } }],
  }).select('originalFilename kind metadata thumbnailStorageKey analysis.scenes analysis.visualSamples analysis.visualLabels').sort({ _id: 1 }).limit(40).lean<{
    _id: object; originalFilename: string; kind: 'video' | 'audio'; metadata: { durationMs: number }; thumbnailStorageKey?: string; analysis?: { visualLabels?: VisualIndexEntry[]; scenes?: { timestampMs: number; score: number }[]; visualSamples?: { timestampMs: number; meanLuma: number; darkFraction: number; brightFraction: number; meanEdgeDifference: number }[] };
  }[]>();
  if (parsed.data.mode === 'visual') {
    const tokenize = (value: string) => value.normalize('NFKC').toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
    const terms = [...new Set(tokenize(parsed.data.q))];
    const groups = assets.map((asset) => (asset.analysis?.visualLabels ?? []).slice(0, 8).flatMap((label) => {
      if (!label || typeof label.description !== 'string' || !Array.isArray(label.objects) || !Number.isFinite(label.timestampMs)) return [];
      const vocab = new Set(tokenize([label.description, label.scene, ...label.objects].join(' ')));
      const matchingTerms = terms.filter((term) => vocab.has(term));
      const durationMs = asset.metadata?.durationMs ?? 0;
      if (label.timestampMs < 0 || label.timestampMs >= durationMs) return [];
      return [{
        id: `frame-${label.timestampMs}`, text: label.description,
        startMs: Math.max(0, label.timestampMs - 1000), endMs: Math.min(durationMs, label.timestampMs + 1000),
        model: label.model, scene: label.scene, objects: label.objects, matchingTerms,
        asset: { _id: String(asset._id), originalFilename: asset.originalFilename, kind: asset.kind, durationMs,
          hasThumbnail: Boolean(asset.thumbnailStorageKey) },
      }];
    }));
    const semantic = await rankWithLocalEmbeddings(parsed.data.q, groups,
      (hit) => [hit.text, hit.scene, ...hit.objects].join(' '));
    const results = semantic ? semantic.results.filter(({ similarity }) => similarity > 0) :
      groups.flat().filter(({ matchingTerms }) => matchingTerms.length)
        .sort((left, right) => right.matchingTerms.length - left.matchingTerms.length || left.startMs - right.startMs)
        .slice(0, 20);
    res.json({ method: semantic ? 'visual_embeddings' : 'visual_label_match', assetLimit: 40,
      ...(semantic ? { model: semantic.model, candidateCount: semantic.candidateCount } : {}), results });
    return;
  }

  const transcripts = await TranscriptModel.find({
    ownerId: req.user!.id, mediaAssetId: { $in: assets.map((asset) => asset._id) },
    provider: { $in: ['groq_whisper', 'openai_whisper', 'local_whisper'] },
  }).select({ mediaAssetId: 1, provider: 1, segments: { $slice: 500 } })
    .lean<{ mediaAssetId: object; provider: string; segments: { id: string; text: string; startMs: number; endMs: number; words?: TranscriptWord[] }[] }[]>();
  const byId = new Map(assets.map((asset) => [String(asset._id), asset]));
  const candidates = transcripts.map((document) => ({
    ...document, mediaAssetId: String(document.mediaAssetId), segments: document.segments ?? [],
  }));
  const semantic = await searchWithLocalEmbeddings(parsed.data.q, candidates);
  const results = (semantic?.results ?? searchTranscriptSegments(parsed.data.q, candidates)).map((result) => ({
    ...result,
    filename: byId.get(result.mediaAssetId)?.originalFilename,
    asset: byId.get(result.mediaAssetId) && {
      _id: result.mediaAssetId,
      originalFilename: byId.get(result.mediaAssetId)!.originalFilename,
      kind: byId.get(result.mediaAssetId)!.kind,
      durationMs: byId.get(result.mediaAssetId)!.metadata?.durationMs ?? 0,
      hasThumbnail: Boolean(byId.get(result.mediaAssetId)!.thumbnailStorageKey),
    },
    visualSamples: byId.get(result.mediaAssetId)?.analysis?.visualSamples?.filter((sample) =>
      sample.timestampMs >= result.startMs && sample.timestampMs <= result.endMs) ?? [],
    sceneCuts: byId.get(result.mediaAssetId)?.analysis?.scenes?.filter((scene) =>
      scene.timestampMs >= result.startMs && scene.timestampMs <= result.endMs).slice(0, 20) ?? [],
  }));
  res.json({
    method: semantic ? 'local_embeddings' : 'transcript_term_match',
    ...(semantic ? { model: semantic.model, candidateCount: semantic.candidateCount } : {}),
    ...(parsed.data.insights ? { insights: detectEditorialInsights(candidates) } : {}),
    assetLimit: 40, segmentLimitPerAsset: 500, results,
  });
});

aiRouter.get('/projects/:id/conversations', requireOwnedProject, async (req: AuthedRequest, res: Response) => {
  const conversations = await AIConversationModel.find({ projectId: req.project!._id, ownerId: req.user!.id })
    .sort({ updatedAt: -1 })
    .limit(20)
    .lean();
  res.json({ conversations });
});

aiRouter.post('/projects/:id/analyze', requireOwnedProject, consumeAIRequest, async (req: AuthedRequest, res: Response) => {
  const project = req.project!;
  const mediaIds = Array.from(
    new Set(
      (project.timeline.clips || [])
        .map((c: any) => c.mediaAssetId)
        .filter((id: unknown): id is string => typeof id === 'string')
    )
  );
  if (mediaIds.length === 0) {
    res.status(400).json({ error: 'Add media to the timeline before analyzing' });
    return;
  }

  const assets = await MediaAssetModel.find({
    _id: { $in: mediaIds.filter((id): id is string => typeof id === 'string' && /^[a-f0-9]{24}$/i.test(id)) },
    ownerId: req.user!.id, workspaceId: project.workspaceId, kind: { $in: ['audio', 'video'] },
  }).select('_id').sort({ _id: 1 }).limit(24);
  if (assets.length === 0) {
    res.status(400).json({ error: 'Add owned video or audio clips before analyzing footage' });
    return;
  }
  const jobs = [];
  for (const asset of assets) {
    const mediaId = String(asset._id);
    const pending = await ProcessingJobModel.findOne({
      type: 'analyze', mediaAssetId: asset._id, ownerId: req.user!.id, status: { $in: ['queued', 'active'] },
    });
    if (pending) {
      jobs.push(pending);
      continue;
    }
    const jobDoc = await ProcessingJobModel.create({
      queueName: QUEUE_NAMES.MEDIA_ANALYZE,
      type: 'analyze',
      projectId: project._id,
      mediaAssetId: mediaId,
      ownerId: req.user!.id,
      status: 'queued',
      progress: 0,
      stage: 'Queued for silence, scene & speech analysis',
      payload: { mediaAssetId: mediaId, projectId: String(project._id) },
    });
    const bullJob = await mediaAnalyzeQueue.add('analyze-media', {
      processingJobId: String(jobDoc._id),
      mediaAssetId: mediaId,
      projectId: String(project._id),
      userId: req.user!.id,
    });
    jobDoc.bullJobId = String(bullJob.id);
    await jobDoc.save();
    jobs.push(jobDoc);
  }

  res.status(202).json({ jobs });
});

aiRouter.post('/projects/:id/dub', requireOwnedProject, consumeAIRequest, async (req: AuthedRequest, res: Response) => {
  const parsed = DubbingInputSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Use 1–12 ordered, non-overlapping spoken lines with valid start and end times' });
    return;
  }
  const project = req.project!;
  const userId = req.user!.id;
  if (String(project.ownerId) !== userId) {
    res.status(403).json({ error: 'Only the project owner can create a dub' });
    return;
  }
  if (parsed.data.expectedRevision !== (project.__v ?? 0)) {
    res.status(409).json({ error: 'The timeline changed. Reload it before dubbing.' });
    return;
  }
  if (msToTicks(parsed.data.lines.at(-1)!.endMs) > getTimelineDurationTicks(project.timeline)) {
    res.status(400).json({ error: 'Timed lines must fit the current timeline' });
    return;
  }
  if (await ProcessingJobModel.exists({ ownerId: userId, projectId: project._id, type: 'dubbing-studio', status: { $in: ['queued', 'active'] } })) {
    res.status(409).json({ error: 'A dubbing job is already active for this project' });
    return;
  }
  const jobId = crypto.randomBytes(12).toString('hex');
  const job = await ProcessingJobModel.create({
    _id: jobId, bullJobId: jobId, ownerId: userId, projectId: project._id, type: 'dubbing-studio',
    queueName: QUEUE_NAMES.AI_TASKS, stage: 'Queued for dubbing', payload: { input: parsed.data },
  });
  try {
    await aiTasksQueue.add('dubbing-studio', { processingJobId: jobId, userId, projectId: String(project._id), input: parsed.data },
      { jobId, attempts: 1 });
  } catch {
    await ProcessingJobModel.updateOne({ _id: jobId, status: 'queued' }, { $set: {
      status: 'failed', stage: 'Unable to queue dubbing', finishedAt: new Date(),
    } });
    res.status(503).json({ error: 'Dubbing queue unavailable' });
    return;
  }
  res.status(202).json({ job });
});

aiRouter.post('/projects/:id/thumbnail', requireOwnedProject, consumeAIRequest, async (req: AuthedRequest, res: Response) => {
  const parsed = ThumbnailInputSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid thumbnail request' });
    return;
  }
  const onnxConfigured = Boolean(process.env.FOREGROUND_ONNX_PYTHON && process.env.FOREGROUND_ONNX_SCRIPT && process.env.FOREGROUND_ONNX_MODEL);
  if ((parsed.data.foregroundVideo && !onnxConfigured) ||
      (parsed.data.foregroundCutout && !onnxConfigured && !process.env.FOREGROUND_VISION_BIN)) {
    res.status(503).json({ error: 'Foreground extraction is not configured on this server' });
    return;
  }
  const project = req.project!;
  const userId = req.user!.id;
  if (String(project.ownerId) !== userId) {
    res.status(403).json({ error: 'Only the project owner can create thumbnails' });
    return;
  }
  if (parsed.data.expectedRevision !== (project.__v ?? 0)) {
    res.status(409).json({ error: 'The timeline changed. Reload it before creating a thumbnail.' });
    return;
  }
  const clip = project.timeline.clips.find((item: { id: string }) => item.id === parsed.data.clipId);
  if (!clip?.mediaAssetId || !['video', 'image'].includes(clip.kind) || clip.reversed || parsed.data.offsetTicks >= clip.durationTicks) {
    res.status(400).json({ error: 'Select a forward source video or image and put the playhead inside its clip' });
    return;
  }
  if (await ProcessingJobModel.exists({ ownerId: userId, projectId: project._id, type: 'thumbnail-studio', status: { $in: ['queued', 'active'] } })) {
    res.status(409).json({ error: 'A thumbnail job is already active for this project' });
    return;
  }
  if (parsed.data.foregroundVideo && clip.kind !== 'video') {
    res.status(400).json({ error: 'Choose a video clip for video background removal' });
    return;
  }
  const jobId = crypto.randomBytes(12).toString('hex');
  const job = await ProcessingJobModel.create({
    _id: jobId, bullJobId: jobId, ownerId: userId, projectId: project._id, type: 'thumbnail-studio',
    queueName: QUEUE_NAMES.AI_TASKS, stage: 'Queued for thumbnail composition', payload: { input: parsed.data },
  });
  try {
    await aiTasksQueue.add('thumbnail-studio', { processingJobId: jobId, userId, projectId: String(project._id), input: parsed.data },
      { jobId, attempts: 1 });
  } catch {
    await ProcessingJobModel.updateOne({ _id: jobId, status: 'queued' }, { $set: {
      status: 'failed', stage: 'Unable to queue thumbnail composition', finishedAt: new Date(),
    } });
    res.status(503).json({ error: 'Thumbnail queue unavailable' });
    return;
  }
  res.status(202).json({ job });
});

aiRouter.post('/projects/:id/motion-track', requireOwnedProject, consumeAIRequest, async (req: AuthedRequest, res: Response) => {
  const parsed = MotionTrackInputSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid motion tracking request' });
    return;
  }
  const project = req.project!;
  const userId = req.user!.id;
  if (String(project.ownerId) !== userId) {
    res.status(403).json({ error: 'Only the project owner can track footage' });
    return;
  }
  if (parsed.data.expectedRevision !== (project.__v ?? 0)) {
    res.status(409).json({ error: 'The timeline changed. Reload it before tracking.' });
    return;
  }
  const clip = project.timeline.clips.find((item: { id: string }) => item.id === parsed.data.clipId);
  if (!clip || clip.kind !== 'video' || !clip.mediaAssetId || clip.reversed || parsed.data.offsetTicks >= clip.durationTicks) {
    res.status(400).json({ error: 'Select a forward video clip and place the playhead inside it' });
    return;
  }
  if (await ProcessingJobModel.exists({ ownerId: userId, projectId: project._id, type: 'motion-track', status: { $in: ['queued', 'active'] } })) {
    res.status(409).json({ error: 'Motion tracking is already active for this project' });
    return;
  }
  const jobId = crypto.randomBytes(12).toString('hex');
  const job = await ProcessingJobModel.create({
    _id: jobId, bullJobId: jobId, ownerId: userId, projectId: project._id, type: 'motion-track',
    queueName: QUEUE_NAMES.AI_TASKS, stage: 'Queued for region tracking', payload: { input: parsed.data },
  });
  try {
    await aiTasksQueue.add('motion-track', { processingJobId: jobId, userId, projectId: String(project._id), input: parsed.data }, { jobId, attempts: 1 });
  } catch {
    await ProcessingJobModel.updateOne({ _id: jobId, status: 'queued' }, { $set: {
      status: 'failed', stage: 'Unable to queue region tracking', finishedAt: new Date(),
    } });
    res.status(503).json({ error: 'Motion tracking queue unavailable' });
    return;
  }
  res.status(202).json({ job });
});

aiRouter.post('/projects/:id/multicam-sync', requireOwnedProject, consumeAIRequest, async (req: AuthedRequest, res: Response) => {
  const parsed = MulticamSyncInputSchema.safeParse(req.body);
  const project = req.project!;
  const userId = req.user!.id;
  if (String(project.ownerId) !== userId) {
    res.status(403).json({ error: 'Only the project owner can analyze camera alignment' });
    return;
  }
  if (!parsed.success) {
    res.status(400).json({ error: 'Select two different camera clips' });
    return;
  }
  if (parsed.data.expectedRevision !== (project.__v ?? 0)) {
    res.status(409).json({ error: 'The timeline changed. Reload it before synchronizing.' });
    return;
  }
  if (await ProcessingJobModel.exists({ projectId: project._id, ownerId: userId, type: 'multicam-sync', status: { $in: ['queued', 'active'] } })) {
    res.status(409).json({ error: 'A camera alignment job is already active' });
    return;
  }
  const jobId = crypto.randomBytes(12).toString('hex');
  const job = await ProcessingJobModel.create({
    _id: jobId, bullJobId: jobId, ownerId: userId, projectId: project._id, type: 'multicam-sync',
    queueName: QUEUE_NAMES.AI_TASKS, stage: 'Queued for multicam audio alignment', payload: { input: parsed.data },
  });
  try {
    await aiTasksQueue.add('multicam-sync', { processingJobId: jobId, userId, projectId: String(project._id), input: parsed.data },
      { jobId, attempts: 1 });
  } catch {
    await ProcessingJobModel.updateOne({ _id: jobId, status: 'queued' }, { $set: {
      status: 'failed', stage: 'Unable to queue multicam audio alignment', finishedAt: new Date(),
    } });
    res.status(503).json({ error: 'Multicam alignment queue unavailable' });
    return;
  }
  res.status(202).json({ job });
});

aiRouter.post('/projects/:id/edit', requireOwnedProject, consumeAIRequest, async (req: AuthedRequest, res: Response) => {
  const parsed = editInputSchema.extend({ background: z.boolean().default(false) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid AI edit request', details: parsed.error.flatten() });
    return;
  }
  const project = req.project!;
  const userId = req.user!.id;
  const { background, ...input } = parsed.data;
  if (String(project.ownerId) !== userId) {
    res.status(403).json({ error: 'Only the project owner can start AI editing' });
    return;
  }
  if (input.expectedRevision !== undefined && input.expectedRevision !== (project.__v ?? 0)) {
    res.status(409).json({ error: 'Timeline changed. Reload it before planning an edit.' });
    return;
  }
  if (!background) {
    res.json(await runProjectEdit(project, userId, input));
    return;
  }

  const active = await ProcessingJobModel.exists({
    projectId: project._id, ownerId: userId, type: 'ai-edit', status: { $in: ['queued', 'active'] },
  });
  if (active) {
    res.status(409).json({ error: 'An AI edit is already queued for this project' });
    return;
  }
  const jobId = crypto.randomBytes(12).toString('hex');
  const request = { ...input, expectedRevision: project.__v ?? 0 };
  const job = await ProcessingJobModel.create({
    _id: jobId, bullJobId: jobId, ownerId: userId, projectId: project._id,
    type: 'ai-edit', queueName: QUEUE_NAMES.AI_TASKS, stage: 'Queued for AI editing',
    payload: { input: request },
  });
  try {
    await aiTasksQueue.add('project-edit', {
      processingJobId: jobId, userId, projectId: String(project._id), input: request,
    }, { jobId, attempts: 1 });
  } catch {
    await ProcessingJobModel.updateOne({ _id: jobId, status: 'queued' }, {
      $set: { status: 'failed', stage: 'Unable to queue AI edit', finishedAt: new Date() },
    });
    res.status(503).json({ error: 'AI editing queue is unavailable' });
    return;
  }
  res.status(202).json({ job });

});

aiRouter.post(['/projects/:id/apply-plan', '/projects/:id/preview-plan'], requireOwnedProject, consumeAIRequest, async (req: AuthedRequest, res: Response) => {
  const parsed = z.object({
    plan: AIEditPlanSchema,
    expectedRevision: z.number().int().nonnegative().optional(),
  }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid edit plan schema', details: parsed.error.flatten() });
    return;
  }

  const project = req.project!;
  if (parsed.data.expectedRevision !== undefined && parsed.data.expectedRevision !== (project.__v ?? 0)) {
    res.status(409).json({ error: 'Timeline changed since this plan was created. Generate a new plan.' });
    return;
  }
  const mediaIds = [...new Set<string>((project.timeline.clips || []).flatMap((clip: { mediaAssetId?: string }) =>
    clip.mediaAssetId && /^[a-f0-9]{24}$/i.test(clip.mediaAssetId) ? [clip.mediaAssetId] : []))].slice(0, 48);
  const assets = await MediaAssetModel.find({
    _id: { $in: mediaIds }, ownerId: req.user!.id, workspaceId: project.workspaceId,
  });
  const transcripts = await TranscriptModel.find({
    mediaAssetId: { $in: assets.map((asset) => asset._id) }, ownerId: req.user!.id,
  }).lean();
  const byAsset = new Map(transcripts.map((transcript) => [String(transcript.mediaAssetId), transcript.segments]));
  const assetTiming: AssetTiming[] = assets.map((asset) => ({
    mediaAssetId: String(asset._id),
    silences: asset.analysis?.silences ?? [],
    transcripts: byAsset.get(String(asset._id)) ?? [],
  }));

  if (req.path.endsWith('/preview-plan')) {
    const plan = parsed.data.plan;
    const versions = await TimelineVersionModel.find({
      projectId: project._id,
      versionNumber: { $in: plan.actions.flatMap((action) => action.tool === 'restore_version' ? [action.versionNumber] : []) },
    }).select('versionNumber timelineSnapshot').lean<{ versionNumber: number; timelineSnapshot: typeof project.timeline }[]>();
    const snapshots = new Map(versions.map((version) => [version.versionNumber, version.timelineSnapshot]));
    try {
      const result = executeValidatedEditPlan({
        timeline: project.timeline, plan, assetTiming,
        restoreSnapshot: (version) => snapshots.get(version) ?? null,
      });
      res.json({ timeline: result.timeline, revision: project.__v ?? 0, notes: result.appliedNotes,
        omitsGeneratedMusic: plan.actions.some((action) => action.tool === 'add_music') });
    } catch (error) {
      res.status(422).json({ error: error instanceof TimelineValidationError ? error.message : 'This edit plan cannot be previewed' });
    }
    return;
  }

  const execResult = await executePlanWithAssets({
    project,
    userId: req.user!.id,
    plan: parsed.data.plan,
    assetTiming,
    instruction: 'Applied reviewed AI plan',
  });

  res.json({ project, appliedNotes: execResult.appliedNotes, versionNumber: execResult.versionNumber });
});

aiRouter.post('/prompt-to-video', consumeAIRequest, async (req: AuthedRequest, res: Response) => {
  const parsed = PromptToVideoInputSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid Prompt-to-Video parameters', details: parsed.error.flatten() });
    return;
  }

  let workspace = await WorkspaceModel.findOne({ ownerId: req.user!.id });
  if (!workspace) {
    workspace = await WorkspaceModel.create({
      name: `${req.user!.name}'s Studio`,
      slug: `studio-${req.user!.id}`,
      ownerId: req.user!.id,
      members: [{ userId: req.user!.id, role: 'owner' }],
    });
  }

  const timeline = createDefaultTimeline({
    name: parsed.data.title || 'AI Prompt Video',
    aspectRatio: parsed.data.aspectRatio,
    fps: 30,
  });

  const project = await ProjectModel.create({
    workspaceId: workspace._id,
    ownerId: req.user!.id,
    title: parsed.data.title || `AI Video: ${parsed.data.prompt.slice(0, 48)}`,
    description: parsed.data.prompt,
    mode: 'prompt_to_video',
    aspectRatio: timeline.aspectRatio,
    fps: timeline.fps,
    width: timeline.width,
    height: timeline.height,
    activeVersionNumber: 1,
    timeline,
  });

  await TimelineVersionModel.create({
    projectId: project._id,
    ownerId: req.user!.id,
    versionNumber: 1,
    label: 'Initial Prompt Sequence',
    source: 'initial',
    operationSummary: 'Created from prompt-to-video request',
    timelineSnapshot: timeline,
  });

  const jobDoc = await ProcessingJobModel.create({
    queueName: QUEUE_NAMES.AI_TASKS,
    type: 'prompt_video',
    projectId: project._id,
    ownerId: req.user!.id,
    status: 'queued',
    progress: 0,
    stage: 'Queued for script, storyboard, TTS narration & timeline assembly',
    payload: parsed.data,
  });

  const bullJob = await aiTasksQueue.add('prompt-to-video', {
    processingJobId: String(jobDoc._id),
    projectId: String(project._id),
    userId: req.user!.id,
    input: parsed.data,
  });
  jobDoc.bullJobId = String(bullJob.id);
  await jobDoc.save();

  res.status(202).json({ project, job: jobDoc });
});

aiRouter.post('/projects/:id/shorts', requireOwnedProject, consumeAIRequest, async (req: AuthedRequest, res: Response) => {
  const schema = z.object({
    count: z.number().int().min(1).max(6).default(3),
    clipDurationSeconds: z.number().int().min(10).max(60).default(20),
    topic: z.string().trim().max(160).optional(),
  });
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid shorts generation parameters' });
    return;
  }

  const sourceProject = req.project!;
  const videoClips: { id: string; mediaAssetId: string; sourceStartTicks: number; durationTicks: number; speed: number }[] =
    (sourceProject.timeline.clips || [])
      .filter((clip: { kind: string; mediaAssetId?: string }) =>
        clip.kind === 'video' && typeof clip.mediaAssetId === 'string' && /^[a-f0-9]{24}$/i.test(clip.mediaAssetId))
      .slice(0, 48);
  if (videoClips.length === 0) {
    res.status(400).json({ error: 'Project must contain at least one video clip to generate Shorts' });
    return;
  }
  const assets = await MediaAssetModel.find({
    _id: { $in: videoClips.map(({ mediaAssetId }) => mediaAssetId) },
    ownerId: req.user!.id, workspaceId: sourceProject.workspaceId,
  }).select('originalFilename metadata.durationMs analysis.scenes').lean<{
    _id: object; originalFilename: string; metadata?: { durationMs: number }; analysis?: { scenes?: { timestampMs: number }[] };
  }[]>();
  type Speech = { startMs: number; endMs: number; text: string };
  const transcripts = await TranscriptModel.find({
    mediaAssetId: { $in: assets.map((asset) => asset._id) }, ownerId: req.user!.id,
    provider: { $in: ['groq_whisper', 'openai_whisper', 'local_whisper'] },
  }).select({ mediaAssetId: 1, segments: { $slice: 1000 } }).lean<{ mediaAssetId: object; segments?: Speech[] }[]>();
  const assetsById = new Map(assets.map((asset) => [String(asset._id), asset]));
  const speechById = new Map(transcripts.map((transcript) => [String(transcript.mediaAssetId), transcript.segments ?? []]));
  const sources = videoClips.flatMap((clip) => {
    const asset = assetsById.get(clip.mediaAssetId);
    if (!asset) return [];
    const startMs = ticksToMs(clip.sourceStartTicks ?? 0);
    const clipEnd = startMs + ticksToMs(Math.round(clip.durationTicks * (clip.speed ?? 1)));
    return [{
      clipId: clip.id, mediaAssetId: clip.mediaAssetId,
      source: { startMs, endMs: Math.min(asset.metadata?.durationMs || clipEnd, clipEnd) },
      speech: speechById.get(clip.mediaAssetId) ?? [],
      sceneCutsMs: (asset.analysis?.scenes ?? []).map((scene) => scene.timestampMs),
    }];
  });
  const highlights = selectProjectHighlights(sources, {
    durationMs: parsed.data.clipDurationSeconds * 1000, count: parsed.data.count, topic: parsed.data.topic,
  });
  if (highlights.length === 0) {
    res.status(400).json({ error: 'The selected source clip has no usable range' });
    return;
  }

  const shorts = [];
  for (let i = 0; i < highlights.length; i++) {
    const { startMs, durationMs: segDurMs, score, beginsNearSpeech, startsNearCut, topicMatches, mediaAssetId, clipId } = highlights[i];
    const asset = assetsById.get(mediaAssetId)!;
    const totalMs = asset.metadata?.durationMs || startMs + segDurMs;
    const timedSpeech = speechById.get(mediaAssetId) ?? [];

    let shortTimeline = createDefaultTimeline({
      name: `${sourceProject.title} — Short #${i + 1}`,
      aspectRatio: '9:16',
      fps: sourceProject.fps || 30,
    });

    shortTimeline = applyOperation(shortTimeline, {
      type: 'ADD_CLIP',
      clip: {
        id: `short-vid-${i + 1}`,
        trackId: 'track-video-1',
        mediaAssetId: String(asset._id),
        kind: 'video',
        label: `${asset.originalFilename} (Short ${i + 1})`,
        timelineStartTicks: 0,
        durationTicks: msToTicks(segDurMs),
        sourceStartTicks: msToTicks(startMs),
        sourceDurationTicks: msToTicks(totalMs),
        speed: 1,
        reversed: false,
        transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1, cropTop: 0, cropBottom: 0, cropLeft: 0, cropRight: 0 },
        audio: { volume: 1, muted: false, fadeInTicks: 0, fadeOutTicks: 0, normalizeLoudness: true, denoise: false, pan: 0 },
        colorGrade: { preset: 'vibrant', brightness: 0, contrast: 1.08, saturation: 1.15, warmth: 0, vignette: 0 },
        transitionIn: { type: 'fade_black', durationTicks: 6000 },
        transitionOut: { type: 'fade_black', durationTicks: 6000 },
        keyframes: [],
        groupId: null,
      },
    });

    // Carry over matching transcript segments shifted to short timeline 0
    const matchingSegs = timedSpeech.filter(
      (s: any) => s.endMs > startMs && s.startMs < startMs + segDurMs
    );
    for (let j = 0; j < matchingSegs.length; j++) {
      const seg = matchingSegs[j];
      const relStart = Math.max(0, seg.startMs - startMs);
      const relEnd = Math.min(segDurMs, seg.endMs - startMs);
      if (relEnd - relStart < 250) continue;
      shortTimeline = applyOperation(shortTimeline, {
        type: 'ADD_CLIP',
        clip: {
          id: `short-cap-${i + 1}-${j + 1}`,
          trackId: 'track-captions',
          mediaAssetId: null,
          kind: 'caption',
          label: seg.text.slice(0, 24),
          timelineStartTicks: msToTicks(relStart),
          durationTicks: msToTicks(relEnd - relStart),
          sourceStartTicks: 0,
          speed: 1,
          reversed: false,
          textOverlay: {
            text: seg.text,
            fontFamily: 'Inter',
            fontSize: 48,
            color: '#FACC15',
            backgroundColor: '#000000C0',
            position: 'bottom',
            bold: true,
            highlightColor: '#FFFFFF',
            animation: 'pop',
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
    }

    const shortProject = await ProjectModel.create({
      workspaceId: sourceProject.workspaceId,
      ownerId: req.user!.id,
      title: `${sourceProject.title} — Short #${i + 1}`,
      description: `Vertical 9:16 clip extracted from ${sourceProject.title} (${(startMs / 1000).toFixed(1)}s - ${((startMs + segDurMs) / 1000).toFixed(1)}s). Note: Heuristic segment selection.`,
      mode: 'shorts_reels',
      aspectRatio: '9:16',
      fps: shortTimeline.fps,
      width: 1080,
      height: 1920,
      folder: 'Shorts & Reels',
      activeVersionNumber: 1,
      timeline: shortTimeline,
    });
    await TimelineVersionModel.create({
      projectId: shortProject._id,
      ownerId: req.user!.id,
      versionNumber: 1,
      label: 'Generated Short',
      source: 'ai',
      operationSummary: 'Vertical 9:16 clip extraction',
      timelineSnapshot: shortTimeline,
    });

    shorts.push({
      project: shortProject,
      heuristicScoreNote: topicMatches ? 'Matches the requested topic in the transcript' :
        score > 0 ? 'Ranked by speech coverage and nearby scene cuts' : 'Selected from an available source range',
      selection: { mediaAssetId, clipId, sourceStartMs: startMs, durationMs: segDurMs, score, beginsNearSpeech, startsNearCut, topicMatches },
      suggestedTitle: `${sourceProject.title} — Part ${i + 1}`,
      suggestedHashtags: ['#shorts', '#reels', '#creator', '#framenex'],
    });
  }

  res.status(201).json({ shorts });
});
