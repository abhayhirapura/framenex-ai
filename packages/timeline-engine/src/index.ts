import {
  ASPECT_RATIOS,
  AspectRatioKey,
  TICKS_PER_SECOND,
  TimelineClip,
  TimelineClipSchema,
  TimelineDocument,
  TimelineDocumentSchema,
  TimelineOperation,
  TimelineOperationSchema,
  TimelineTrack,
  msToTicks,
  ticksToMs,
} from '@framenex/shared';

export { exportOpenTimelineIO } from './openTimelineIO.js';

export function isolateClipForExport(timeline: TimelineDocument, clipId: string): TimelineDocument {
  const clip = timeline.clips.find((entry) => entry.id === clipId);
  if (!clip) throw new TimelineValidationError('Selected clip is absent from the render snapshot');
  const track = timeline.tracks.find((entry) => entry.id === clip.trackId);
  if (!track) throw new TimelineValidationError('Selected clip has no track');
  return { ...timeline, clips: [{ ...clip, timelineStartTicks: 0 }], tracks: [{ ...track, visible: true }], markers: [] };
}

export class TimelineValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TimelineValidationError';
  }
}

export function getVisualLayers(timeline: TimelineDocument): TimelineClip[] {
  const visibleTracks = new Map(timeline.tracks.filter((track) => track.visible).map((track) => [track.id, track.order]));
  return timeline.clips
    .filter((clip) => visibleTracks.has(clip.trackId) &&
      (clip.kind === 'video' || clip.kind === 'image' || clip.kind === 'procedural'))
    .sort((a, b) => visibleTracks.get(b.trackId)! - visibleTracks.get(a.trackId)! ||
      a.timelineStartTicks - b.timelineStartTicks);
}

export function getClipTransitionTicks(clip: TimelineClip, edge: 'in' | 'out'): number {
  const transition = edge === 'in' ? clip.transitionIn : clip.transitionOut;
  return transition.type === 'none' ? 0 : Math.min(Math.floor(clip.durationTicks / 2), transition.durationTicks);
}

export function getClipPositionPoints(clip: TimelineClip, axis: 'x' | 'y' | 'opacity' | 'volume' | 'rotation' | 'scale') {
  const points = new Map<number, { offsetTicks: number; value: number; easing: 'linear' | 'ease_in' | 'ease_out' | 'ease_in_out' }>();
  points.set(0, { offsetTicks: 0, value: axis === 'volume' ? clip.audio.volume : clip.transform[axis], easing: 'linear' });
  for (const frame of clip.keyframes ?? []) {
    if (frame.property !== axis || frame.offsetTicks > clip.durationTicks || !Number.isFinite(frame.value)) continue;
    points.set(frame.offsetTicks, frame);
  }
  return [...points.values()].sort((a, b) => a.offsetTicks - b.offsetTicks);
}

export function getClipPositionAt(clip: TimelineClip, axis: 'x' | 'y' | 'opacity' | 'volume' | 'rotation' | 'scale', offsetTicks: number): number {
  const points = getClipPositionPoints(clip, axis);
  const nextIndex = points.findIndex((point) => point.offsetTicks > offsetTicks);
  if (nextIndex === -1) return points.at(-1)!.value;
  if (nextIndex === 0) return points[0].value;
  const [a, b] = [points[nextIndex - 1], points[nextIndex]];
  const t = (offsetTicks - a.offsetTicks) / (b.offsetTicks - a.offsetTicks);
  const weight = b.easing === 'ease_in' ? t * t : b.easing === 'ease_out' ? t * (2 - t) :
    b.easing === 'ease_in_out' ? t * t * (3 - 2 * t) : t;
  return a.value + (b.value - a.value) * weight;
}

export interface ThumbnailFrameSample {
  timestampMs: number;
  meanLuma: number;
  darkFraction: number;
  brightFraction: number;
  meanEdgeDifference: number;
}

export function findThumbnailSuggestions(clip: TimelineClip, samples: ThumbnailFrameSample[]): number[] {
  if (clip.kind !== 'video' || clip.reversed) return [];
  return samples.flatMap((sample) => {
    if (![sample.timestampMs, sample.meanLuma, sample.darkFraction, sample.brightFraction, sample.meanEdgeDifference].every(Number.isFinite)) return [];
    const offset = Math.round((msToTicks(sample.timestampMs) - clip.sourceStartTicks) / clip.speed);
    if (offset < 0 || offset >= clip.durationTicks) return [];
    const contrast = Math.min(1, Math.max(0, sample.meanEdgeDifference) / 25);
    const clipped = Math.max(0, Math.min(1, sample.darkFraction + sample.brightFraction));
    const exposure = 1 - Math.min(1, Math.abs(128 - sample.meanLuma) / 128);
    return [{ offset, score: 2 * exposure + contrast - clipped }];
  }).sort((a, b) => b.score - a.score || a.offset - b.offset)
    .filter((frame, index, frames) => frames.findIndex((item) => item.offset === frame.offset) === index)
    .slice(0, 3).map(({ offset }) => offset);
}

