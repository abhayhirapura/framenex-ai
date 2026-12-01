'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import {
  ArrowLeft,
  History,
  Loader2,
  Pause,
  Play,
  Plus,
  Redo2,
  SkipBack,
  Sparkles,
  Trash2,
  Undo2,
  Upload,
  Wand2,
} from 'lucide-react';
import {
  TICKS_PER_SECOND,
  TimelineDocument,
  TimelineOperation,
  formatTicksToTimecode,
  msToTicks,
} from '@framenex/shared';
import {
  applyOperation,
  getNextAvailableTickOnTrack,
  getTimelineDurationTicks,
} from '@framenex/timeline-engine';
import { ThemeToggle } from '@/components/ThemeToggle';
import { PreviewMonitor } from '@/components/editor/PreviewMonitor';
import { RightInspector } from '@/components/editor/RightInspector';
import { TimelinePanel } from '@/components/editor/TimelinePanel';
import { API_BASE, apiFetch, getStoredToken } from '@/lib/api';
import { useMediaUrl } from '@/lib/useMediaUrls';
import { uploadProjectMedia } from '@/lib/uploadMedia';

function MediaThumbnail({ id, name }: { id: string; name: string }) {
  const src = useMediaUrl(`/api/media/${id}/thumbnail`);
  return <img src={src} alt={name} className="h-10 w-16 rounded object-cover bg-black shrink-0" />;
}

interface MediaAssetItem {
  _id: string;
  originalFilename: string;
  kind: 'video' | 'audio' | 'image';
  status: string;
  thumbnailStorageKey?: string | null;
  waveformPeaks?: number[];
  metadata: {
    durationMs: number;
    width: number;
    height: number;
    hasVideo: boolean;
    hasAudio: boolean;
  };
}

