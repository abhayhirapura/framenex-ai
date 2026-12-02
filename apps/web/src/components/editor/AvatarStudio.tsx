'use client';

import { useEffect, useState } from 'react';
import { apiFetch } from '@/lib/api';
import { useMediaUrls } from '@/lib/useMediaUrls';

type Profile = { id: string; label: string };
type AvatarResult = { assetId: string; durationMs: number; title: string };
type Job = { _id: string; status: string; stage: string; errorMessage?: string; result?: AvatarResult };

export function AvatarStudio({ projectId, onAdd }: { projectId: string; onAdd: (result: AvatarResult) => void }) {
  const [profiles, setProfiles] = useState<Profile[] | null>(null);
  const [open, setOpen] = useState(false);
  const [profileId, setProfileId] = useState('');
  const [title, setTitle] = useState('');
  const [script, setScript] = useState('');
  const [consent, setConsent] = useState(false);
  const [aspectRatio, setAspectRatio] = useState('16:9');
  const [backgroundColor, setBackgroundColor] = useState('#111827');
  const [customBackground, setCustomBackground] = useState(false);
  const [burnCaptions, setBurnCaptions] = useState(false);
  const [job, setJob] = useState<Job | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const active = job?.status === 'queued' || job?.status === 'active';
  const stream = job?.result?.assetId ? '/api/media/' + job.result.assetId + '/stream' : '';
  const urls = useMediaUrls(stream ? [stream] : []);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    apiFetch<{ profiles: Profile[] }>('/api/ai/avatar/profiles', { signal: controller.signal })
      .then(({ profiles }) => setProfiles(profiles))
      .catch((cause: unknown) => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Avatar catalogue unavailable'); });
    return () => controller.abort();
  }, [open]);

  useEffect(() => {
    if (!job || !active) return;
    const controller = new AbortController();
    const timeout = window.setTimeout(async () => {
      try {
        const { job: next } = await apiFetch<{ job: Job }>('/api/jobs/' + job._id, { signal: controller.signal });
        if (!controller.signal.aborted) setJob(next);
      } catch {
        if (!controller.signal.aborted) setJob({ ...job });
      }
    }, 2500);
    return () => { window.clearTimeout(timeout); controller.abort(); };
  }, [job, active]);

  return <details className="space-y-3 rounded-lg border border-[var(--border-subtle)] p-3 text-xs"
    onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer font-semibold">Avatar Studio</summary>
    {open && profiles === null && <p>Loading avatar profiles…</p>}
    {open && profiles?.length === 0 && <p>Avatar generation requires an enabled provider and configured profiles.</p>}
    {open && Boolean(profiles?.length) && <form className="space-y-2" onSubmit={async (event) => {
      event.preventDefault();
      setError('');
      setBusy(true);
      try {
        const result = await apiFetch<{ job: Job }>('/api/ai/projects/' + projectId + '/avatar', {
          method: 'POST', body: JSON.stringify({ profileId, title, script, consent, aspectRatio,
            backgroundColor: customBackground ? backgroundColor : undefined, burnCaptions }),
        });
        setJob(result.job);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'Avatar generation failed to start');
      } finally { setBusy(false); }
    }}>
      <label className="block">Avatar and voice
        <select className="block w-full rounded bg-[var(--bg-canvas)] p-2" value={profileId}
          onChange={(event) => setProfileId(event.target.value)} required>
          <option value="">Choose a profile</option>
          {profiles?.map((entry) => <option key={entry.id} value={entry.id}>{entry.label}</option>)}
        </select>
      </label>
      <label className="block">Clip title
        <input className="block w-full rounded bg-[var(--bg-canvas)] p-2" value={title} maxLength={100}
          onChange={(event) => setTitle(event.target.value)} required />
      </label>
      <label className="block">Spoken script
        <textarea className="block w-full rounded bg-[var(--bg-canvas)] p-2" rows={5} value={script} maxLength={1500}
          onChange={(event) => setScript(event.target.value)} required />
      </label>
      <label className="block">Frame shape
        <select className="block w-full rounded bg-[var(--bg-canvas)] p-2" value={aspectRatio}
          onChange={(event) => setAspectRatio(event.target.value)}>
          <option value="16:9">Landscape</option><option value="9:16">Portrait</option>
          <option value="1:1">Square</option><option value="4:5">Social portrait</option>
        </select>
      </label>
      <label className="flex items-center gap-2"><input type="checkbox" checked={customBackground}
        onChange={(event) => setCustomBackground(event.target.checked)} /> Use a solid background</label>
      {customBackground && <input type="color" aria-label="Background color" value={backgroundColor}
        onChange={(event) => setBackgroundColor(event.target.value)} />}
      <label className="flex items-center gap-2"><input type="checkbox" checked={burnCaptions}
        onChange={(event) => setBurnCaptions(event.target.checked)} /> Burn captions into the clip</label>
      <label className="flex items-start gap-2"><input type="checkbox" checked={consent} required
        onChange={(event) => setConsent(event.target.checked)} /> I have permission to use this avatar and voice. Send my script to HeyGen to generate the clip.</label>
      <button type="submit" disabled={busy || active || !consent} className="underline disabled:opacity-50">Generate avatar video</button>
    </form>}
    {job && <p role="status">{job.errorMessage || job.stage}</p>}
    {active && job && <button type="button" className="underline" disabled={busy} onClick={async () => {
      setBusy(true);
      try { setJob((await apiFetch<{ job: Job }>('/api/jobs/' + job._id + '/cancel', { method: 'POST' })).job); }
      catch (cause) { setError(cause instanceof Error ? cause.message : 'Cancellation failed'); }
      finally { setBusy(false); }
    }}>Cancel local job</button>}
    {urls[stream] && <video src={urls[stream]} controls playsInline className="w-full rounded-lg bg-black" aria-label="Generated avatar video" />}
    {job?.status === 'completed' && job.result && <div className="space-y-1">
      <p>The clip is available in your project media library.</p>
      <button type="button" className="underline" onClick={() => { if (job.result) onAdd(job.result); }}>Add clip to timeline</button>
    </div>}
    {error && <p role="alert">{error}</p>}
  </details>;
}
