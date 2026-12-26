import { z } from 'zod';

function patchFields<T extends Record<string, z.ZodType>>(shape: T) {
  type Fields = { [K in keyof T]: z.ZodOptional<T[K] extends z.ZodDefault<infer Inner> ? Inner : T[K]> };
  return z.object(Object.fromEntries(Object.entries(shape).map(([key, field]) =>
    [key, z.optional((field instanceof z.ZodDefault ? field.unwrap() : field) as z.ZodType)])) as Fields);
}

export const TrackTypeSchema = z.enum([
  'video',
  'secondary_video',
  'broll',
  'image',
  'audio',
  'music',
  'sfx',
  'text',
  'captions',
  'adjustment',
]);
export type TrackType = z.infer<typeof TrackTypeSchema>;

export const AspectRatioSchema = z.enum(['16:9', '9:16', '1:1', '4:5', '21:9']);

export const TransformPropsSchema = z.object({
  x: z.number().min(-4000).max(4000).default(0),
  y: z.number().min(-4000).max(4000).default(0),
  scale: z.number().min(0.05).max(10).default(1),
  rotation: z.number().min(-360).max(360).default(0),
  opacity: z.number().min(0).max(1).default(1),
  cropTop: z.number().min(0).max(0.9).default(0),
  cropBottom: z.number().min(0).max(0.9).default(0),
  cropLeft: z.number().min(0).max(0.9).default(0),
  cropRight: z.number().min(0).max(0.9).default(0),
});
export type TransformProps = z.infer<typeof TransformPropsSchema>;

export const AudioPropsSchema = z.object({
  volume: z.number().min(0).max(2).default(1),
  muted: z.boolean().default(false),
  fadeInTicks: z.number().int().min(0).default(0),
  fadeOutTicks: z.number().int().min(0).default(0),
  normalizeLoudness: z.boolean().default(false),
  denoise: z.boolean().default(false),
  pan: z.number().min(-1).max(1).default(0),
});
export type AudioProps = z.infer<typeof AudioPropsSchema>;

export const ColorGradeSchema = z.object({
  preset: z.enum(['none', 'cinematic', 'vibrant', 'moody', 'documentary', 'warm_film']).default('none'),
  brightness: z.number().min(-0.5).max(0.5).default(0),
  contrast: z.number().min(0.2).max(2.5).default(1),
  saturation: z.number().min(0).max(3).default(1),
  warmth: z.number().min(-1).max(1).default(0),
  vignette: z.number().min(0).max(1).default(0),
  redGain: z.number().min(0.5).max(1.5).optional(),
  greenGain: z.number().min(0.5).max(1.5).optional(),
  blueGain: z.number().min(0.5).max(1.5).optional(),
});
export type ColorGrade = z.infer<typeof ColorGradeSchema>;

export function getColorChannelGains(grade: ColorGrade) {
  const warmth = grade.warmth ?? 0;
  return { red: (grade.redGain ?? 1) * (1 + warmth * 0.18),
    green: grade.greenGain ?? 1, blue: (grade.blueGain ?? 1) * (1 - warmth * 0.18) };
}

export const TransitionSchema = z.object({
  type: z.enum(['none', 'crossfade', 'fade_black', 'wipe_left', 'slide_up']).default('none'),
  durationTicks: z.number().int().min(0).max(150_000).default(15_000),
});
export type ClipTransition = z.infer<typeof TransitionSchema>;

export const KeyframeSchema = z.object({
  id: z.string().min(1),
  offsetTicks: z.number().int().min(0),
  property: z.enum(['x', 'y', 'scale', 'rotation', 'opacity', 'volume']),
  value: z.number(),
  easing: z.enum(['linear', 'ease_in', 'ease_out', 'ease_in_out']).default('ease_in_out'),
});
export type Keyframe = z.infer<typeof KeyframeSchema>;

