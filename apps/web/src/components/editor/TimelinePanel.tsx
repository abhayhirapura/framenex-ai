'use client';

import React, { useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Copy,
  Eye,
  EyeOff,
  Lock,
  Scissors,
  Trash2,
  Unlock,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  TICKS_PER_SECOND,
  TimelineClip,
  TimelineDocument,
  TimelineOperation,
  TrackType,
  formatTicksToTimecode,
  ticksToSeconds,
} from '@framenex/shared';
import { getTimelineDurationTicks } from '@framenex/timeline-engine';

const compatibleLanes: Record<TimelineClip['kind'], TrackType[]> = {
  video: ['video', 'secondary_video', 'broll'],
  image: ['video', 'secondary_video', 'broll', 'image'],
  procedural: ['video', 'secondary_video', 'broll'],
  audio: ['audio', 'music', 'sfx'],
  text: ['text'],
  caption: ['captions'],
};

interface TimelinePanelProps {
  timeline: TimelineDocument;
  playheadTicks: number;
  selectedClipId: string | null;
  zoomPxPerSec: number;
  mediaMap: Map<string, { waveformPeaks?: number[] }>;
  onSeek: (ticks: number) => void;
  onSelectClip: (clipId: string | null) => void;
  onApplyOp: (op: TimelineOperation, saveVersion?: boolean, label?: string) => void;
  onSplitAtPlayhead: () => void;
  onZoomChange: (px: number) => void;
}