export function appendDubbingTrack(
  doc: TimelineDocument,
  trackId: string,
  language: 'en' | 'hi' | 'hinglish',
  lines: { startMs: number; endMs: number; text: string; assetId: string; durationMs: number }[],
): TimelineDocument {
  const label = { en: 'English', hi: 'Hindi', hinglish: 'Hinglish' }[language];
  let timeline = applyOperation(doc, { type: 'ADD_TRACK', track: {
    id: trackId, name: label + ' dub', type: 'audio',
    order: Math.max(0, ...doc.tracks.map((track) => track.order)) + 1,
    visible: true, muted: true, locked: false, solo: false, volume: 1,
  } });
  const total = getTimelineDurationTicks(doc);
  let priorEnd = 0;
  for (const [index, line] of lines.entries()) {
    const start = msToTicks(line.startMs);
    const slotEnd = msToTicks(line.endMs);
    const sourceLength = msToTicks(line.durationMs);
    if (!Number.isFinite(sourceLength) || sourceLength <= 0 || start < priorEnd || slotEnd <= start || slotEnd > total) {
      throw new TimelineValidationError('Dub line does not fit the current timeline');
    }
    const durationTicks = Math.min(sourceLength, slotEnd - start);
    const speed = sourceLength / durationTicks;
    if (speed > 2) throw new TimelineValidationError('Dub line is too long for its time slot');
    timeline = applyOperation(timeline, { type: 'ADD_CLIP', clip: TimelineClipSchema.parse({
      id: `${trackId}-${index + 1}`, trackId, kind: 'audio', label: line.text.slice(0, 160),
      timelineStartTicks: start, durationTicks, speed, sourceDurationTicks: sourceLength, mediaAssetId: line.assetId,
    }) });
    priorEnd = slotEnd;
  }
  return timeline;
}

export function createDefaultTimeline(options?: {
  id?: string;
  name?: string;
  aspectRatio?: AspectRatioKey;
  fps?: number;
}): TimelineDocument {
  const aspectRatio = options?.aspectRatio ?? '16:9';
  const dims = ASPECT_RATIOS[aspectRatio];
  const tracks: TimelineTrack[] = [
    { id: 'track-text', name: 'Text & Titles', type: 'text', order: 0, locked: false, muted: false, solo: false, visible: true, volume: 1 },
    { id: 'track-captions', name: 'Captions', type: 'captions', order: 1, locked: false, muted: false, solo: false, visible: true, volume: 1 },
    { id: 'track-broll', name: 'B-Roll & Overlay', type: 'broll', order: 2, locked: false, muted: false, solo: false, visible: true, volume: 1 },
    { id: 'track-video-1', name: 'Primary Video', type: 'video', order: 3, locked: false, muted: false, solo: false, visible: true, volume: 1 },
    { id: 'track-audio-1', name: 'Voice / Audio', type: 'audio', order: 4, locked: false, muted: false, solo: false, visible: true, volume: 1 },
    { id: 'track-music', name: 'Background Music', type: 'music', order: 5, locked: false, muted: false, solo: false, visible: true, volume: 0.25 },
    { id: 'track-sfx', name: 'Sound Effects', type: 'sfx', order: 6, locked: false, muted: false, solo: false, visible: true, volume: 0.8 },
  ];

  return TimelineDocumentSchema.parse({
    id: options?.id ?? 'seq-main',
    name: options?.name ?? 'Main Sequence',
    fps: options?.fps ?? 30,
    width: dims.width,
    height: dims.height,
    aspectRatio,
    tracks,
    clips: [],
    markers: [],
  });
}

export function cloneTimeline(doc: TimelineDocument): TimelineDocument {
  return structuredClone(doc);
}

export function getTimelineDurationTicks(doc: TimelineDocument): number {
  let maxEnd = 0;
  for (const clip of doc.clips) {
    const end = clip.timelineStartTicks + clip.durationTicks;
    if (end > maxEnd) maxEnd = end;
  }
  return maxEnd;
}

export function getClipsForTrack(doc: TimelineDocument, trackId: string): TimelineClip[] {
  return doc.clips
    .filter((c) => c.trackId === trackId)
    .sort((a, b) => a.timelineStartTicks - b.timelineStartTicks);
}

export function getNextAvailableTickOnTrack(doc: TimelineDocument, trackId: string): number {
  const clips = getClipsForTrack(doc, trackId);
  if (clips.length === 0) return 0;
  return Math.max(...clips.map((c) => c.timelineStartTicks + c.durationTicks));
}

function assertTrackExistsAndUnlocked(doc: TimelineDocument, trackId: string): TimelineTrack {
  const track = doc.tracks.find((t) => t.id === trackId);
  if (!track) {
    throw new TimelineValidationError(`Track not found: ${trackId}`);
  }
  if (track.locked) {
    throw new TimelineValidationError(`Track "${track.name}" is locked`);
  }
  return track;
}

function assertClipBounds(clip: TimelineClip): void {
  if (clip.timelineStartTicks < 0) {
    throw new TimelineValidationError(`Clip ${clip.id} cannot start before tick 0`);
  }
  if (clip.durationTicks <= 0) {
    throw new TimelineValidationError(`Clip ${clip.id} must have positive duration`);
  }
  if (clip.sourceDurationTicks !== undefined) {
    const sourceConsumed = Math.round(clip.durationTicks * clip.speed);
    if (clip.sourceStartTicks + sourceConsumed > clip.sourceDurationTicks + TICKS_PER_SECOND * 0.05) {
      throw new TimelineValidationError(
        `Clip ${clip.id} exceeds source media duration (${clip.sourceStartTicks + sourceConsumed} > ${clip.sourceDurationTicks})`
      );
    }
  }
}

export function applyOperation(doc: TimelineDocument, rawOp: TimelineOperation): TimelineDocument {
  const op = TimelineOperationSchema.parse(rawOp);
  return applyOperationToCopy(cloneTimeline(doc), op);
}

