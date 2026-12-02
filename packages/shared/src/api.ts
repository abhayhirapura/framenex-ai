import { z } from 'zod';
import { AspectRatioSchema } from './timeline.js';

export const RegisterSchema = z.object({
  name: z.string().trim().min(2).max(80),
  email: z.string().trim().email().toLowerCase(),
  password: z.string().min(8).max(128),
});

export const LoginSchema = z.object({
  email: z.string().trim().email().toLowerCase(),
  password: z.string().min(1).max(128),
});

export const OnboardingSchema = z.object({
  skipped: z.boolean().default(false),
  videoTypes: z.array(z.string().max(60)).max(12).default([]),
  experienceLevel: z.enum(['beginner', 'intermediate', 'pro']).default('beginner'),
  platforms: z.array(z.string().max(60)).max(10).default([]),
  preferredLanguage: z.enum(['en', 'hi', 'hinglish']).default('en'),
  preferredStyle: z.string().max(60).default('cinematic'),
});

export const ProjectModeSchema = z.enum([
  'autopilot',
  'edit_my_video',
  'prompt_to_video',
  'script_to_video',
  'shorts_reels',
  'podcast_studio',
  'product_ad',
  'faceless_video',
  'educational_video',
  'manual_editor',
]);
export type ProjectMode = z.infer<typeof ProjectModeSchema>;

export const CreateProjectSchema = z.object({
  title: z.string().trim().min(1).max(120),
  description: z.string().max(500).default(''),
  mode: ProjectModeSchema.default('manual_editor'),
  aspectRatio: AspectRatioSchema.default('16:9'),
  fps: z.number().int().min(15).max(120).default(30),
  folder: z.string().max(80).default('General'),
});

export const ExportRequestSchema = z.object({
  clipId: z.string().min(1).max(200).optional(),
  format: z.enum(['mp4', 'webm', 'mp3', 'wav', 'gif', 'srt', 'vtt', 'ass', 'otio', 'json']).default('mp4'),
  resolution: z.enum(['480p', '720p', '1080p', '1440p', '4k']).default('1080p'),
  aspectRatio: AspectRatioSchema.optional(),
  fps: z.number().int().min(15).max(60).default(30),
  preset: z.enum(['youtube', 'shorts', 'reels', 'web', 'master', 'audio_only']).default('youtube'),
  burnCaptions: z.boolean().default(true),
});
export type ExportRequest = z.infer<typeof ExportRequestSchema>;
