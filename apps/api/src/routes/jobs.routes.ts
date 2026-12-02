import { randomUUID } from 'node:crypto';
import { createReadStream, promises as fs } from 'node:fs';
import { Router, Response } from 'express';
import { ExportRequestSchema } from '@framenex/shared';
import {
  ProcessingJobModel,
  ProjectModel,
  RenderOutputModel,
  isValidObjectId,
} from '../db/models.js';
import { parseByteRange } from '../middleware/byteRange.js';
import { AuthedRequest, requireAuth, requireOwnedProject } from '../middleware/auth.js';
import {
  QUEUE_NAMES,
  mediaAnalyzeQueue,
  mediaIngestQueue,
  publishJobCancel,
  renderExportQueue,
  aiTasksQueue,
} from '../queues/queues.js';
import { getPrivateExportStorage, storage } from '../storage/storageAdapter.js';

export const jobsRouter = Router();
jobsRouter.use(requireAuth);

jobsRouter.get('/jobs', async (req: AuthedRequest, res: Response) => {
  const projectId = typeof req.query.projectId === 'string' ? req.query.projectId : undefined;
  const filter: Record<string, unknown> = { ownerId: req.user!.id };
  if (projectId && isValidObjectId(projectId)) filter.projectId = projectId;
  const jobs = await ProcessingJobModel.find(filter).select('-payload.renderSnapshot').sort({ createdAt: -1 }).limit(60).lean();
  res.json({ jobs });
});

jobsRouter.get('/jobs/:jobId', async (req: AuthedRequest, res: Response) => {
  const jobId = String(req.params.jobId);
  if (!isValidObjectId(jobId)) {
    res.status(400).json({ error: 'Invalid job id' });
    return;
  }
  const job = await ProcessingJobModel.findById(jobId).select('-payload.renderSnapshot').lean() as { ownerId?: unknown } | null;
  if (!job) {
    res.status(404).json({ error: 'Job not found' });
    return;
  }
  if (String(job.ownerId) !== req.user!.id && req.user!.role !== 'admin') {
    res.status(403).json({ error: 'Access denied' });
    return;
  }
  res.json({ job });
});

jobsRouter.post('/jobs/:jobId/cancel', async (req: AuthedRequest, res: Response) => {
  const jobId = String(req.params.jobId);
  if (!isValidObjectId(jobId)) {
    res.status(400).json({ error: 'Invalid job id' });
    return;
  }
  const job = await ProcessingJobModel.findById(jobId).select('-payload.renderSnapshot');
  if (!job) {
    res.status(404).json({ error: 'Job not found' });
    return;
  }
  if (String(job.ownerId) !== req.user!.id && req.user!.role !== 'admin') {
    res.status(403).json({ error: 'Access denied' });
    return;
  }
  if (job.status === 'completed' || job.status === 'cancelled') {
    res.json({ job });
    return;
  }

  const cancelled = await ProcessingJobModel.findOneAndUpdate(
    { _id: job._id, bullJobId: job.bullJobId, status: { $in: ['queued', 'active'] } },
    { $set: { status: 'cancelled', stage: 'Cancelled by user', finishedAt: new Date() } },
    { new: true, projection: { 'payload.renderSnapshot': 0 } },
  );
  if (!cancelled) {
    res.json({ job: await ProcessingJobModel.findById(jobId).select('-payload.renderSnapshot') });
    return;
  }
  await publishJobCancel(jobId, job.type === 'render' ? cancelled.bullJobId ?? undefined : undefined);
  res.json({ job: cancelled });
});

