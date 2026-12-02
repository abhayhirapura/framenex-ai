'use client';

import { useEffect, useState } from 'react';
import { ticksToSeconds, type TimelineClip } from '@framenex/shared';
import { apiFetch, requestMediaUrl } from '@/lib/api';
import { useMediaUrl } from '@/lib/useMediaUrls';

type Result = { assetId: string; filename: string; foregroundCutout?: boolean; foregroundVideo?: boolean };
type Job = { _id: string; status: string; stage: string; progress?: number; errorMessage?: string; result?: Result };

function ThumbnailResult({ result }: { result: Result }) {
  const mediaPath = `/api/media/${result.assetId}/stream`;
  const url = useMediaUrl(mediaPath);
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState('');
  async function download() {
    setDownloading(true);
    setError('');
    try {
      const response = await fetch(await requestMediaUrl(mediaPath));
      if (!response.ok) throw new Error('Could not download the thumbnail');
      const objectUrl = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = objectUrl;
      link.download = result.filename;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 5000);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Thumbnail download failed');
    } finally {
      setDownloading(false);
    }
  }

  return <div className="space-y-1">
    {url && (result.foregroundVideo ? <video src={url} controls muted playsInline aria-label="Transparent video cutout" className="w-full rounded" /> : <img src={url} alt={result.foregroundCutout ? 'Generated foreground cutout' : 'Generated thumbnail'} className="aspect-video w-full rounded object-contain" />)}
    <button type="button" disabled={downloading} className="underline" onClick={() => void download()}>
      {downloading ? 'Downloading…' : result.foregroundVideo ? 'Download cutout video' : result.foregroundCutout ? 'Download cutout PNG' : 'Download thumbnail'}
    </button>
    {error && <p role="alert">{error}</p>}
  </div>;
}

