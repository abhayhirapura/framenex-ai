import { createReadStream, promises as fs } from 'node:fs';
import { Router, Response } from 'express';
import { ExportRequestSchema } from '@framenex/shared';
import {
  ProcessingJobModel,
  RenderOutputModel,
  isValidObjectId,
} from '../db/models.js';
import { AuthedRequest, requireAuth, requireOwnedProject } from '../middleware/auth.js';
import {
  QUEUE_NAMES,
  mediaAnalyzeQueue,
  mediaIngestQueue,
  publishJobCancel,
  renderExportQueue,
  aiTasksQueue,
} from '../queues/queues.js';
import { storage } from '../storage/storageAdapter.js';

export const jobsRouter = Router();
jobsRouter.use(requireAuth);

jobsRouter.get('/jobs', async (req: AuthedRequest, res: Response) => {
  const projectId = typeof req.query.projectId === 'string' ? req.query.projectId : undefined;
  const filter: Record<string, unknown> = { ownerId: req.user!.id };
  if (projectId && isValidObjectId(projectId)) filter.projectId = projectId;
  const jobs = await ProcessingJobModel.find(filter).sort({ createdAt: -1 }).limit(60).lean();
  res.json({ jobs });
});

jobsRouter.get('/jobs/:jobId', async (req: AuthedRequest, res: Response) => {
  const jobId = String(req.params.jobId);
  if (!isValidObjectId(jobId)) {
    res.status(400).json({ error: 'Invalid job id' });
    return;
  }
  const job = await ProcessingJobModel.findById(jobId).lean() as { ownerId?: unknown } | null;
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
  const job = await ProcessingJobModel.findById(jobId);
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

  job.status = 'cancelled';
  job.stage = 'Cancelled by user';
  job.finishedAt = new Date();
  await job.save();
  await publishJobCancel(String(job._id));

  res.json({ job });
});

jobsRouter.post('/jobs/:jobId/retry', async (req: AuthedRequest, res: Response) => {
  const jobId = String(req.params.jobId);
  if (!isValidObjectId(jobId)) {
    res.status(400).json({ error: 'Invalid job id' });
    return;
  }
  const job = await ProcessingJobModel.findById(jobId);
  if (!job) {
    res.status(404).json({ error: 'Job not found' });
    return;
  }
  if (String(job.ownerId) !== req.user!.id && req.user!.role !== 'admin') {
    res.status(403).json({ error: 'Access denied' });
    return;
  }

  if (job.type === 'ai-edit' && job.status !== 'failed' && job.status !== 'cancelled') {
    res.status(409).json({ error: 'Only failed or cancelled AI edits can be retried' });
    return;
  }

  job.status = 'queued';
  job.progress = 0;
  job.stage = 'Re-queued for retry';
  job.errorMessage = null;
  job.finishedAt = null;
  await job.save();

  const payload = {
    processingJobId: String(job._id),
    projectId: job.projectId ? String(job.projectId) : undefined,
    mediaAssetId: job.mediaAssetId ? String(job.mediaAssetId) : undefined,
    userId: String(job.ownerId),
    ...(job.payload || {}),
  };

  if (job.queueName === QUEUE_NAMES.RENDER_EXPORT) {
    await renderExportQueue.add('render-export', payload);
  } else if (job.queueName === QUEUE_NAMES.MEDIA_INGEST) {
    await mediaIngestQueue.add('ingest-media', payload);
  } else if (job.queueName === QUEUE_NAMES.MEDIA_ANALYZE) {
    await mediaAnalyzeQueue.add('analyze-media', payload);
  } else if (job.queueName === QUEUE_NAMES.AI_TASKS) {
    await aiTasksQueue.add(job.type === 'ai-edit' ? 'project-edit' : 'prompt-to-video', payload);
  }

  res.json({ job });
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

  // Prevent duplicate simultaneous identical export jobs
  const activeExport = await ProcessingJobModel.findOne({
    projectId: project._id,
    ownerId: req.user!.id,
    type: 'render',
    status: { $in: ['queued', 'active'] },
  });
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
    payload: { options: parsed.data },
  });

  const bullJob = await renderExportQueue.add(
    'render-export',
    {
      processingJobId: String(jobDoc._id),
      projectId: String(project._id),
      userId: req.user!.id,
      options: parsed.data,
    },
    { attempts: 2, backoff: { type: 'exponential', delay: 3000 } }
  );
  jobDoc.bullJobId = String(bullJob.id);
  await jobDoc.save();

  res.status(202).json({ job: jobDoc });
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

  const filePath = storage.resolveSafePath(output.storageKey);
  const stat = await fs.stat(filePath).catch(() => null);
  if (!stat) {
    res.status(404).json({ error: 'Export file missing from storage' });
    return;
  }

  const mimeMap: Record<string, string> = {
    mp4: 'video/mp4',
    webm: 'video/webm',
    mp3: 'audio/mpeg',
    wav: 'audio/wav',
    gif: 'image/gif',
    srt: 'application/x-subrip',
    vtt: 'text/vtt',
    json: 'application/json',
  };
  res.setHeader('Content-Type', mimeMap[output.format] || 'application/octet-stream');
  res.setHeader('Content-Length', stat.size);
  res.setHeader('Content-Disposition', `attachment; filename="framenex-export-${output._id}.${output.format}"`);
  createReadStream(filePath).on('error', (error) => res.destroy(error)).pipe(res);
});