jobsRouter.post('/jobs/:jobId/retry', async (req: AuthedRequest, res: Response) => {
  const jobId = String(req.params.jobId);
  if (!isValidObjectId(jobId)) {
    res.status(400).json({ error: 'Invalid job id' });
    return;
  }
  const job = await ProcessingJobModel.findById(jobId).select('-payload.renderSnapshot');
  if (!job) {
    res.status(404).json({ error: 'Job not found' });
    return;
  }
  if (String(job.ownerId) !== req.user!.id && req.user!.role !== 'admin') {
    res.status(403).json({ error: 'Access denied' });
    return;
  }

  if (job.status !== 'failed' && (job.status !== 'cancelled' || job.type === 'prompt-to-video')) {
    res.status(409).json({ error: 'This job cannot be retried in its current state' });
    return;
  }

  const renderQueueId = job.type === 'render' ? `${jobId}-${randomUUID()}` : undefined;
  const queued = await ProcessingJobModel.findOneAndUpdate(
    { _id: job._id, status: job.status },
    { $set: { status: 'queued', progress: 0, stage: 'Re-queued for retry', errorMessage: null, finishedAt: null,
      ...(renderQueueId ? { bullJobId: renderQueueId } : {}) } },
    { new: true, projection: { 'payload.renderSnapshot': 0 } },
  );
  if (!queued) {
    res.status(409).json({ error: 'Job state changed. Refresh before retrying.' });
    return;
  }

  const payload = {
    processingJobId: String(job._id),
    projectId: job.projectId ? String(job.projectId) : undefined,
    mediaAssetId: job.mediaAssetId ? String(job.mediaAssetId) : undefined,
    userId: String(job.ownerId),
    ...(job.queueName === QUEUE_NAMES.RENDER_EXPORT ? { options: job.payload?.options } : job.payload || {}),
  };

  try {
    if (job.queueName === QUEUE_NAMES.RENDER_EXPORT) {
      await renderExportQueue.add('render-export', payload, { jobId: renderQueueId, attempts: 2, backoff: { type: 'exponential', delay: 3000 } });
    } else if (job.queueName === QUEUE_NAMES.MEDIA_INGEST) {
      await mediaIngestQueue.add('ingest-media', payload);
    } else if (job.queueName === QUEUE_NAMES.MEDIA_ANALYZE) {
      await mediaAnalyzeQueue.add('analyze-media', payload);
    } else if (job.queueName === QUEUE_NAMES.AI_TASKS) {
      await aiTasksQueue.add(job.type === 'thumbnail-studio' || job.type === 'motion-track' || job.type === 'multicam-sync' || job.type === 'dubbing-studio' || job.type === 'avatar-studio' ? job.type : job.type === 'ai-edit' ? 'project-edit' : 'prompt-to-video', payload);
    } else {
      throw new Error('Unknown processing queue');
    }
  } catch (error) {
    await ProcessingJobModel.updateOne({ _id: job._id, status: 'queued' }, {
      $set: { status: 'failed', stage: 'Retry could not be queued', finishedAt: new Date() },
    });
    throw error;
  }

  res.json({ job: queued });
});

jobsRouter.post('/projects/:id/export', requireOwnedProject, async (req: AuthedRequest, res: Response) => {
  const parsed = ExportRequestSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid export configuration', details: parsed.error.flatten() });
    return;
  }

  const project = req.project!;
  if (!project.timeline?.clips?.length) {
    res.status(400).json({ error: 'Timeline is empty — add at least one clip before exporting' });
    return;
  }
  if (parsed.data.clipId && !project.timeline.clips.some((clip: { id: string }) => clip.id === parsed.data.clipId)) {
    res.status(404).json({ error: 'Selected export clip is unavailable' });
    return;
  }

  // Prevent duplicate simultaneous identical export jobs
  const activeExport = await ProcessingJobModel.findOne({
    projectId: project._id,
    ownerId: req.user!.id,
    type: 'render',
    status: { $in: ['queued', 'active'] },
  }).select('-payload.renderSnapshot');
  if (activeExport) {
    res.status(409).json({
      error: 'An export job is already active for this project',
      job: activeExport,
    });
    return;
  }

  const jobDoc = await ProcessingJobModel.create({
    queueName: QUEUE_NAMES.RENDER_EXPORT,
    type: 'render',
    projectId: project._id,
    ownerId: req.user!.id,
    status: 'queued',
    progress: 0,
    stage: 'Queued for rendering',
    payload: { options: parsed.data, renderSnapshot: project.timeline },
  });

  const jobId = String(jobDoc._id);
  await ProcessingJobModel.updateOne({ _id: jobId }, { $set: { bullJobId: jobId } });
  try {
    await renderExportQueue.add(
      'render-export',
      { processingJobId: jobId, projectId: String(project._id), userId: req.user!.id, options: parsed.data },
      { jobId, attempts: 2, backoff: { type: 'exponential', delay: 3000 } },
    );
  } catch {
    await ProcessingJobModel.updateOne({ _id: jobId, status: 'queued' }, {
      $set: { status: 'failed', stage: 'Export queue unavailable', finishedAt: new Date() },
    });
    res.status(503).json({ error: 'Export queue unavailable' });
    return;
  }

  const { payload: _payload, ...job } = jobDoc.toObject();
  res.status(202).json({ job: { ...job, bullJobId: jobId } });
});

jobsRouter.get('/projects/:id/exports', requireOwnedProject, async (req: AuthedRequest, res: Response) => {
  const exportsList = await RenderOutputModel.find({
    projectId: req.project!._id,
    ownerId: req.user!.id,
  })
    .sort({ createdAt: -1 })
    .limit(30)
    .lean();
  res.json({ exports: exportsList });
});

