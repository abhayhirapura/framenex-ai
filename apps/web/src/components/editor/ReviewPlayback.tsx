'use client';

import { useEffect, useRef, useState } from 'react';
import { apiFetch } from '@/lib/api';
import { useMediaUrls, useRecoverMediaGrant } from '@/lib/useMediaUrls';

export interface PlaybackState { exportId: string; timeMs: number; durationMs: number; playing: boolean; updatedAtMs: number }
interface ExportChoice { _id: string; format: string; durationMs: number; createdAt: string }

export function ReviewPlayback({ projectId, state, serverNowMs, receivedAt, owner, onTime, onPlayback }: {
  projectId: string; state: PlaybackState | null; serverNowMs: number; receivedAt: number;
  owner: boolean; onTime: (seconds: number) => void;
  onPlayback: (state: PlaybackState | null, serverNowMs: number) => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const recoverMediaGrant = useRecoverMediaGrant();
  const [exports, setExports] = useState<ExportChoice[]>([]);
  const [choice, setChoice] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [mute, setMute] = useState(true);
  const path = state ? `/api/exports/${state.exportId}/review-stream` : '';
  const urls = useMediaUrls(path ? [path] : []);
  const source = urls[path];

  useEffect(() => {
    if (!owner) return;
    const controller = new AbortController();
    apiFetch<{ exports: ExportChoice[] }>(`/api/projects/${projectId}/exports`, { signal: controller.signal })
      .then((result) => setExports(result.exports.filter(({ format }) => format === 'mp4' || format === 'webm')))
      .catch((error: unknown) => { if (!controller.signal.aborted) setError(error instanceof Error ? error.message : 'Could not load exports'); });
    return () => controller.abort();
  }, [owner, projectId]);

  useEffect(() => {
    const element = video.current;
    if (!element || !state || !source) return;
    function sync() {
      if (!element || !state || element.readyState === 0) return;
      const elapsed = state.playing ? Math.max(0, serverNowMs - state.updatedAtMs + performance.now() - receivedAt) : 0;
      const seconds = Math.min(state.durationMs, state.timeMs + elapsed) / 1000;
      if (Math.abs(element.currentTime - seconds) > (state.playing ? 0.35 : 0.025)) element.currentTime = seconds;
      if (state.playing && seconds < state.durationMs / 1000) {
        if (element.paused) void element.play().catch(() => undefined);
      } else if (!element.paused) element.pause();
    }
    sync();
    element.addEventListener('loadedmetadata', sync);
    const timer = window.setInterval(sync, 1000);
    return () => { element.removeEventListener('loadedmetadata', sync); window.clearInterval(timer); };
  }, [source, state, serverNowMs, receivedAt]);

  async function setPlayback(next: { exportId: string; playing: boolean; timeMs: number } | null) {
    setBusy(true);
    setError('');
    try {
      const result = await apiFetch<{ playback: PlaybackState | null; serverNowMs: number }>(`/api/projects/${projectId}/review/playback`, {
        method: 'PUT', body: JSON.stringify(next),
      });
      onPlayback(result.playback, result.serverNowMs);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not change shared playback');
    } finally { setBusy(false); }
  }

  return <section aria-label="Shared playback" className="space-y-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-3">
    {state ? <>
      <video ref={video} src={source} muted={mute} playsInline preload="metadata"
        onTimeUpdate={(event) => onTime(event.currentTarget.currentTime)}
        onError={() => recoverMediaGrant(path)} onStalled={() => recoverMediaGrant(path)}
        className="aspect-video w-full rounded-lg bg-black" aria-label="Shared review video" />
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="underline" onClick={() => setMute(!mute)}>{mute ? 'Enable audio' : 'Mute audio'}</button>
        {owner && <>
          <button type="button" className="underline" disabled={busy} onClick={() => void setPlayback({
            exportId: state.exportId, playing: !state.playing, timeMs: Math.max(0, Math.round((video.current?.currentTime ?? 0) * 1000)),
          })}>{state.playing ? 'Pause for everyone' : 'Play for everyone'}</button>
          <label>Seek everyone <input type="range" min={0} max={state.durationMs} step={100} defaultValue={state.timeMs}
            key={state.updatedAtMs} disabled={busy} onPointerUp={(event) => void setPlayback({ exportId: state.exportId,
              playing: state.playing, timeMs: event.currentTarget.valueAsNumber })}
            onKeyUp={(event) => { if (event.key.startsWith('Arrow')) void setPlayback({ exportId: state.exportId,
              playing: state.playing, timeMs: event.currentTarget.valueAsNumber }); }} /></label>
          <button type="button" className="underline" disabled={busy} onClick={() => void setPlayback(null)}>Stop sharing</button>
        </>}
      </div>
    </> : <p>No review video is shared.</p>}
    {owner && <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => {
      event.preventDefault();
      if (choice) void setPlayback({ exportId: choice, timeMs: 0, playing: false });
    }}>
      <label className="block">Video export
        <select value={choice} onChange={(event) => setChoice(event.target.value)} className="block rounded bg-[var(--bg-canvas)] p-1">
          <option value="">Choose an export</option>
          {exports.map((output) => <option key={output._id} value={output._id}>{output.format.toUpperCase()} · {new Date(output.createdAt).toLocaleString()}</option>)}
        </select>
      </label>
      <button type="submit" disabled={busy || !choice} className="underline">Share video</button>
    </form>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
