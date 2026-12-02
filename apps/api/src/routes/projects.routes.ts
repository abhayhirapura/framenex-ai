import { randomUUID } from 'node:crypto';
import { Router, type RequestHandler, Response } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { compileEditWorkflow, CreateProjectSchema, EditWorkflowSchema, TimelineDocumentSchema, TimelineOperationSchema } from '@framenex/shared';
import {
  applyOperations,
  TimelineValidationError,
  createDefaultTimeline,
  getTimelineDurationTicks,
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
  ProjectReviewModel,
  RenderOutputModel,
  TimelineVersionModel,
  UserModel,
  WorkspaceModel,
} from '../db/models.js';
import { AuthedRequest, requireAuth, requireOwnedProject } from '../middleware/auth.js';
import { requireProjectEditor } from '../middleware/projectEditor.js';

import { publishReviewChange, publishTimelineChange } from '../queues/queues.js';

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
  const parsed = CreateProjectSchema.extend({ timeline: TimelineDocumentSchema.optional() }).safeParse(req.body);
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

  const imported = parsed.data.timeline;
  if (imported) {
    const tracks = new Set(imported.tracks.map((track) => track.id));
    const clips = new Set(imported.clips.map((clip) => clip.id));
    const assets = [...new Set(imported.clips.flatMap((clip) => clip.mediaAssetId ? [clip.mediaAssetId] : []))];
    if (tracks.size !== imported.tracks.length || clips.size !== imported.clips.length ||
        imported.clips.some((clip) => !tracks.has(clip.trackId) ||
          (['image', 'audio', 'video'].includes(clip.kind) && !clip.mediaAssetId))) {
      res.status(400).json({ error: 'Imported timeline contains duplicate IDs or unavailable tracks or sources' });
      return;
    }
    if (assets.some((id) => !isValidObjectId(id)) || await MediaAssetModel.countDocuments({
      _id: { $in: assets }, workspaceId: workspace._id, ownerId: req.user!.id,
    }) !== assets.length) {
      res.status(403).json({ error: 'Import requires source assets already owned in this workspace' });
      return;
    }
  }
  const timeline = imported ? { ...imported, name: parsed.data.title, id: randomUUID() } : createDefaultTimeline({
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
    operationSummary: imported ? 'Timeline imported from FrameNex JSON' : 'Project created',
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
  await ProjectReviewModel.deleteMany({ projectId });
  await ProjectModel.findByIdAndDelete(projectId);
  await AuditLogModel.create({
    userId: req.user!.id,
    action: 'project.delete',
    resourceType: 'project',
    resourceId: String(projectId),
  });
  res.json({ deleted: true });
});

function editorRoute(handler: (req: AuthedRequest, res: Response) => Promise<void>): RequestHandler {
  return (req, res, next) => { void handler(req, res).catch(next); };
}

projectsRouter.get('/:id/collaborative-editor', requireProjectEditor, editorRoute(async (req, res) => {
  const project = req.project!;
  res.setHeader('Cache-Control', 'no-store');
  res.json({ project: { _id: project._id, title: project.title, timeline: project.timeline, __v: project.__v ?? 0 } });
}));

projectsRouter.get('/:id/collaborative-editor/access', requireOwnedProject, editorRoute(async (req, res) => {
  if (String(req.project!.ownerId) !== req.user!.id) { res.status(403).end(); return; }
  const editors = await UserModel.find({ _id: { $in: req.project!.editorIds } }).select('name email').lean();
  res.json({ editors });
}));

projectsRouter.post('/:id/collaborative-editor/access', requireOwnedProject, editorRoute(async (req, res) => {
  const project = req.project!;
  if (String(project.ownerId) !== req.user!.id) { res.status(403).end(); return; }
  const email = z.string().trim().email().max(254).safeParse(req.body?.email);
  if (!email.success) { res.status(400).json({ error: 'Enter an existing editor account email' }); return; }
  const editor = await UserModel.findOne({ email: email.data.toLowerCase(), _id: { $ne: req.user!.id } }).select('_id');
  if (!editor) { res.status(404).json({ error: 'Editor account unavailable' }); return; }
  const updated = await ProjectModel.findOneAndUpdate({
    _id: project._id, ownerId: req.user!.id, trashedAt: null, editorIds: { $ne: editor._id }, 'editorIds.19': { $exists: false },
  }, { $addToSet: { editorIds: editor._id }, $inc: { __v: 1 } }, { new: true }).select('ownerId editorIds __v');
  if (!updated) { res.status(409).json({ error: 'Editor already has access or the project has reached its editor limit' }); return; }
  await publishTimelineChange(String(project._id), [String(updated.ownerId), ...updated.editorIds.map(String)], updated.__v).catch(() => undefined);
  res.status(204).end();
}));

