import crypto from 'node:crypto';
import { stat } from 'node:fs/promises';
import { z } from 'zod';
import { AIEditPlanSchema, AutopilotModeSchema } from '@framenex/shared';
import { executeValidatedEditPlan, mapAssetTiming, planAIEdit, transcribeMediaFile, type AssetTiming } from '@framenex/ai-engine';
import { detectSilences, generateAmbientMusicBed, probeMediaFile } from '@framenex/media-engine';
import { getTimelineDurationTicks } from '@framenex/timeline-engine';
import { AIConversationModel, MediaAssetModel, ProjectModel, TimelineVersionModel, TranscriptModel, UserModel } from '../db/models.js';
import { getPrivateSourceStorage, hashFileSha256, mirrorGeneratedSource, storage, withMediaSource } from '../storage/storageAdapter.js';

export class EditConflictError extends Error {}

export const editInputSchema = z.object({
  instruction: z.string().trim().min(2).max(2000),
  mode: AutopilotModeSchema.default('autopilot'),
  conversationId: z.string().regex(/^[a-f0-9]{24}$/i).optional(),
  expectedRevision: z.number().int().nonnegative().optional(),
});

export async function runProjectEdit(
  project: InstanceType<typeof ProjectModel>,
  userId: string,
  input: z.infer<typeof editInputSchema>,
  options: {
    signal?: AbortSignal;
    cachedOnly?: boolean;
    onProgress?: (progress: number, stage: string) => Promise<void>;
    beforeCommit?: () => Promise<void>;
  } = {},
) {
  const planRevision = project.__v ?? 0;
  if (input.expectedRevision !== undefined && input.expectedRevision !== planRevision) {
    throw new EditConflictError('Timeline changed. Reload it before planning an edit.');
  }
  await options.onProgress?.(15, 'Collecting project context');
  options.signal?.throwIfAborted();
  const user = await UserModel.findById(userId);
  const mediaIds = Array.from(
    new Set(
      (project.timeline.clips || [])
        .map((c: any) => c.mediaAssetId)
        .filter((id: unknown): id is string => typeof id === 'string')
    )
  );

  // Gather silences & transcripts from media assets (running lightweight probe/analysis on-demand if missing)
  const assetTiming: AssetTiming[] = [];

  for (const mediaId of mediaIds.slice(0, 24)) {
    options.signal?.throwIfAborted();
    const asset = await MediaAssetModel.findOne({ _id: mediaId, ownerId: userId, workspaceId: project.workspaceId });
    if (!asset || !['video', 'audio'].includes(asset.kind)) continue;
    let tr = await TranscriptModel.findOne({ mediaAssetId: asset._id, ownerId: userId });
    const measureSilence = asset.analysis?.status !== 'ready';
    if (!options.cachedOnly && (measureSilence || !tr)) {
      await withMediaSource(asset, async (filePath) => {
        if (measureSilence) {
          const detected = await detectSilences(filePath, -32, 0.55);
          asset.analysis = { ...asset.analysis, status: 'ready', silences: detected };
          await asset.save();
        }
        options.signal?.throwIfAborted();
        if (!tr) {
          const result = await transcribeMediaFile(filePath, asset.metadata?.durationMs || 5000,
            user?.onboarding?.preferredLanguage || 'auto', { signal: options.signal });
          tr = await TranscriptModel.create({
            mediaAssetId: asset._id, ownerId: userId, language: result.language,
            provider: result.provider, segments: result.segments,
          });
        }
      }, options.signal);
    }
    assetTiming.push({
      mediaAssetId: String(asset._id),
      silences: asset.analysis?.silences ?? [],
      transcripts: Array.from(tr?.provider === 'speech_activity_fallback' ? [] : tr?.segments ?? [], (segment: AssetTiming['transcripts'][number]) => ({
        id: segment.id, startMs: segment.startMs, endMs: segment.endMs,
        text: segment.text, speaker: segment.speaker, words: segment.words ?? [],
      })),
    });
  }

  // Only retrieve history from this user and project.
  let convo = input.conversationId
    ? await AIConversationModel.findOne({ _id: input.conversationId, projectId: project._id, ownerId: userId })
    : await AIConversationModel.findOne({ projectId: project._id, ownerId: userId });

  await options.onProgress?.(40, 'Planning validated edits');
  const { plan, providerUsed, fallbackReason } = await planAIEdit({
    signal: options.signal,
    instruction: input.instruction,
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
      ownerId: userId,
      mode: input.mode,
      messages: [],
    });
  }

  let applied = false;
  let appliedNotes: string[] = [];
  let newVersionNumber: number | null = null;

  options.signal?.throwIfAborted();
  if (input.mode === 'autopilot' && plan.actions.length > 0) {
    await options.onProgress?.(75, 'Applying validated edits');
    const execResult = await executePlanWithAssets({
      project,
      userId: userId,
      plan,
      assetTiming,
      instruction: input.instruction,
      signal: options.signal,
      beforeCommit: options.beforeCommit,
    });
    applied = true;
    appliedNotes = execResult.appliedNotes;
    newVersionNumber = execResult.versionNumber;
  }

  convo.messages.push(
    {
      id: crypto.randomUUID(),
      role: 'user',
      content: input.instruction,
      createdAt: new Date().toISOString(),
    },
    {
      id: crypto.randomUUID(),
      role: 'assistant',
      content: applied && appliedNotes.length > 0 ? `${plan.summary} (${appliedNotes.join('; ')})` : plan.summary,
      reasoning: plan.reasoning,
      providerUsed,
      fallbackReason,
      plan,
      applied,
      appliedVersionNumber: newVersionNumber,
      plannedRevision: planRevision,
      createdAt: new Date().toISOString(),
    }
  );
  convo.markModified('messages');
  await convo.save();

  return {
    conversation: convo,
    plan,
    providerUsed,
    applied,
    appliedNotes,
    project,
    fallbackReason,
  };
}

