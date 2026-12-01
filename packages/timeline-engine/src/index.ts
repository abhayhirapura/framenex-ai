import {
  ASPECT_RATIOS,
  AspectRatioKey,
  TICKS_PER_SECOND,
  TimelineClip,
  TimelineDocument,
  TimelineDocumentSchema,
  TimelineOperation,
  TimelineOperationSchema,
  TimelineTrack,
  msToTicks,
  ticksToMs,
} from '@framenex/shared';

export class TimelineValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TimelineValidationError';
  }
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
  const next = cloneTimeline(doc);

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

    case 'UPDATE_CLIP_SPEED': {
      const clip = next.clips.find((c) => c.id === op.clipId);
      if (!clip) throw new TimelineValidationError(`Clip not found: ${op.clipId}`);
      assertTrackExistsAndUnlocked(next, clip.trackId);
      const oldDuration = clip.durationTicks;
      const ratio = clip.speed / op.speed;
      clip.speed = op.speed;
      clip.durationTicks = Math.max(Math.round(TICKS_PER_SECOND * 0.1), Math.round(oldDuration * ratio));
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
      clip.textOverlay = { ...clip.textOverlay, ...op.textOverlay };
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
      return next;
    }
  }
}

export function applyOperations(doc: TimelineDocument, ops: TimelineOperation[]): TimelineDocument {
  let current = doc;
  for (const op of ops) {
    current = applyOperation(current, op);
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