function applyOperationToCopy(next: TimelineDocument, op: TimelineOperation): TimelineDocument {
  switch (op.type) {
    case 'ADD_TRACK': {
      if (next.tracks.some((t) => t.id === op.track.id)) {
        throw new TimelineValidationError(`Track ${op.track.id} already exists`);
      }
      next.tracks.push(op.track);
      next.tracks.sort((a, b) => a.order - b.order);
      return next;
    }

    case 'UPDATE_TRACK': {
      const track = next.tracks.find((t) => t.id === op.trackId);
      if (!track) throw new TimelineValidationError(`Track not found: ${op.trackId}`);
      Object.assign(track, op.patch);
      return next;
    }

    case 'ADD_CLIP': {
      assertTrackExistsAndUnlocked(next, op.clip.trackId);
      if (next.clips.some((c) => c.id === op.clip.id)) {
        throw new TimelineValidationError(`Clip ${op.clip.id} already exists`);
      }
      assertClipBounds(op.clip);
      next.clips.push(op.clip);
      return next;
    }

    case 'DUPLICATE_CLIP': {
      const source = next.clips.find((c) => c.id === op.clipId);
      if (!source) throw new TimelineValidationError(`Clip not found: ${op.clipId}`);
      assertTrackExistsAndUnlocked(next, source.trackId);
      if (next.clips.some((c) => c.id === op.newClipId)) {
        throw new TimelineValidationError(`Duplicate target clip ID already exists: ${op.newClipId}`);
      }
      const start = op.timelineStartTicks ?? source.timelineStartTicks + source.durationTicks;
      const duplicate: TimelineClip = {
        ...structuredClone(source),
        id: op.newClipId,
        timelineStartTicks: start,
      };
      assertClipBounds(duplicate);
      if (op.ripple) {
        for (const clip of next.clips) {
          if (clip.trackId === source.trackId && clip.timelineStartTicks >= start) {
            clip.timelineStartTicks += duplicate.durationTicks;
          }
        }
      }
      const insertAt = next.clips.findIndex((clip) => clip.trackId === source.trackId && clip.timelineStartTicks > start);
      if (insertAt === -1) next.clips.push(duplicate);
      else next.clips.splice(insertAt, 0, duplicate);
      return next;
    }

    case 'MOVE_CLIP': {
      const clip = next.clips.find((c) => c.id === op.clipId);
      if (!clip) throw new TimelineValidationError(`Clip not found: ${op.clipId}`);
      assertTrackExistsAndUnlocked(next, clip.trackId);
      if (op.targetTrackId) {
        assertTrackExistsAndUnlocked(next, op.targetTrackId);
        clip.trackId = op.targetTrackId;
      }
      clip.timelineStartTicks = Math.max(0, op.timelineStartTicks);
      return next;
    }

    case 'TRIM_CLIP': {
      const clip = next.clips.find((c) => c.id === op.clipId);
      if (!clip) throw new TimelineValidationError(`Clip not found: ${op.clipId}`);
      assertTrackExistsAndUnlocked(next, clip.trackId);
      if (op.sourceStartTicks !== undefined) clip.sourceStartTicks = op.sourceStartTicks;
      if (op.timelineStartTicks !== undefined) clip.timelineStartTicks = op.timelineStartTicks;
      clip.durationTicks = op.durationTicks;
      assertClipBounds(clip);
      return next;
    }

    case 'SPLIT_CLIP': {
      const idx = next.clips.findIndex((c) => c.id === op.clipId);
      if (idx === -1) throw new TimelineValidationError(`Clip not found: ${op.clipId}`);
      const clip = next.clips[idx];
      assertTrackExistsAndUnlocked(next, clip.trackId);
      if (next.clips.some((c) => c.id === op.newClipId)) {
        throw new TimelineValidationError(`Split target clip ID already exists: ${op.newClipId}`);
      }
      const clipEnd = clip.timelineStartTicks + clip.durationTicks;
      const minSegment = Math.round(TICKS_PER_SECOND * 0.05); // 50ms min split segment
      if (op.splitTick <= clip.timelineStartTicks + minSegment || op.splitTick >= clipEnd - minSegment) {
        throw new TimelineValidationError(
          `Split point ${op.splitTick} must fall strictly inside clip [${clip.timelineStartTicks}, ${clipEnd}]`
        );
      }
      const leftDuration = op.splitTick - clip.timelineStartTicks;
      const rightDuration = clipEnd - op.splitTick;
      const rightSourceStart = clip.sourceStartTicks + (clip.reversed ? 0 : Math.round(leftDuration * clip.speed));

      const rightClip: TimelineClip = {
        ...structuredClone(clip),
        id: op.newClipId,
        timelineStartTicks: op.splitTick,
        durationTicks: rightDuration,
        sourceStartTicks: rightSourceStart,
      };
      const axes = ['x', 'y', 'opacity', 'volume', 'rotation', 'scale'] as const;
      const leftFrames = clip.keyframes.filter((frame) => frame.offsetTicks <= leftDuration);
      rightClip.keyframes = clip.keyframes.filter((frame) => frame.offsetTicks > leftDuration)
        .map((frame) => ({ ...frame, offsetTicks: frame.offsetTicks - leftDuration }));
      for (const axis of axes) {
        const nextPoint = clip.keyframes.find((frame) => frame.property === axis && frame.offsetTicks > leftDuration &&
          frame.offsetTicks <= clip.durationTicks);
        const value = getClipPositionAt(clip, axis, leftDuration);
        if (axis === 'volume') rightClip.audio.volume = value;
        else rightClip.transform[axis] = value;
        if (nextPoint && !leftFrames.some((frame) => frame.property === axis && frame.offsetTicks === leftDuration)) {
          let id = `${op.newClipId}-split-${axis}`;
          while (leftFrames.some((frame) => frame.id === id)) id += '-';
          leftFrames.push({ id, property: axis, value, offsetTicks: leftDuration, easing: nextPoint.easing });
        }
      }
      clip.keyframes = leftFrames.sort((a, b) => a.offsetTicks - b.offsetTicks);
      if (clip.reversed) clip.sourceStartTicks += Math.round(rightDuration * clip.speed);
      clip.durationTicks = leftDuration;
      next.clips.splice(idx + 1, 0, rightClip);
      return next;
    }

    case 'REORDER_CLIPS': {
      assertTrackExistsAndUnlocked(next, op.trackId);
      const trackClips = next.clips.filter((c) => c.trackId === op.trackId);
      const byId = new Map(trackClips.map((c) => [c.id, c]));
      let cursor = 0;
      const seen = new Set<string>();
      for (const id of op.orderedClipIds) {
        if (seen.has(id)) throw new TimelineValidationError(`Duplicate clip in reorder: ${id}`);
        const clip = byId.get(id);
        if (!clip) {
          throw new TimelineValidationError(`Clip ${id} does not belong to track ${op.trackId}`);
        }
        clip.timelineStartTicks = cursor;
        cursor += clip.durationTicks;
        seen.add(id);
      }
      for (const clip of trackClips) {
        if (!seen.has(clip.id)) {
          clip.timelineStartTicks = cursor;
          cursor += clip.durationTicks;
        }
      }
      return next;
    }

    case 'REMOVE_CLIP': {
      const idx = next.clips.findIndex((c) => c.id === op.clipId);
      if (idx === -1) throw new TimelineValidationError(`Clip not found: ${op.clipId}`);
      const removed = next.clips[idx];
      assertTrackExistsAndUnlocked(next, removed.trackId);
      next.clips.splice(idx, 1);
      if (op.ripple) {
        for (const c of next.clips) {
          if (c.trackId === removed.trackId && c.timelineStartTicks > removed.timelineStartTicks) {
            c.timelineStartTicks = Math.max(0, c.timelineStartTicks - removed.durationTicks);
          }
        }
      }
      return next;
    }

    case 'UPDATE_CLIP_AUDIO': {
      const clip = next.clips.find((c) => c.id === op.clipId);
      if (!clip) throw new TimelineValidationError(`Clip not found: ${op.clipId}`);
      assertTrackExistsAndUnlocked(next, clip.trackId);
      clip.audio = { ...clip.audio, ...op.audio };
      return next;
    }

    case 'UPDATE_CLIP_TRANSFORM': {
      const clip = next.clips.find((c) => c.id === op.clipId);
      if (!clip) throw new TimelineValidationError(`Clip not found: ${op.clipId}`);
      assertTrackExistsAndUnlocked(next, clip.trackId);
      clip.transform = { ...clip.transform, ...op.transform };
      return next;
    }

    case 'UPSERT_POSITION_KEYFRAME':
    case 'UPSERT_OPACITY_KEYFRAME':
    case 'UPSERT_SCALE_KEYFRAME':
    case 'UPSERT_ROTATION_KEYFRAME':
    case 'UPSERT_VOLUME_KEYFRAME':
    case 'REMOVE_VOLUME_KEYFRAME':
    case 'REMOVE_VISUAL_KEYFRAME':
    case 'REMOVE_POSITION_KEYFRAME': {
      const clip = next.clips.find((candidate) => candidate.id === op.clipId);
      if (!clip) throw new TimelineValidationError(`Clip not found: ${op.clipId}`);
      assertTrackExistsAndUnlocked(next, clip.trackId);
      const isVolume = op.type === 'UPSERT_VOLUME_KEYFRAME' || op.type === 'REMOVE_VOLUME_KEYFRAME';
      if (isVolume ? !['audio', 'video'].includes(clip.kind) : !['video', 'image', 'procedural'].includes(clip.kind)) {
        throw new TimelineValidationError('Keyframe property is incompatible with this clip');
      }
      if (op.type === 'REMOVE_POSITION_KEYFRAME' || op.type === 'REMOVE_VISUAL_KEYFRAME' || op.type === 'REMOVE_VOLUME_KEYFRAME') {
        const supported = op.type === 'REMOVE_VOLUME_KEYFRAME' ? ['volume'] : op.type === 'REMOVE_VISUAL_KEYFRAME' ? ['x', 'y', 'opacity', 'rotation', 'scale'] : ['x', 'y'];
        clip.keyframes = clip.keyframes.filter((frame) => frame.id !== op.keyframeId || !supported.includes(frame.property));
      } else {
        if (op.keyframe.offsetTicks > clip.durationTicks) throw new TimelineValidationError('Keyframe falls outside the clip');
        const remaining = clip.keyframes.filter((frame) => frame.id !== op.keyframe.id &&
          (frame.property !== op.keyframe.property || frame.offsetTicks !== op.keyframe.offsetTicks));
        if (remaining.length >= 64) throw new TimelineValidationError('Clip keyframe limit reached');
        clip.keyframes = [...remaining, op.keyframe].sort((a, b) => a.offsetTicks - b.offsetTicks);
      }
      return next;
    }

    case 'APPLY_STEPPED_SPEED_RAMP': {
      const index = next.clips.findIndex((candidate) => candidate.id === op.clipId);
      const clip = next.clips[index];
      if (!clip || !['video', 'audio'].includes(clip.kind)) throw new TimelineValidationError('Speed ramp requires an audio or video clip');
      assertTrackExistsAndUnlocked(next, clip.trackId);
      if (clip.reversed || clip.keyframes.length || clip.groupId) {
        throw new TimelineValidationError('Speed ramp requires an ungrouped forward clip without keyframes');
      }
      const sourceTicks = Math.round(clip.durationTicks * clip.speed);
      let cursor = clip.timelineStartTicks;
      const segments = Array.from({ length: op.steps }, (_, i) => {
        const start = Math.round(sourceTicks * i / op.steps);
        const end = Math.round(sourceTicks * (i + 1) / op.steps);
        const speed = op.startSpeed + (op.endSpeed - op.startSpeed) * i / (op.steps - 1);
        const durationTicks = Math.round((end - start) / speed);
        if (durationTicks < Math.ceil(TICKS_PER_SECOND / next.fps)) throw new TimelineValidationError('Ramp segments are shorter than one frame');
        const id = i === 0 ? clip.id : `${op.segmentIdPrefix}-${i}`;
        if (i > 0 && next.clips.some((other) => other.id === id)) throw new TimelineValidationError('Speed ramp segment ID already exists');
        const segment: TimelineClip = {
          ...structuredClone(clip), id, speed, durationTicks,
          timelineStartTicks: cursor, sourceStartTicks: clip.sourceStartTicks + start,
          transitionIn: i === 0 ? clip.transitionIn : { type: 'none', durationTicks: 0 },
          transitionOut: i === op.steps - 1 ? clip.transitionOut : { type: 'none', durationTicks: 0 },
          audio: { ...clip.audio, fadeInTicks: i === 0 ? clip.audio.fadeInTicks : 0,
            fadeOutTicks: i === op.steps - 1 ? clip.audio.fadeOutTicks : 0 },
        };
        cursor += durationTicks;
        assertClipBounds(segment);
        return segment;
      });
      if (cursor > clip.timelineStartTicks + clip.durationTicks && next.clips.some((other) =>
        other.id !== clip.id && other.trackId === clip.trackId &&
        other.timelineStartTicks < cursor && other.timelineStartTicks + other.durationTicks > clip.timelineStartTicks + clip.durationTicks)) {
        throw new TimelineValidationError('The longer speed ramp would overlap another clip on this track');
      }
      next.clips.splice(index, 1, ...segments);
      return next;
    }

    case 'SWITCH_CAMERA_ANGLE': {
      const clip = next.clips.find((item) => item.id === op.clipId);
      const angle = next.clips.find((item) => item.id === op.angleClipId);
      if (!clip || clip.kind !== 'video' || !angle || angle.kind !== 'video' || !angle.mediaAssetId ||
          angle.trackId === clip.trackId || angle.reversed || clip.reversed) {
        throw new TimelineValidationError('Choose a forward video angle on a separate track');
      }
      assertTrackExistsAndUnlocked(next, clip.trackId);
      const end = clip.timelineStartTicks + clip.durationTicks;
      if (op.switchTick < clip.timelineStartTicks || op.switchTick >= end ||
          angle.timelineStartTicks > op.switchTick || angle.timelineStartTicks + angle.durationTicks < end) {
        throw new TimelineValidationError('The alternate angle does not cover the remaining clip interval');
      }
      let result = next;
      if (op.switchTick > clip.timelineStartTicks) {
        result = applyOperation(next, { type: 'SPLIT_CLIP', clipId: clip.id, splitTick: op.switchTick, newClipId: op.newClipId });
      }
      const target = result.clips.find((item) => item.id === (op.switchTick === clip.timelineStartTicks ? clip.id : op.newClipId))!;
      target.mediaAssetId = angle.mediaAssetId;
      target.label = angle.label;
      target.speed = angle.speed;
      target.sourceStartTicks = angle.sourceStartTicks + Math.round((op.switchTick - angle.timelineStartTicks) * angle.speed);
      target.sourceDurationTicks = angle.sourceDurationTicks;
      assertClipBounds(target);
      return result;
    }

    case 'UPDATE_CLIP_SPEED': {
      const clip = next.clips.find((c) => c.id === op.clipId);
      if (!clip) throw new TimelineValidationError(`Clip not found: ${op.clipId}`);
      assertTrackExistsAndUnlocked(next, clip.trackId);
      const oldDuration = clip.durationTicks;
      const ratio = clip.speed / op.speed;
      clip.speed = op.speed;
      clip.durationTicks = Math.max(Math.round(TICKS_PER_SECOND * 0.1), Math.round(oldDuration * ratio));
      clip.keyframes = clip.keyframes.map((frame) => ({ ...frame, offsetTicks: Math.round(frame.offsetTicks * clip.durationTicks / oldDuration) }));
      assertClipBounds(clip);
      return next;
    }

    case 'UPDATE_CLIP_COLOR': {
      const clip = next.clips.find((c) => c.id === op.clipId);
      if (!clip) throw new TimelineValidationError(`Clip not found: ${op.clipId}`);
      assertTrackExistsAndUnlocked(next, clip.trackId);
      clip.colorGrade = { ...clip.colorGrade, ...op.colorGrade };
      return next;
    }

    case 'ATTACH_MOTION_PATH': {
      const clip = next.clips.find((item) => item.id === op.clipId);
      const source = next.clips.find((item) => item.id === op.sourceClipId);
      if (!clip || !['video', 'image', 'procedural'].includes(clip.kind) || !source || source.kind !== 'video' ||
          source.reversed || source.trackId === clip.trackId) {
        throw new TimelineValidationError('Select a visual overlay on a separate track and a forward video source');
      }
      assertTrackExistsAndUnlocked(next, clip.trackId);
      if (source.transform.rotation || source.keyframes.some((frame) => ['x', 'y', 'scale', 'rotation'].includes(frame.property))) {
        throw new TimelineValidationError('Motion attachment requires a source with fixed position, scale, and no rotation');
      }
      if (clip.keyframes.some((frame) => frame.property === 'x' || frame.property === 'y')) {
        throw new TimelineValidationError('Remove existing overlay position keyframes before attaching motion');
      }

      const fit = Math.min(next.width / op.sourceWidth, next.height / op.sourceHeight) * source.transform.scale;
      const first = op.points[0];
      const sampled = op.points.length <= 30 ? op.points :
        Array.from({ length: 30 }, (_, index) => op.points[Math.round(index * (op.points.length - 1) / 29)]);
      let priorOffset = -1;
      const offsets = sampled.map((point, index) => {
        const localTicks = Math.round((msToTicks(point.timestampMs) - source.sourceStartTicks) / source.speed);
        const offsetTicks = source.timelineStartTicks + localTicks - clip.timelineStartTicks;
        if (localTicks < 0 || localTicks > source.durationTicks || offsetTicks <= priorOffset || offsetTicks > clip.durationTicks) {
          throw new TimelineValidationError('The overlay must cover the ordered tracked interval');
        }
        priorOffset = offsetTicks;
        const x = clip.transform.x + (point.x - first.x) * op.sourceWidth * fit;
        const y = clip.transform.y + (point.y - first.y) * op.sourceHeight * fit;
        if (Math.abs(x) > 4000 || Math.abs(y) > 4000) throw new TimelineValidationError('Motion moves the overlay outside supported bounds');
        return [
          { id: `tracked-x-${index}`, property: 'x' as const, offsetTicks, value: x, easing: 'linear' as const },
          { id: `tracked-y-${index}`, property: 'y' as const, offsetTicks, value: y, easing: 'linear' as const },
        ];
      }).flat();
      if (clip.keyframes.length + offsets.length > 64) throw new TimelineValidationError('Clip keyframe limit reached');
      const ids = new Set(clip.keyframes.map((frame) => frame.id));
      for (const frame of offsets) {
        while (ids.has(frame.id)) frame.id += '-';
        ids.add(frame.id);
      }
      clip.keyframes = [...clip.keyframes, ...offsets].sort((a, b) => a.offsetTicks - b.offsetTicks);
      return next;
    }

    case 'SET_ELLIPSE_MASK': {
      const clip = next.clips.find((candidate) => candidate.id === op.clipId);
      if (!clip || !['video', 'image', 'procedural'].includes(clip.kind)) throw new TimelineValidationError('Choose a visual clip');
      assertTrackExistsAndUnlocked(next, clip.trackId);
      if (op.settings) clip.ellipseMask = op.settings;
      else delete clip.ellipseMask;
      return next;
    }

    case 'SET_CHROMA_KEY': {
      const clip = next.clips.find((candidate) => candidate.id === op.clipId);
      if (!clip || !['video', 'image', 'procedural'].includes(clip.kind)) throw new TimelineValidationError('Chroma key requires a visual clip');
      assertTrackExistsAndUnlocked(next, clip.trackId);
      if (op.settings) clip.chromaKey = op.settings;
      else delete clip.chromaKey;
      return next;
    }

    case 'ADD_TRANSITION': {
      const clip = next.clips.find((c) => c.id === op.clipId);
      if (!clip) throw new TimelineValidationError(`Clip not found: ${op.clipId}`);
      assertTrackExistsAndUnlocked(next, clip.trackId);
      const safeDuration = Math.min(op.transition.durationTicks, Math.floor(clip.durationTicks / 2));
      const transition = { ...op.transition, durationTicks: safeDuration };
      if (op.edge === 'in') clip.transitionIn = transition;
      else clip.transitionOut = transition;
      return next;
    }

    case 'UPDATE_CAPTION_STYLE': {
      next.captionStyle = { ...next.captionStyle, ...op.captionStyle };
      for (const clip of next.clips) {
        if (clip.kind === 'caption' && clip.textOverlay) {
          if (op.captionStyle.color) clip.textOverlay.color = op.captionStyle.color;
          if (op.captionStyle.highlightColor) clip.textOverlay.highlightColor = op.captionStyle.highlightColor;
          if (op.captionStyle.fontSize) clip.textOverlay.fontSize = op.captionStyle.fontSize;
          if (op.captionStyle.fontFamily) clip.textOverlay.fontFamily = op.captionStyle.fontFamily;
          if (op.captionStyle.backgroundColor) clip.textOverlay.backgroundColor = op.captionStyle.backgroundColor;
          if (op.captionStyle.position) clip.textOverlay.position = op.captionStyle.position;
        }
      }
      return next;
    }

    case 'UPDATE_CLIP_TEXT': {
      const clip = next.clips.find((c) => c.id === op.clipId);
      if (!clip) throw new TimelineValidationError(`Clip not found: ${op.clipId}`);
      assertTrackExistsAndUnlocked(next, clip.trackId);
      if (!clip.textOverlay) {
        throw new TimelineValidationError(`Clip ${op.clipId} has no text overlay`);
      }
      const textChanged = op.textOverlay.text !== undefined && op.textOverlay.text !== clip.textOverlay.text;
      clip.textOverlay = { ...clip.textOverlay, ...op.textOverlay };
      if (textChanged && !op.textOverlay.wordTimings) delete clip.textOverlay.wordTimings;
      return next;
    }

    case 'ADD_MARKER': {
      next.markers.push(op.marker);
      next.markers.sort((a, b) => a.tick - b.tick);
      return next;
    }

    case 'SET_SEQUENCE_SETTINGS': {
      if (op.aspectRatio) {
        next.aspectRatio = op.aspectRatio;
        const dims = ASPECT_RATIOS[op.aspectRatio];
        next.width = op.width ?? dims.width;
        next.height = op.height ?? dims.height;
      } else {
        if (op.width) next.width = op.width;
        if (op.height) next.height = op.height;
      }
      if (op.fps) next.fps = op.fps;
      if (op.duckMusic !== undefined) next.duckMusic = op.duckMusic;
      return next;
    }
  }
}

