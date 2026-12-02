'use client';
import { useEffect, useState } from 'react';
import type { TimelineClip, TimelineDocument, TimelineOperation } from '@framenex/shared';
import { apiFetch } from '@/lib/api';

type SyncJob = { _id: string; status: string; stage: string; errorMessage?: string;
  result?: { clipId: string; revision: number; startTicks: number; offsetMs: number; correlation: number } | null };

export function SourceTiming({ clip, timeline, playheadTicks, projectId, revision, onApply }: {
  clip: TimelineClip; timeline: TimelineDocument; playheadTicks: number;
  projectId: string; revision: number;
  onApply: (operation: TimelineOperation, saveVersion?: boolean, label?: string) => void;
}) {
  const [start, setStart] = useState('1');
  const [end, setEnd] = useState('2');
  const [steps, setSteps] = useState('4');
  const [selectedAngle, setSelectedAngle] = useState('');
  const [syncAngle, setSyncAngle] = useState('');
  const [job, setJob] = useState<SyncJob | null>(null);
  const [syncError, setSyncError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const pending = job?.status === 'queued' || job?.status === 'active';
  useEffect(() => {
    if (!pending || !job) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const result = await apiFetch<{ job: SyncJob }>(`/api/jobs/${job._id}`, { signal: controller.signal });
        setJob(result.job);
        setSyncError('');
      } catch (cause) {
        if (!controller.signal.aborted) {
          setSyncError(cause instanceof Error ? cause.message : 'Camera alignment status unavailable');
          setJob({ ...job });
        }
      }
    }, 1500);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [job, pending]);
  const eligible = ['video', 'audio'].includes(clip.kind);
  if (!eligible) return null;
  const clipEnd = clip.timelineStartTicks + clip.durationTicks;
  const inside = playheadTicks >= clip.timelineStartTicks && playheadTicks < clipEnd;
  const angles = clip.kind === 'video' && inside && !clip.reversed ? timeline.clips.filter((item) =>
    item.kind === 'video' && item.mediaAssetId && !item.reversed && item.trackId !== clip.trackId &&
    item.timelineStartTicks <= playheadTicks && item.timelineStartTicks + item.durationTicks >= clipEnd) : [];
  const angle = angles.find((item) => item.id === selectedAngle) ?? angles[0];
  const unavailable = clip.reversed || Boolean(clip.groupId) || clip.keyframes.length > 0;
  const style = 'block w-full rounded bg-[var(--bg-canvas)] p-1';
  const candidates = clip.kind === 'video' && clip.mediaAssetId && !clip.reversed && clip.speed === 1
    ? timeline.clips.filter((item) => item.kind === 'video' && item.mediaAssetId &&
        item.mediaAssetId !== clip.mediaAssetId && item.trackId !== clip.trackId && !item.reversed &&
        item.speed === 1 && !timeline.tracks.find((track) => track.id === item.trackId)?.locked)
    : [];
  return (
    <details className="space-y-2 border-t border-[var(--border-subtle)] pt-3">
      <summary className="cursor-pointer font-medium">Speed ramp and camera angles</summary>
      <form className="space-y-2" onSubmit={(event) => {
        event.preventDefault();
        if (unavailable) return;
        onApply({ type: 'APPLY_STEPPED_SPEED_RAMP', clipId: clip.id, startSpeed: Number(start),
          endSpeed: Number(end), steps: Number(steps), segmentIdPrefix: crypto.randomUUID() }, true, 'Apply stepped speed ramp');
      }}>
        <div className="grid grid-cols-3 gap-2">
          <label>Start speed<input required type="number" min={0.25} max={4} step="any" value={start} onChange={(event) => setStart(event.target.value)} className={style} /></label>
          <label>End speed<input required type="number" min={0.25} max={4} step="any" value={end} onChange={(event) => setEnd(event.target.value)} className={style} /></label>
          <label>Steps<input required type="number" min={2} max={8} value={steps} onChange={(event) => setSteps(event.target.value)} className={style} /></label>
        </div>
        <button type="submit" disabled={unavailable} className="underline disabled:opacity-50">Apply stepped ramp</button>
        {unavailable && <p className="text-[var(--text-muted)]">Select an ungrouped, forward clip with no keyframes.</p>}
      </form>
      {clip.kind === 'video' && (
        <label className="block">
          Alternate angle
          {angle ? <select value={angle.id} onChange={(event) => setSelectedAngle(event.target.value)} className={style}>
            {angles.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
          </select> : <span className="block text-[var(--text-muted)]">Align another video track over the remaining clip, then place the playhead at the cut.</span>}
        </label>
      )}
      {angle && <button type="button" className="underline" onClick={() => onApply({
        type: 'SWITCH_CAMERA_ANGLE', clipId: clip.id, angleClipId: angle.id, switchTick: playheadTicks, newClipId: crypto.randomUUID(),
      }, true, 'Switch camera angle')}>Cut to angle at playhead</button>}
      {candidates.length > 0 && <form className="space-y-1" onSubmit={async (event) => {
        event.preventDefault();
        if (!syncAngle || pending || submitting) return;
        setSubmitting(true);
        setSyncError('');
        try {
          const result = await apiFetch<{ job: SyncJob }>(`/api/ai/projects/${projectId}/multicam-sync`, {
            method: 'POST', body: JSON.stringify({ referenceClipId: clip.id, candidateClipId: syncAngle, expectedRevision: revision }),
          });
          setJob(result.job);
        } catch (cause) {
          setSyncError(cause instanceof Error ? cause.message : 'Camera alignment could not start');
        } finally { setSubmitting(false); }
      }}>
        <label className="block">Sync another camera by audio
          <select className={style} value={syncAngle} disabled={pending || submitting} onChange={(event) => setSyncAngle(event.target.value)}>
            <option value="">Choose another camera</option>
            {candidates.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
          </select>
        </label>
        <button className="underline disabled:opacity-50" disabled={!syncAngle || pending || submitting}>Analyze audio alignment</button>
      </form>}
      {job && <p role="status">{job.errorMessage ?? job.stage}</p>}
      {job?.result && <button type="button" className="underline disabled:opacity-50" disabled={job.result.revision !== revision}
        onClick={() => {
          const result = job.result;
          if (result?.revision === revision) onApply({ type: 'MOVE_CLIP', clipId: result.clipId, timelineStartTicks: result.startTicks }, true, 'Align camera by audio');
        }}>Apply alignment ({Math.round(job.result.correlation * 100)}% correlation)</button>}
      {job?.result && job.result.revision !== revision && <p>Run alignment again on the latest timeline.</p>}
      {syncError && <p role="alert">{syncError}</p>}
    </details>
  );
}
