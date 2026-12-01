import { Router, Response } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { CreateProjectSchema, TimelineOperationSchema } from '@framenex/shared';
import {
  applyOperations,
  TimelineValidationError,
  createDefaultTimeline,
  exportCaptionsToSRT,
  exportCaptionsToVTT,
} from '@framenex/timeline-engine';
import {
  AuditLogModel,
  BrandKitModel,
  NotificationModel,
  MediaAssetModel,
  isValidObjectId,
  ProjectModel,
  TimelineVersionModel,
  WorkspaceModel,
} from '../db/models.js';
import { AuthedRequest, requireAuth, requireOwnedProject } from '../middleware/auth.js';

export const projectsRouter = Router();
projectsRouter.use(requireAuth);

projectsRouter.get('/', async (req: AuthedRequest, res: Response) => {
  const trashed = req.query.trashed === 'true';
  const search = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  const folder = typeof req.query.folder === 'string' ? req.query.folder.trim() : '';

  const filter: Record<string, unknown> = {
    ownerId: req.user!.id,
    trashedAt: trashed ? { $ne: null } : null,
  };
  if (folder && folder !== 'All') filter.folder = folder;
  if (search) {
    filter.title = { $regex: search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
  }

  const projects = await ProjectModel.find(filter).sort({ isFavorite: -1, updatedAt: -1 }).limit(100).lean();
  res.json({ projects });
});

projectsRouter.post('/', async (req: AuthedRequest, res: Response) => {
  const parsed = CreateProjectSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid project payload', details: parsed.error.flatten() });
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
    name: parsed.data.title,
    aspectRatio: parsed.data.aspectRatio,
    fps: parsed.data.fps,
  });

  const project = await ProjectModel.create({
    workspaceId: workspace._id,
    ownerId: req.user!.id,
    title: parsed.data.title,
    description: parsed.data.description,
    mode: parsed.data.mode,
    aspectRatio: timeline.aspectRatio,
    fps: timeline.fps,
    width: timeline.width,
    height: timeline.height,
    folder: parsed.data.folder,
    activeVersionNumber: 1,
    timeline,
  });

  await TimelineVersionModel.create({
    projectId: project._id,
    ownerId: req.user!.id,
    versionNumber: 1,
    label: 'Initial Sequence',
    source: 'initial',
    operationSummary: 'Project created',
    timelineSnapshot: timeline,
  });

  res.status(201).json({ project });
});

projectsRouter.get('/brand-kits', async (req: AuthedRequest, res: Response) => {
  const brandKits = await BrandKitModel.find({ ownerId: req.user!.id }).sort({ updatedAt: -1 }).lean();
  res.json({ brandKits });
});

