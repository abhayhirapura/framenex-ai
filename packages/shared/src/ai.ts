import { z } from 'zod';
import { AspectRatioSchema, CaptionStylePatchSchema, ColorGradeSchema, TimelineOperationSchema } from './timeline.js';

export const AutopilotModeSchema = z.enum(['suggest', 'review', 'autopilot']);
export type AutopilotMode = z.infer<typeof AutopilotModeSchema>;

export const AIToolActionSchema = z.discriminatedUnion('tool', [
  z.object({
    tool: z.literal('remove_silence'),
    minSilenceMs: z.number().int().min(200).max(5000).default(600),
    paddingMs: z.number().int().min(0).max(500).default(120),
  }),
  z.object({
    tool: z.literal('trim_clip'),
    clipId: z.string().min(1),
    trimStartMs: z.number().int().min(0).max(86_400_000).optional(),
    durationMs: z.number().int().positive().max(86_400_000),
  }),
  z.object({
    tool: z.literal('cut_clip_range'),
    clipId: z.string().min(1),
    startMs: z.number().int().min(0).max(86_400_000),
    endMs: z.number().int().positive().max(86_400_000),
  }),
  z.object({
    tool: z.literal('split_clip'),
    clipId: z.string().min(1),
    splitAtMs: z.number().int().positive().max(86_400_000),
  }),
  z.object({
    tool: z.literal('reorder_clips'),
    trackId: z.string().min(1),
    orderedClipIds: z.array(z.string().min(1)).min(1).max(100),
  }),
  z.object({
    tool: z.literal('move_clip'),
    clipId: z.string().min(1),
    timelineStartMs: z.number().int().min(0).max(86_400_000),
  }),
  z.object({
    tool: z.literal('set_clip_speed'),
    clipId: z.string().min(1),
    speed: z.number().min(0.25).max(4),
  }),
  z.object({
    tool: z.literal('apply_color_grade'),
    preset: ColorGradeSchema.shape.preset,
    clipIds: z.array(z.string().min(1)).optional(),
  }),
  z.object({
    tool: z.literal('adjust_volume'),
    target: z.enum(['primary', 'music', 'sfx', 'clip']),
    clipId: z.string().optional(),
    volume: z.number().min(0).max(2),
  }),
  z.object({
    tool: z.literal('enhance_audio'),
    normalizeLoudness: z.boolean().default(true),
    denoise: z.boolean().default(true),
  }),
  z.object({
    tool: z.literal('generate_captions'),
    language: z.enum(['en', 'hi', 'hinglish', 'auto']).default('auto'),
    style: CaptionStylePatchSchema.optional(),
  }),
  z.object({
    tool: z.literal('style_captions'),
    style: CaptionStylePatchSchema,
  }),
  z.object({
    tool: z.literal('add_music'),
    mood: z.enum(['cinematic', 'motivational', 'upbeat', 'ambient', 'corporate']).default('cinematic'),
    volume: z.number().min(0).max(1).default(0.2),
  }),
  z.object({
    tool: z.literal('add_text_hook'),
    text: z.string().min(1).max(160),
    timelineStartMs: z.number().int().min(0).max(86_400_000).default(0),
    durationMs: z.number().int().min(500).max(15000).default(3500),
  }),
  z.object({
    tool: z.literal('add_transition'),
    transitionType: z.enum(['crossfade', 'fade_black', 'wipe_left', 'slide_up']).default('crossfade'),
    durationMs: z.number().int().min(100).max(2000).default(400),
  }),
  z.object({
    tool: z.literal('resize_video'),
    aspectRatio: AspectRatioSchema,
  }),
  z.object({
    tool: z.literal('restore_version'),
    versionNumber: z.number().int().positive(),
  }),
]);
export type AIToolAction = z.infer<typeof AIToolActionSchema>;

export const AIEditPlanSchema = z.object({
  summary: z.string().min(1).max(1000),
  reasoning: z.string().min(1).max(2000),
  language: z.enum(['en', 'hi', 'hinglish']).default('en'),
  actions: z.array(AIToolActionSchema).max(25),
  operations: z.array(TimelineOperationSchema).max(100).default([]),
});
export type AIEditPlan = z.infer<typeof AIEditPlanSchema>;

export const PromptToVideoInputSchema = z.object({
  prompt: z.string().min(5).max(4000),
  durationSeconds: z.number().int().min(10).max(180).default(30),
  aspectRatio: AspectRatioSchema.default('16:9'),
  style: z.enum([
    'cinematic',
    'professional',
    'educational',
    'documentary',
    'motivational',
    'minimalist',
    'corporate',
    'storytelling',
    'social',
  ]).default('motivational'),
  language: z.enum(['en', 'hi', 'hinglish']).default('en'),
  captionStyle: CaptionStylePatchSchema.optional(),
  includeVoiceover: z.boolean().default(true),
  includeMusic: z.boolean().default(true),
  useStockFootage: z.boolean().optional(),
  musicVolume: z.number().min(0).max(1).default(0.18),
  title: z.string().max(120).optional(),
});
export type PromptToVideoInput = z.infer<typeof PromptToVideoInputSchema>;