jobsRouter.get('/exports/:exportId/download', async (req: AuthedRequest, res: Response) => {
  const exportId = String(req.params.exportId);
  if (!isValidObjectId(exportId)) {
    res.status(400).json({ error: 'Invalid export id' });
    return;
  }
  const output = await RenderOutputModel.findById(exportId);
  if (!output) {
    res.status(404).json({ error: 'Export not found' });
    return;
  }
  if (String(output.ownerId) !== req.user!.id && req.user!.role !== 'admin') {
    res.status(403).json({ error: 'Access denied' });
    return;
  }

  let source: { stream: import('node:stream').Readable; size: number };
  if (output.storageBackend === 's3') {
    const controller = new AbortController();
    res.once('close', () => controller.abort());
    try {
      const objects = getPrivateExportStorage();
      if (!objects) throw new Error('Object storage disabled');
      source = await objects.open(output.storageKey, controller.signal);
    } catch (error) {
      if (controller.signal.aborted) return;
      const missing = (error as { name?: string }).name === 'NoSuchKey';
      res.status(missing ? 404 : 503).json({ error: missing ? 'Export file missing from storage' : 'Export storage unavailable' });
      return;
    }
  } else {
    const filePath = storage.resolveSafePath(output.storageKey);
    const stat = await fs.stat(filePath).catch(() => null);
    if (!stat) {
      res.status(404).json({ error: 'Export file missing from storage' });
      return;
    }
    source = { stream: createReadStream(filePath), size: stat.size };
  }

  const mimeMap: Record<string, string> = {
    mp4: 'video/mp4',
    webm: 'video/webm',
    mp3: 'audio/mpeg',
    wav: 'audio/wav',
    gif: 'image/gif',
    srt: 'application/x-subrip',
    vtt: 'text/vtt',
    ass: 'text/x-ssa',
    otio: 'application/json',
    json: 'application/json',
  };
  res.setHeader('Content-Type', mimeMap[output.format] || 'application/octet-stream');
  res.setHeader('Content-Length', source.size);
  res.setHeader('Content-Disposition', `attachment; filename="framenex-export-${output._id}.${output.format}"`);
  res.once('close', () => source.stream.destroy());
  source.stream.on('error', (error) => res.destroy(error)).pipe(res);
});

jobsRouter.get('/exports/:exportId/review-stream', async (req: AuthedRequest, res: Response) => {
  const exportId = String(req.params.exportId);
  if (!isValidObjectId(exportId)) { res.status(404).end(); return; }
  const output = await RenderOutputModel.findOne({ _id: exportId, format: { $in: ['mp4', 'webm'] } });
  if (!output || !await ProjectModel.exists({
    _id: output.projectId, ownerId: output.ownerId, 'reviewPlayback.exportId': exportId, trashedAt: null,
    $or: [{ ownerId: req.user!.id }, { reviewerIds: req.user!.id }],
  })) { res.status(404).end(); return; }

  const size = output.sizeBytes;
  const range = req.headers.range === undefined ? undefined : parseByteRange(req.headers.range, size);
  if (range === null) {
    res.status(416).setHeader('Content-Range', 'bytes */' + size).end();
    return;
  }
  const { start, end } = range ?? {};
  const partial = start !== undefined && end !== undefined;
  const length = partial ? end! - start! + 1 : size;
  const controller = new AbortController();
  res.once('close', () => controller.abort());
  let stream: import('node:stream').Readable;
  try {
    if (output.storageBackend === 's3') {
      const objects = getPrivateExportStorage();
      if (!objects) throw new Error('Object storage disabled');
      const remote = await objects.open(output.storageKey, controller.signal, partial ? 'bytes=' + start + '-' + end : undefined);
      if (remote.size !== length) { remote.stream.destroy(); throw new Error('Unexpected cloud response length'); }
      stream = remote.stream;
    } else {
      const filePath = storage.resolveSafePath(output.storageKey);
      await fs.access(filePath);
      stream = createReadStream(filePath, { start, end });
    }
  } catch {
    if (!controller.signal.aborted) res.status(503).json({ error: 'Review video storage unavailable' });
    return;
  }
  res.once('close', () => stream.destroy());
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  res.setHeader('Content-Type', output.format === 'mp4' ? 'video/mp4' : 'video/webm');
  res.setHeader('Content-Length', length);
  res.setHeader('Accept-Ranges', 'bytes');
  if (partial) res.setHeader('Content-Range', 'bytes ' + start + '-' + end + '/' + size);
  res.status(partial ? 206 : 200);
  stream.on('error', (error) => res.destroy(error)).pipe(res);
});
