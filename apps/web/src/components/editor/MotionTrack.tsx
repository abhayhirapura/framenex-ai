'use client';
import { useEffect, useState } from 'react';
import type { TimelineClip, TimelineDocument, TimelineOperation } from '@framenex/shared';
import { apiFetch } from '@/lib/api';

type MotionJob = {
  _id: string;
  status: string;
  stage: string;
  errorMessage?: string;
  result?: { revision: number; sourceWidth?: number; sourceHeight?: number; points: { timestampMs: number; x: number; y: number; similarity: number }[] };
};

export function MotionTrack({ clip, projectId, revision, playheadTicks, timeline, onApply }: {
  clip: TimelineClip; projectId: string; revision: number; playheadTicks: number; timeline: TimelineDocument;
  onApply: (operation: TimelineOperation, saveVersion?: boolean, label?: string) => void;
}) {
  const [x, setX] = useState('0.5');
  const [y, setY] = useState('0.5');
  const [duration, setDuration] = useState('3');
  const [job, setJob] = useState<MotionJob | null>(null);
  const [overlayId, setOverlayId] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const offsetTicks = playheadTicks - clip.timelineStartTicks;
  const pending = job?.status === 'queued' || job?.status === 'active';
  useEffect(() => {
    if (!pending || !job) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const response = await apiFetch<{ job: MotionJob }>(`/api/jobs/${job._id}`, { signal: controller.signal });
        if (!controller.signal.aborted) setJob(response.job);
      } catch (cause) {
        if (!controller.signal.aborted) {
          setError(cause instanceof Error ? cause.message : 'Could not read tracking progress');
          setJob({ ...job });
        }
      }
    }, 1800);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [job, pending]);
  if (clip.kind !== 'video' || clip.reversed) return null;
  const style = 'block w-full rounded bg-[var(--bg-canvas)] p-1';
  const disabled = submitting || pending || offsetTicks < 0 || offsetTicks >= clip.durationTicks;
  const overlays = timeline.clips.filter((item) => item.trackId !== clip.trackId &&
    ['video', 'image', 'procedural'].includes(item.kind) && !item.keyframes.some((frame) => frame.property === 'x' || frame.property === 'y') &&
    !timeline.tracks.find((track) => track.id === item.trackId)?.locked);
  const overlay = overlays.find((item) => item.id === overlayId) ?? overlays[0];
  return (
    <details className="space-y-2 border-t border-[var(--border-subtle)] pt-3">
      <summary className="cursor-pointer font-medium">Track a video region</summary>
      <p className="text-[var(--text-muted)]">Place the playhead on the starting frame. Enter coordinates from 0 to 1, measured from the source frame’s top left.</p>
      <form className="space-y-2" onSubmit={async (event) => {
        event.preventDefault();
        if (disabled) return;
        setError('');
        setSubmitting(true);
        try {
          const response = await apiFetch<{ job: MotionJob }>(`/api/ai/projects/${projectId}/motion-track`, {
            method: 'POST', body: JSON.stringify({ clipId: clip.id, expectedRevision: revision, offsetTicks,
              x: Number(x), y: Number(y), durationMs: Math.round(Number(duration) * 1000) }),
          });
          setJob(response.job);
        } catch (cause) {
          setError(cause instanceof Error ? cause.message : 'Motion tracking could not start');
        } finally {
          setSubmitting(false);
        }
      }}>
        <div className="grid grid-cols-3 gap-2">
          <label>X<input required className={style} type="number" min={0} max={1} step="any" value={x} onChange={(event) => setX(event.target.value)} /></label>
          <label>Y<input required className={style} type="number" min={0} max={1} step="any" value={y} onChange={(event) => setY(event.target.value)} /></label>
          <label>Seconds<input required className={style} type="number" min={0.5} max={10} step="any" value={duration} onChange={(event) => setDuration(event.target.value)} /></label>
        </div>
        <button type="submit" disabled={disabled} className="underline disabled:opacity-50">Track region</button>
      </form>
      {error && <p role="alert">{error}</p>}
      {job && <p role="status">{job.errorMessage || job.stage}</p>}
      {job?.result?.points && job.result.points.length > 1 && (
        <div className="space-y-1">
          <div role="img" aria-label="Tracked point positions within the source frame"
            className="relative aspect-video overflow-hidden rounded bg-[var(--bg-canvas)]">
            {job.result.points.map((point, index) => (
              <span key={point.timestampMs} className="absolute h-1.5 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[var(--cyan)]"
                style={{ left: `${100 * point.x}%`, top: `${100 * point.y}%`, opacity: 0.35 + 0.65 * (index + 1) / job.result!.points.length }} />
            ))}
          </div>
          <p>{job.result.points.length} tracked frames</p>
          {job.result.revision !== revision ? <p>Track again to use the current timeline revision.</p> : overlay && (
            <div className="space-y-1">
              <label>Overlay to follow motion
                <select aria-label="Overlay to follow motion" value={overlay.id} className={style} onChange={(event) => setOverlayId(event.target.value)}>
                  {overlays.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
                </select>
              </label>
              <button type="button" className="underline" onClick={() => {
                const result = job.result;
                if (!result?.sourceWidth || !result.sourceHeight) return;
                onApply({ type: 'ATTACH_MOTION_PATH', clipId: overlay.id, sourceClipId: clip.id, points: result.points,
                  sourceWidth: result.sourceWidth, sourceHeight: result.sourceHeight }, true, 'Attach motion to overlay');
              }} disabled={!job.result.sourceWidth || !job.result.sourceHeight}>Attach motion path</button>
            </div>
          )}
        </div>
      )}
    </details>
  );
}
