import { z } from 'zod';
import { AspectRatioSchema, CaptionStyleSchema, ColorGradeSchema, TimelineOperationSchema } from './timeline.js';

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
    style: CaptionStyleSchema.partial().optional(),
  }),
  z.object({
    tool: z.literal('style_captions'),
    style: CaptionStyleSchema.partial(),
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
  captionStyle: CaptionStyleSchema.partial().optional(),
  includeVoiceover: z.boolean().default(true),
  includeMusic: z.boolean().default(true),
  musicVolume: z.number().min(0).max(1).default(0.18),
  title: z.string().max(120).optional(),
});
export type PromptToVideoInput = z.infer<typeof PromptToVideoInputSchema>;