projectsRouter.post('/brand-kits', async (req: AuthedRequest, res: Response) => {
  const schema = z.object({
    name: z.string().min(1).max(80),
    primaryColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#6366F1'),
    accentColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#FACC15'),
    fontFamily: z.string().min(1).max(60).default('Inter'),
    watermarkText: z.string().max(60).default(''),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid brand kit', details: parsed.error.flatten() });
    return;
  }
  const kit = await BrandKitModel.create({ ownerId: req.user!.id, ...parsed.data });
  res.status(201).json({ brandKit: kit });
});

projectsRouter.get('/notifications', async (req: AuthedRequest, res: Response) => {
  const notifications = await NotificationModel.find({ userId: req.user!.id }).sort({ createdAt: -1 }).limit(30).lean();
  res.json({ notifications });
});

projectsRouter.get('/:id', requireOwnedProject, async (req: AuthedRequest, res: Response) => {
  res.json({ project: req.project });
});

projectsRouter.patch('/:id', requireOwnedProject, async (req: AuthedRequest, res: Response) => {
  const schema = z.object({
    title: z.string().min(1).max(120).optional(),
    description: z.string().max(500).optional(),
    folder: z.string().max(80).optional(),
    isFavorite: z.boolean().optional(),
    tags: z.array(z.string().max(40)).max(12).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid update payload' });
    return;
  }
  Object.assign(req.project!, parsed.data);
  await req.project!.save();
  res.json({ project: req.project });
});

projectsRouter.post('/:id/duplicate', requireOwnedProject, async (req: AuthedRequest, res: Response) => {
  const src = req.project!;
  const copy = await ProjectModel.create({
    workspaceId: src.workspaceId,
    ownerId: req.user!.id,
    title: `${src.title} (Copy)`,
    description: src.description,
    mode: src.mode,
    aspectRatio: src.aspectRatio,
    fps: src.fps,
    width: src.width,
    height: src.height,
    folder: src.folder,
    tags: src.tags,
    activeVersionNumber: 1,
    timeline: structuredClone(src.timeline),
  });
  await TimelineVersionModel.create({
    projectId: copy._id,
    ownerId: req.user!.id,
    versionNumber: 1,
    label: 'Duplicated Sequence',
    source: 'initial',
    operationSummary: `Duplicated from ${src.title}`,
    timelineSnapshot: copy.timeline,
  });
  res.status(201).json({ project: copy });
});

projectsRouter.post('/:id/trash', requireOwnedProject, async (req: AuthedRequest, res: Response) => {
  req.project!.trashedAt = new Date();
  await req.project!.save();
  res.json({ project: req.project });
});

projectsRouter.post('/:id/restore', requireOwnedProject, async (req: AuthedRequest, res: Response) => {
  req.project!.trashedAt = null;
  await req.project!.save();
  res.json({ project: req.project });
});

projectsRouter.delete('/:id', requireOwnedProject, async (req: AuthedRequest, res: Response) => {
  const projectId = req.project!._id;
  await TimelineVersionModel.deleteMany({ projectId });
  await ProjectModel.findByIdAndDelete(projectId);
  await AuditLogModel.create({
    userId: req.user!.id,
    action: 'project.delete',
    resourceType: 'project',
    resourceId: String(projectId),
  });
  res.json({ deleted: true });
});

projectsRouter.post('/:id/timeline/ops', requireOwnedProject, async (req: AuthedRequest, res: Response) => {
  const schema = z.object({
    operations: z.array(TimelineOperationSchema).min(1).max(100),
    saveVersion: z.boolean().default(false),
    label: z.string().max(120).optional(),
    expectedRevision: z.number().int().nonnegative().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid timeline operation(s)', details: parsed.error.flatten() });
    return;
  }

  try {
    const project = req.project!;
    if (parsed.data.expectedRevision !== undefined && parsed.data.expectedRevision !== (project.__v ?? 0)) {
      res.status(409).json({ error: 'Timeline changed. Reload the project before editing.' });
      return;
    }
    const newAssets = [...new Set(parsed.data.operations.flatMap((operation) =>
      operation.type === 'ADD_CLIP' && operation.clip.mediaAssetId ? [operation.clip.mediaAssetId] : []
    ))];
    if (newAssets.some((id) => !isValidObjectId(id)) || (newAssets.length > 0 &&
      await MediaAssetModel.countDocuments({ _id: { $in: newAssets }, ownerId: project.ownerId, workspaceId: project.workspaceId }) !== newAssets.length)) {
      res.status(403).json({ error: 'Timeline references an unavailable media asset' });
      return;
    }
    const updatedTimeline = applyOperations(project.timeline, parsed.data.operations);
    project.timeline = updatedTimeline;
    project.aspectRatio = updatedTimeline.aspectRatio;
    project.width = updatedTimeline.width;
    project.height = updatedTimeline.height;
    project.fps = updatedTimeline.fps;

    const nextVersion = parsed.data.saveVersion ? (project.activeVersionNumber || 1) + 1 : null;
    if (nextVersion !== null) project.activeVersionNumber = nextVersion;
    project.markModified('timeline');
    await project.save();

    if (nextVersion !== null) {
      await TimelineVersionModel.create({
        projectId: project._id,
        ownerId: req.user!.id,
        versionNumber: nextVersion,
        label: parsed.data.label || `Manual Edit v${nextVersion}`,
        source: 'manual',
        operationSummary: parsed.data.operations.map((o) => o.type).join(', '),
        timelineSnapshot: updatedTimeline,
      });
    }

    res.json({ project, timeline: updatedTimeline });
  } catch (err: unknown) {
    if (err instanceof mongoose.Error.VersionError) throw err;
    if (!(err instanceof TimelineValidationError)) throw err;
    res.status(400).json({ error: err.message });
  }
});

projectsRouter.get('/:id/versions', requireOwnedProject, async (req: AuthedRequest, res: Response) => {
  const versions = await TimelineVersionModel.find({ projectId: req.project!._id })
    .sort({ versionNumber: -1 })
    .limit(50)
    .lean();
  res.json({ versions });
});

projectsRouter.post('/:id/versions/:versionNumber/restore', requireOwnedProject, async (req: AuthedRequest, res: Response) => {
  const vNum = Number(req.params.versionNumber);
  const target = await TimelineVersionModel.findOne({ projectId: req.project!._id, versionNumber: vNum });
  if (!target) {
    res.status(404).json({ error: `Timeline version #${vNum} not found` });
    return;
  }

  const project = req.project!;
  const nextVersion = (project.activeVersionNumber || 1) + 1;
  project.timeline = structuredClone(target.timelineSnapshot);
  project.activeVersionNumber = nextVersion;
  project.aspectRatio = project.timeline.aspectRatio;
  project.width = project.timeline.width;
  project.height = project.timeline.height;
  project.fps = project.timeline.fps;
  project.markModified('timeline');
  await project.save();

  await TimelineVersionModel.create({
    projectId: project._id,
    ownerId: req.user!.id,
    versionNumber: nextVersion,
    label: `Restored from v${vNum}`,
    source: 'restore',
    operationSummary: `Restored snapshot #${vNum}`,
    timelineSnapshot: project.timeline,
  });

  res.json({ project, restoredFrom: vNum, newVersionNumber: nextVersion });
});

projectsRouter.get('/:id/captions.srt', requireOwnedProject, async (req: AuthedRequest, res: Response) => {
  const srt = exportCaptionsToSRT(req.project!.timeline);
  res.setHeader('Content-Type', 'application/x-subrip; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${req.project!.title.replace(/[^a-z0-9-_]/gi, '_')}.srt"`);
  res.send(srt);
});

projectsRouter.get('/:id/captions.vtt', requireOwnedProject, async (req: AuthedRequest, res: Response) => {
  const vtt = exportCaptionsToVTT(req.project!.timeline);
  res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${req.project!.title.replace(/[^a-z0-9-_]/gi, '_')}.vtt"`);
  res.send(vtt);
});
