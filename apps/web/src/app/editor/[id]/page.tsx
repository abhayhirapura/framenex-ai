'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import {
  ArrowLeft,
  History,
  Loader2,
  Maximize2,
  Minimize2,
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
  TimelineClipSchema,
  formatTicksToTimecode,
  msToTicks,
} from '@framenex/shared';
import {
  applyOperations,
  parseCaptionCues,
  canRebaseClipEdits,
  findThumbnailSuggestions,
  type ThumbnailFrameSample,
  getNextAvailableTickOnTrack,
  getTimelineDurationTicks,
} from '@framenex/timeline-engine';
import { ThemeToggle } from '@/components/ThemeToggle';
import { BrandLogo } from '@/components/Logo';
import { PreviewMonitor } from '@/components/editor/PreviewMonitor';
import { MulticamGrid } from '@/components/editor/MulticamGrid';
import { BrandStudio } from '@/components/editor/BrandStudio';
import { AvatarStudio } from '@/components/editor/AvatarStudio';
import { ReviewAccess } from '@/components/editor/ReviewAccess';
import { ReviewNotes } from '@/components/editor/ReviewNotes';
import { WorkflowBuilder } from '@/components/editor/WorkflowBuilder';
import { PodcastStudio } from '@/components/editor/PodcastStudio';
import { DubbingStudio } from '@/components/editor/DubbingStudio';
import { ScreenRecorder } from '@/components/editor/ScreenRecorder';
import { FootageSearch } from '@/components/editor/FootageSearch';
import { TranscriptEditor } from '@/components/editor/TranscriptEditor';
import { RightInspector } from '@/components/editor/RightInspector';
import { TimelinePanel } from '@/components/editor/TimelinePanel';
import { API_BASE, ApiError, apiFetch, getStoredToken } from '@/lib/api';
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
  analysis?: { visualSamples?: ThumbnailFrameSample[] };
  license?: { source?: string; attribution?: string; sourceUrl?: string };
  metadata: {
    durationMs: number;
    width: number;
    height: number;
    hasVideo: boolean;
    hasAudio: boolean;
  };
}

type QueuedEdit = {
  _id: string; status: 'queued' | 'active' | 'completed' | 'failed' | 'cancelled';
  progress: number; stage: string; errorMessage?: string;
  result?: { conversationId?: string; applied?: boolean };
};

