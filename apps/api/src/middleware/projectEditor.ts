import type { NextFunction, Response } from 'express';
import { ProjectModel, isValidObjectId } from '../db/models.js';
import type { AuthedRequest } from './auth.js';

export async function requireProjectEditor(req: AuthedRequest, res: Response, next: NextFunction) {
  try {
    const id = String(req.params.id ?? '');
    if (!isValidObjectId(id)) { res.status(404).json({ error: 'Project unavailable' }); return; }
    const actor = req.user!.id;
    const project = await ProjectModel.findOne({
      _id: id, trashedAt: null,
      ...(req.user!.role === 'admin' ? {} : { $or: [{ ownerId: actor }, { editorIds: actor }] }),
    });
    if (!project) { res.status(404).json({ error: 'Project unavailable' }); return; }
    req.project = project;
    next();
  } catch (error) { next(error); }
}

export async function canStreamEditorAsset(userId: string, asset: {
  _id: unknown; ownerId: unknown; workspaceId: unknown;
}) {
  return Boolean(await ProjectModel.exists({
    ownerId: asset.ownerId, workspaceId: asset.workspaceId, editorIds: userId, trashedAt: null,
    'timeline.clips.mediaAssetId': String(asset._id),
  }));
}