export function applyOperations(doc: TimelineDocument, ops: TimelineOperation[]): TimelineDocument {
  if (!ops.length) return doc;
  let current = cloneTimeline(doc);
  for (const op of ops) {
    current = applyOperationToCopy(current, TimelineOperationSchema.parse(op));
  }
  return current;
}

export function mapSourceInterval(
  clip: Pick<TimelineClip, 'sourceStartTicks' | 'timelineStartTicks' | 'durationTicks' | 'speed' | 'reversed'>,
  startTicks: number,
  endTicks: number
): { startTicks: number; endTicks: number } | null {
  if (!Number.isFinite(startTicks) || !Number.isFinite(endTicks)) return null;
  const sourceEnd = clip.sourceStartTicks + Math.round(clip.durationTicks * clip.speed);
  const start = Math.max(startTicks, clip.sourceStartTicks);
  const end = Math.min(endTicks, sourceEnd);
  if (end <= start) return null;
  const offsetStart = clip.reversed ? sourceEnd - end : start - clip.sourceStartTicks;
  const offsetEnd = clip.reversed ? sourceEnd - start : end - clip.sourceStartTicks;
  const first = clip.timelineStartTicks + Math.round(offsetStart / clip.speed);
  const last = clip.timelineStartTicks + Math.min(clip.durationTicks, Math.round(offsetEnd / clip.speed));
  return last > first ? { startTicks: first, endTicks: last } : null;
}