export default function EditorPage() {
  const params = useParams<{ id: string }>();
  const projectId = params.id;
  const router = useRouter();
  const versionsDialogRef = useRef<HTMLDialogElement>(null);

  const [project, setProject] = useState<any>(null);
  const [timeline, setTimeline] = useState<TimelineDocument | null>(null);
  const [historyPast, setHistoryPast] = useState<TimelineDocument[]>([]);
  const [historyFuture, setHistoryFuture] = useState<TimelineDocument[]>([]);
  const [mediaAssets, setMediaAssets] = useState<MediaAssetItem[]>([]);
  const [versions, setVersions] = useState<any[]>([]);
  const [exportsList, setExportsList] = useState<any[]>([]);
  const [activeJob, setActiveJob] = useState<any>(null);

  const [playheadTicks, setPlayheadTicks] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [selectedClipId, setSelectedClipId] = useState<string | null>(null);
  const [zoomPxPerSec, setZoomPxPerSec] = useState(40);

  const [uploading, setUploading] = useState(false);
  const [uploadStage, setUploadStage] = useState('');
  const uploadController = useRef<AbortController | null>(null);
  const [aiMode, setAiMode] = useState<'suggest' | 'review' | 'autopilot'>('autopilot');
  const [aiMessages, setAiMessages] = useState<any[]>([]);
  const [aiBusy, setAiBusy] = useState(false);
  const [shortsBusy, setShortsBusy] = useState(false);
  const [generatedShorts, setGeneratedShorts] = useState<any[]>([]);
  const [toast, setToast] = useState<string | null>(null);

  const mediaMap = useMemo(() => {
    const m = new Map<string, MediaAssetItem>();
    for (const a of mediaAssets) m.set(a._id, a);
    return m;
  }, [mediaAssets]);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 3500);
  }, []);

  const loadEditorData = useCallback(async () => {
    if (!getStoredToken()) {
      router.push('/auth?mode=login');
      return;
    }
    try {
      const [projRes, mediaRes, convRes, expRes, verRes] = await Promise.all([
        apiFetch<{ project: any }>(`/api/projects/${projectId}`),
        apiFetch<{ assets: MediaAssetItem[] }>('/api/media'),
        apiFetch<{ conversations: any[] }>(`/api/ai/projects/${projectId}/conversations`),
        apiFetch<{ exports: any[] }>(`/api/projects/${projectId}/exports`),
        apiFetch<{ versions: any[] }>(`/api/projects/${projectId}/versions`),
      ]);
      setProject(projRes.project);
      setTimeline(projRes.project.timeline);
      setMediaAssets(mediaRes.assets);
      setExportsList(expRes.exports);
      setVersions(verRes.versions);
      if (convRes.conversations?.[0]?.messages) {
        setAiMessages(convRes.conversations[0].messages);
      }
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to load project');
    }
  }, [projectId, router, showToast]);

  useEffect(() => {
    loadEditorData();
  }, [loadEditorData]);

  // Real-time Socket.IO listener for worker updates
  useEffect(() => {
    const token = getStoredToken();
    if (!token) return;
    const socket = io(API_BASE, { auth: { token } });
    socket.on('media:updated', (asset: MediaAssetItem) => {
      setMediaAssets((prev) => {
        const idx = prev.findIndex((a) => a._id === asset._id);
        if (idx === -1) return [asset, ...prev];
        const copy = [...prev];
        copy[idx] = asset;
        return copy;
      });
    });
    socket.on('job:progress', (job: any) => {
      if (job.projectId === projectId || job.type === 'render') {
        setActiveJob(job);
      }
    });
    socket.on('export:completed', (output: any) => {
      if (output.projectId === projectId) {
        setExportsList((prev) => [output, ...prev]);
        showToast(`Export ready (${output.format.toUpperCase()})`);
      }
    });
    socket.on('project:updated', (updated: any) => {
      if (updated._id === projectId) {
        setProject(updated);
        setTimeline(updated.timeline);
      }
    });
    return () => {
      socket.disconnect();
    };
  }, [projectId, showToast]);

  // Poll active export job if running
  useEffect(() => {
    if (!activeJob || activeJob.status === 'completed' || activeJob.status === 'failed' || activeJob.status === 'cancelled') {
      return;
    }
    const timer = setInterval(async () => {
      try {
        const res = await apiFetch<{ job: any }>(`/api/jobs/${activeJob._id}`);
        setActiveJob(res.job);
        if (res.job.status === 'completed') {
          const expRes = await apiFetch<{ exports: any[] }>(`/api/projects/${projectId}/exports`);
          setExportsList(expRes.exports);
        }
      } catch {
        // ignore
      }
    }, 1500);
    return () => clearInterval(timer);
  }, [activeJob, projectId]);

  // Playback animation frame loop
  useEffect(() => {
    if (!isPlaying || !timeline) return;
    const maxTicks = Math.max(TICKS_PER_SECOND, getTimelineDurationTicks(timeline));
    let lastTime = performance.now();
    let rafId = 0;

    const tick = (now: number) => {
      const dtSec = (now - lastTime) / 1000;
      lastTime = now;
      setPlayheadTicks((prev) => {
        const next = prev + Math.round(dtSec * playbackRate * TICKS_PER_SECOND);
        if (next >= maxTicks) {
          setIsPlaying(false);
          return maxTicks;
        }
        return next;
      });
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, playbackRate, timeline]);

  const handleApplyOp = useCallback(
    async (op: TimelineOperation, saveVersion = false, label?: string) => {
      if (!timeline) return;
      try {
        const updated = applyOperation(timeline, op);
        setHistoryPast((p) => [...p.slice(-30), timeline]);
        setHistoryFuture([]);
        setTimeline(updated);

        const res = await apiFetch<{ project: any; timeline: TimelineDocument }>(
          `/api/projects/${projectId}/timeline/ops`,
          {
            method: 'POST',
            body: JSON.stringify({ operations: [op], saveVersion, label, expectedRevision: project?.__v ?? 0 }),
          }
        );
        setProject(res.project);
        setTimeline(res.timeline);
        if (saveVersion) {
          const verRes = await apiFetch<{ versions: any[] }>(`/api/projects/${projectId}/versions`);
          setVersions(verRes.versions);
        }
      } catch (err: unknown) {
        showToast(err instanceof Error ? err.message : 'Operation rejected');
        const latest = await apiFetch<{ project: any }>(`/api/projects/${projectId}`).catch(() => null);
        setTimeline(latest?.project.timeline ?? timeline);
        if (latest) setProject(latest.project);
      }
    },
    [projectId, project?.__v, timeline, showToast]
  );

  const handleSplitAtPlayhead = useCallback(() => {
    if (!timeline) return;
    const target =
      (selectedClipId ? timeline.clips.find((c) => c.id === selectedClipId) : null) ||
      timeline.clips.find(
        (c) =>
          c.kind === 'video' &&
          playheadTicks > c.timelineStartTicks + 1500 &&
          playheadTicks < c.timelineStartTicks + c.durationTicks - 1500
      );
    if (!target) {
      showToast('Move playhead inside a clip to split');
      return;
    }
    handleApplyOp(
      {
        type: 'SPLIT_CLIP',
        clipId: target.id,
        splitTick: playheadTicks,
        newClipId: `${target.id}-split-${Date.now()}`,
      },
      true,
      'Split Clip'
    );
  }, [timeline, selectedClipId, playheadTicks, handleApplyOp, showToast]);

  const handleUndo = useCallback(async () => {
    if (!timeline || historyPast.length === 0) return;
    const prev = historyPast[historyPast.length - 1];
    setHistoryPast((p) => p.slice(0, -1));
    setHistoryFuture((f) => [timeline, ...f]);
    setTimeline(prev);
    showToast('Undid last timeline change (use Time Machine for persistent server restore)');
  }, [timeline, historyPast, showToast]);

  const handleRedo = useCallback(() => {
    if (!timeline || historyFuture.length === 0) return;
    const next = historyFuture[0];
    setHistoryFuture((f) => f.slice(1));
    setHistoryPast((p) => [...p, timeline]);
    setTimeline(next);
  }, [timeline, historyFuture]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes((e.target as HTMLElement)?.tagName)) return;
      if (e.code === 'Space') {
        e.preventDefault();
        setIsPlaying((p) => !p);
      } else if (e.key.toLowerCase() === 's' && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        handleSplitAtPlayhead();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleSplitAtPlayhead, handleUndo, handleRedo]);

  async function handleFileUpload(files: FileList | null) {
    if (!files?.length || uploadController.current) return;
    const controller = new AbortController();
    uploadController.current = controller;
    setUploading(true);
    try {
      for (const file of Array.from(files)) {
        const res = await uploadProjectMedia<MediaAssetItem>(file, projectId, controller.signal, setUploadStage);
        setMediaAssets((prev) => [res.asset, ...prev.filter((asset) => asset._id !== res.asset._id)]);
        showToast(`Uploaded ${res.asset.originalFilename}`);
      }
    } catch (error) {
      showToast(controller.signal.aborted
        ? 'Upload stopped. Select the same file to retry.'
        : error instanceof Error ? error.message : 'Upload failed');
    } finally {
      uploadController.current = null;
      setUploading(false);
      setUploadStage('');
    }
  }

  function addAssetToTimeline(asset: MediaAssetItem) {
    if (!timeline) return;
    const trackId = asset.kind === 'audio' ? 'track-audio-1' : asset.kind === 'image' ? 'track-broll' : 'track-video-1';
    const startTick = getNextAvailableTickOnTrack(timeline, trackId);
    const durMs = asset.metadata?.durationMs > 0 ? asset.metadata.durationMs : 5000;
    const durTicks = msToTicks(durMs);

    const clipId = `clip-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    handleApplyOp(
      {
        type: 'ADD_CLIP',
        clip: {
          id: clipId,
          trackId,
          mediaAssetId: asset._id,
          kind: asset.kind,
          label: asset.originalFilename,
          timelineStartTicks: startTick,
          durationTicks: durTicks,
          sourceStartTicks: 0,
          sourceDurationTicks: durTicks,
          speed: 1,
          reversed: false,
          transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1, cropTop: 0, cropBottom: 0, cropLeft: 0, cropRight: 0 },
          audio: { volume: 1, muted: false, fadeInTicks: 0, fadeOutTicks: 0, normalizeLoudness: false, denoise: false, pan: 0 },
          colorGrade: { preset: 'none', brightness: 0, contrast: 1, saturation: 1, warmth: 0, vignette: 0 },
          transitionIn: { type: 'none', durationTicks: 0 },
          transitionOut: { type: 'none', durationTicks: 0 },
          keyframes: [],
          groupId: null,
        },
      },
      true,
      `Add ${asset.originalFilename}`
    );
    setSelectedClipId(clipId);
  }

  async function handleSendAiInstruction(instruction: string) {
    setAiBusy(true);
    try {
      const res = await apiFetch<{
        conversation: { messages: any[] };
        project: any;
        applied: boolean;
      }>(`/api/ai/projects/${projectId}/edit`, {
        method: 'POST',
        body: JSON.stringify({ instruction, mode: aiMode, expectedRevision: project?.__v ?? 0 }),
      });
      setAiMessages(res.conversation.messages);
      if (res.applied) {
        if (timeline) setHistoryPast((p) => [...p.slice(-30), timeline]);
        setProject(res.project);
        setTimeline(res.project.timeline);
        const verRes = await apiFetch<{ versions: any[] }>(`/api/projects/${projectId}/versions`);
        setVersions(verRes.versions);
        showToast('AI Director updated the timeline');
      }
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'AI edit failed');
    } finally {
      setAiBusy(false);
    }
  }

  async function handleApplyReviewedPlan(plan: any, plannedRevision?: number, messageId?: string) {
    setAiBusy(true);
    try {
      const res = await apiFetch<{ project: any }>(`/api/ai/projects/${projectId}/apply-plan`, {
        method: 'POST',
        body: JSON.stringify({ plan, expectedRevision: plannedRevision ?? project?.__v ?? 0 }),
      });
      if (timeline) setHistoryPast((p) => [...p.slice(-30), timeline]);
      setProject(res.project);
      setTimeline(res.project.timeline);
      const verRes = await apiFetch<{ versions: any[] }>(`/api/projects/${projectId}/versions`);
      setVersions(verRes.versions);
      setAiMessages((messages) => messages.map((message) => message.id === messageId ? { ...message, applied: true } : message));
      showToast('Reviewed AI plan applied');
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to apply plan');
    } finally {
      setAiBusy(false);
    }
  }

  async function handleRestoreVersion(versionNumber: number) {
    try {
      const res = await apiFetch<{ project: any }>(
        `/api/projects/${projectId}/versions/${versionNumber}/restore`,
        { method: 'POST' }
      );
      setProject(res.project);
      setTimeline(res.project.timeline);
      const verRes = await apiFetch<{ versions: any[] }>(`/api/projects/${projectId}/versions`);
      setVersions(verRes.versions);
      versionsDialogRef.current?.close();
      showToast(`Restored timeline to v${versionNumber}`);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Restore failed');
    }
  }

  async function handleGenerateShorts() {
    setShortsBusy(true);
    try {
      const res = await apiFetch<{ shorts: any[] }>(`/api/ai/projects/${projectId}/shorts`, {
        method: 'POST',
        body: JSON.stringify({ count: 3, clipDurationSeconds: 18 }),
      });
      setGeneratedShorts(res.shorts);
      showToast(`Generated ${res.shorts.length} editable 9:16 vertical short(s)`);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Shorts generation failed');
    } finally {
      setShortsBusy(false);
    }
  }

  async function handleStartExport(opts: { format: string; resolution: string; preset: string; burnCaptions: boolean }) {
    try {
      const res = await apiFetch<{ job: any }>(`/api/projects/${projectId}/export`, {
        method: 'POST',
        body: JSON.stringify(opts),
      });
      setActiveJob(res.job);
      showToast('Render job queued');
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to start export');
    }
  }

  async function handleCancelJob(jobId: string) {
    const res = await apiFetch<{ job: any }>(`/api/jobs/${jobId}/cancel`, { method: 'POST' });
    setActiveJob(res.job);
  }

  async function handleRetryJob(jobId: string) {
    const res = await apiFetch<{ job: any }>(`/api/jobs/${jobId}/retry`, { method: 'POST' });
    setActiveJob(res.job);
  }

  if (!timeline || !project) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[var(--bg-canvas)] text-[var(--text-secondary)]">
        <Loader2 className="h-6 w-6 animate-spin mr-2" />
        Loading FrameNex Studio...
      </div>
    );
  }

  const selectedClip = timeline.clips.find((c) => c.id === selectedClipId) || null;
  const totalDurationTicks = getTimelineDurationTicks(timeline);

  return (
    <div className="h-screen flex flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)] overflow-hidden">
      {/* Top Studio Toolbar */}
      <header className="h-12 shrink-0 flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-panel)] px-3 text-xs">
        <div className="flex items-center gap-3 min-w-0">
          <Link
            href="/dashboard"
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
          >
            <ArrowLeft className="h-4 w-4" />
            Projects
          </Link>
          <span className="h-4 w-px bg-[var(--border-subtle)]" />
          <h1 className="font-semibold text-sm truncate max-w-[240px]">{project.title}</h1>
          <span className="hidden sm:inline rounded bg-[var(--bg-elevated)] px-2 py-0.5 text-[11px] text-[var(--text-muted)]">
            v{project.activeVersionNumber}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <select
            aria-label="Aspect Ratio"
            value={timeline.aspectRatio}
            onChange={(e) =>
              handleApplyOp({ type: 'SET_SEQUENCE_SETTINGS', aspectRatio: e.target.value as any }, true, 'Aspect Ratio')
            }
            className="rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1 text-xs"
          >
            <option value="16:9">16:9</option>
            <option value="9:16">9:16</option>
            <option value="1:1">1:1</option>
            <option value="4:5">4:5</option>
            <option value="21:9">21:9</option>
          </select>

          <button
            type="button"
            onClick={handleUndo}
            disabled={historyPast.length === 0}
            title="Undo (Ctrl+Z)"
            className="p-1.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] disabled:opacity-40 cursor-pointer"
          >
            <Undo2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={handleRedo}
            disabled={historyFuture.length === 0}
            title="Redo (Ctrl+Shift+Z)"
            className="p-1.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] disabled:opacity-40 cursor-pointer"
          >
            <Redo2 className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={() => versionsDialogRef.current?.showModal()}
            className="inline-flex items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 hover:border-[var(--border-strong)] cursor-pointer"
          >
            <History className="h-3.5 w-3.5 text-[var(--cyan)]" />
            <span className="hidden sm:inline">Time Machine</span>
          </button>

          <ThemeToggle />
        </div>
      </header>

      {/* Main Workspace Split */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Left Media Bin */}
        <aside className="w-56 xl:w-64 shrink-0 border-r border-[var(--border-subtle)] bg-[var(--bg-panel)] flex flex-col min-h-0">
          <div className="p-3 border-b border-[var(--border-subtle)] space-y-2">
            <label className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[var(--accent)] px-3 py-2 text-xs font-semibold text-white hover:bg-[var(--accent-hover)] cursor-pointer">
              {uploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
              {uploading ? (uploadStage || 'Uploading…') : 'Upload Media'}
              <input
                type="file"
                multiple
                accept="video/*,audio/*,image/*"
                className="hidden"
                disabled={uploading}
                onChange={(e) => {
                  void handleFileUpload(e.target.files);
                  e.target.value = '';
                }}
              />
            </label>
            {uploading && (
              <button type="button" className="text-xs underline" onClick={() => uploadController.current?.abort()}>
                Stop upload
              </button>
            )}
            <button
              type="button"
              onClick={() =>
                handleApplyOp(
                  {
                    type: 'ADD_CLIP',
                    clip: {
                      id: `txt-${Date.now()}`,
                      trackId: 'track-text',
                      mediaAssetId: null,
                      kind: 'text',
                      label: 'Title Hook',
                      timelineStartTicks: playheadTicks,
                      durationTicks: 3 * TICKS_PER_SECOND,
                      sourceStartTicks: 0,
                      speed: 1,
                      reversed: false,
                      textOverlay: {
                        text: 'Your Title Here',
                        fontFamily: 'Inter',
                        fontSize: 52,
                        color: '#FFFFFF',
                        backgroundColor: 'rgba(0,0,0,0.6)',
                        position: 'center',
                        bold: true,
                        highlightColor: '#FACC15',
                        animation: 'none',
                      },
                      transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1, cropTop: 0, cropBottom: 0, cropLeft: 0, cropRight: 0 },
                      audio: { volume: 1, muted: false, fadeInTicks: 0, fadeOutTicks: 0, normalizeLoudness: false, denoise: false, pan: 0 },
                      colorGrade: { preset: 'none', brightness: 0, contrast: 1, saturation: 1, warmth: 0, vignette: 0 },
                      transitionIn: { type: 'none', durationTicks: 0 },
                      transitionOut: { type: 'none', durationTicks: 0 },
                      keyframes: [],
                      groupId: null,
                    },
                  },
                  true,
                  'Add Text Overlay'
                )
              }
              className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] py-1.5 text-xs hover:border-[var(--border-strong)] cursor-pointer"
            >
              <Wand2 className="h-3.5 w-3.5 text-[var(--cyan)]" />
              Add Text Overlay
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-2.5 space-y-2">
            <p className="px-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              Media Library ({mediaAssets.length})
            </p>
            {mediaAssets.map((asset) => (
              <div
                key={asset._id}
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2 space-y-1.5"
              >
                <div className="flex items-center gap-2">
                  {asset.thumbnailStorageKey ? (
                    <MediaThumbnail id={asset._id} name={asset.originalFilename} />
                  ) : (
                    <div className="h-10 w-16 rounded bg-black/60 flex items-center justify-center text-[10px] uppercase text-[var(--text-muted)] shrink-0">
                      {asset.kind}
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-medium truncate">{asset.originalFilename}</p>
                    <p className="text-[10px] text-[var(--text-muted)]">
                      {(asset.metadata.durationMs / 1000).toFixed(1)}s • {asset.status}
                    </p>
                  </div>
                </div>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => addAssetToTimeline(asset)}
                    className="flex-1 inline-flex items-center justify-center gap-1 rounded bg-[var(--accent-soft)] py-1 text-[11px] font-medium text-[var(--accent-hover)] hover:bg-[var(--accent)] hover:text-white cursor-pointer"
                  >
                    <Plus className="h-3 w-3" />
                    Add to Timeline
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await apiFetch(`/api/media/${asset._id}`, { method: 'DELETE' });
                      setMediaAssets((prev) => prev.filter((a) => a._id !== asset._id));
                    }}
                    title="Delete media"
                    className="rounded border border-[var(--border-subtle)] px-2 text-[var(--text-muted)] hover:text-[var(--danger)] cursor-pointer"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </aside>

        {/* Center Video Preview + Transport */}
        <main className="flex-1 flex flex-col min-w-0 min-h-0">
          <PreviewMonitor
            timeline={timeline}
            playheadTicks={playheadTicks}
            isPlaying={isPlaying}
            playbackRate={playbackRate}
          />
          {/* Transport Bar */}
          <div className="h-11 shrink-0 border-t border-[var(--border-subtle)] bg-[var(--bg-panel)] px-4 flex items-center justify-between text-xs">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setPlayheadTicks(0)}
                title="Jump to start"
                className="p-1.5 rounded hover:bg-[var(--bg-elevated)] cursor-pointer"
              >
                <SkipBack className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setIsPlaying((p) => !p)}
                title="Play / Pause (Space)"
                className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--accent)] text-white hover:bg-[var(--accent-hover)] cursor-pointer"
              >
                {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4 ml-0.5" />}
              </button>
              <select
                value={playbackRate}
                onChange={(e) => setPlaybackRate(Number(e.target.value))}
                aria-label="Playback speed"
                className="rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-1.5 py-1 text-xs"
              >
                <option value={0.5}>0.5x</option>
                <option value={1}>1x</option>
                <option value={1.5}>1.5x</option>
                <option value={2}>2x</option>
              </select>
            </div>
            <div className="font-mono text-[11px] whitespace-nowrap text-[var(--text-secondary)]">
              {formatTicksToTimecode(playheadTicks, timeline.fps)} /{' '}
              {formatTicksToTimecode(totalDurationTicks, timeline.fps)}
            </div>
          </div>
        </main>

        {/* Right AI & Inspector */}
        <RightInspector
          projectId={projectId}
          timeline={timeline}
          selectedClip={selectedClip}
          aiMode={aiMode}
          onAiModeChange={setAiMode}
          aiMessages={aiMessages}
          aiBusy={aiBusy}
          onSendAiInstruction={handleSendAiInstruction}
          onApplyReviewedPlan={handleApplyReviewedPlan}
          onApplyOp={handleApplyOp}
          onGenerateShorts={handleGenerateShorts}
          shortsBusy={shortsBusy}
          generatedShorts={generatedShorts}
          activeJob={activeJob}
          exportsList={exportsList}
          onStartExport={handleStartExport}
          onCancelJob={handleCancelJob}
          onRetryJob={handleRetryJob}
        />
      </div>

      {/* Bottom Multi-Track Timeline */}
      <TimelinePanel
        timeline={timeline}
        playheadTicks={playheadTicks}
        selectedClipId={selectedClipId}
        zoomPxPerSec={zoomPxPerSec}
        mediaMap={mediaMap}
        onSeek={setPlayheadTicks}
        onSelectClip={setSelectedClipId}
        onApplyOp={handleApplyOp}
        onSplitAtPlayhead={handleSplitAtPlayhead}
        onZoomChange={setZoomPxPerSec}
      />

      {/* AI Time Machine Dialog */}
      <dialog ref={versionsDialogRef} aria-labelledby="tm-title" className="w-full max-w-lg">
        <div className="p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 id="tm-title" className="text-base font-semibold inline-flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-[var(--cyan)]" />
              AI Time Machine — Timeline Versions
            </h2>
            <button
              type="button"
              onClick={() => versionsDialogRef.current?.close()}
              className="text-sm text-[var(--text-muted)] cursor-pointer"
            >
              ✕
            </button>
          </div>
          <div className="max-h-80 overflow-y-auto space-y-2">
            {versions.map((v) => (
              <div
                key={v._id}
                className="flex items-center justify-between rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 text-xs"
              >
                <div>
                  <p className="font-semibold">
                    v{v.versionNumber} — {v.label}
                  </p>
                  <p className="text-[var(--text-muted)]">
                    {v.source} • {v.operationSummary}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => handleRestoreVersion(v.versionNumber)}
                  className="rounded bg-[var(--accent-soft)] px-2.5 py-1 font-medium text-[var(--accent-hover)] hover:bg-[var(--accent)] hover:text-white cursor-pointer"
                >
                  Restore
                </button>
              </div>
            ))}
          </div>
        </div>
      </dialog>

      {/* Toast */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-4 right-4 z-50 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-panel)] px-4 py-2.5 text-xs font-medium shadow-xl"
        >
          {toast}
        </div>
      )}
    </div>
  );
}
