import { Router } from 'express';
import { z } from 'zod';
import { MediaAssetModel, ProjectModel, RenderOutputModel } from '../db/models.js';
import { requireAuth, type AuthedRequest } from '../middleware/auth.js';

import { mediaPathPattern, signMediaGrant, mediaGrantLifetimeSeconds } from '../middleware/signedMedia.js';

const requestSchema = z.object({ path: z.string().regex(mediaPathPattern) });
export const mediaGrantRouter = Router();

mediaGrantRouter.post('/media-grants', requireAuth, async (req: AuthedRequest, res) => {
  const parsed = requestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid media path' });
    return;
  }
  const { path } = parsed.data;
  const [, , resource, id] = path.split('/');
  const actor = req.user!;
  const filter = actor.role === 'admin' ? { _id: id } : { _id: id, ownerId: actor.id };
  const allowed = await (resource === 'media'
    ? MediaAssetModel.exists(filter)
    : resource === 'exports'
      ? RenderOutputModel.exists(filter)
      : ProjectModel.exists(filter));
  if (!allowed) {
    res.status(404).json({ error: 'Media resource not found' });
    return;
  }
  res.setHeader('Cache-Control', 'no-store');
  res.json({ grant: signMediaGrant(path, actor.id), expiresIn: mediaGrantLifetimeSeconds });
});