export function getTimedCaption(clip: TimelineClip, mode: TimelineDocument['captionStyle']['mode']) {
  const overlay = clip.textOverlay;
  if (clip.kind !== 'caption' || !overlay?.wordTimings?.length || ['fade', 'pop'].includes(overlay.animation)) return null;
  const cumulative = overlay.animation === 'karaoke' || mode === 'karaoke';
  if (!cumulative && mode !== 'word_highlight') return null;
  let cursor = 0;
  const spans = overlay.wordTimings.flatMap((word) => {
    if (word.from < cursor || word.to <= word.from || word.to > overlay.text.length) return [];
    const mapped = mapSourceInterval(clip, word.startTicks, word.endTicks);
    if (!mapped) return [];
    cursor = word.to;
    return [{ from: word.from, to: word.to, ...mapped }];
  });
  return spans.length ? { text: overlay.text, cumulative, spans } : null;
}

export function getCaptionTextRuns(caption: NonNullable<ReturnType<typeof getTimedCaption>>, tick: number) {
  const runs: { text: string; highlighted: boolean }[] = [];
  let cursor = 0;
  for (const span of caption.spans) {
    if (span.from > cursor) runs.push({ text: caption.text.slice(cursor, span.from), highlighted: false });
    runs.push({ text: caption.text.slice(span.from, span.to),
      highlighted: span.startTicks <= tick && (caption.cumulative || tick < span.endTicks) });
    cursor = span.to;
  }
  if (cursor < caption.text.length) runs.push({ text: caption.text.slice(cursor), highlighted: false });
  return runs;
}