export async function executePlanWithAssets(params: {
  project: InstanceType<typeof ProjectModel>;
  userId: string;
  plan: z.infer<typeof AIEditPlanSchema>;
  assetTiming: AssetTiming[];
  instruction: string;
  signal?: AbortSignal;
  beforeCommit?: () => Promise<void>;
}) {
  const { project, userId, plan, assetTiming, instruction, signal } = params;
  signal?.throwIfAborted();
  const versionNumbers = plan.actions.flatMap((action) => action.tool === 'restore_version' ? [action.versionNumber] : []);
  const versions = await TimelineVersionModel.find({ projectId: project._id, versionNumber: { $in: versionNumbers } }).lean();
  const versionMap = new Map(versions.map((v: any) => [v.versionNumber, v.timelineSnapshot]));

  const restoreSnapshot = (number: number) => versionMap.get(number) ? structuredClone(versionMap.get(number)) : null;
  executeValidatedEditPlan({ timeline: project.timeline, plan, assetTiming, restoreSnapshot, signal });

  // Check if plan requests add_music; if so, generate real ambient music bed via FFmpeg
  const musicAction = plan.actions.find((a) => a.tool === 'add_music');
  let musicAssetId: string | null = null;
  let musicAssetDurationMs = 0;
  let generatedKey: string | undefined;
  let generatedInCloud = false;
  let committed = false;

  try {
    if (musicAction && musicAction.tool === 'add_music') {
      const timelineDurationSec = Math.min(600, Math.max(5, Math.ceil(getTimelineDurationTicks(project.timeline) / 30000)));
      const storageKey = `generated/${userId}/bgm-${crypto.randomUUID()}.wav`;
      generatedKey = storageKey;
      const outPath = storage.resolveSafePath(storageKey);
      await generateAmbientMusicBed(outPath, timelineDurationSec, musicAction.mood);
      signal?.throwIfAborted();
      const [probed, checksum, info] = await Promise.all([probeMediaFile(outPath), hashFileSha256(outPath), stat(outPath)]);
      const sourceStorageBackend = await mirrorGeneratedSource(storageKey, outPath, info.size, checksum, signal);
      generatedInCloud = sourceStorageBackend === 's3';
      const asset = await MediaAssetModel.create({
        sourceStorageBackend,
        workspaceId: project.workspaceId,
        ownerId: userId,
        projectId: project._id,
        originalFilename: `framenex-${musicAction.mood}-bgm.wav`,
        storageKey,
        kind: 'audio',
        mimeType: 'audio/wav',
        sizeBytes: info.size,
        sha256: checksum,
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

    const result = executeValidatedEditPlan({
      timeline: project.timeline,
      plan,
      signal,
      assetTiming,
      musicAssetId,
      musicAssetDurationMs,
      restoreSnapshot,
    });

    const lastAction = plan.actions.at(-1);
    const priorActionTimeline = lastAction ? executeValidatedEditPlan({
      timeline: project.timeline,
      plan: { ...plan, actions: plan.actions.slice(0, -1) },
      signal, assetTiming, musicAssetId, musicAssetDurationMs, restoreSnapshot,
    }).timeline : null;
    const priorJson = priorActionTimeline ? JSON.stringify(priorActionTimeline) : '';
    const canUndoLast = Boolean(lastAction && priorJson && Buffer.byteLength(priorJson) <= 1024 * 1024 &&
      priorJson !== JSON.stringify(result.timeline));

    await params.beforeCommit?.();
    signal?.throwIfAborted();
    const nextVersion = (project.activeVersionNumber || 1) + 1;
    project.timeline = result.timeline;
    project.activeVersionNumber = nextVersion;
    project.aspectRatio = result.timeline.aspectRatio;
    project.width = result.timeline.width;
    project.height = result.timeline.height;
    project.fps = result.timeline.fps;
    project.markModified('timeline');
    await project.save();
    committed = true;

    await TimelineVersionModel.create({
      projectId: project._id,
      ownerId: userId,
      versionNumber: nextVersion,
      label: `AI Edit: ${instruction.slice(0, 48)}`,
      source: 'ai',
      operationSummary: result.appliedNotes.join('; ') || plan.summary,
      timelineSnapshot: result.timeline,
      ...(canUndoLast ? { aiUndoSnapshot: priorActionTimeline, aiUndoTool: lastAction?.tool, aiAppliedRevision: project.__v ?? 0 } : {}),
    });

    return { appliedNotes: result.appliedNotes, versionNumber: nextVersion };
  } catch (error) {
    if (!committed && generatedKey) {
      if (musicAssetId) await MediaAssetModel.deleteOne({ _id: musicAssetId, ownerId: userId });
      if (generatedInCloud) await getPrivateSourceStorage(generatedKey)?.remove(generatedKey).catch(() => undefined);
      await storage.deleteKey(generatedKey);
    }
    throw error;
  }
}
