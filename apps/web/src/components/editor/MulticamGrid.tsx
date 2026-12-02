'use client';

import { useEffect, useRef, useState } from 'react';
import { ticksToSeconds, type TimelineClip, type TimelineDocument, type TimelineOperation } from '@framenex/shared';
import { useMediaUrls } from '@/lib/useMediaUrls';

function AngleFrame({ source, seconds, name }: { source?: string; seconds: number; name: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  function seek() {
    const media = ref.current;
    if (media && media.readyState > 0 && Math.abs(media.currentTime - seconds) > 0.03) {
      media.currentTime = Math.min(seconds, Number.isFinite(media.duration) ? media.duration : seconds);
    }
  }
  useEffect(seek, [seconds, source]);
  return <video ref={ref} src={source} muted playsInline preload="metadata" onLoadedMetadata={seek}
    aria-label={name} className="aspect-video w-full rounded bg-black object-contain" />;
}

export function MulticamGrid({ timeline, clip, tick, onCut }: {
  timeline: TimelineDocument; clip: TimelineClip; tick: number;
  onCut: (operation: TimelineOperation) => void;
}) {
  const [open, setOpen] = useState(false);
  const end = clip.timelineStartTicks + clip.durationTicks;
  const aligned = timeline.clips.filter((angle) => angle.trackId !== clip.trackId && angle.kind === 'video' &&
    angle.mediaAssetId && !angle.reversed && angle.timelineStartTicks <= tick && angle.timelineStartTicks + angle.durationTicks >= end);
  const angles = aligned.slice(0, 4);
  const paths = open ? [...new Set(angles.map(({ mediaAssetId }) => `/api/media/${mediaAssetId}/stream`))] : [];
  const urls = useMediaUrls(paths);
  const inRange = !clip.reversed && tick >= clip.timelineStartTicks && tick < end;

  return <details className="border-b border-[var(--border-subtle)] px-3 py-2 text-xs" onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer font-medium">Multicam angles</summary>
    {open && (!inRange || !angles.length ? <p className="py-2">Place the playhead on the selected clip and align another camera track through its end.</p> :
      <div className="grid grid-cols-2 gap-2 pt-2 sm:grid-cols-4">
        {angles.map((angle) => {
          const source = urls[`/api/media/${angle.mediaAssetId}/stream`];
          return <div key={angle.id} className="min-w-0 space-y-1 rounded border border-[var(--border-subtle)] p-1">
            <AngleFrame name={angle.label} source={source} seconds={ticksToSeconds(angle.sourceStartTicks + (tick - angle.timelineStartTicks) * angle.speed)} />
            <button type="button" disabled={!source || timeline.tracks.find((track) => track.id === clip.trackId)?.locked}
              className="block w-full truncate rounded bg-[var(--bg-elevated)] px-1 py-1 text-left disabled:opacity-50" title={angle.label}
              onClick={() => onCut({ type: 'SWITCH_CAMERA_ANGLE', clipId: clip.id, angleClipId: angle.id,
                switchTick: tick, newClipId: crypto.randomUUID() })}>Cut to {angle.label}</button>
          </div>;
        })}
      </div>)}
    {open && aligned.length > angles.length && <p className="pt-1">Showing the first four aligned angles.</p>}
  </details>;
}