/**
 * Removes silent intervals [startMs, endMs] from clips on the target track,
 * compacting remaining segments seamlessly (ripple cut).
 */
export function removeTimeRangesFromTrack(
  doc: TimelineDocument,
  trackId: string,
  silentRangesMs: Array<{ startMs: number; endMs: number; clipId?: string }>,
  paddingMs = 120
): { timeline: TimelineDocument; removedCount: number; savedMs: number } {
  const next = cloneTimeline(doc);
  assertTrackExistsAndUnlocked(next, trackId);

  const validSilences = silentRangesMs
    .map((r) => ({
      clipId: r.clipId,
      startTicks: msToTicks(r.startMs + paddingMs),
      endTicks: msToTicks(r.endMs - paddingMs),
    }))
    .filter((r) => r.endTicks - r.startTicks >= msToTicks(250))
    .sort((a, b) => a.startTicks - b.startTicks);

  if (validSilences.length === 0) {
    return { timeline: next, removedCount: 0, savedMs: 0 };
  }

  const trackClips = next.clips
    .filter((c) => c.trackId === trackId)
    .sort((a, b) => a.timelineStartTicks - b.timelineStartTicks);
  const otherClips = next.clips.filter((c) => c.trackId !== trackId);

  const rebuilt: TimelineClip[] = [];
  let cursor = 0;
  let removedTicks = 0;
  let cutCounter = 0;

  for (const clip of trackClips) {
    const clipStart = clip.timelineStartTicks;
    const clipEnd = clipStart + clip.durationTicks;
    let segStart = clipStart;

    for (const silence of validSilences) {
      if ((silence.clipId && silence.clipId !== clip.id) || silence.endTicks <= segStart || silence.startTicks >= clipEnd) continue;
      const cutStart = Math.max(segStart, silence.startTicks);
      const cutEnd = Math.min(clipEnd, silence.endTicks);
      if (cutStart > segStart + msToTicks(80)) {
        const dur = cutStart - segStart;
        const sourceOffset = Math.round((clip.reversed ? clipEnd - cutStart : segStart - clipStart) * clip.speed);
        rebuilt.push({
          ...structuredClone(clip),
          id: segStart === clipStart ? clip.id : `${clip.id}-seg-${++cutCounter}`,
          timelineStartTicks: cursor,
          durationTicks: dur,
          sourceStartTicks: clip.sourceStartTicks + sourceOffset,
        });
        cursor += dur;
      }
      removedTicks += Math.max(0, cutEnd - cutStart);
      segStart = Math.max(segStart, cutEnd);
    }

    if (segStart < clipEnd - msToTicks(80)) {
      const dur = clipEnd - segStart;
      const sourceOffset = Math.round((clip.reversed ? 0 : segStart - clipStart) * clip.speed);
      rebuilt.push({
        ...structuredClone(clip),
        id: segStart === clipStart ? clip.id : `${clip.id}-seg-${++cutCounter}`,
        timelineStartTicks: cursor,
        durationTicks: dur,
        sourceStartTicks: clip.sourceStartTicks + sourceOffset,
      });
      cursor += dur;
    }
  }

  next.clips = [...otherClips, ...rebuilt];
  return {
    timeline: next,
    removedCount: validSilences.length,
    savedMs: ticksToMs(removedTicks),
  };
}

