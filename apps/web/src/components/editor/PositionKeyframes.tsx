'use client';

import { useState } from 'react';
import type { TimelineClip, TimelineOperation } from '@framenex/shared';
import { ticksToSeconds } from '@framenex/shared';
import { getClipPositionAt } from '@framenex/timeline-engine';

export function PositionKeyframes({ clip, playheadTicks, onApply, audioOnly = false }: {
  clip: TimelineClip;
  audioOnly?: boolean;
  playheadTicks: number;
  onApply: (operation: TimelineOperation, saveVersion?: boolean, label?: string) => void;
}) {
  const [visualAxis, setAxis] = useState<'x' | 'y' | 'opacity' | 'rotation' | 'scale'>('x');
  const axis = audioOnly ? 'volume' : visualAxis;
  const [easing, setEasing] = useState<'linear' | 'ease_in' | 'ease_out' | 'ease_in_out'>('linear');
  const [position, setPosition] = useState('');
  const offsetTicks = playheadTicks - clip.timelineStartTicks;
  const inClip = offsetTicks >= 0 && offsetTicks <= clip.durationTicks;
  const actual = getClipPositionAt(clip, axis, offsetTicks);
  const value = position.trim() ? Number(position) : actual;
  const min = axis === 'scale' ? 0.05 : axis === 'opacity' || axis === 'volume' ? 0 : axis === 'rotation' ? -360 : -4000;
  const max = axis === 'scale' ? 10 : axis === 'volume' ? 2 : axis === 'opacity' ? 1 : axis === 'rotation' ? 360 : 4000;
  const valid = Number.isFinite(value) && value >= min && value <= max;
  return (
    <section className="space-y-2 border-t border-[var(--border-subtle)] pt-3">
      <h3 className="font-medium">{audioOnly ? 'Volume keyframes' : 'Visual keyframes'}</h3>
      <form className="space-y-2" onSubmit={(event) => {
        event.preventDefault();
        if (!inClip || !valid) return;
        const keyframe = { id: crypto.randomUUID(), offsetTicks, easing, value };
        onApply(axis === 'volume' ? { type: 'UPSERT_VOLUME_KEYFRAME', clipId: clip.id, keyframe: { ...keyframe, property: axis } } :
          axis === 'scale' ? { type: 'UPSERT_SCALE_KEYFRAME', clipId: clip.id, keyframe: { ...keyframe, property: axis } } :
          axis === 'rotation' ? { type: 'UPSERT_ROTATION_KEYFRAME', clipId: clip.id, keyframe: { ...keyframe, property: axis } } :
          axis === 'opacity' ? { type: 'UPSERT_OPACITY_KEYFRAME', clipId: clip.id, keyframe: { ...keyframe, property: axis } } :
          { type: 'UPSERT_POSITION_KEYFRAME', clipId: clip.id, keyframe: { ...keyframe, property: axis } }, true, 'Set clip keyframe');
        setPosition('');
      }}>
        <div className="flex flex-wrap gap-2">
          {!audioOnly && <label className="flex-1">Axis
            <select value={axis} onChange={(event) => setAxis(event.target.value === 'y' || event.target.value === 'opacity' || event.target.value === 'rotation' || event.target.value === 'scale' ? event.target.value : 'x')}
              className="block w-full rounded bg-[var(--bg-canvas)] p-1">
              <option value="x">Horizontal</option><option value="y">Vertical</option><option value="opacity">Opacity</option><option value="rotation">Rotation</option><option value="scale">Scale</option>
            </select>
          </label>}
          <label className="flex-1">{axis === 'volume' ? 'Gain (0–2)' : axis === 'opacity' ? 'Opacity (0–1)' : axis === 'scale' ? 'Scale (0.05–10)' : axis === 'rotation' ? 'Degrees' : 'Pixels'}
            <input type="number" min={min} max={max} step="any" value={position}
              placeholder={actual.toFixed(1)} onChange={(event) => setPosition(event.target.value)}
              className="block w-full rounded bg-[var(--bg-canvas)] p-1" />
          </label>
        </div>
        <label className="block">Easing into keyframe
          <select value={easing} onChange={(event) => setEasing(event.target.value as typeof easing)}
            className="block w-full rounded bg-[var(--bg-canvas)] p-1">
            <option value="linear">Linear</option><option value="ease_in">Ease in</option>
            <option value="ease_out">Ease out</option><option value="ease_in_out">Ease in and out</option>
          </select>
        </label>
        <button type="submit" disabled={!inClip || !valid}
          className="rounded bg-[var(--accent-soft)] px-2 py-1 disabled:opacity-50">Set at playhead</button>
        {!inClip && <p className="text-[var(--text-muted)]">Move the playhead inside this clip.</p>}
      </form>
      {clip.keyframes.filter((frame) => (audioOnly ? frame.property === 'volume' : ['x', 'y', 'opacity', 'rotation', 'scale'].includes(frame.property))).map((frame) => (
        <div key={frame.id} className="flex justify-between gap-2">
          <span>{ticksToSeconds(frame.offsetTicks).toFixed(2)} s · {frame.property.toUpperCase()} {frame.value.toFixed(2)}{frame.property === 'x' || frame.property === 'y' ? ' px' : ''}</span>
          <button type="button" className="underline" onClick={() => onApply(
            { type: audioOnly ? 'REMOVE_VOLUME_KEYFRAME' : 'REMOVE_VISUAL_KEYFRAME', clipId: clip.id, keyframeId: frame.id }, true, 'Remove clip keyframe',
          )}>Remove</button>
        </div>
      ))}
    </section>
  );
}
