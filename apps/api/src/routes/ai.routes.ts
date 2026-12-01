import crypto from 'node:crypto';
import { Router, Response } from 'express';
import { z } from 'zod';
import {
  AIEditPlanSchema,
  AutopilotModeSchema,
  PromptToVideoInputSchema,
  msToTicks,
} from '@framenex/shared';
import {
  executeEditPlanActions,
  getLLMProviderStatus,
  mapAssetTiming,
  type AssetTiming,
  planAIEdit,
  transcribeMediaFile,
} from '@framenex/ai-engine';
import {
  detectSilences,
  generateAmbientMusicBed,
  probeMediaFile,
} from '@framenex/media-engine';
import { applyOperation, createDefaultTimeline, getTimelineDurationTicks } from '@framenex/timeline-engine';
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
import { AuthedRequest, requireAuth, requireOwnedProject } from '../middleware/auth.js';
import { QUEUE_NAMES, aiTasksQueue, mediaAnalyzeQueue } from '../queues/queues.js';
import { storage } from '../storage/storageAdapter.js';

export const aiRouter = Router();
aiRouter.use(requireAuth);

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

aiRouter.get('/projects/:id/conversations', requireOwnedProject, async (req: AuthedRequest, res: Response) => {
  const conversations = await AIConversationModel.find({ projectId: req.project!._id })
    .sort({ updatedAt: -1 })
    .limit(20)
    .lean();
  res.json({ conversations });
});