projectsRouter.delete('/:id/collaborative-editor/access/:editorId', requireOwnedProject, editorRoute(async (req, res) => {
  const project = req.project!;
  if (String(project.ownerId) !== req.user!.id) { res.status(403).end(); return; }
  const editorId = String(req.params.editorId);
  if (!isValidObjectId(editorId)) { res.status(400).end(); return; }
  const updated = await ProjectModel.findOneAndUpdate({
    _id: project._id, ownerId: req.user!.id, editorIds: editorId,
  }, { $pull: { editorIds: editorId }, $inc: { __v: 1 } }, { new: true }).select('ownerId editorIds __v');
  if (updated) await publishTimelineChange(String(project._id), [String(updated.ownerId), ...updated.editorIds.map(String), editorId], updated.__v).catch(() => undefined);
  res.status(204).end();
}));

const delegatedTimelineOps = new Set(['MOVE_CLIP', 'TRIM_CLIP', 'SPLIT_CLIP', 'UPDATE_CLIP_TRANSFORM', 'UPDATE_CLIP_AUDIO', 'UPDATE_CLIP_COLOR']);

projectsRouter.post('/:id/timeline/ops', requireProjectEditor, async (req: AuthedRequest, res: Response, next) => {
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
    const delegated = String(project.ownerId) !== req.user!.id && req.user!.role !== 'admin';
    if (delegated && (parsed.data.expectedRevision === undefined ||
        parsed.data.operations.some((operation) => !delegatedTimelineOps.has(operation.type)))) {
      res.status(403).json({ error: 'Shared editors need a current revision and can only change timing, transform, audio, and color' });
      return;
    }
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
        ownerId: project.ownerId,
        versionNumber: nextVersion,
        label: parsed.data.label || `Manual Edit v${nextVersion}`,
        source: 'manual',
        operationSummary: parsed.data.operations.map((o) => o.type).join(', '),
        timelineSnapshot: updatedTimeline,
      });
    }

    await publishTimelineChange(String(project._id), [String(project.ownerId), ...project.editorIds.map(String)], project.__v ?? 0).catch(() => undefined);
    res.json({ project: delegated ? { _id: project._id, title: project.title, timeline: updatedTimeline, __v: project.__v } : project, timeline: updatedTimeline });
  } catch (err: unknown) {
    if (!(err instanceof TimelineValidationError)) { next(err); return; }
    res.status(400).json({ error: err.message });
  }
});

async function findReviewProject(req: AuthedRequest) {
  const id = String(req.params.id);
  if (!isValidObjectId(id)) return null;
  return ProjectModel.findOne({
    _id: id, trashedAt: null, $or: [{ ownerId: req.user!.id }, { reviewerIds: req.user!.id }],
  }).select('+reviewPlayback');
}

async function notifyReview(projectId: string, removedId?: string) {
  const project = await ProjectModel.findById(projectId).select('ownerId reviewerIds');
  if (!project) return;
  const attendees = [String(project.ownerId), ...project.reviewerIds.map(String)];
  if (removedId) attendees.push(removedId);
  await publishReviewChange(projectId, attendees).catch(() => undefined);
}

projectsRouter.get('/:id/review/access', requireOwnedProject, async (req: AuthedRequest, res: Response) => {
  if (String(req.project!.ownerId) !== req.user!.id) { res.status(403).json({ error: 'Only the owner can manage review access' }); return; }
  const reviewers = await UserModel.find({ _id: { $in: req.project!.reviewerIds } }).select('name email').lean();
  res.json({ reviewers });
});

