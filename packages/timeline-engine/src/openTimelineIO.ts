import { TICKS_PER_SECOND, type TimelineDocument } from '@framenex/shared';

export function exportOpenTimelineIO(timeline: TimelineDocument, names: ReadonlyMap<string, string>): string {
  const time = (ticks: number) => ({ OTIO_SCHEMA: 'RationalTime.1', rate: TICKS_PER_SECOND, value: ticks });
  const range = (start: number, duration: number) => ({
    OTIO_SCHEMA: 'TimeRange.1', start_time: time(start), duration: time(duration),
  });
  const item = (name: string) => ({ name, metadata: {}, effects: [], markers: [], enabled: true });
  const tracks = [...timeline.tracks].sort((a, b) => b.order - a.order).flatMap((track) => {
    const media = timeline.clips.filter((clip) => clip.trackId === track.id &&
      ['audio', 'video', 'image'].includes(clip.kind)).sort((a, b) => a.timelineStartTicks - b.timelineStartTicks);
    if (!media.length) return [];
    const kind = ['audio', 'music', 'sfx'].includes(track.type) ? 'Audio' : 'Video';
    const children: Record<string, unknown>[] = [];
    let cursor = 0;
    for (const clip of media) {
      const filename = clip.mediaAssetId ? names.get(clip.mediaAssetId) : undefined;
      if (!filename || !clip.mediaAssetId) throw new Error('An interchange clip has no available media reference');
      if (clip.reversed || clip.speed !== 1) throw new Error('OpenTimelineIO export requires forward clips at normal speed');
      if (clip.timelineStartTicks < cursor) throw new Error('Separate overlapping clips onto different tracks before OpenTimelineIO export');
      if (clip.timelineStartTicks > cursor) {
        children.push({ OTIO_SCHEMA: 'Gap.1', ...item(''), source_range: range(0, clip.timelineStartTicks - cursor) });
      }
      const basename = filename.split(/[\\/]/).at(-1);
      if (!basename || basename === '.' || basename === '..') throw new Error('Invalid media filename');
      children.push({
        OTIO_SCHEMA: 'Clip.2', ...item(clip.label), enabled: kind !== 'Audio' || !clip.audio.muted,
        metadata: { framenex: { mediaAssetId: clip.mediaAssetId, clipId: clip.id } },
        source_range: range(clip.sourceStartTicks, clip.durationTicks),
        active_media_reference_key: 'DEFAULT_MEDIA',
        media_references: { DEFAULT_MEDIA: {
          OTIO_SCHEMA: 'ExternalReference.1', name: basename, metadata: {},
          available_range: clip.sourceDurationTicks ? range(0, clip.sourceDurationTicks) : null,
          target_url: './' + encodeURIComponent(clip.mediaAssetId + '-' + basename),
        } },
      });
      cursor = clip.timelineStartTicks + clip.durationTicks;
    }
    return [{ OTIO_SCHEMA: 'Track.1', ...item(track.name), source_range: null, kind, children,
      enabled: kind === 'Audio' ? !track.muted : track.visible }];
  });
  if (!tracks.length) throw new Error('OpenTimelineIO export requires a media-backed clip');
  return JSON.stringify({
    OTIO_SCHEMA: 'Timeline.1', name: timeline.name, global_start_time: time(0),
    metadata: { framenex: { fps: timeline.fps, width: timeline.width, height: timeline.height,
      limitations: 'Media cuts and gaps only. Relink original media files. Effects, text, captions and procedural layers are excluded.' } },
    tracks: { OTIO_SCHEMA: 'Stack.1', ...item('Tracks'), source_range: null, children: tracks },
  }, null, 2) + '\n';
}