aiRouter.post('/projects/:id/analyze', requireOwnedProject, async (req: AuthedRequest, res: Response) => {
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

  const jobs = [];
  for (const mediaId of mediaIds) {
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

aiRouter.post('/projects/:id/edit', requireOwnedProject, async (req: AuthedRequest, res: Response) => {
  const schema = z.object({
    instruction: z.string().min(2).max(2000),
    mode: AutopilotModeSchema.default('autopilot'),
    conversationId: z.string().regex(/^[a-f0-9]{24}$/i).optional(),
    expectedRevision: z.number().int().nonnegative().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid AI edit request', details: parsed.error.flatten() });
    return;
  }

  const project = req.project!;
  const planRevision = project.__v ?? 0;
  if (parsed.data.expectedRevision !== undefined && parsed.data.expectedRevision !== planRevision) {
    res.status(409).json({ error: 'Timeline changed. Reload it before planning an edit.' });
    return;
  }
  const user = await UserModel.findById(req.user!.id);
  const mediaIds = Array.from(
    new Set(
      (project.timeline.clips || [])
        .map((c: any) => c.mediaAssetId)
        .filter((id: unknown): id is string => typeof id === 'string')
    )
  );

  // Gather silences & transcripts from media assets (running lightweight probe/analysis on-demand if missing)
  const assetTiming: AssetTiming[] = [];

  for (const mediaId of mediaIds) {
    const asset = await MediaAssetModel.findOne({ _id: mediaId, ownerId: req.user!.id });
    if (!asset || asset.kind !== 'video') continue;
    const filePath = storage.resolveSafePath(asset.storageKey);

    if (!asset.analysis?.silences?.length && asset.analysis?.status !== 'ready') {
      const detected = await detectSilences(filePath, -32, 0.55).catch(() => []);
      asset.analysis = { ...asset.analysis, status: 'ready', silences: detected };
      await asset.save();
    }

    let tr = await TranscriptModel.findOne({ mediaAssetId: asset._id, ownerId: req.user!.id });
    if (!tr) {
      const result = await transcribeMediaFile(
        filePath,
        asset.metadata?.durationMs || 5000,
        user?.onboarding?.preferredLanguage || 'auto'
      );
      tr = await TranscriptModel.create({
        mediaAssetId: asset._id,
        ownerId: req.user!.id,
        language: result.language,
        provider: result.provider,
        segments: result.segments,
      });
    }
    assetTiming.push({
      mediaAssetId: String(asset._id),
      silences: asset.analysis?.silences ?? [],
      transcripts: Array.from(tr.segments ?? [], (segment: AssetTiming['transcripts'][number]) => ({
        id: segment.id, startMs: segment.startMs, endMs: segment.endMs,
        text: segment.text, speaker: segment.speaker, words: segment.words ?? [],
      })),
    });
  }

  // Only retrieve history from this user and project.
  let convo = parsed.data.conversationId
    ? await AIConversationModel.findOne({ _id: parsed.data.conversationId, projectId: project._id, ownerId: req.user!.id })
    : await AIConversationModel.findOne({ projectId: project._id, ownerId: req.user!.id });

  const { plan, providerUsed } = await planAIEdit({
    instruction: parsed.data.instruction,
    timeline: project.timeline,
    transcripts: mapAssetTiming(project.timeline, assetTiming, (entry) => entry.transcripts),
    silences: mapAssetTiming(project.timeline, assetTiming, (entry) => entry.silences)
      .map((range) => ({ ...range, durationMs: range.endMs - range.startMs })),
    userMemory: user?.aiMemory,
    recentMessages: convo?.messages?.slice(-6).flatMap((message: { role?: string; content?: string }) =>
      (message.role === 'user' || message.role === 'assistant') && typeof message.content === 'string'
        ? [{ role: message.role, content: message.content }] : []
    ),
    previousVersionNumber: Math.max(1, (project.activeVersionNumber || 1) - 1),
  });


  if (!convo) {
    convo = await AIConversationModel.create({
      projectId: project._id,
      ownerId: req.user!.id,
      mode: parsed.data.mode,
      messages: [],
    });
  }

  let applied = false;
  let appliedNotes: string[] = [];
  let newVersionNumber: number | null = null;

  if (parsed.data.mode === 'autopilot') {
    const execResult = await executePlanWithAssets({
      project,
      userId: req.user!.id,
      plan,
      assetTiming,
      instruction: parsed.data.instruction,
    });
    applied = true;
    appliedNotes = execResult.appliedNotes;
    newVersionNumber = execResult.versionNumber;
  }

  convo.messages.push(
    {
      id: crypto.randomUUID(),
      role: 'user',
      content: parsed.data.instruction,
      createdAt: new Date().toISOString(),
    },
    {
      id: crypto.randomUUID(),
      role: 'assistant',
      content: applied && appliedNotes.length > 0 ? `${plan.summary} (${appliedNotes.join('; ')})` : plan.summary,
      reasoning: plan.reasoning,
      providerUsed,
      plan,
      applied,
      appliedVersionNumber: newVersionNumber,
      plannedRevision: planRevision,
      createdAt: new Date().toISOString(),
    }
  );
  convo.markModified('messages');
  await convo.save();

  res.json({
    conversation: convo,
    plan,
    providerUsed,
    applied,
    appliedNotes,
    project,
  });
});

aiRouter.post('/projects/:id/apply-plan', requireOwnedProject, async (req: AuthedRequest, res: Response) => {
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
  const mediaIds = Array.from(
    new Set((project.timeline.clips || []).map((c: any) => c.mediaAssetId).filter(Boolean))
  );
  const assets = await MediaAssetModel.find({ _id: { $in: mediaIds }, ownerId: req.user!.id });
  const transcripts = await TranscriptModel.find({
    mediaAssetId: { $in: assets.map((asset) => asset._id) }, ownerId: req.user!.id,
  }).lean();
  const byAsset = new Map(transcripts.map((transcript) => [String(transcript.mediaAssetId), transcript.segments]));
  const assetTiming: AssetTiming[] = assets.map((asset) => ({
    mediaAssetId: String(asset._id),
    silences: asset.analysis?.silences ?? [],
    transcripts: byAsset.get(String(asset._id)) ?? [],
  }));

  const execResult = await executePlanWithAssets({
    project,
    userId: req.user!.id,
    plan: parsed.data.plan,
    assetTiming,
    instruction: 'Applied reviewed AI plan',
  });

  res.json({ project, appliedNotes: execResult.appliedNotes, versionNumber: execResult.versionNumber });
});

aiRouter.post('/prompt-to-video', async (req: AuthedRequest, res: Response) => {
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

aiRouter.post('/projects/:id/shorts', requireOwnedProject, async (req: AuthedRequest, res: Response) => {
  const schema = z.object({
    count: z.number().int().min(1).max(6).default(3),
    clipDurationSeconds: z.number().int().min(10).max(60).default(20),
  });
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid shorts generation parameters' });
    return;
  }

  const sourceProject = req.project!;
  const primaryClip = (sourceProject.timeline.clips || []).find((c: any) => c.kind === 'video');
  if (!primaryClip || !primaryClip.mediaAssetId) {
    res.status(400).json({ error: 'Project must contain at least one video clip to generate Shorts' });
    return;
  }

  const asset = await MediaAssetModel.findOne({ _id: primaryClip.mediaAssetId, ownerId: req.user!.id });
  if (!asset) {
    res.status(404).json({ error: 'Source video asset not found' });
    return;
  }

  const transcript = await TranscriptModel.findOne({ mediaAssetId: asset._id });
  const totalMs = asset.metadata?.durationMs || 30_000;
  const targetMs = Math.min(totalMs, parsed.data.clipDurationSeconds * 1000);
  const count = Math.min(parsed.data.count, Math.max(1, Math.floor(totalMs / Math.max(4000, targetMs * 0.6))));

  const shorts = [];
  for (let i = 0; i < count; i++) {
    const startMs = Math.min(
      Math.max(0, totalMs - targetMs),
      Math.round((i * (totalMs - targetMs)) / Math.max(1, count - 1))
    );
    const segDurMs = Math.min(targetMs, totalMs - startMs);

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
    const matchingSegs = (transcript?.segments || []).filter(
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
      heuristicScoreNote: 'Heuristic segment boundary score (not a guaranteed engagement prediction)',
      suggestedTitle: `${sourceProject.title} — Part ${i + 1}`,
      suggestedHashtags: ['#shorts', '#reels', '#creator', '#framenex'],
    });
  }

  res.status(201).json({ shorts });
});

async function executePlanWithAssets(params: {
  project: any;
  userId: string;
  plan: z.infer<typeof AIEditPlanSchema>;
  assetTiming: AssetTiming[];
  instruction: string;
}) {
  const { project, userId, plan, assetTiming, instruction } = params;
  const versions = await TimelineVersionModel.find({ projectId: project._id }).lean();
  const versionMap = new Map(versions.map((v: any) => [v.versionNumber, v.timelineSnapshot]));

  // Check if plan requests add_music; if so, generate real ambient music bed via FFmpeg
  const musicAction = plan.actions.find((a) => a.tool === 'add_music');
  let musicAssetId: string | null = null;
  let musicAssetDurationMs = 0;

  if (musicAction && musicAction.tool === 'add_music') {
    const timelineDurationSec = Math.max(5, Math.ceil(getTimelineDurationTicks(project.timeline) / 30000));
    const storageKey = `generated/${userId}/bgm-${crypto.randomUUID()}.wav`;
    const outPath = storage.resolveSafePath(storageKey);
    await generateAmbientMusicBed(outPath, timelineDurationSec, musicAction.mood);
    const probed = await probeMediaFile(outPath);
    const asset = await MediaAssetModel.create({
      workspaceId: project.workspaceId,
      ownerId: userId,
      projectId: project._id,
      originalFilename: `framenex-${musicAction.mood}-bgm.wav`,
      storageKey,
      kind: 'audio',
      mimeType: 'audio/wav',
      sizeBytes: 0,
      sha256: crypto.createHash('sha256').update(storageKey).digest('hex'),
      license: { source: 'procedural', attribution: 'Synthesized by FrameNex Audio Engine', commercialUseAllowed: true },
      metadata: {
        durationMs: probed.durationMs,
        hasVideo: false,
        hasAudio: true,
        audioCodec: probed.audioCodec,
      },
      status: 'ready',
    });
    musicAssetId = String(asset._id);
    musicAssetDurationMs = probed.durationMs;
  }

  const result = executeEditPlanActions({
    timeline: project.timeline,
    actions: plan.actions,
    assetTiming,
    musicAssetId,
    musicAssetDurationMs,
    restoreSnapshot: (vNum) => (versionMap.get(vNum) ? structuredClone(versionMap.get(vNum)) : null),
  });

  const nextVersion = (project.activeVersionNumber || 1) + 1;
  project.timeline = result.timeline;
  project.activeVersionNumber = nextVersion;
  project.aspectRatio = result.timeline.aspectRatio;
  project.width = result.timeline.width;
  project.height = result.timeline.height;
  project.markModified('timeline');
  await project.save();

  await TimelineVersionModel.create({
    projectId: project._id,
    ownerId: userId,
    versionNumber: nextVersion,
    label: `AI Edit: ${instruction.slice(0, 48)}`,
    source: 'ai',
    operationSummary: result.appliedNotes.join('; ') || plan.summary,
    timelineSnapshot: result.timeline,
  });

  return { appliedNotes: result.appliedNotes, versionNumber: nextVersion };
}