function formatSrtTimestamp(ms: number): string {
  const safe = Math.max(0, Math.round(ms));
  const h = Math.floor(safe / 3600000);
  const m = Math.floor((safe % 3600000) / 60000);
  const s = Math.floor((safe % 60000) / 1000);
  const rem = safe % 1000;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(rem).padStart(3, '0')}`;
}

function formatVttTimestamp(ms: number): string {
  return formatSrtTimestamp(ms).replace(',', '.');
}

export function parseCaptionCues(source: string): { startMs: number; endMs: number; text: string }[] {
  if (source.length > 128_000) throw new TimelineValidationError('Caption file is too large');
  const normalized = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
  const blocks = normalized.split(/\n[ \t]*\n/);
  const webVtt = /^WEBVTT(?:[ \t]|\n|$)/.test(blocks[0]);
  if (webVtt) blocks.shift();

  function timestamp(value: string) {
    const match = /^(?:(\d{2,3}):)?([0-5]\d):([0-5]\d)[.,](\d{3})$/.exec(value);
    if (!match) throw new TimelineValidationError('Invalid caption timestamp');
    return Number(match[1] ?? 0) * 3_600_000 + Number(match[2]) * 60_000 + Number(match[3]) * 1000 + Number(match[4]);
  }

  const cues = [];
  for (const block of blocks) {
    if (!block || (webVtt && /^(?:NOTE(?:\s|$)|STYLE(?:\n|$)|REGION(?:\n|$))/.test(block))) continue;
    const lines = block.split('\n');
    const timing = lines.shift()!;
    const row = timing.includes('-->') ? timing : lines.shift() ?? '';
    const match = /^(\S+)[ \t]+-->[ \t]+(\S+)(?:[ \t].*)?$/.exec(row.trim());
    if (!match) throw new TimelineValidationError('Expected SRT or WebVTT caption timing');
    const startMs = timestamp(match[1]);
    const endMs = timestamp(match[2]);
    const text = lines.join('\n').trim();
    if (endMs <= startMs || endMs > 86_400_000 || !text || text.length > 500) {
      throw new TimelineValidationError('Invalid caption duration or text');
    }
    cues.push({ startMs, endMs, text });
    if (cues.length > 100) throw new TimelineValidationError('Import up to 100 captions at once');
  }
  if (!cues.length) throw new TimelineValidationError('Caption file contains no cues');
  return cues;
}

export function exportCaptionsToSRT(doc: TimelineDocument): string {
  const captionClips = doc.clips
    .filter((c) => c.kind === 'caption' && c.textOverlay?.text)
    .sort((a, b) => a.timelineStartTicks - b.timelineStartTicks);

  return captionClips
    .map((clip, idx) => {
      const startMs = ticksToMs(clip.timelineStartTicks);
      const endMs = ticksToMs(clip.timelineStartTicks + clip.durationTicks);
      return `${idx + 1}\n${formatSrtTimestamp(startMs)} --> ${formatSrtTimestamp(endMs)}\n${clip.textOverlay!.text}`;
    })
    .join('\n\n')
    .concat(captionClips.length ? '\n' : '');
}

export function exportCaptionsToVTT(doc: TimelineDocument): string {
  const captionClips = doc.clips
    .filter((c) => c.kind === 'caption' && c.textOverlay?.text)
    .sort((a, b) => a.timelineStartTicks - b.timelineStartTicks);

  const body = captionClips
    .map((clip) => {
      const startMs = ticksToMs(clip.timelineStartTicks);
      const endMs = ticksToMs(clip.timelineStartTicks + clip.durationTicks);
      return `${formatVttTimestamp(startMs)} --> ${formatVttTimestamp(endMs)}\n${clip.textOverlay!.text}`;
    })
    .join('\n\n');

  return `WEBVTT\n\n${body}${body ? '\n' : ''}`;
}

/** Only retry clip-local edits whose entire clip and track still match the edit baseline. */
export function canRebaseClipEdits(base: TimelineDocument, latest: TimelineDocument, operations: TimelineOperation[]) {
  if (base.id !== latest.id || base.width !== latest.width || base.height !== latest.height || base.fps !== latest.fps ||
      !operations.length) return false;
  return operations.every((op) => {
    switch (op.type) {
      case 'UPDATE_CLIP_AUDIO':
      case 'UPDATE_CLIP_TRANSFORM':
      case 'UPDATE_CLIP_COLOR':
      case 'SET_CHROMA_KEY':
      case 'SET_ELLIPSE_MASK':
      case 'UPSERT_POSITION_KEYFRAME':
      case 'UPSERT_OPACITY_KEYFRAME':
      case 'UPSERT_SCALE_KEYFRAME':
      case 'UPSERT_ROTATION_KEYFRAME':
      case 'UPSERT_VOLUME_KEYFRAME':
      case 'REMOVE_POSITION_KEYFRAME':
      case 'REMOVE_VISUAL_KEYFRAME':
      case 'REMOVE_VOLUME_KEYFRAME': {
        const before = base.clips.find((clip) => clip.id === op.clipId);
        const after = latest.clips.find((clip) => clip.id === op.clipId);
        if (!before || !after || JSON.stringify(before) !== JSON.stringify(after)) return false;
        const priorTrack = base.tracks.find((track) => track.id === before.trackId);
        const currentTrack = latest.tracks.find((track) => track.id === after.trackId);
        return Boolean(priorTrack && currentTrack && !currentTrack.locked &&
          JSON.stringify(priorTrack) === JSON.stringify(currentTrack));
      }
      default:
        return false;
    }
  });
}
