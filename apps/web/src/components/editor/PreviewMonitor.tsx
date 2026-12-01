'use client';

import React, { useEffect, useMemo, useRef } from 'react';
import { COLOR_PRESETS, TimelineClip, TimelineDocument, ticksToSeconds } from '@framenex/shared';
import { useMediaUrls } from '@/lib/useMediaUrls';

const streamPath = (id: string) => `/api/media/${id}/stream`;

interface PreviewMonitorProps {
  timeline: TimelineDocument;
  playheadTicks: number;
  isPlaying: boolean;
  playbackRate: number;
}

export function PreviewMonitor({
  timeline,
  playheadTicks,
  isPlaying,
  playbackRate,
}: PreviewMonitorProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const audioRefs = useRef<Map<string, HTMLAudioElement>>(new Map());

  const visibleTracks = useMemo(
    () => new Set(timeline.tracks.filter((t) => t.visible).map((t) => t.id)),
    [timeline.tracks]
  );

  const activeVisualClip = useMemo(() => {
    const candidates = timeline.clips.filter(
      (c) =>
        visibleTracks.has(c.trackId) &&
        (c.kind === 'video' || c.kind === 'image' || c.kind === 'procedural') &&
        playheadTicks >= c.timelineStartTicks &&
        playheadTicks < c.timelineStartTicks + c.durationTicks
    );
    return candidates[0] || null;
  }, [timeline.clips, visibleTracks, playheadTicks]);

  const activeAudioClips = useMemo(() => {
    return timeline.clips.filter((c) => {
      const tr = timeline.tracks.find((t) => t.id === c.trackId);
      if (!tr || tr.muted || c.audio.muted) return false;
      return (
        c.kind === 'audio' &&
        c.mediaAssetId &&
        playheadTicks >= c.timelineStartTicks &&
        playheadTicks < c.timelineStartTicks + c.durationTicks
      );
    });
  }, [timeline.clips, timeline.tracks, playheadTicks]);

  const audioClips = useMemo(
    () => timeline.clips.filter(
      (clip): clip is TimelineClip & { mediaAssetId: string } => clip.kind === 'audio' && Boolean(clip.mediaAssetId)
    ),
    [timeline.clips]
  );
  const mediaPaths = Array.from(new Set([
    ...(activeVisualClip?.mediaAssetId ? [streamPath(activeVisualClip.mediaAssetId)] : []),
    ...activeAudioClips.map((clip) => streamPath(clip.mediaAssetId!)),
  ]));
  const mediaUrls = useMediaUrls(mediaPaths);
  const visualUrl = activeVisualClip?.mediaAssetId ? mediaUrls[streamPath(activeVisualClip.mediaAssetId)] : undefined;
  const activeAudioUrls = activeAudioClips.map((clip) => mediaUrls[streamPath(clip.mediaAssetId!)]).join('|');

  const activeOverlays = useMemo(() => {
    return timeline.clips.filter(
      (c) =>
        visibleTracks.has(c.trackId) &&
        (c.kind === 'caption' || c.kind === 'text') &&
        c.textOverlay?.text &&
        playheadTicks >= c.timelineStartTicks &&
        playheadTicks < c.timelineStartTicks + c.durationTicks
    );
  }, [timeline.clips, visibleTracks, playheadTicks]);

  // Sync primary video element with playhead
  useEffect(() => {
    const vid = videoRef.current;
    if (!vid || !activeVisualClip || activeVisualClip.kind !== 'video' || !activeVisualClip.mediaAssetId) {
      if (vid && !vid.paused) vid.pause();
      return;
    }

    const offsetSec =
      ticksToSeconds(activeVisualClip.sourceStartTicks) +
      ticksToSeconds(playheadTicks - activeVisualClip.timelineStartTicks) * (activeVisualClip.speed || 1);

    if (Math.abs(vid.currentTime - offsetSec) > 0.25) {
      vid.currentTime = Math.max(0, offsetSec);
    }

    const primaryTrack = timeline.tracks.find((t) => t.id === activeVisualClip.trackId);
    vid.muted = Boolean(primaryTrack?.muted || activeVisualClip.audio.muted);
    vid.volume = Math.min(1, Math.max(0, (activeVisualClip.audio.volume ?? 1) * (primaryTrack?.volume ?? 1)));
    vid.playbackRate = Math.min(4, Math.max(0.25, (activeVisualClip.speed || 1) * playbackRate));

    if (isPlaying && vid.paused) {
      vid.play().catch(() => undefined);
    } else if (!isPlaying && !vid.paused) {
      vid.pause();
    }
  }, [activeVisualClip, playheadTicks, isPlaying, playbackRate, timeline.tracks, visualUrl]);

  // Sync secondary audio tracks (voiceover, music)
  useEffect(() => {
    const activeIds = new Set(activeAudioClips.map((c) => c.id));
    for (const [id, el] of audioRefs.current.entries()) {
      if (!activeIds.has(id) || !isPlaying) {
        if (!el.paused) el.pause();
      }
    }
    for (const clip of activeAudioClips) {
      const el = audioRefs.current.get(clip.id);
      if (!el) continue;
      const tr = timeline.tracks.find((t) => t.id === clip.trackId);
      el.volume = Math.min(1, Math.max(0, (clip.audio.volume ?? 1) * (tr?.volume ?? 1)));
      const targetSec =
        ticksToSeconds(clip.sourceStartTicks) +
        ticksToSeconds(playheadTicks - clip.timelineStartTicks) * (clip.speed || 1);
      if (Math.abs(el.currentTime - targetSec) > 0.3) {
        el.currentTime = Math.max(0, targetSec);
      }
      if (isPlaying && el.paused) {
        el.play().catch(() => undefined);
      }
    }
  }, [activeAudioClips, isPlaying, playheadTicks, timeline.tracks, activeAudioUrls]);

  const filterCss = useMemo(() => {
    if (!activeVisualClip) return 'none';
    const preset = COLOR_PRESETS[activeVisualClip.colorGrade.preset] ?? COLOR_PRESETS.none;
    const b = 1 + preset.brightness + activeVisualClip.colorGrade.brightness;
    const c = preset.contrast * activeVisualClip.colorGrade.contrast;
    const s = preset.saturation * activeVisualClip.colorGrade.saturation;
    return `brightness(${b.toFixed(2)}) contrast(${c.toFixed(2)}) saturate(${s.toFixed(2)})`;
  }, [activeVisualClip]);

  const isPortrait = timeline.height > timeline.width;

  return (
    <div className="relative flex flex-1 items-center justify-center bg-[#060609] p-3 overflow-hidden">
      <div
        className="relative flex items-center justify-center overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-black shadow-2xl"
        style={{
          aspectRatio: `${timeline.width} / ${timeline.height}`,
          height: isPortrait ? '100%' : 'auto',
          width: isPortrait ? 'auto' : '100%',
          maxHeight: '100%',
          maxWidth: '100%',
        }}
      >
        {activeVisualClip?.kind === 'video' && activeVisualClip.mediaAssetId ? (
          <video
            ref={videoRef}
            src={visualUrl}
            playsInline
            preload="auto"
            className="h-full w-full object-contain"
            style={{ filter: filterCss }}
          />
        ) : activeVisualClip?.kind === 'image' && activeVisualClip.mediaAssetId ? (
          <img
            src={visualUrl}
            alt={activeVisualClip.label}
            className="h-full w-full object-contain"
            style={{ filter: filterCss }}
          />
        ) : activeVisualClip?.kind === 'procedural' ? (
          <div
            className="flex h-full w-full items-center justify-center p-6 text-center transition-colors"
            style={{ backgroundColor: activeVisualClip.proceduralBgColor || '#1E1B4B', filter: filterCss }}
          >
            <span className="text-xs font-mono uppercase tracking-widest text-white/45">
              {activeVisualClip.label}
            </span>
          </div>
        ) : activeOverlays.length > 0 ? (
          <div className="h-full w-full bg-[#09090B]" />
        ) : (
          <div className="text-xs text-[var(--text-muted)] text-center px-4">
            {timeline.clips.length === 0 ? 'Add media or run Prompt-to-Video to preview' : 'Playhead outside clips'}
          </div>
        )}

        {/* Hidden Audio Track Players */}
        {audioClips.map((c) => (
            <audio
              key={c.id}
              ref={(el) => {
                if (el) audioRefs.current.set(c.id, el);
                else audioRefs.current.delete(c.id);
              }}
              src={mediaUrls[streamPath(c.mediaAssetId)]}
              preload="auto"
            />
          ))}

        {/* Text & Caption Overlays */}
        {activeOverlays.map((ov) => {
          const pos = ov.textOverlay?.position || (ov.kind === 'caption' ? 'bottom' : 'center');
          const posClass =
            pos === 'top' ? 'top-5' : pos === 'center' ? 'top-1/2 -translate-y-1/2' : 'bottom-6';
          return (
            <div
              key={ov.id}
              className={`pointer-events-none absolute left-4 right-4 flex justify-center px-2 ${posClass}`}
            >
              <span
                className="rounded-md px-3 py-1.5 text-center font-semibold shadow-lg"
                style={{
                  color: ov.textOverlay?.color || '#FFFFFF',
                  backgroundColor: ov.textOverlay?.backgroundColor || 'rgba(0,0,0,0.72)',
                  fontSize: `${Math.max(12, Math.round((ov.textOverlay?.fontSize || 44) * 0.36))}px`,
                }}
              >
                {ov.textOverlay?.text}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