export default function EditorPage() {
  const params = useParams<{ id: string }>();
  const projectId = params.id;
  const router = useRouter();
  const manualEditPending = useRef(false);
  const versionsDialogRef = useRef<HTMLDialogElement>(null);
  const previewStageRef = useRef<HTMLDivElement>(null);

  const [project, setProject] = useState<any>(null);
  const currentRevision = useRef<number>(-1);
  currentRevision.current = project?.__v ?? -1;
  const [timeline, setTimeline] = useState<TimelineDocument | null>(null);
  const [planPreview, setPlanPreview] = useState<{ timeline: TimelineDocument; revision: number; omitsGeneratedMusic: boolean } | null>(null);
  const activePreview = planPreview?.revision === (project?.__v ?? 0) ? planPreview : null;
  const [comparison, setComparison] = useState<{ projectId: string; version: number; timeline: TimelineDocument; mode: 'saved' | 'current' | 'both' } | null>(null);
  const activeComparison = comparison?.projectId === projectId && !activePreview ? comparison : null;
  const previewTimeline = activePreview?.timeline ?? (activeComparison?.mode === 'saved' ? activeComparison.timeline : timeline);
  const comparisonDuration = activeComparison?.mode === 'both' ? getTimelineDurationTicks(activeComparison.timeline) : 0;
  const [historyPast, setHistoryPast] = useState<TimelineDocument[]>([]);
  const [historyFuture, setHistoryFuture] = useState<TimelineDocument[]>([]);
  const [mediaAssets, setMediaAssets] = useState<MediaAssetItem[]>([]);
  const [versions, setVersions] = useState<any[]>([]);
  const [exportsList, setExportsList] = useState<any[]>([]);
  const [activeJob, setActiveJob] = useState<any>(null);

  const [playheadTicks, setPlayheadTicks] = useState(0);
  const refreshAfterDub = useCallback(async () => {
    const [current, history] = await Promise.all([
      apiFetch<{ project: any }>(`/api/projects/${projectId}`),
      apiFetch<{ versions: any[] }>(`/api/projects/${projectId}/versions`),
    ]);
    setProject(current.project);
    setTimeline(current.project.timeline);
    setVersions(history.versions);
  }, [projectId]);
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
  const [queuedEdit, setQueuedEdit] = useState<QueuedEdit | null>(null);
  const queuedEditPending = queuedEdit?.status === 'queued' || queuedEdit?.status === 'active';
  const [shortsBusy, setShortsBusy] = useState(false);
  const [generatedShorts, setGeneratedShorts] = useState<any[]>([]);
  const [toast, setToast] = useState<string | null>(null);
  const [isPreviewFullscreen, setIsPreviewFullscreen] = useState(false);
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'error'>('saved');

  useEffect(() => {
    const syncFullscreen = () => setIsPreviewFullscreen(document.fullscreenElement === previewStageRef.current);
    document.addEventListener('fullscreenchange', syncFullscreen);
    return () => document.removeEventListener('fullscreenchange', syncFullscreen);
  }, []);

  async function togglePreviewFullscreen() {
    if (!previewStageRef.current) return;
    if (document.fullscreenElement === previewStageRef.current) {
      await document.exitFullscreen().catch(() => undefined);
    } else {
      await previewStageRef.current.requestFullscreen().catch(() => showToast('Fullscreen preview is unavailable in this browser'));
    }
  }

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
      setSaveState('saved');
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
    socket.on('timeline:changed', async (event: { projectId: string; revision: number }) => {
      if (event.projectId !== projectId || manualEditPending.current) return;
      try {
        const { project: latest } = await apiFetch<{ project: { __v: number; timeline: TimelineDocument } }>(`/api/projects/${projectId}`);
        if (manualEditPending.current || latest.__v <= currentRevision.current) return;
        currentRevision.current = latest.__v;
        setProject(latest);
        setTimeline(latest.timeline);
        setHistoryPast([]);
        setHistoryFuture([]);
      } catch { /* A later edit will recheck the revision. */ }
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
    if (!isPlaying || !previewTimeline) return;
    const maxTicks = Math.max(TICKS_PER_SECOND, getTimelineDurationTicks(previewTimeline), comparisonDuration);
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
  }, [isPlaying, playbackRate, previewTimeline, comparisonDuration]);

  const handleApplyOp = useCallback(
    async (op: TimelineOperation | TimelineOperation[], saveVersion = false, label?: string) => {
      if (!timeline) return;
      if (manualEditPending.current) { showToast('Wait for the current edit to finish saving.'); return; }
      manualEditPending.current = true;
      setSaveState('saving');
      const operations = Array.isArray(op) ? op : [op];
      let baseline = timeline;
      let rebased = false;
      const fetchLatest = () => apiFetch<{ project: { __v: number; timeline: TimelineDocument } }>(`/api/projects/${projectId}`);
      const submit = (expectedRevision: number) => apiFetch<{ project: { __v: number; timeline: TimelineDocument }; timeline: TimelineDocument }>(
        `/api/projects/${projectId}/timeline/ops`, {
          method: 'POST',
          body: JSON.stringify({ operations, saveVersion, label, expectedRevision }),
        });
      try {
        applyOperations(timeline, operations);
        let result;
        try {
          result = await submit(project?.__v ?? 0);
        } catch (cause) {
          if (!(cause instanceof ApiError) || cause.status !== 409) throw cause;
          const { project: latest } = await fetchLatest();
          if (!canRebaseClipEdits(timeline, latest.timeline, operations)) {
            throw new Error('This edit overlaps a newer change. The latest timeline was loaded.');
          }
          baseline = latest.timeline;
          result = await submit(latest.__v);
          rebased = true;
        }
        setHistoryPast((history) => rebased ? [baseline] : [...history.slice(-30), baseline]);
        setHistoryFuture([]);
        setProject(result.project);
        setTimeline(result.timeline);
        setSaveState('saved');
        if (rebased) showToast('Edit applied to the latest timeline.');
        if (saveVersion) {
          const verRes = await apiFetch<{ versions: any[] }>(`/api/projects/${projectId}/versions`);
          setVersions(verRes.versions);
        }
      } catch (cause) {
        setSaveState('error');
        showToast(cause instanceof Error ? cause.message : 'Operation rejected');
        const latest = await fetchLatest().catch(() => null);
        if (latest) {
          setProject(latest.project);
          setTimeline(latest.project.timeline);
          setHistoryPast([]);
          setHistoryFuture([]);
          setSaveState('saved');
        }
      } finally {
        manualEditPending.current = false;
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

  function addAssetToTimeline(asset: Pick<MediaAssetItem, '_id' | 'originalFilename' | 'kind'>, source?: { startMs: number; endMs: number; durationMs: number }, asBroll = false) {
    if (!timeline) return;
    const trackId = asset.kind === 'audio' ? 'track-audio-1' : asBroll || asset.kind === 'image' ? 'track-broll' : 'track-video-1';
    const startTick = asBroll ? playheadTicks : getNextAvailableTickOnTrack(timeline, trackId);
    const sourceDurationMs = source?.durationMs ?? mediaMap.get(asset._id)?.metadata.durationMs ?? 0;
    const sourceStartTicks = msToTicks(source?.startMs ?? 0);
    const sourceEndTicks = msToTicks(source ? Math.min(source.endMs, sourceDurationMs) : sourceDurationMs || 5000);
    const durTicks = sourceEndTicks - sourceStartTicks;
    if (durTicks <= 0) {
      showToast('This source range is unavailable');
      return;
    }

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
          sourceStartTicks,
          sourceDurationTicks: msToTicks(sourceDurationMs || 5000),
          speed: 1,
          reversed: false,
          transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1, cropTop: 0, cropBottom: 0, cropLeft: 0, cropRight: 0 },
          audio: { volume: 1, muted: asBroll, fadeInTicks: 0, fadeOutTicks: 0, normalizeLoudness: false, denoise: false, pan: 0 },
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

  useEffect(() => {
    if (!queuedEdit || !queuedEditPending) return;
    const controller = new AbortController();
    const { signal } = controller;
    const timer = setTimeout(async () => {
      try {
        const { job } = await apiFetch<{ job: QueuedEdit }>(`/api/jobs/${queuedEdit._id}`, { signal });
        if (signal.aborted) return;
        if (job.status === 'completed') {
          const [history, latest, versions] = await Promise.all([
            apiFetch<{ conversations: { _id: string; messages: any[] }[] }>(`/api/ai/projects/${projectId}/conversations`, { signal }),
            apiFetch<{ project: any }>(`/api/projects/${projectId}`, { signal }),
            apiFetch<{ versions: any[] }>(`/api/projects/${projectId}/versions`, { signal }),
          ]);
          if (signal.aborted) return;
          const conversation = history.conversations.find((item) => item._id === job.result?.conversationId);
          if (conversation) setAiMessages(conversation.messages);
          if (job.result?.applied) {
            setProject(latest.project);
            setTimeline(latest.project.timeline);
            setVersions(versions.versions);
          }
        }
        setQueuedEdit(job);
      } catch (error) {
        if (!signal.aborted) {
          setQueuedEdit({ ...queuedEdit, stage: 'Waiting to reconnect to the edit job' });
        }
      }
    }, 1500);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [queuedEdit, queuedEditPending, projectId]);

  async function handleCancelQueuedEdit() {
    if (!queuedEdit) return;
    try {
      const { job } = await apiFetch<{ job: QueuedEdit }>(`/api/jobs/${queuedEdit._id}/cancel`, { method: 'POST' });
      setQueuedEdit(job);
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Unable to cancel AI edit');
    }
  }

  async function handleSendAiInstruction(instruction: string, background: boolean) {
    setAiBusy(true);
    setQueuedEdit(null);
    try {
      if (background) {
        const { job } = await apiFetch<{ job: QueuedEdit }>(`/api/ai/projects/${projectId}/edit`, {
          method: 'POST', body: JSON.stringify({ instruction, mode: aiMode, background: true, expectedRevision: project?.__v ?? 0 }),
        });
        setQueuedEdit(job);
        return;
      }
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

  async function handlePreviewReviewedPlan(plan: unknown, plannedRevision?: number) {
    setAiBusy(true);
    try {
      const preview = await apiFetch<NonNullable<typeof planPreview>>(`/api/ai/projects/${projectId}/preview-plan`, {
        method: 'POST', body: JSON.stringify({ plan, expectedRevision: plannedRevision ?? project?.__v ?? 0 }),
      });
      setIsPlaying(false);
      setPlayheadTicks(0);
      setPlanPreview(preview);
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Plan preview failed');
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
      setPlanPreview(null);
      showToast('Reviewed AI plan applied');
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to apply plan');
    } finally {
      setAiBusy(false);
    }
  }

  async function handleUndoAiAction(versionNumber: number) {
    try {
      const result = await apiFetch<{ project: typeof project }>(`/api/projects/${projectId}/versions/${versionNumber}/undo-ai-action`, {
        method: 'POST', body: JSON.stringify({ expectedRevision: project?.__v ?? 0 }),
      });
      setProject(result.project);
      setTimeline(result.project.timeline);
      setPlanPreview(null);
      setVersions((await apiFetch<{ versions: any[] }>(`/api/projects/${projectId}/versions`)).versions);
      showToast('Undid the last AI action');
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Unable to undo the AI action');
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

  async function handleGenerateShorts(topic: string) {
    setShortsBusy(true);
    try {
      const res = await apiFetch<{ shorts: any[] }>(`/api/ai/projects/${projectId}/shorts`, {
        method: 'POST',
        body: JSON.stringify({ count: 3, clipDurationSeconds: 18, topic }),
      });
      setGeneratedShorts(res.shorts);
      showToast(`Generated ${res.shorts.length} editable 9:16 vertical short(s)`);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Shorts generation failed');
    } finally {
      setShortsBusy(false);
    }
  }

  async function handleStartExport(opts: { format: string; resolution: string; preset: string; burnCaptions: boolean; clipId?: string }) {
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
    <div data-testid="editor-workspace" className="editor-shell h-screen flex flex-col text-[var(--text-primary)] overflow-hidden">
      {/* Top Studio Toolbar */}
      <header className="h-14 shrink-0 flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-panel)]/95 px-3 text-xs shadow-[0_8px_24px_rgba(0,0,0,0.12)] backdrop-blur-xl">
        <div className="flex items-center gap-3 min-w-0">
          <BrandLogo href="/dashboard" />
          <span className="hidden h-5 w-px bg-[var(--border-subtle)] lg:block" />
          <Link
            href="/dashboard"
            className="hidden items-center gap-1 rounded-md px-2 py-1 text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] lg:inline-flex"
          >
            <ArrowLeft className="h-4 w-4" />
            Projects
          </Link>
          <span className="h-4 w-px bg-[var(--border-subtle)]" />
          <div className="min-w-0">
            <h1 className="font-semibold text-sm truncate max-w-[240px]">{project.title}</h1>
            <p className="hidden text-[10px] uppercase tracking-[0.16em] text-[var(--text-muted)] sm:block">Studio workspace</p>
          </div>
          <span className={`hidden rounded-full border px-2 py-0.5 text-[10px] font-medium sm:inline ${
            saveState === 'saving'
              ? 'border-[var(--warning)]/30 bg-[var(--warning)]/10 text-[var(--warning)]'
              : saveState === 'error'
                ? 'border-[var(--danger)]/30 bg-[var(--danger)]/10 text-[var(--danger)]'
                : 'border-[var(--success)]/30 bg-[var(--success)]/10 text-[var(--success)]'
          }`} role="status" aria-live="polite">
            {saveState === 'saving' ? 'Saving…' : saveState === 'error' ? 'Save failed' : 'Saved'}
          </span>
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
      <div className="flex-1 flex min-h-0 overflow-hidden bg-black/10">
        {/* Left Media Bin */}
        <aside className="editor-panel w-64 xl:w-72 shrink-0 border-r border-[var(--border-subtle)] flex flex-col min-h-0">
          <div className="editor-panel-header border-b border-[var(--border-subtle)] px-3 pb-3 pt-3 space-y-2">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-[var(--text-muted)]">Assets</p>
                <p className="mt-0.5 text-xs text-[var(--text-secondary)]">Build your timeline</p>
              </div>
              <span className="rounded-full bg-[var(--bg-elevated)] px-2 py-1 text-[10px] text-[var(--text-muted)]">{mediaAssets.length} files</span>
            </div>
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
            <details className="editor-collapsible overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]" open>
              <summary className="flex cursor-pointer items-center justify-between px-3 py-2.5 text-xs font-semibold">
                <span>AI & studio tools</span><span className="text-[10px] text-[var(--text-muted)]">Expand</span>
              </summary>
              <div className="space-y-2 p-2">
                <BrandStudio timeline={timeline} onApply={handleApplyOp} />
                <AvatarStudio key={projectId} projectId={projectId} onAdd={({ assetId, durationMs, title }) =>
                  addAssetToTimeline({ _id: assetId, originalFilename: title, kind: 'video' }, { startMs: 0, endMs: durationMs, durationMs })} />
                <WorkflowBuilder key={projectId} projectId={projectId} busy={aiBusy || queuedEditPending}
                  onPreview={handlePreviewReviewedPlan} onApply={handleApplyReviewedPlan} />
                <PodcastStudio key={`podcast-${projectId}`} projectId={projectId} revision={project?.__v ?? 0}
                  onApply={handleApplyOp} seek={setPlayheadTicks} />
                <DubbingStudio projectId={projectId} revision={project?.__v ?? 0} onComplete={refreshAfterDub} />
              </div>
            </details>
            <details className="editor-collapsible overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
              <summary className="flex cursor-pointer items-center justify-between px-3 py-2.5 text-xs font-semibold">
                <span>Review & collaboration</span><span className="text-[10px] text-[var(--text-muted)]">Share</span>
              </summary>
              <div className="space-y-2 p-2">
                <ReviewAccess key={`access-${projectId}`} projectId={projectId} />
                <ReviewAccess key={`editor-access-${projectId}`} projectId={projectId} purpose="editor" />
                <ReviewNotes key={`review-${projectId}`} projectId={projectId} tick={playheadTicks} seek={setPlayheadTicks} />
              </div>
            </details>
            <details className="editor-collapsible overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
              <summary className="flex cursor-pointer items-center justify-between px-3 py-2.5 text-xs font-semibold">
                <span>Captions & capture</span><span className="text-[10px] text-[var(--text-muted)]">Import</span>
              </summary>
              <div className="space-y-2 p-2">
            <label className="block text-xs">
              Import captions (.srt or .vtt)
              <input type="file" accept=".srt,.vtt" className="mt-1 block w-full text-xs"
                onChange={async (event) => {
                  const input = event.currentTarget;
                  const file = input.files?.[0];
                  input.value = '';
                  if (!file) return;
                  try {
                    if (file.size > 256_000) throw new Error('Caption file is too large');
                    const track = timeline.tracks.find((item) => item.type === 'captions' && !item.locked);
                    if (!track) throw new Error('Unlock a captions track before importing');
                    const cues = parseCaptionCues(await file.text());
                    await handleApplyOp(cues.map(({ startMs, endMs, text }) => ({
                      type: 'ADD_CLIP',
                      clip: TimelineClipSchema.parse({
                        id: crypto.randomUUID(), trackId: track.id, kind: 'caption', label: text.slice(0, 160),
                        timelineStartTicks: msToTicks(startMs), durationTicks: msToTicks(endMs - startMs),
                        textOverlay: { ...timeline.captionStyle, text },
                      }),
                    })), true, 'Import captions');
                  } catch (error) {
                    showToast(error instanceof Error ? error.message : 'Caption import failed');
                  }
                }} />
            </label>
            <ScreenRecorder onImport={async (file) => {
              const response = await uploadProjectMedia<MediaAssetItem>(file, projectId, new AbortController().signal, () => undefined);
              setMediaAssets((assets) => [response.asset, ...assets.filter((asset) => asset._id !== response.asset._id)]);
              showToast('Screen recording added to media library');
            }} />
            <FootageSearch projectId={projectId} onAdd={addAssetToTimeline} />
              </div>
            </details>
            <p className="px-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              Media Library ({mediaAssets.length})
            </p>
            {mediaAssets.map((asset) => (
              <div
                key={asset._id}
                className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2.5 shadow-sm space-y-1.5"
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
                    {asset.license?.source === 'pexels' && asset.license.sourceUrl?.startsWith('https://www.pexels.com/') && (
                      <a href={asset.license.sourceUrl} className="text-[10px] underline">{asset.license.attribution || 'Contributor'} · Pexels</a>
                    )}
                  </div>
                </div>
                {(asset.kind === 'video' || asset.kind === 'audio') && asset.metadata.hasAudio &&
                  <TranscriptEditor assetId={asset._id} />}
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
            <div ref={previewStageRef} className={`editor-preview-surface relative flex min-h-0 flex-1 flex-col ${isPreviewFullscreen ? 'bg-[var(--bg-canvas)]' : ''}`}>
            <button
              type="button"
              onClick={() => void togglePreviewFullscreen()}
              aria-label={isPreviewFullscreen ? 'Exit fullscreen preview' : 'Enter fullscreen preview'}
              title={isPreviewFullscreen ? 'Exit fullscreen preview (Esc)' : 'Fullscreen preview'}
              className="absolute right-3 top-3 z-50 rounded-lg border border-[var(--border-subtle)] bg-black/60 p-2 text-white backdrop-blur hover:bg-black/80 cursor-pointer"
            >
              {isPreviewFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
            </button>
            {activePreview && (
              <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-3 py-2 text-xs">
                <p>Plan preview{activePreview.omitsGeneratedMusic ? ' · Generated music is added on apply' : ''}</p>
                <button type="button" className="underline" onClick={() => { setPlanPreview(null); setIsPlaying(false); setPlayheadTicks(0); }}>Close preview</button>
              </div>
            )}
            {activeComparison && (
              <div className="flex flex-wrap items-center gap-3 border-b border-[var(--border-subtle)] px-3 py-2 text-xs">
                <span>Compare timelines</span>
                <button type="button" aria-pressed={activeComparison.mode === 'saved'} className="underline" onClick={() => { setIsPlaying(false); setComparison({ ...activeComparison, mode: 'saved' }); }}>Saved v{activeComparison.version}</button>
                <button type="button" aria-pressed={activeComparison.mode === 'current'} className="underline" onClick={() => { setIsPlaying(false); setComparison({ ...activeComparison, mode: 'current' }); }}>Current edit</button>
                <button type="button" aria-pressed={activeComparison.mode === 'both'} className="underline" onClick={() => { setIsPlaying(false); setComparison({ ...activeComparison, mode: 'both' }); }}>Side by side</button>
                <button type="button" className="ml-auto underline" onClick={() => { setIsPlaying(false); setComparison(null); }}>Close comparison</button>
              </div>
            )}
            {selectedClip?.kind === 'video' && !isPlaying && !activePreview && !activeComparison && (
              <MulticamGrid timeline={timeline} clip={selectedClip} tick={playheadTicks}
                onCut={(operation) => void handleApplyOp(operation, true, 'Switch camera angle')} />
            )}
            {activeComparison?.mode === 'both' ? (
              <div className="grid min-h-0 flex-1 grid-cols-2 divide-x divide-[var(--border-subtle)]" aria-label="Version comparison">
                <section className="flex min-h-0 min-w-0 flex-col" aria-label="Saved timeline">
                  <p className="px-2 py-1 text-xs">Saved v{activeComparison.version}</p>
                  <PreviewMonitor timeline={activeComparison.timeline} playheadTicks={playheadTicks} isPlaying={isPlaying} playbackRate={playbackRate} muted />
                </section>
                <section className="flex min-h-0 min-w-0 flex-col" aria-label="Current timeline">
                  <p className="px-2 py-1 text-xs">Current edit · audio</p>
                  <PreviewMonitor timeline={timeline} playheadTicks={playheadTicks} isPlaying={isPlaying} playbackRate={playbackRate} />
                </section>
              </div>
            ) : <PreviewMonitor
              timeline={previewTimeline ?? timeline}
              playheadTicks={playheadTicks}
              isPlaying={isPlaying}
              playbackRate={playbackRate}
            />}
          </div>
          {/* Transport Bar */}
          <div className="h-14 shrink-0 border-t border-[var(--border-subtle)] bg-[var(--bg-panel)]/95 px-4 flex items-center justify-between text-xs shadow-[0_-8px_24px_rgba(0,0,0,0.12)]">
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
          revision={project?.__v ?? 0}
          timeline={timeline}
          selectedClip={selectedClip}
          thumbnailSuggestions={selectedClip?.mediaAssetId ? findThumbnailSuggestions(selectedClip,
            mediaMap.get(selectedClip.mediaAssetId)?.analysis?.visualSamples ?? []) : []}
          playheadTicks={playheadTicks}
          aiMode={aiMode}
          onAiModeChange={setAiMode}
          aiMessages={aiMessages}
          aiBusy={aiBusy || queuedEditPending}
          queuedEdit={queuedEdit}
          onCancelQueuedEdit={handleCancelQueuedEdit}
          onSendAiInstruction={handleSendAiInstruction}
          onApplyReviewedPlan={handleApplyReviewedPlan}
          onPreviewReviewedPlan={handlePreviewReviewedPlan}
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
                <div className="flex flex-wrap justify-end gap-2">
                {v.aiUndoTool && v.versionNumber === project?.activeVersionNumber && v.aiAppliedRevision === project?.__v && (
                  <button type="button" className="underline" onClick={() => void handleUndoAiAction(v.versionNumber)}>Undo last AI action</button>
                )}
                <button type="button" className="underline" onClick={() => {
                  setIsPlaying(false);
                  setPlanPreview(null);
                  setComparison({ projectId, version: v.versionNumber, timeline: v.timelineSnapshot, mode: 'saved' });
                  versionsDialogRef.current?.close();
                }}>Compare</button>
                <button
                  type="button"
                  onClick={() => handleRestoreVersion(v.versionNumber)}
                  className="rounded bg-[var(--accent-soft)] px-2.5 py-1 font-medium text-[var(--accent-hover)] hover:bg-[var(--accent)] hover:text-white cursor-pointer"
                >
                  Restore
                </button>
                </div>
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