export function TimelinePanel({
  timeline,
  playheadTicks,
  selectedClipId,
  zoomPxPerSec,
  mediaMap,
  onSeek,
  onSelectClip,
  onApplyOp,
  onSplitAtPlayhead,
  onZoomChange,
}: TimelinePanelProps) {
  const lanesRef = useRef<HTMLDivElement>(null);
  const draggedClip = useRef<{ clip: TimelineClip; grabOffset: number } | null>(null);
  const pointerDrag = useRef<{ id: number; clip: TimelineClip; grabOffset: number; x: number; y: number } | null>(null);
  const [dropPreview, setDropPreview] = useState<{ trackId: string; tick: number; width: number } | null>(null);

  const totalTicks = Math.max(TICKS_PER_SECOND * 15, getTimelineDurationTicks(timeline) + TICKS_PER_SECOND * 5);
  const totalSec = ticksToSeconds(totalTicks);
  const trackWidthPx = Math.max(700, Math.round(totalSec * zoomPxPerSec));
  const rulerStep = Math.max(1, Math.ceil(totalSec / 600));

  function dropPosition(clip: TimelineClip, trackId: string, left: number, x: number, grabOffset: number) {
    const track = timeline.tracks.find((candidate) => candidate.id === trackId);
    if (!track || track.locked || !compatibleLanes[clip.kind].includes(track.type)) return null;
    const seconds = Math.max(0, (x - left - grabOffset) / zoomPxPerSec);
    return Math.round(Math.round(seconds * timeline.fps) * TICKS_PER_SECOND / timeline.fps);
  }

  function pointerTarget(event: React.PointerEvent<HTMLSpanElement>) {
    const drag = pointerDrag.current;
    if (!drag || drag.id !== event.pointerId || Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 6) return null;
    const lane = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-timeline-lane]');
    if (!lane || !lanesRef.current?.contains(lane)) return null;
    const trackId = lane.dataset.timelineLane!;
    const tick = dropPosition(drag.clip, trackId, lane.getBoundingClientRect().left, event.clientX, drag.grabOffset);
    return tick === null ? null : { trackId, tick, width: Math.max(18, ticksToSeconds(drag.clip.durationTicks) * zoomPxPerSec) };
  }

  function handleRulerClick(e: React.MouseEvent<HTMLDivElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.max(0, e.clientX - rect.left);
    const sec = x / zoomPxPerSec;
    onSeek(Math.round(sec * TICKS_PER_SECOND));
  }

  function nudgeClip(clip: TimelineClip, deltaSec: number) {
    const nextTicks = Math.max(0, clip.timelineStartTicks + Math.round(deltaSec * TICKS_PER_SECOND));
    onApplyOp({ type: 'MOVE_CLIP', clipId: clip.id, timelineStartTicks: nextTicks }, true, 'Move Clip');
  }

  function reorderClip(clip: TimelineClip, direction: -1 | 1) {
    const trackClips = timeline.clips
      .filter((c) => c.trackId === clip.trackId)
      .sort((a, b) => a.timelineStartTicks - b.timelineStartTicks);
    const idx = trackClips.findIndex((c) => c.id === clip.id);
    const targetIdx = idx + direction;
    if (idx === -1 || targetIdx < 0 || targetIdx >= trackClips.length) return;
    const ids = trackClips.map((c) => c.id);
    [ids[idx], ids[targetIdx]] = [ids[targetIdx], ids[idx]];
    onApplyOp({ type: 'REORDER_CLIPS', trackId: clip.trackId, orderedClipIds: ids }, true, 'Reorder Clips');
  }

  const selectedClip = timeline.clips.find((c) => c.id === selectedClipId) || null;
  const playheadLeftPx = ticksToSeconds(playheadTicks) * zoomPxPerSec;

  const trackColors: Record<string, string> = {
    video: '#4F46E5',
    broll: '#6366F1',
    image: '#8B5CF6',
    audio: '#0284C7',
    music: '#16A34A',
    sfx: '#0D9488',
    text: '#D97706',
    captions: '#CA8A04',
  };

  return (
    <section data-testid="editor-timeline" className="flex flex-col border-t border-[var(--border-subtle)] bg-[var(--bg-panel)] h-[300px] shrink-0 select-none shadow-[0_-12px_32px_rgba(0,0,0,0.16)]">
      {/* Timeline Action Bar */}
      <div className="flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60 px-3 py-2 text-xs">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onSplitAtPlayhead}
            title="Split selected or active clip at playhead (S)"
            className="inline-flex items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 hover:border-[var(--border-strong)] cursor-pointer"
          >
            <Scissors className="h-3.5 w-3.5 text-[var(--cyan)]" />
            Split
          </button>
          <button type="button" className="rounded border border-[var(--border-subtle)] px-2 py-1"
            onClick={() => onApplyOp({ type: 'ADD_TRACK', track: {
              id: crypto.randomUUID(), type: 'secondary_video', name: 'Camera angle',
              order: Math.max(0, ...timeline.tracks.map((track) => track.order)) + 1,
              visible: false, muted: true, locked: false, solo: false, volume: 1,
            } }, true, 'Add camera angle track')}>Add angle track</button>
          {selectedClip && (
            <>
              <button
                type="button"
                onClick={() => reorderClip(selectedClip, -1)}
                title="Swap earlier on track"
                className="inline-flex items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1 hover:border-[var(--border-strong)] cursor-pointer"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Earlier
              </button>
              <button
                type="button"
                onClick={() => reorderClip(selectedClip, 1)}
                title="Swap later on track"
                className="inline-flex items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1 hover:border-[var(--border-strong)] cursor-pointer"
              >
                Later
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => nudgeClip(selectedClip, -0.5)}
                className="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1 hover:border-[var(--border-strong)] cursor-pointer"
              >
                -0.5s
              </button>
              <button
                type="button"
                onClick={() => nudgeClip(selectedClip, 0.5)}
                className="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1 hover:border-[var(--border-strong)] cursor-pointer"
              >
                +0.5s
              </button>
              <button
                type="button"
                onClick={() => onApplyOp({
                  type: 'DUPLICATE_CLIP',
                  clipId: selectedClip.id,
                  newClipId: `${selectedClip.id}-copy-${crypto.randomUUID().slice(0, 8)}`,
                  ripple: true,
                }, true, 'Duplicate Clip')}
                title="Duplicate selected clip after the original"
                className="inline-flex items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1 hover:border-[var(--border-strong)] cursor-pointer"
              >
                <Copy className="h-3.5 w-3.5" />
                Duplicate
              </button>
              <button
                type="button"
                onClick={() => {
                  onApplyOp({ type: 'REMOVE_CLIP', clipId: selectedClip.id, ripple: true }, true, 'Ripple Delete');
                  onSelectClip(null);
                }}
                className="inline-flex items-center gap-1 rounded border border-[var(--danger)]/40 bg-[var(--danger)]/10 px-2.5 py-1 text-[var(--danger)] hover:bg-[var(--danger)]/20 cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Ripple Delete
              </button>
            </>
          )}
        </div>

        <div className="flex items-center gap-3">
          <span className="font-mono text-[var(--cyan)]">{formatTicksToTimecode(playheadTicks, timeline.fps)}</span>
          <label className="flex items-center gap-1.5 text-[var(--text-muted)]">
            Zoom
            <input
              type="range"
              min={16}
              max={120}
              value={zoomPxPerSec}
              onChange={(e) => onZoomChange(Number(e.target.value))}
              className="w-24 accent-[var(--accent)]"
            />
          </label>
        </div>
      </div>

      {/* Tracks + Scrollable Lanes */}
      <div className="flex flex-1 min-h-0 overflow-hidden">
        {/* Track Headers */}
        <div className="w-48 shrink-0 border-r border-[var(--border-subtle)] bg-[var(--bg-panel)] overflow-y-auto">
          <div className="h-6 border-b border-[var(--border-subtle)] px-2 flex items-center text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
            Tracks
          </div>
          {timeline.tracks.map((tr) => (
            <div
              key={tr.id}
              className="h-9 border-b border-[var(--border-subtle)] px-2 flex items-center justify-between gap-1 text-xs"
            >
              <span className="truncate font-medium text-[var(--text-secondary)]" title={tr.name}>
                {tr.name}
              </span>
              <div className="flex items-center gap-1 shrink-0">
                {['audio', 'video', 'broll', 'music', 'sfx'].includes(tr.type) && <>
                  <select aria-label={`${tr.name} gain`} value={tr.volume}
                    className="max-w-14 rounded bg-[var(--bg-canvas)] text-[10px]"
                    onChange={(event) => onApplyOp({ type: 'UPDATE_TRACK', trackId: tr.id, patch: { volume: Number(event.target.value) } })}>
                    {[...new Set([0, 0.25, 0.5, 0.75, 0.8, 1, 1.25, 1.5, 2, tr.volume])].sort((a, b) => a - b).map((gain) =>
                      <option key={gain} value={gain}>{Math.round(gain * 100)}%</option>)}
                  </select>
                  <button type="button" title="Solo audio" aria-label={`Solo ${tr.name}`} aria-pressed={tr.solo}
                    className={tr.solo ? 'text-[var(--warning)]' : 'text-[var(--text-muted)]'}
                    onClick={() => onApplyOp({ type: 'UPDATE_TRACK', trackId: tr.id, patch: { solo: !tr.solo } })}>S</button>
                </>}
                <button
                  type="button"
                  onClick={() => onApplyOp({ type: 'UPDATE_TRACK', trackId: tr.id, patch: { locked: !tr.locked } })}
                  title={tr.locked ? 'Unlock' : 'Lock'}
                  className={`p-0.5 rounded cursor-pointer ${tr.locked ? 'text-[var(--warning)]' : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'}`}
                >
                  {tr.locked ? <Lock className="h-3 w-3" /> : <Unlock className="h-3 w-3" />}
                </button>
                <button
                  type="button"
                  onClick={() => onApplyOp({ type: 'UPDATE_TRACK', trackId: tr.id, patch: { muted: !tr.muted } })}
                  title={tr.muted ? 'Unmute' : 'Mute'}
                  className={`p-0.5 rounded cursor-pointer ${tr.muted ? 'text-[var(--danger)]' : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'}`}
                >
                  {tr.muted ? <VolumeX className="h-3 w-3" /> : <Volume2 className="h-3 w-3" />}
                </button>
                <button
                  type="button"
                  onClick={() => onApplyOp({ type: 'UPDATE_TRACK', trackId: tr.id, patch: { visible: !tr.visible } })}
                  title={tr.visible ? 'Hide' : 'Show'}
                  className="p-0.5 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  {tr.visible ? <Eye className="h-3 w-3" /> : <EyeOff className="h-3 w-3" />}
                </button>
              </div>
            </div>
          ))}
        </div>

        {/* Scrollable Ruler + Clip Lanes */}
        <div ref={lanesRef} className="flex-1 overflow-auto relative bg-[var(--bg-canvas)]">
          <div style={{ width: trackWidthPx }} className="relative min-h-full">
            {/* Time Ruler */}
            <div
              onClick={handleRulerClick}
              className="sticky top-0 z-20 h-6 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] cursor-pointer flex items-end"
            >
              {Array.from({ length: Math.floor(totalSec / rulerStep) + 1 }).map((_, index) => {
                const sec = index * rulerStep;
                const showLabel = zoomPxPerSec * rulerStep >= 35 || sec % 5 === 0;
                return (
                  <div
                    key={sec}
                    style={{ left: sec * zoomPxPerSec }}
                    className="absolute bottom-0 h-2.5 border-l border-[var(--border-strong)]"
                  >
                    {showLabel && (
                      <span className="ml-1 text-[10px] font-mono text-[var(--text-muted)]">{sec}s</span>
                    )}
                  </div>
                );
              })}
              {timeline.markers.map((marker) => (
                <button type="button" key={marker.id} title={marker.label}
                  aria-label={`Seek to marker ${marker.label}`}
                  className="absolute top-0 z-10 h-2.5 w-2.5 -translate-x-1/2 rounded-b-sm focus-visible:outline focus-visible:outline-white"
                  style={{ left: ticksToSeconds(marker.tick) * zoomPxPerSec, backgroundColor: marker.color }}
                  onClick={(event) => { event.stopPropagation(); onSeek(marker.tick); }}
                />
              ))}
            </div>

            {/* Playhead Needle */}
            <div
              style={{ left: playheadLeftPx }}
              className="pointer-events-none absolute top-0 bottom-0 z-30 w-0.5 bg-red-500"
            >
              <div className="h-3 w-3 -translate-x-[5px] bg-red-500 rotate-45 -mt-1" />
            </div>

            {/* Track Rows */}
            {timeline.tracks.map((tr) => {
              const clips = timeline.clips.filter((c) => c.trackId === tr.id);
              const color = trackColors[tr.type] || '#6366F1';
              return (
                <div
                  key={tr.id}
                  data-timeline-lane={tr.id}
                  onDragOver={(event) => {
                    const drag = draggedClip.current;
                    if (!drag || tr.locked || !compatibleLanes[drag.clip.kind].includes(tr.type)) return;
                    event.preventDefault();
                    event.dataTransfer.dropEffect = 'move';
                  }}
                  onDrop={(event) => {
                    const drag = draggedClip.current;
                    if (!drag || tr.locked || !compatibleLanes[drag.clip.kind].includes(tr.type)) return;
                    event.preventDefault();
                    draggedClip.current = null;
                    const tick = dropPosition(drag.clip, tr.id, event.currentTarget.getBoundingClientRect().left, event.clientX, drag.grabOffset);
                    if (tick === null) return;
                    onApplyOp({ type: 'MOVE_CLIP', clipId: drag.clip.id, targetTrackId: tr.id,
                      timelineStartTicks: tick }, true, 'Move clip');
                  }}
                  onClick={(e) => {
                    if (e.target === e.currentTarget) {
                      const rect = e.currentTarget.getBoundingClientRect();
                      const sec = Math.max(0, (e.clientX - rect.left) / zoomPxPerSec);
                      onSeek(Math.round(sec * TICKS_PER_SECOND));
                    }
                  }}
                  className="relative h-9 border-b border-[var(--border-subtle)]/70"
                >
                  {dropPreview?.trackId === tr.id && <div aria-hidden="true"
                    className="pointer-events-none absolute inset-y-1 z-20 rounded border-2 border-dashed border-white bg-white/20"
                    style={{ left: ticksToSeconds(dropPreview.tick) * zoomPxPerSec, width: dropPreview.width }} />}
                  {clips.map((clip) => {
                    const leftPx = ticksToSeconds(clip.timelineStartTicks) * zoomPxPerSec;
                    const widthPx = Math.max(18, ticksToSeconds(clip.durationTicks) * zoomPxPerSec);
                    const isSelected = clip.id === selectedClipId;
                    const peaks = clip.mediaAssetId ? mediaMap.get(clip.mediaAssetId)?.waveformPeaks : undefined;

                    return (
                      <div
                        key={clip.id}
                        role="button"
                        tabIndex={0}
                        aria-label={clip.label}
                        aria-pressed={isSelected}
                        onKeyDown={(event) => {
                          if (event.target !== event.currentTarget) return;
                          if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault();
                            event.stopPropagation();
                            onSelectClip(clip.id);
                          } else if (!tr.locked && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
                            event.preventDefault();
                            event.stopPropagation();
                            nudgeClip(clip, (event.key === 'ArrowRight' ? 1 : -1) * (event.shiftKey ? 10 : 1) / timeline.fps);
                          }
                        }}
                        draggable={!tr.locked}
                        onDragStart={(event) => {
                          draggedClip.current = { clip, grabOffset: event.clientX - event.currentTarget.getBoundingClientRect().left };
                          event.dataTransfer.effectAllowed = 'move';
                          event.dataTransfer.setData('application/x-framenex-clip', clip.id);
                          onSelectClip(clip.id);
                        }}
                        onDragEnd={() => { draggedClip.current = null; }}
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectClip(clip.id);
                        }}
                        style={{
                          left: leftPx,
                          width: widthPx,
                          backgroundColor: color,
                        }}
                        className={`absolute top-1 bottom-1 rounded-md px-1.5 flex items-center overflow-hidden cursor-pointer text-[11px] font-medium text-white shadow-sm ${
                          isSelected ? 'ring-2 ring-white' : 'opacity-90 hover:opacity-100'
                        }`}
                        title={`${clip.label} (${ticksToSeconds(clip.durationTicks).toFixed(2)}s)`}
                      >
                        {peaks && peaks.length > 0 && (
                          <div className="pointer-events-none absolute inset-0 flex items-end gap-px opacity-30 px-0.5">
                            {peaks.slice(0, 48).map((p, i) => (
                              <div
                                key={i}
                                className="flex-1 bg-white"
                                style={{ height: `${Math.max(12, Math.round(p * 100))}%` }}
                              />
                            ))}
                          </div>
                        )}
                        <span className="relative z-10 truncate">{clip.label}</span>
                        {!tr.locked && isSelected && (
                          <span aria-hidden="true" title="Drag to move clip"
                            className="absolute inset-y-0 right-0 z-10 grid w-5 touch-none cursor-grab place-items-center bg-black/30"
                            onPointerDown={(event) => {
                              if (!event.isPrimary || event.pointerType === 'mouse') return;
                              event.preventDefault();
                              const rect = event.currentTarget.parentElement!.getBoundingClientRect();
                              pointerDrag.current = { id: event.pointerId, clip, grabOffset: event.clientX - rect.left,
                                x: event.clientX, y: event.clientY };
                              event.currentTarget.setPointerCapture(event.pointerId);
                            }}
                            onPointerMove={(event) => {
                              if (pointerDrag.current?.id === event.pointerId) setDropPreview(pointerTarget(event));
                            }}
                            onPointerUp={(event) => {
                              if (pointerDrag.current?.id !== event.pointerId) return;
                              const target = pointerTarget(event);
                              pointerDrag.current = null;
                              setDropPreview(null);
                              if (target) onApplyOp({ type: 'MOVE_CLIP', clipId: clip.id, targetTrackId: target.trackId,
                                timelineStartTicks: target.tick }, true, 'Move clip');
                            }}
                            onLostPointerCapture={(event) => {
                              if (pointerDrag.current?.id !== event.pointerId) return;
                              pointerDrag.current = null;
                              setDropPreview(null);
                            }}>⠿</span>
                        )}
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}
