import { Router, Response } from 'express';
import { LoginSchema, OnboardingSchema, RegisterSchema } from '@framenex/shared';
import { AuditLogModel, MediaAssetModel, ProjectModel, UserModel, WorkspaceModel } from '../db/models.js';
import { AuthedRequest, hashPassword, requireAuth, signAuthToken, verifyPassword } from '../middleware/auth.js';
import { storage } from '../storage/storageAdapter.js';

export const authRouter = Router();

authRouter.post('/register', async (req, res: Response) => {
  const parsed = RegisterSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid registration input', details: parsed.error.flatten() });
    return;
  }

  const existing = await UserModel.findOne({ email: parsed.data.email });
  if (existing) {
    res.status(409).json({ error: 'An account with this email already exists' });
    return;
  }

  const totalUsers = await UserModel.countDocuments();
  const user = await UserModel.create({
    email: parsed.data.email,
    name: parsed.data.name,
    passwordHash: hashPassword(parsed.data.password),
    role: totalUsers === 0 ? 'admin' : 'user',
  });

  await WorkspaceModel.create({
    name: `${user.name}'s Studio`,
    slug: `studio-${String(user._id)}`,
    ownerId: user._id,
    members: [{ userId: user._id, role: 'owner' }],
  });

  await AuditLogModel.create({
    userId: user._id,
    action: 'user.register',
    resourceType: 'user',
    resourceId: String(user._id),
    ip: req.ip || '',
  });

  const token = signAuthToken({
    id: String(user._id),
    email: user.email,
    name: user.name,
    role: user.role,
  });

  res.status(201).json({
    token,
    user: serializeUser(user),
  });
});

authRouter.post('/login', async (req, res: Response) => {
  const parsed = LoginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid credentials format' });
    return;
  }

  const user = await UserModel.findOne({ email: parsed.data.email });
  if (!user || !verifyPassword(parsed.data.password, user.passwordHash)) {
    res.status(401).json({ error: 'Invalid email or password' });
    return;
  }

  await AuditLogModel.create({
    userId: user._id,
    action: 'user.login',
    resourceType: 'user',
    resourceId: String(user._id),
    ip: req.ip || '',
  });

  const token = signAuthToken({
    id: String(user._id),
    email: user.email,
    name: user.name,
    role: user.role,
  });

  res.json({
    token,
    user: serializeUser(user),
  });
});

authRouter.get('/me', requireAuth, async (req: AuthedRequest, res: Response) => {
  const user = await UserModel.findById(req.user!.id);
  if (!user) {
    res.status(404).json({ error: 'User not found' });
    return;
  }
  const workspaces = await WorkspaceModel.find({ 'members.userId': user._id }).lean();
  res.json({ user: serializeUser(user), workspaces });
});

authRouter.put('/onboarding', requireAuth, async (req: AuthedRequest, res: Response) => {
  const parsed = OnboardingSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid onboarding payload', details: parsed.error.flatten() });
    return;
  }

  const user = await UserModel.findByIdAndUpdate(
    req.user!.id,
    {
      $set: {
        onboarding: {
          completed: true,
          ...parsed.data,
        },
        'aiMemory.preferredMusicStyle': parsed.data.preferredStyle || 'cinematic',
      },
    },
    { new: true }
  );

  res.json({ user: serializeUser(user) });
});

authRouter.put('/preferences', requireAuth, async (req: AuthedRequest, res: Response) => {
  const { name, aiMemory } = req.body as {
    name?: string;
    aiMemory?: Record<string, unknown>;
  };

  const update: Record<string, unknown> = {};
  if (typeof name === 'string' && name.trim().length >= 2) {
    update.name = name.trim().slice(0, 80);
  }
  if (aiMemory && typeof aiMemory === 'object') {
    if (typeof aiMemory.preferredFont === 'string') update['aiMemory.preferredFont'] = aiMemory.preferredFont.slice(0, 60);
    if (typeof aiMemory.preferredCaptionColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(aiMemory.preferredCaptionColor)) {
      update['aiMemory.preferredCaptionColor'] = aiMemory.preferredCaptionColor;
    }
    if (typeof aiMemory.preferredMusicStyle === 'string') update['aiMemory.preferredMusicStyle'] = aiMemory.preferredMusicStyle.slice(0, 40);
    if (typeof aiMemory.preferredPacing === 'string') update['aiMemory.preferredPacing'] = aiMemory.preferredPacing.slice(0, 40);
    if (Array.isArray(aiMemory.customNotes)) {
      update['aiMemory.customNotes'] = aiMemory.customNotes.map(String).slice(0, 20);
    }
  }

  const user = await UserModel.findByIdAndUpdate(req.user!.id, { $set: update }, { new: true });
  res.json({ user: serializeUser(user) });
});

authRouter.delete('/account', requireAuth, async (req: AuthedRequest, res: Response) => {
  const userId = req.user!.id;
  const assets = await MediaAssetModel.find({ ownerId: userId });
  for (const asset of assets) {
    await storage.deleteKey(asset.storageKey);
    await storage.deleteKey(asset.proxyStorageKey);
    await storage.deleteKey(asset.thumbnailStorageKey);
  }
  await MediaAssetModel.deleteMany({ ownerId: userId });
  await ProjectModel.deleteMany({ ownerId: userId });
  await WorkspaceModel.deleteMany({ ownerId: userId });
  await UserModel.findByIdAndDelete(userId);
  res.json({ deleted: true });
});

function serializeUser(user: any) {
  return {
    id: String(user._id),
    email: user.email,
    name: user.name,
    role: user.role,
    onboarding: user.onboarding,
    aiMemory: user.aiMemory,
    storageQuotaBytes: user.storageQuotaBytes,
    storageUsedBytes: user.storageUsedBytes,
    createdAt: user.createdAt,
  };
}