projectsRouter.post('/:id/review/access', requireOwnedProject, async (req: AuthedRequest, res: Response) => {
  const email = z.string().trim().email().max(254).safeParse(req.body?.email);
  if (!email.success || String(req.project!.ownerId) !== req.user!.id) {
    res.status(400).json({ error: 'A valid reviewer email is required' });
    return;
  }
  const reviewer = await UserModel.findOne({ email: email.data.toLowerCase() }).select('_id');
  if (!reviewer || String(reviewer._id) === req.user!.id) {
    res.status(400).json({ error: 'Choose an existing reviewer account other than your own' });
    return;
  }
  const result = await ProjectModel.updateOne({
    _id: req.project!._id, ownerId: req.user!.id, trashedAt: null,
    $or: [{ reviewerIds: reviewer._id }, { 'reviewerIds.19': { $exists: false } }],
  }, { $addToSet: { reviewerIds: reviewer._id } });
  if (!result.matchedCount) {
    res.status(409).json({ error: 'The project already has 20 reviewers or is unavailable' });
    return;
  }
  await notifyReview(String(req.project!._id));
  res.status(204).end();
});

projectsRouter.delete('/:id/review/access/:reviewerId', requireOwnedProject, async (req: AuthedRequest, res: Response) => {
  if (String(req.project!.ownerId) !== req.user!.id) { res.status(403).json({ error: 'Only the owner can manage review access' }); return; }
  const reviewer = String(req.params.reviewerId);
  if (!isValidObjectId(reviewer)) {
    res.status(400).json({ error: 'Invalid reviewer' });
    return;
  }
  await ProjectModel.updateOne({ _id: req.project!._id, ownerId: req.user!.id }, { $pull: { reviewerIds: reviewer } });
  await notifyReview(String(req.project!._id), reviewer);
  res.status(204).end();
});

projectsRouter.put('/:id/review/playback', requireOwnedProject, async (req: AuthedRequest, res: Response) => {
  const parsed = z.object({
    exportId: z.string().regex(/^[a-f0-9]{24}$/), timeMs: z.number().int().nonnegative(), playing: z.boolean(),
  }).strict().nullable().safeParse(req.body);
  const project = req.project!;
  if (String(project.ownerId) !== req.user!.id) { res.status(403).json({ error: 'Only the owner can control shared playback' }); return; }
  if (!parsed.success) { res.status(400).json({ error: 'Invalid playback state' }); return; }
  let playback = null;
  if (parsed.data) {
    const output = await RenderOutputModel.findOne({ _id: parsed.data.exportId, projectId: project._id,
      ownerId: req.user!.id, format: { $in: ['mp4', 'webm'] } }).select('durationMs');
    if (!output) { res.status(404).json({ error: 'Review video unavailable' }); return; }
    playback = { ...parsed.data, timeMs: Math.min(parsed.data.timeMs, output.durationMs),
      durationMs: output.durationMs, updatedAtMs: Date.now() };
  }
  await ProjectModel.updateOne({ _id: project._id, ownerId: req.user!.id, trashedAt: null }, { $set: { reviewPlayback: playback } });
  await notifyReview(String(project._id));
  res.json({ playback, serverNowMs: Date.now() });
});

projectsRouter.get('/:id/review', async (req: AuthedRequest, res: Response) => {
  const project = await findReviewProject(req);
  if (!project) { res.status(404).json({ error: 'Review unavailable' }); return; }
  const comments = await ProjectReviewModel.find({ projectId: project._id })
    .sort({ createdAt: -1 }).limit(100).lean();
  res.json({ comments, title: project.title, durationTicks: getTimelineDurationTicks(project.timeline),
    canResolve: String(project.ownerId) === req.user!.id, playback: project.reviewPlayback ?? null, serverNowMs: Date.now() });
});

projectsRouter.post('/:id/review', async (req: AuthedRequest, res: Response) => {
  const parsed = z.object({ text: z.string().trim().min(1).max(1000), tick: z.number().int().nonnegative() }).safeParse(req.body);
  const project = await findReviewProject(req);
  if (!project) { res.status(404).json({ error: 'Review unavailable' }); return; }
  if (!parsed.success || parsed.data.tick > getTimelineDurationTicks(project.timeline)) {
    res.status(400).json({ error: 'Review note requires text and a time inside the timeline' });
    return;
  }
  const comment = await ProjectReviewModel.create({ projectId: project._id, ownerId: req.user!.id, ...parsed.data });
  await notifyReview(String(project._id));
  res.status(201).json({ comment });
});

