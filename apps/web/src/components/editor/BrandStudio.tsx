'use client';

import { useEffect, useState } from 'react';
import { TimelineClipSchema, type TimelineDocument, type TimelineOperation } from '@framenex/shared';
import { getTimelineDurationTicks } from '@framenex/timeline-engine';
import { apiFetch } from '@/lib/api';

interface BrandKit {
  _id: string;
  name: string;
  primaryColor: string;
  accentColor: string;
  fontFamily: string;
  watermarkText: string;
}

export function BrandStudio({ timeline, onApply }: {
  timeline: TimelineDocument;
  onApply: (operations: TimelineOperation[], saveVersion: boolean, label: string) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [kits, setKits] = useState<BrandKit[]>([]);
  const [chosen, setChosen] = useState('');
  const [watermark, setWatermark] = useState(false);
  const [error, setError] = useState('');
  const [applying, setApplying] = useState(false);
  const kit = kits.find((entry) => entry._id === chosen);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setError('');
    apiFetch<{ brandKits: BrandKit[] }>('/api/projects/brand-kits', { signal: controller.signal })
      .then(({ brandKits }) => setKits(brandKits))
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Brand kits unavailable');
      });
    return () => controller.abort();
  }, [open]);

  async function apply(selected: BrandKit) {
    setError('');
    setApplying(true);
    try {
      const operations: TimelineOperation[] = [{ type: 'UPDATE_CAPTION_STYLE', captionStyle: {
        color: selected.primaryColor, highlightColor: selected.accentColor, fontFamily: selected.fontFamily,
      } }];
      if (watermark) {
        const track = timeline.tracks.find((item) => item.type === 'text' && !item.locked && item.visible);
        const id = 'project-brand-watermark';
        const existing = timeline.clips.find((clip) => clip.id === id);
        const durationTicks = getTimelineDurationTicks({ ...timeline, clips: timeline.clips.filter((clip) => clip.id !== id) });
        if (!track || !durationTicks || !selected.watermarkText.trim()) throw new Error('A visible, unlocked text track, a nonempty timeline, and watermark text are required.');
        if (existing) operations.push({ type: 'REMOVE_CLIP', clipId: id, ripple: false });
        operations.push({ type: 'ADD_CLIP', clip: TimelineClipSchema.parse({
          id, trackId: track.id, kind: 'text', label: 'Brand watermark', durationTicks, timelineStartTicks: 0,
          textOverlay: { text: selected.watermarkText, position: 'top', color: selected.primaryColor,
            fontFamily: selected.fontFamily, fontSize: 26, bold: true, backgroundColor: '#00000000' },
        }) });
      }
      await onApply(operations, true, 'Apply brand kit');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Brand kit could not be applied');
    } finally {
      setApplying(false);
    }
  }

  return <details className="space-y-2 rounded-lg border border-[var(--border-subtle)] p-2 text-xs" onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer font-semibold">Brand Studio</summary>
    <label className="block">Saved brand kit
      <select value={chosen} className="mt-1 block w-full rounded bg-[var(--bg-canvas)] p-1" onChange={(event) => { setChosen(event.target.value); setWatermark(false); }}>
        <option value="">Choose a kit</option>
        {kits.map((entry) => <option key={entry._id} value={entry._id}>{entry.name}</option>)}
      </select>
    </label>
    {kit && <div className="space-y-2">
      <p className="rounded bg-[#141418] p-2 text-center" style={{ color: kit.primaryColor, fontFamily: kit.fontFamily }}>
        {kit.name} <span style={{ color: kit.accentColor }}>Caption sample</span>
      </p>
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={watermark} disabled={!kit.watermarkText.trim()} onChange={(event) => setWatermark(event.target.checked)} />
        Add text watermark
      </label>
      <button type="button" className="underline" disabled={applying} onClick={() => void apply(kit)}>Apply to timeline</button>
    </div>}
    {error && <p role="alert">{error}</p>}
  </details>;
}