export const MulticamSyncInputSchema = z.object({
  referenceClipId: z.string().min(1).max(200),
  candidateClipId: z.string().min(1).max(200),
  expectedRevision: z.number().int().nonnegative(),
}).refine((request) => request.referenceClipId !== request.candidateClipId);

export const MotionTrackInputSchema = z.object({
  clipId: z.string().min(1).max(200),
  offsetTicks: z.number().int().nonnegative(),
  expectedRevision: z.number().int().nonnegative(),
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  durationMs: z.number().int().min(500).max(10000),
});

export const ForegroundQualitySchema = z.enum(['fast', 'balanced', 'detail']);
export type ForegroundQuality = z.infer<typeof ForegroundQualitySchema>;

export const ThumbnailInputSchema = z.object({
  clipId: z.string().min(1).max(200),
  offsetTicks: z.number().int().nonnegative(),
  expectedRevision: z.number().int().nonnegative(),
  title: z.string().trim().max(100).default(''),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#FFFFFF'),
  template: z.enum(['center', 'lower_third']).default('lower_third'),
  foregroundCutout: z.boolean().default(false),
  foregroundVideo: z.boolean().default(false),
  foregroundQuality: ForegroundQualitySchema.default('balanced'),
  foregroundDurationMs: z.number().int().min(250).max(60_000).default(10_000),
  format: z.enum(['png', 'jpeg']).default('jpeg'),
});

export const DubbingInputSchema = z.object({
  expectedRevision: z.number().int().nonnegative(),
  language: z.enum(['en', 'hi', 'hinglish']),
  allowHostedSpeech: z.boolean().default(false),
  lines: z.array(z.object({
    startMs: z.number().int().nonnegative().max(86_400_000),
    endMs: z.number().int().positive().max(86_400_000),
    text: z.string().trim().min(1).max(400),
  })).min(1).max(12),
}).superRefine(({ lines }, context) => {
  for (const [index, line] of lines.entries()) {
    if (line.endMs - line.startMs < 250 || line.endMs - line.startMs > 60_000 ||
        (index > 0 && line.startMs < lines[index - 1].endMs)) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['lines', index],
        message: 'Use ordered, non-overlapping lines of 0.25–60 seconds' });
    }
  }
});

export const WorkflowNodeKindSchema = z.enum(['input', 'remove_silence', 'generate_captions', 'enhance_audio', 'resize_vertical']);

export const EditWorkflowSchema = z.object({
  nodes: z.array(z.object({
    id: z.string().min(1).max(120),
    kind: WorkflowNodeKindSchema,
    after: z.array(z.string().min(1).max(120)).max(8),
  })).min(1).max(25),
});

export type EditWorkflow = z.infer<typeof EditWorkflowSchema>;

export function compileEditWorkflow(workflow: EditWorkflow): AIEditPlan {
  const { nodes } = EditWorkflowSchema.parse(workflow);
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const sources = nodes.filter((node) => node.kind === 'input');
  if (byId.size !== nodes.length || sources.length !== 1 || sources[0].after.length) {
    throw new Error('A workflow requires unique nodes and one input without dependencies');
  }
  for (const node of nodes) {
    if (node.kind !== 'input' && (!node.after.length || new Set(node.after).size !== node.after.length ||
        node.after.some((id) => !byId.has(id) || id === node.id))) {
      throw new Error('Every action requires valid, distinct upstream nodes');
    }
  }
  const actions: AIToolAction[] = [];
  const ordered = new Set<string>();
  while (ordered.size < nodes.length) {
    const node = nodes.find((item) => !ordered.has(item.id) && item.after.every((id) => ordered.has(id)));
    if (!node) throw new Error('Workflow contains a cycle');
    ordered.add(node.id);
    switch (node.kind) {
      case 'input': break;
      case 'remove_silence': actions.push({ tool: 'remove_silence', minSilenceMs: 400, paddingMs: 100 }); break;
      case 'generate_captions': actions.push({ tool: 'generate_captions', language: 'auto' }); break;
      case 'enhance_audio': actions.push({ tool: 'enhance_audio', denoise: true, normalizeLoudness: true }); break;
      case 'resize_vertical': actions.push({ tool: 'resize_video', aspectRatio: '9:16' }); break;
    }
  }
  return AIEditPlanSchema.parse({ actions, operations: [], summary: 'Run editing workflow',
    reasoning: 'Apply the connected workflow actions in dependency order.', language: 'en' });
}

export const WorkflowPluginSchema = z.object({
  schemaVersion: z.literal(1),
  name: z.string().trim().min(1).max(100),
  workflow: EditWorkflowSchema,
}).strict();
export type WorkflowPlugin = z.infer<typeof WorkflowPluginSchema>;

export function parseWorkflowPlugin(source: string): WorkflowPlugin {
  if (source.length > 32_000) throw new Error('Workflow plugin exceeds the size limit');
  const plugin = WorkflowPluginSchema.parse(JSON.parse(source));
  if (!compileEditWorkflow(plugin.workflow).actions.length) throw new Error('Workflow plugin has no editing actions');
  return plugin;
}