projectsRouter.patch('/:id/review/:commentId', requireOwnedProject, async (req: AuthedRequest, res: Response) => {
  const parsed = z.object({ resolved: z.boolean() }).safeParse(req.body);
  const commentId = req.params.commentId;
  if (!parsed.success || typeof commentId !== 'string' || !isValidObjectId(commentId)) {
    res.status(400).json({ error: 'Invalid review note update' });
    return;
  }
  if (String(req.project!.ownerId) !== req.user!.id) { res.status(403).json({ error: 'Only the owner can resolve notes' }); return; }
  const comment = await ProjectReviewModel.findOneAndUpdate({
    _id: commentId, projectId: req.project!._id,
  }, { $set: parsed.data }, { new: true });
  if (!comment) {
    res.status(404).json({ error: 'Review note not found' });
    return;
  }
  await notifyReview(String(req.project!._id));
  res.json({ comment });
});

projectsRouter.get('/:id/workflow', requireOwnedProject, async (req: AuthedRequest, res: Response) => {
  const project = await ProjectModel.findOne({
    _id: req.project!._id, ownerId: req.user!.id, trashedAt: null,
  }).select('+editWorkflow').lean<{ editWorkflow?: unknown } | null>();
  res.json({ workflow: project?.editWorkflow ?? null });
});

projectsRouter.put('/:id/workflow', requireOwnedProject, async (req: AuthedRequest, res: Response) => {
  const parsed = EditWorkflowSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid editing workflow' });
    return;
  }
  try {
    if (!compileEditWorkflow(parsed.data).actions.length) throw new Error('Add at least one action');
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : 'Invalid workflow dependencies' });
    return;
  }
  const result = await ProjectModel.updateOne({
    _id: req.project!._id, ownerId: req.user!.id, trashedAt: null,
  }, { $set: { editWorkflow: parsed.data } });
  if (!result.matchedCount) {
    res.status(404).json({ error: 'Project not found' });
    return;
  }
  res.json({ workflow: parsed.data });
});

projectsRouter.get('/:id/versions', requireOwnedProject, async (req: AuthedRequest, res: Response) => {
  const versions = await TimelineVersionModel.find({ projectId: req.project!._id })
    .sort({ versionNumber: -1 })
    .limit(50)
    .lean();
  res.json({ versions });
});

projectsRouter.post('/:id/versions/:versionNumber/undo-ai-action', requireOwnedProject, async (req: AuthedRequest, res: Response) => {
  const project = req.project!;
  const version = Number(req.params.versionNumber);
  const expectedRevision = z.number().int().nonnegative().safeParse(req.body?.expectedRevision);
  if (!expectedRevision.success || !Number.isSafeInteger(version) || version < 1) {
    res.status(400).json({ error: 'Valid version and expectedRevision are required' });
    return;
  }
  if (String(project.ownerId) !== req.user!.id || version !== project.activeVersionNumber ||
      expectedRevision.data !== (project.__v ?? 0)) {
    res.status(409).json({ error: 'The project has changed since this AI edit' });
    return;
  }
  const target = await TimelineVersionModel.findOne({
    projectId: project._id, ownerId: req.user!.id, versionNumber: version,
    source: 'ai', aiAppliedRevision: expectedRevision.data,
  }).select('+aiUndoSnapshot');
  if (!target?.aiUndoSnapshot) {
    res.status(404).json({ error: 'No last-action checkpoint is available for this version' });
    return;
  }
  project.timeline = structuredClone(target.aiUndoSnapshot);
  project.activeVersionNumber = version + 1;
  project.aspectRatio = project.timeline.aspectRatio;
  project.width = project.timeline.width;
  project.height = project.timeline.height;
  project.fps = project.timeline.fps;
  project.markModified('timeline');
  await project.save();
  await TimelineVersionModel.create({
    projectId: project._id, ownerId: req.user!.id, versionNumber: version + 1,
    label: 'Undo last AI action', source: 'restore', operationSummary: `Undid ${target.aiUndoTool} from v${version}`,
    timelineSnapshot: project.timeline,
  });
  res.json({ project });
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
