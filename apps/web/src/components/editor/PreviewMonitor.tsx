'use client';

import React, { useEffect, useId, useMemo, useRef } from 'react';
import { COLOR_PRESETS, getColorChannelGains, TimelineClip, TimelineDocument, msToTicks, ticksToSeconds } from '@framenex/shared';
import { getCaptionTextRuns, getTimedCaption, getClipPositionAt, getClipTransitionTicks, getVisualLayers } from '@framenex/timeline-engine';
import { useMediaUrls, useRecoverMediaGrant } from '@/lib/useMediaUrls';

const streamPath = (id: string) => `/api/media/${id}/stream`;

interface PreviewMonitorProps {
  timeline: TimelineDocument;
  playheadTicks: number;
  isPlaying: boolean;
  playbackRate: number;
  muted?: boolean;
}

export function PreviewMonitor({ timeline, playheadTicks, isPlaying, playbackRate, muted = false }: PreviewMonitorProps) {
  const filterPrefix = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const recoverMediaGrant = useRecoverMediaGrant();
  const mediaRefs = useRef(new Map<string, HTMLMediaElement>());
  const tracks = useMemo(() => new Map(timeline.tracks.map((track) => [track.id, track])), [timeline.tracks]);
  const visualLayers = useMemo(() => getVisualLayers(timeline), [timeline]);
  const inRange = (clip: TimelineClip) =>
    playheadTicks >= clip.timelineStartTicks && playheadTicks < clip.timelineStartTicks + clip.durationTicks;
  const activeVisual = visualLayers.filter(inRange);
  const anySolo = timeline.tracks.some((track) => track.solo);
  const activeAudio = timeline.clips.filter((clip) => {
    const track = tracks.get(clip.trackId);
    const audioOnly = clip.kind === 'audio' || (clip.kind === 'video' && track?.visible === false);
    return audioOnly && clip.mediaAssetId && inRange(clip) && track && !track.muted &&
      !clip.audio.muted && (!anySolo || track.solo);
  });
  const activeOverlays = timeline.clips.filter((clip) => inRange(clip) && tracks.get(clip.trackId)?.visible &&
    (clip.kind === 'caption' || clip.kind === 'text') && clip.textOverlay?.text);
  const playableClips = [...activeVisual.filter((clip) => clip.kind === 'video' && clip.mediaAssetId), ...activeAudio];
  const mediaUrls = useMediaUrls([...new Set([...activeVisual, ...activeAudio].flatMap((clip) =>
    clip.mediaAssetId ? [streamPath(clip.mediaAssetId)] : []))]);

  function registerMedia(id: string, element: HTMLMediaElement | null) {
    if (element) mediaRefs.current.set(id, element);
    else mediaRefs.current.delete(id);
  }

  function syncMedia(clip: TimelineClip, element: HTMLMediaElement) {
      if (!element.getAttribute('src')) return;
      const track = tracks.get(clip.trackId);
      const offsetTicks = playheadTicks - clip.timelineStartTicks;
      const seconds = ticksToSeconds(clip.sourceStartTicks + offsetTicks * clip.speed);
      if (element.readyState > 0 && Math.abs(element.currentTime - seconds) > (isPlaying ? 0.25 : 0.035)) {
        element.currentTime = Math.max(0, seconds);
      }
      element.muted = Boolean(muted || !track || track.muted || clip.audio.muted || (anySolo && !track.solo));
      const fadeIn = clip.audio.fadeInTicks ? Math.min(1, offsetTicks / clip.audio.fadeInTicks) : 1;
      const fadeOut = clip.audio.fadeOutTicks ? Math.min(1, (clip.durationTicks - offsetTicks) / clip.audio.fadeOutTicks) : 1;
      element.volume = Math.min(1, Math.max(0, getClipPositionAt(clip, 'volume', offsetTicks) * (track?.volume ?? 1) * Math.min(fadeIn, fadeOut)));
      element.playbackRate = Math.min(4, Math.max(0.25, clip.speed * playbackRate));
      if (isPlaying && element.paused) void element.play().catch(() => undefined);
      else if (!isPlaying && !element.paused) element.pause();
  }

  useEffect(() => {
    for (const clip of playableClips) {
      const element = mediaRefs.current.get(clip.id);
      if (element) syncMedia(clip, element);
    }
  });

  const isPortrait = timeline.height > timeline.width;

  return (
    <div className="relative flex flex-1 items-center justify-center bg-[#060609] p-3 overflow-hidden">
      <div className="relative flex items-center justify-center overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[#09090B] shadow-2xl"
        style={{ aspectRatio: `${timeline.width} / ${timeline.height}`, height: isPortrait ? '100%' : 'auto',
          width: isPortrait ? 'auto' : '100%', maxHeight: '100%', maxWidth: '100%' }}>
        <svg width="0" height="0" aria-hidden="true" className="absolute">
          <defs>{activeVisual.map((clip, index) => {
            const gains = getColorChannelGains(clip.colorGrade);
            return <filter key={clip.id} id={`grade-${filterPrefix}-${index}`} colorInterpolationFilters="sRGB">
              <feComponentTransfer>
                <feFuncR type="linear" slope={gains.red} />
                <feFuncG type="linear" slope={gains.green} />
                <feFuncB type="linear" slope={gains.blue} />
              </feComponentTransfer>
            </filter>;
          })}</defs>
        </svg>
        {activeVisual.some((clip) => clip.chromaKey || clip.colorGrade.vignette) && (
          <span className="absolute bottom-1 right-1 z-50 rounded bg-black/70 px-2 py-1 text-[10px] text-white">
            Green-screen key and vignette are applied on export
          </span>
        )}
        {activeVisual.length === 0 && activeOverlays.length === 0 && (
          <div className="text-xs text-[var(--text-muted)] text-center px-4">
            {timeline.clips.length ? 'Playhead outside clips' : 'Add media or run Prompt-to-Video to preview'}
          </div>
        )}
        {activeVisual.map((clip, index) => {
          const url = clip.mediaAssetId ? mediaUrls[streamPath(clip.mediaAssetId)] : undefined;
          const offset = playheadTicks - clip.timelineStartTicks;
          const transition = (edge: 'in' | 'out') => {
            const duration = getClipTransitionTicks(clip, edge);
            return duration ? Math.min(1, (edge === 'in' ? offset : clip.durationTicks - offset) / duration) : 1;
          };
          const [enter, exit] = [transition('in'), transition('out')];
          const alpha = getClipPositionAt(clip, 'opacity', offset) * (clip.transitionIn.type === 'crossfade' ? enter : 1) *
            (clip.transitionOut.type === 'crossfade' ? exit : 1);
          const blackFade = (clip.transitionIn.type === 'fade_black' ? enter : 1) * (clip.transitionOut.type === 'fade_black' ? exit : 1);
          const preset = COLOR_PRESETS[clip.colorGrade.preset] ?? COLOR_PRESETS.none;
          const brightness = Math.max(0.5, Math.min(1.5, 1 + preset.brightness + clip.colorGrade.brightness));
          const contrast = Math.max(0.2, Math.min(2.5, preset.contrast * clip.colorGrade.contrast));
          const saturation = Math.max(0, Math.min(3, preset.saturation * clip.colorGrade.saturation));
          const scale = getClipPositionAt(clip, 'scale', offset);
          const rotation = getClipPositionAt(clip, 'rotation', offset);
          const x = getClipPositionAt(clip, 'x', offset);
          const y = getClipPositionAt(clip, 'y', offset);
          const slide = (clip.transitionIn.type === 'slide_up' ? 1 - enter : 0) - (clip.transitionOut.type === 'slide_up' ? 1 - exit : 0);
          const wipeLeft = clip.transitionIn.type === 'wipe_left' ? 100 * (1 - enter) : 0;
          const wipeRight = clip.transitionOut.type === 'wipe_left' ? 100 * (1 - exit) : 0;
          const mask = clip.ellipseMask;
          const style: React.CSSProperties = {
            maskImage: mask ? `radial-gradient(ellipse ${mask.radiusX * 100}% ${mask.radiusY * 100}% at ${mask.x * 100}% ${mask.y * 100}%, black ${100 * (1 - mask.feather)}%, transparent 100%)` : undefined,
            clipPath: wipeLeft || wipeRight ? 'inset(0 ' + wipeRight + '% 0 ' + wipeLeft + '%)' : undefined,
            left: `${100 * x / timeline.width}%`, top: `${100 * (y / timeline.height + slide)}%`,
            transform: `rotate(${rotation}deg) scale(${scale})`, opacity: alpha,
            filter: `brightness(${brightness * blackFade}) contrast(${contrast}) saturate(${saturation}) url(#grade-${filterPrefix}-${index})`,
          };
          if (clip.kind === 'procedural') {
            return <div key={clip.id} className="absolute h-full w-full"
              style={{ ...style, backgroundColor: clip.proceduralBgColor || '#1E1B4B' }} />;
          }
          if (clip.kind === 'video') {
            return <video key={clip.id} ref={(element) => registerMedia(clip.id, element)} src={url}
              onLoadedMetadata={(event) => syncMedia(clip, event.currentTarget)}
              onError={() => { if (clip.mediaAssetId) recoverMediaGrant(streamPath(clip.mediaAssetId)); }}
              onStalled={() => { if (clip.mediaAssetId) recoverMediaGrant(streamPath(clip.mediaAssetId)); }}
              playsInline preload="auto" className="absolute h-full w-full object-contain" style={style} />;
          }
          return <img key={clip.id} src={url} alt={clip.label} className="absolute h-full w-full object-contain" style={style} />;
        })}
        {activeAudio.map((clip) => <audio key={clip.id}
          ref={(element) => registerMedia(clip.id, element)}
          src={mediaUrls[streamPath(clip.mediaAssetId!)]} onLoadedMetadata={(event) => syncMedia(clip, event.currentTarget)}
          onError={() => recoverMediaGrant(streamPath(clip.mediaAssetId!))}
          onStalled={() => recoverMediaGrant(streamPath(clip.mediaAssetId!))} preload="auto" />)}
        {/* Text & Caption Overlays */}
        {activeOverlays.map((ov) => {
          const animation = ov.textOverlay?.animation;
          const animationTicks = Math.min(msToTicks(180), Math.floor(ov.durationTicks / 3));
          const elapsed = playheadTicks - ov.timelineStartTicks;
          const entrance = animationTicks ? Math.min(1, elapsed / animationTicks) : 1;
          const exit = animationTicks ? Math.min(1, (ov.durationTicks - elapsed) / animationTicks) : 1;
          const timed = getTimedCaption(ov, timeline.captionStyle.mode);
          const casing = (text: string) => ov.kind === 'caption' && timeline.captionStyle.uppercase ? text.toUpperCase() : text;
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
                  fontFamily: ov.textOverlay?.fontFamily,
                  fontWeight: ov.textOverlay?.bold ? 700 : 400,
                  opacity: animation === 'fade' ? Math.min(entrance, exit) : 1,
                  transform: animation === 'pop' ? `scale(${0.82 + 0.18 * entrance})` : undefined,
                  backgroundColor: ov.textOverlay?.backgroundColor || 'rgba(0,0,0,0.72)',
                  fontSize: `${Math.max(12, Math.round((ov.textOverlay?.fontSize || 44) * 0.36))}px`,
                  whiteSpace: 'pre-wrap',
                }}
              >
                {timed ? getCaptionTextRuns(timed, playheadTicks).map((run, index) =>
                  <span key={index} style={run.highlighted ? { color: ov.textOverlay?.highlightColor } : undefined}>{casing(run.text)}</span>) :
                  casing(ov.textOverlay?.text ?? '')}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