export function ThumbnailStudio({ clip, projectId, revision, playheadTicks, suggestedOffsets }: {
  clip: TimelineClip; projectId: string; revision: number; playheadTicks: number; suggestedOffsets: number[];
}) {
  const [mode, setMode] = useState<'thumbnail' | 'image' | 'video'>('thumbnail');
  const foregroundCutout = mode === 'image';
  const foregroundVideo = mode === 'video';
  const [foregroundQuality, setQuality] = useState<'fast' | 'balanced' | 'detail'>('balanced');
  const [durationSeconds, setDuration] = useState(10);
  const [cancelling, setCancelling] = useState(false);
  const [title, setTitle] = useState('');
  const [color, setColor] = useState('#ffffff');
  const [template, setTemplate] = useState<'center' | 'lower_third'>('lower_third');
  const [format, setFormat] = useState<'png' | 'jpeg'>('jpeg');
  const [job, setJob] = useState<Job | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const pending = job?.status === 'active' || job?.status === 'queued';
  const [selectedOffset, setSelectedOffset] = useState<number | null>(null);
  const offsetTicks = selectedOffset ?? playheadTicks - clip.timelineStartTicks;
  const inside = offsetTicks >= 0 && offsetTicks < clip.durationTicks;
  useEffect(() => {
    if (!pending || !job) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const response = await apiFetch<{ job: Job }>(`/api/jobs/${job._id}`, { signal: controller.signal });
        if (!controller.signal.aborted) { setError(''); setJob(response.job); }
      } catch (cause) {
        if (!controller.signal.aborted) {
          setError(cause instanceof Error ? cause.message : 'Unable to read thumbnail progress');
          setJob({ ...job });
        }
      }
    }, 1800);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [job, pending]);

  const field = 'block w-full rounded bg-[var(--bg-canvas)] p-1';
  return <details className="space-y-2 border-t border-[var(--border-subtle)] pt-3">
    <summary className="cursor-pointer font-medium">Thumbnail and foreground studio</summary>
    <form className="space-y-2" onSubmit={async (event) => {
      event.preventDefault();
      if (!inside || submitting || pending) return;
      setError('');
      setSubmitting(true);
      try {
        const response = await apiFetch<{ job: Job }>(`/api/ai/projects/${projectId}/thumbnail`, {
          method: 'POST', body: JSON.stringify({ clipId: clip.id, expectedRevision: revision, offsetTicks, title, color, template, format, foregroundCutout, foregroundVideo, foregroundQuality, foregroundDurationMs: Math.round(durationSeconds * 1000) }),
        });
        setJob(response.job);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'Thumbnail composition failed to start');
      } finally {
        setSubmitting(false);
      }
    }}>
      {suggestedOffsets.length > 0 && (
        <label>Frame
          <select className={field} value={selectedOffset ?? ''} onChange={(event) =>
            setSelectedOffset(event.target.value ? Number(event.target.value) : null)}>
            <option value="">Current playhead</option>
            {suggestedOffsets.map((offset) => <option key={offset} value={offset}>
              Suggested · {ticksToSeconds(clip.timelineStartTicks + offset).toFixed(2)} s
            </option>)}
          </select>
        </label>
      )}
      <label>Output<select value={mode} className={field} onChange={(event) => setMode(event.target.value === 'video' ? 'video' : event.target.value === 'image' ? 'image' : 'thumbnail')}>
        <option value="thumbnail">Thumbnail</option><option value="image">Transparent image</option>
        {clip.kind === 'video' && <option value="video">Transparent video</option>}
      </select></label>
      {mode !== 'thumbnail' ? <p>{foregroundVideo ? 'Starts at the selected frame and stops at the end of the clip or the chosen duration. The cutout has no audio.' : 'Creates a transparent PNG from the selected frame.'}</p> : <>
      <label>Title (optional)<input value={title} maxLength={100} onChange={(event) => setTitle(event.target.value)} className={field} /></label>
      <div className="grid grid-cols-3 gap-2">
        <label>Text color<input type="color" value={color} onChange={(event) => setColor(event.target.value)} className={field} /></label>
        <label>Layout<select value={template} onChange={(event) => setTemplate(event.target.value === 'center' ? 'center' : 'lower_third')} className={field}>
          <option value="lower_third">Lower third</option><option value="center">Center</option>
        </select></label>
        <label>Format<select value={format} onChange={(event) => setFormat(event.target.value === 'png' ? 'png' : 'jpeg')} className={field}>
          <option value="jpeg">JPEG</option><option value="png">PNG</option>
        </select></label>
      </div>
      </>}
      {foregroundVideo && <div className="grid grid-cols-2 gap-2">
        <label>Duration (seconds)<input type="number" min={0.25} max={60} step={0.25} value={durationSeconds}
          onChange={(event) => setDuration(event.target.valueAsNumber)} className={field} required /></label>
        <label>Quality<select value={foregroundQuality} className={field} onChange={(event) => {
          const value = event.target.value;
          setQuality(value === 'fast' || value === 'detail' ? value : 'balanced');
        }}>
          <option value="fast">Fast · 480 px / 15 fps</option>
          <option value="balanced">Balanced · 720 px / 24 fps</option>
          <option value="detail">Detail · 1080 px / 30 fps</option>
        </select></label>
      </div>}
      <button type="submit" disabled={!inside || submitting || pending} className="underline disabled:opacity-50">{foregroundVideo ? 'Extract transparent video' : foregroundCutout ? 'Extract foreground PNG' : selectedOffset === null ? 'Generate at playhead' : 'Generate selected frame'}</button>
      {!inside && <p className="text-[var(--text-muted)]">Move the playhead inside this clip.</p>}
    </form>
    {error && <p role="alert">{error}</p>}
    {job && <p role="status">{job.errorMessage || job.stage}</p>}
    {job && pending && <div className="flex items-center gap-2">
      <progress value={job.progress ?? 0} max={100} aria-label="Processing progress" className="min-w-0 flex-1" />
      <button type="button" disabled={cancelling} className="underline" onClick={async () => {
        setCancelling(true);
        try {
          const response = await apiFetch<{ job: Job }>(`/api/jobs/${job._id}/cancel`, { method: 'POST' });
          setJob(response.job);
        } catch (cause) {
          setError(cause instanceof Error ? cause.message : 'Cancellation failed');
        } finally {
          setCancelling(false);
        }
      }}>Cancel</button>
    </div>}
    {job?.result && <ThumbnailResult key={job.result.assetId} result={job.result} />}
  </details>;
}