export const TextOverlaySchema = z.object({
  text: z.string().max(500),
  wordTimings: z.array(z.object({
    from: z.number().int().min(0).max(500),
    to: z.number().int().min(1).max(500),
    startTicks: z.number().int().nonnegative(),
    endTicks: z.number().int().positive(),
  })).max(100).optional(),
  fontFamily: z.string().max(80).default('Inter'),
  fontSize: z.number().min(12).max(200).default(48),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#FFFFFF'),
  backgroundColor: z.string().max(32).default('rgba(0,0,0,0.6)'),
  position: z.enum(['top', 'center', 'bottom']).default('bottom'),
  bold: z.boolean().default(true),
  highlightColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#FACC15'),
  animation: z.enum(['none', 'fade', 'pop', 'karaoke']).default('none'),
});
export type TextOverlay = z.infer<typeof TextOverlaySchema>;

export const CaptionStyleSchema = z.object({
  fontFamily: z.string().max(80).default('Inter'),
  fontSize: z.number().min(16).max(120).default(44),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#FFFFFF'),
  highlightColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#FACC15'),
  backgroundColor: z.string().max(32).default('#000000B0'),
  position: z.enum(['top', 'center', 'bottom']).default('bottom'),
  mode: z.enum(['sentence', 'word_highlight', 'karaoke']).default('sentence'),
  uppercase: z.boolean().default(false),
});
export type CaptionStyle = z.infer<typeof CaptionStyleSchema>;
export const CaptionStylePatchSchema = patchFields(CaptionStyleSchema.shape);

export const ChromaKeySchema = z.object({
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  similarity: z.number().min(0.01).max(0.8),
  blend: z.number().min(0).max(0.5),
});

export const EllipseMaskSchema = z.object({
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  radiusX: z.number().min(0.05).max(1),
  radiusY: z.number().min(0.05).max(1),
  feather: z.number().min(0).max(0.8),
});
export type EllipseMask = z.infer<typeof EllipseMaskSchema>;

export const TimelineClipSchema = z.object({
  id: z.string().min(1),
  trackId: z.string().min(1),
  mediaAssetId: z.string().nullable().default(null),
  kind: z.enum(['video', 'audio', 'image', 'text', 'caption', 'procedural']),
  label: z.string().max(160),
  timelineStartTicks: z.number().int().min(0),
  durationTicks: z.number().int().positive(),
  sourceStartTicks: z.number().int().min(0).default(0),
  sourceDurationTicks: z.number().int().positive().optional(),
  speed: z.number().min(0.25).max(4).default(1),
  reversed: z.boolean().default(false),
  transform: TransformPropsSchema.prefault({}),
  audio: AudioPropsSchema.prefault({}),
  colorGrade: ColorGradeSchema.prefault({}),
  chromaKey: ChromaKeySchema.optional(),
  ellipseMask: EllipseMaskSchema.optional(),
  transitionIn: TransitionSchema.default({ type: 'none', durationTicks: 0 }),
  transitionOut: TransitionSchema.default({ type: 'none', durationTicks: 0 }),
  textOverlay: TextOverlaySchema.optional(),
  proceduralBgColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  keyframes: z.array(KeyframeSchema).default([]),
  groupId: z.string().nullable().default(null),
});
export type TimelineClip = z.infer<typeof TimelineClipSchema>;

export const TimelineTrackSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).max(80),
  type: TrackTypeSchema,
  order: z.number().int().min(0),
  locked: z.boolean().default(false),
  muted: z.boolean().default(false),
  solo: z.boolean().default(false),
  visible: z.boolean().default(true),
  volume: z.number().min(0).max(2).default(1),
});
export type TimelineTrack = z.infer<typeof TimelineTrackSchema>;

export const TimelineMarkerSchema = z.object({
  id: z.string().min(1),
  tick: z.number().int().min(0),
  label: z.string().min(1).max(120),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#6366F1'),
});
export type TimelineMarker = z.infer<typeof TimelineMarkerSchema>;

export const TimelineDocumentSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).max(120).default('Main Sequence'),
  fps: z.number().int().min(15).max(120).default(30),
  width: z.number().int().min(240).max(3840).default(1920),
  height: z.number().int().min(240).max(3840).default(1080),
  aspectRatio: AspectRatioSchema.default('16:9'),
  captionStyle: CaptionStyleSchema.prefault({}),
  tracks: z.array(TimelineTrackSchema),
  clips: z.array(TimelineClipSchema),
  markers: z.array(TimelineMarkerSchema).default([]),
  duckMusic: z.boolean().optional(),
});
export type TimelineDocument = z.infer<typeof TimelineDocumentSchema>;

// --- Validated Timeline Operations ---
export const TimelineOperationSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('ADD_TRACK'),
    track: TimelineTrackSchema,
  }),
  z.object({
    type: z.literal('UPDATE_TRACK'),
    trackId: z.string().min(1),
    patch: z.object({
      name: z.string().min(1).max(80).optional(),
      locked: z.boolean().optional(),
      muted: z.boolean().optional(),
      solo: z.boolean().optional(),
      visible: z.boolean().optional(),
      volume: z.number().min(0).max(2).optional(),
    }),
  }),
  z.object({
    type: z.literal('ADD_CLIP'),
    clip: TimelineClipSchema,
  }),
  z.object({
    type: z.literal('DUPLICATE_CLIP'),
    clipId: z.string().min(1),
    newClipId: z.string().min(1),
    timelineStartTicks: z.number().int().min(0).optional(),
    ripple: z.boolean().default(true),
  }),
  z.object({
    type: z.literal('MOVE_CLIP'),
    clipId: z.string().min(1),
    timelineStartTicks: z.number().int().min(0),
    targetTrackId: z.string().min(1).optional(),
  }),
  z.object({
    type: z.literal('TRIM_CLIP'),
    clipId: z.string().min(1),
    sourceStartTicks: z.number().int().min(0).optional(),
    durationTicks: z.number().int().positive(),
    timelineStartTicks: z.number().int().min(0).optional(),
  }),
  z.object({
    type: z.literal('SPLIT_CLIP'),
    clipId: z.string().min(1),
    splitTick: z.number().int().positive(),
    newClipId: z.string().min(1),
  }),
  z.object({
    type: z.literal('REORDER_CLIPS'),
    trackId: z.string().min(1),
    orderedClipIds: z.array(z.string().min(1)).min(1),
  }),
  z.object({
    type: z.literal('REMOVE_CLIP'),
    clipId: z.string().min(1),
    ripple: z.boolean().default(false),
  }),
  z.object({
    type: z.literal('UPDATE_CLIP_AUDIO'),
    clipId: z.string().min(1),
    audio: patchFields(AudioPropsSchema.shape),
  }),
  z.object({
    type: z.literal('UPDATE_CLIP_TRANSFORM'),
    clipId: z.string().min(1),
    transform: patchFields(TransformPropsSchema.shape),
  }),
  z.object({
    type: z.literal('UPSERT_POSITION_KEYFRAME'),
    clipId: z.string().min(1),
    keyframe: KeyframeSchema.extend({ property: z.enum(['x', 'y']), value: z.number().min(-4000).max(4000) }),
  }),
  z.object({
    type: z.literal('UPSERT_SCALE_KEYFRAME'),
    clipId: z.string().min(1),
    keyframe: KeyframeSchema.extend({ property: z.literal('scale'), value: TransformPropsSchema.shape.scale }),
  }),
  z.object({
    type: z.literal('UPSERT_ROTATION_KEYFRAME'),
    clipId: z.string().min(1),
    keyframe: KeyframeSchema.extend({ property: z.literal('rotation'), value: z.number().min(-360).max(360) }),
  }),
  z.object({
    type: z.literal('UPSERT_OPACITY_KEYFRAME'),
    clipId: z.string().min(1),
    keyframe: KeyframeSchema.extend({ property: z.literal('opacity'), value: z.number().min(0).max(1) }),
  }),
  z.object({
    type: z.literal('UPSERT_VOLUME_KEYFRAME'),
    clipId: z.string().min(1),
    keyframe: KeyframeSchema.extend({ property: z.literal('volume'), value: z.number().min(0).max(2) }),
  }),
  z.object({
    type: z.literal('REMOVE_VOLUME_KEYFRAME'),
    clipId: z.string().min(1),
    keyframeId: z.string().min(1),
  }),
  z.object({
    type: z.literal('REMOVE_VISUAL_KEYFRAME'),
    clipId: z.string().min(1),
    keyframeId: z.string().min(1),
  }),
  z.object({
    type: z.literal('REMOVE_POSITION_KEYFRAME'),
    clipId: z.string().min(1),
    keyframeId: z.string().min(1),
  }),
  z.object({
    type: z.literal('APPLY_STEPPED_SPEED_RAMP'),
    clipId: z.string().min(1),
    startSpeed: z.number().min(0.25).max(4),
    endSpeed: z.number().min(0.25).max(4),
    steps: z.number().int().min(2).max(8),
    segmentIdPrefix: z.string().min(1).max(120),
  }),
  z.object({
    type: z.literal('SWITCH_CAMERA_ANGLE'),
    clipId: z.string().min(1),
    angleClipId: z.string().min(1),
    switchTick: z.number().int().nonnegative(),
    newClipId: z.string().min(1),
  }),
  z.object({
    type: z.literal('UPDATE_CLIP_SPEED'),
    clipId: z.string().min(1),
    speed: z.number().min(0.25).max(4),
  }),
  z.object({
    type: z.literal('UPDATE_CLIP_COLOR'),
    clipId: z.string().min(1),
    colorGrade: patchFields(ColorGradeSchema.shape),
  }),
  z.object({
    type: z.literal('ATTACH_MOTION_PATH'),
    clipId: z.string().min(1),
    sourceClipId: z.string().min(1),
    sourceWidth: z.number().int().min(1).max(32768),
    sourceHeight: z.number().int().min(1).max(32768),
    points: z.array(z.object({
      timestampMs: z.number().min(0).max(86_400_000), x: z.number().min(0).max(1), y: z.number().min(0).max(1),
    })).min(2).max(40),
  }),
  z.object({
    type: z.literal('SET_ELLIPSE_MASK'),
    clipId: z.string().min(1),
    settings: EllipseMaskSchema.nullable(),
  }),
  z.object({
    type: z.literal('SET_CHROMA_KEY'),
    clipId: z.string().min(1),
    settings: ChromaKeySchema.nullable(),
  }),
  z.object({
    type: z.literal('ADD_TRANSITION'),
    clipId: z.string().min(1),
    edge: z.enum(['in', 'out']),
    transition: TransitionSchema,
  }),
  z.object({
    type: z.literal('UPDATE_CAPTION_STYLE'),
    captionStyle: CaptionStylePatchSchema,
  }),
  z.object({
    type: z.literal('UPDATE_CLIP_TEXT'),
    clipId: z.string().min(1),
    textOverlay: patchFields(TextOverlaySchema.shape),
  }),
  z.object({
    type: z.literal('ADD_MARKER'),
    marker: TimelineMarkerSchema,
  }),
  z.object({
    type: z.literal('SET_SEQUENCE_SETTINGS'),
    aspectRatio: AspectRatioSchema.optional(),
    width: z.number().int().min(240).max(3840).optional(),
    height: z.number().int().min(240).max(3840).optional(),
    fps: z.number().int().min(15).max(120).optional(),
    duckMusic: z.boolean().optional(),
  }),
]);
export type TimelineOperation = z.infer<typeof TimelineOperationSchema>;
