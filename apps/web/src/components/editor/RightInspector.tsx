'use client';

import Link from 'next/link';
import React, { useState } from 'react';
import {
  Bot,
  CheckCircle2,
  Download,
  Film,
  Loader2,
  Mic,
  Send,
  Sliders,
  Sparkles,
  Subtitles,
  XCircle,
} from 'lucide-react';
import {
  COLOR_PRESETS,
  TICKS_PER_SECOND,
  TimelineClip,
  TimelineDocument,
  TimelineOperation,
  ticksToSeconds,
} from '@framenex/shared';
import { requestMediaUrl } from '@/lib/api';

interface RightInspectorProps {
  projectId: string;
  timeline: TimelineDocument;
  selectedClip: TimelineClip | null;
  aiMode: 'suggest' | 'review' | 'autopilot';
  onAiModeChange: (m: 'suggest' | 'review' | 'autopilot') => void;
  aiMessages: Array<{
    id: string;
    role: 'user' | 'assistant';
    content: string;
    reasoning?: string;
    plan?: any;
    plannedRevision?: number;
    applied?: boolean;
    providerUsed?: string;
    fallbackReason?: string;
  }>;
  aiBusy: boolean;
  onSendAiInstruction: (instruction: string) => void;
  onApplyReviewedPlan: (plan: any, plannedRevision?: number, messageId?: string) => void;
  onApplyOp: (op: TimelineOperation, saveVersion?: boolean, label?: string) => void;
  onGenerateShorts: () => void;
  shortsBusy: boolean;
  generatedShorts: Array<{ project: { _id: string; title: string }; heuristicScoreNote: string }>;
  activeJob: { _id: string; status: string; progress: number; stage: string; errorMessage?: string | null } | null;
  exportsList: Array<{
    _id: string;
    format: string;
    resolution: string;
    aspectRatio: string;
    sizeBytes: number;
    durationMs: number;
    encoderUsed: string;
    qaReport?: { passed: boolean; checks: Array<{ name: string; passed: boolean; message: string }> };
    createdAt: string;
  }>;
  onStartExport: (opts: { format: string; resolution: string; preset: string; burnCaptions: boolean }) => void;
  onCancelJob: (jobId: string) => void;
  onRetryJob: (jobId: string) => void;
}

function MediaDownload({ path, className, children }: { path: string; className: string; children: React.ReactNode }) {
  const [error, setError] = React.useState('');
  const [pending, setPending] = React.useState(false);

  async function download() {
    setPending(true);
    setError('');
    try {
      window.location.assign(await requestMediaUrl(path));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Download unavailable');
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="contents">
      <button type="button" className={className} disabled={pending} onClick={download}>{children}</button>
      {error && <span role="alert" className="text-xs text-[var(--danger)]">{error}</span>}
    </div>
  );
}

export function RightInspector(props: RightInspectorProps) {
  const [tab, setTab] = useState<'ai' | 'inspector' | 'captions' | 'export'>('ai');
  const [promptInput, setPromptInput] = useState('');
  const [exportFormat, setExportFormat] = useState('mp4');
  const [exportResolution, setExportResolution] = useState('720p');
  const [exportPreset, setExportPreset] = useState('youtube');
  const [burnCaptions, setBurnCaptions] = useState(true);

  const captionClips = props.timeline.clips
    .filter((c) => c.kind === 'caption')
    .sort((a, b) => a.timelineStartTicks - b.timelineStartTicks);

  function startVoiceInput() {
    const SpeechRec = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRec) return;
    const rec = new SpeechRec();
    rec.lang = 'en-IN';
    rec.onresult = (e: any) => {
      const transcript = e.results?.[0]?.[0]?.transcript;
      if (transcript) setPromptInput((p) => (p ? `${p} ${transcript}` : transcript));
    };
    rec.start();
  }

  return (
    <aside className="w-72 xl:w-84 shrink-0 border-l border-[var(--border-subtle)] bg-[var(--bg-panel)] flex flex-col min-h-0">
      {/* Tabs */}
      <div className="grid grid-cols-4 border-b border-[var(--border-subtle)] text-xs">
        {[
          { id: 'ai', label: 'AI Copilot', icon: Bot },
          { id: 'inspector', label: 'Inspector', icon: Sliders },
          { id: 'captions', label: 'Captions', icon: Subtitles },
          { id: 'export', label: 'Export', icon: Download },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id as any)}
            className={`flex items-center justify-center gap-1 py-2.5 border-b-2 font-medium cursor-pointer ${
              tab === t.id
                ? 'border-[var(--accent)] text-[var(--text-primary)] bg-[var(--bg-elevated)]/60'
                : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
          >
            <t.icon className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">{t.label}</span>
          </button>
        ))}
      </div>

      {/* Tab Body */}
      <div className={`flex-1 min-h-0 p-3 ${tab === 'ai' ? 'flex flex-col overflow-hidden' : 'overflow-y-auto space-y-4'}`}>
        {tab === 'ai' && (
          <div className="flex flex-col flex-1 min-h-0 gap-2.5">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="text-[var(--text-muted)] font-medium">Execution Mode</span>
              <select
                value={props.aiMode}
                onChange={(e) => props.onAiModeChange(e.target.value as any)}
                className="rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1 text-xs"
              >
                <option value="autopilot">Full Autopilot</option>
                <option value="review">Review Before Applying</option>
                <option value="suggest">Suggest Only</option>
              </select>
            </div>

            {/* Quick Prompt Presets */}
            <div className="flex flex-wrap gap-1.5">
              {[
                'Remove unnecessary pauses, add subtitles and improve the audio.',
                'Make subtitles yellow and reduce background music to 20%.',
                'Make this video cinematic.',
                'Subtitles safed karo aur 9:16 vertical banao.',
              ].map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => props.onSendAiInstruction(q)}
                  disabled={props.aiBusy}
                  className="text-left rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  {q}
                </button>
              ))}
            </div>

            {/* Conversation Messages */}
            <div className="flex-1 space-y-2.5 overflow-y-auto pr-1 min-h-[180px]">
              {props.aiMessages.length === 0 && (
                <div className="rounded-lg border border-dashed border-[var(--border-subtle)] p-4 text-xs text-[var(--text-muted)] text-center">
                  Ask the AI Director to remove pauses, add captions, adjust music, grade colors, or restore
                  versions in English, Hindi, or Hinglish.
                </div>
              )}
              {props.aiMessages.map((m) => (
                <div
                  key={m.id}
                  className={`rounded-lg p-3 text-xs space-y-1.5 ${
                    m.role === 'user'
                      ? 'bg-[var(--accent-soft)] border border-[var(--accent)]/30 ml-4'
                      : 'bg-[var(--bg-elevated)] border border-[var(--border-subtle)] mr-2'
                  }`}
                >
                  <div className="flex items-center justify-between text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                    <span>{m.role === 'user' ? 'You' : `AI Director (${m.providerUsed || 'planner'})`}</span>
                    {m.applied && <span className="text-[var(--success)] font-semibold">Applied</span>}
                  </div>
                  <p className="text-[var(--text-primary)] leading-relaxed">{m.content}</p>
                  {m.fallbackReason && <p className="text-[var(--text-muted)]">{m.fallbackReason}</p>}
                  {m.reasoning && (
                    <p className="text-[11px] text-[var(--text-secondary)] border-t border-[var(--border-subtle)] pt-1.5">
                      <strong className="text-[var(--cyan)]">Teacher Note:</strong> {m.reasoning}
                    </p>
                  )}
                  {m.plan && !m.applied && (
                    <button
                      type="button"
                      onClick={() => props.onApplyReviewedPlan(m.plan, m.plannedRevision, m.id)}
                      className="mt-1 inline-flex items-center gap-1 rounded bg-[var(--accent)] px-2.5 py-1 text-[11px] font-semibold text-white cursor-pointer"
                    >
                      <CheckCircle2 className="h-3 w-3" />
                      Apply Plan to Timeline
                    </button>
                  )}
                </div>
              ))}
            </div>

            {/* Shorts Generator Quick Action */}
            <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2.5 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium inline-flex items-center gap-1.5">
                  <Film className="h-3.5 w-3.5 text-[var(--cyan)]" />
                  Shorts & Reels Extractor
                </span>
                <button
                  type="button"
                  disabled={props.shortsBusy}
                  onClick={props.onGenerateShorts}
                  className="rounded bg-[var(--accent-soft)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent-hover)] hover:bg-[var(--accent)] hover:text-white cursor-pointer"
                >
                  {props.shortsBusy ? 'Extracting...' : 'Generate 9:16 Shorts'}
                </button>
              </div>
              {props.generatedShorts.length > 0 && (
                <div className="space-y-1 pt-1 border-t border-[var(--border-subtle)]">
                  {props.generatedShorts.map((s) => (
                    <Link
                      key={s.project._id}
                      href={`/editor/${s.project._id}`}
                      className="block truncate text-[11px] text-[var(--cyan)] hover:underline"
                    >
                      Open {s.project.title} →
                    </Link>
                  ))}
                  <p className="text-[10px] text-[var(--text-muted)]">
                    {props.generatedShorts[0].heuristicScoreNote}
                  </p>
                </div>
              )}
            </div>

            {/* Chat Input */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!promptInput.trim() || props.aiBusy) return;
                props.onSendAiInstruction(promptInput.trim());
                setPromptInput('');
              }}
              className="flex gap-1.5"
            >
              <input
                type="text"
                value={promptInput}
                onChange={(e) => setPromptInput(e.target.value)}
                placeholder="Tell AI what to edit..."
                className="flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-xs"
              />
              <button
                type="button"
                onClick={startVoiceInput}
                title="Voice instruction"
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <Mic className="h-3.5 w-3.5" />
              </button>
              <button
                type="submit"
                disabled={props.aiBusy}
                className="rounded-lg bg-[var(--accent)] px-3 text-white hover:bg-[var(--accent-hover)] disabled:opacity-60 cursor-pointer"
              >
                {props.aiBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
              </button>
            </form>
          </div>
        )}

        {tab === 'inspector' && (
          <div className="space-y-4 text-xs">
            {!props.selectedClip ? (
              <div className="rounded-lg border border-dashed border-[var(--border-subtle)] p-6 text-center text-[var(--text-muted)]">
                Select any clip on the timeline to adjust trim, speed, audio, or color grading.
              </div>
            ) : (
              <>
                <div>
                  <p className="font-semibold text-sm truncate">{props.selectedClip.label}</p>
                  <p className="text-[var(--text-muted)]">
                    Start: {ticksToSeconds(props.selectedClip.timelineStartTicks).toFixed(2)}s • Duration:{' '}
                    {ticksToSeconds(props.selectedClip.durationTicks).toFixed(2)}s
                  </p>
                </div>

                {/* Trim Duration */}
                <div className="space-y-1.5 border-t border-[var(--border-subtle)] pt-3">
                  <label className="block font-medium">Duration (seconds)</label>
                  <div className="flex gap-2">
                    <input
                      type="number"
                      step="0.2"
                      min="0.2"
                      defaultValue={ticksToSeconds(props.selectedClip.durationTicks).toFixed(2)}
                      key={props.selectedClip.id + '-dur'}
                      onBlur={(e) => {
                        const sec = Math.max(0.2, Number(e.target.value));
                        props.onApplyOp(
                          {
                            type: 'TRIM_CLIP',
                            clipId: props.selectedClip!.id,
                            durationTicks: Math.round(sec * TICKS_PER_SECOND),
                          },
                          true,
                          'Trim Clip'
                        );
                      }}
                      className="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5"
                    />
                  </div>
                </div>

                {/* Speed */}
                <div className="space-y-1.5">
                  <div className="flex justify-between">
                    <label className="font-medium">Playback Speed</label>
                    <span>{props.selectedClip.speed}x</span>
                  </div>
                  <input
                    type="range"
                    min={0.25}
                    max={3}
                    step={0.25}
                    value={props.selectedClip.speed}
                    onChange={(e) =>
                      props.onApplyOp(
                        { type: 'UPDATE_CLIP_SPEED', clipId: props.selectedClip!.id, speed: Number(e.target.value) },
                        true,
                        'Speed Change'
                      )
                    }
                    className="w-full accent-[var(--accent)]"
                  />
                </div>

                {/* Audio */}
                <div className="space-y-2 border-t border-[var(--border-subtle)] pt-3">
                  <div className="flex justify-between">
                    <label className="font-medium">Audio Volume</label>
                    <span>{Math.round(props.selectedClip.audio.volume * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={2}
                    step={0.05}
                    value={props.selectedClip.audio.volume}
                    onChange={(e) =>
                      props.onApplyOp({
                        type: 'UPDATE_CLIP_AUDIO',
                        clipId: props.selectedClip!.id,
                        audio: { volume: Number(e.target.value) },
                      })
                    }
                    className="w-full accent-[var(--accent)]"
                  />
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={props.selectedClip.audio.denoise}
                      onChange={(e) =>
                        props.onApplyOp({
                          type: 'UPDATE_CLIP_AUDIO',
                          clipId: props.selectedClip!.id,
                          audio: { denoise: e.target.checked },
                        })
                      }
                    />
                    <span>FFmpeg Noise Reduction (afftdn)</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={props.selectedClip.audio.normalizeLoudness}
                      onChange={(e) =>
                        props.onApplyOp({
                          type: 'UPDATE_CLIP_AUDIO',
                          clipId: props.selectedClip!.id,
                          audio: { normalizeLoudness: e.target.checked },
                        })
                      }
                    />
                    <span>Broadcast Loudness (-16 LUFS)</span>
                  </label>
                </div>

                {/* Color Grade */}
                {(props.selectedClip.kind === 'video' || props.selectedClip.kind === 'image') && (
                  <div className="space-y-2 border-t border-[var(--border-subtle)] pt-3">
                    <label className="block font-medium">Color Grade Preset</label>
                    <select
                      value={props.selectedClip.colorGrade.preset}
                      onChange={(e) =>
                        props.onApplyOp(
                          {
                            type: 'UPDATE_CLIP_COLOR',
                            clipId: props.selectedClip!.id,
                            colorGrade: { preset: e.target.value as any },
                          },
                          true,
                          'Color Grade'
                        )
                      }
                      className="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5"
                    >
                      {Object.entries(COLOR_PRESETS).map(([k, v]) => (
                        <option key={k} value={k}>
                          {v.label}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {/* Text Overlay */}
                {props.selectedClip.textOverlay && (
                  <div className="space-y-2 border-t border-[var(--border-subtle)] pt-3">
                    <label className="block font-medium">Text / Caption Content</label>
                    <textarea
                      rows={2}
                      defaultValue={props.selectedClip.textOverlay.text}
                      key={props.selectedClip.id + '-txt'}
                      onBlur={(e) =>
                        props.onApplyOp({
                          type: 'UPDATE_CLIP_TEXT',
                          clipId: props.selectedClip!.id,
                          textOverlay: { text: e.target.value },
                        })
                      }
                      className="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2"
                    />
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {tab === 'captions' && (
          <div className="space-y-4 text-xs">
            <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 space-y-2.5">
              <p className="font-semibold">Global Caption Styling</p>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] text-[var(--text-muted)] mb-1">Text Color</label>
                  <input
                    type="color"
                    value={props.timeline.captionStyle.color}
                    onChange={(e) =>
                      props.onApplyOp({
                        type: 'UPDATE_CAPTION_STYLE',
                        captionStyle: { color: e.target.value },
                      })
                    }
                    className="h-8 w-full rounded cursor-pointer"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[var(--text-muted)] mb-1">Position</label>
                  <select
                    value={props.timeline.captionStyle.position}
                    onChange={(e) =>
                      props.onApplyOp({
                        type: 'UPDATE_CAPTION_STYLE',
                        captionStyle: { position: e.target.value as any },
                      })
                    }
                    className="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1.5"
                  >
                    <option value="bottom">Bottom</option>
                    <option value="center">Center</option>
                    <option value="top">Top</option>
                  </select>
                </div>
              </div>
              <div className="flex gap-2 pt-1">
                <MediaDownload
                  path={`/api/projects/${props.projectId}/captions.srt`}
                  className="flex-1 text-center rounded border border-[var(--border-subtle)] py-1.5 hover:bg-[var(--bg-hover)]"
                >
                  Download .SRT
                </MediaDownload>
                <MediaDownload
                  path={`/api/projects/${props.projectId}/captions.vtt`}
                  className="flex-1 text-center rounded border border-[var(--border-subtle)] py-1.5 hover:bg-[var(--bg-hover)]"
                >
                  Download .VTT
                </MediaDownload>
              </div>
            </div>

            <div className="space-y-2">
              <p className="font-semibold">Caption Segments ({captionClips.length})</p>
              {captionClips.length === 0 ? (
                <p className="text-[var(--text-muted)]">
                  No captions yet. Ask AI Copilot to &ldquo;add subtitles&rdquo; or analyze media.
                </p>
              ) : (
                captionClips.map((cap) => (
                  <div key={cap.id} className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2 space-y-1">
                    <div className="text-[10px] font-mono text-[var(--text-muted)]">
                      {ticksToSeconds(cap.timelineStartTicks).toFixed(1)}s →{' '}
                      {ticksToSeconds(cap.timelineStartTicks + cap.durationTicks).toFixed(1)}s
                    </div>
                    <input
                      type="text"
                      defaultValue={cap.textOverlay?.text || ''}
                      onBlur={(e) =>
                        props.onApplyOp({
                          type: 'UPDATE_CLIP_TEXT',
                          clipId: cap.id,
                          textOverlay: { text: e.target.value },
                        })
                      }
                      className="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2 py-1 text-xs"
                    />
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {tab === 'export' && (
          <div className="space-y-4 text-xs">
            <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 space-y-3">
              <p className="font-semibold flex items-center gap-1.5">
                <Sparkles className="h-3.5 w-3.5 text-[var(--accent-hover)]" />
                Render & Export Center
              </p>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] text-[var(--text-muted)] mb-1">Format</label>
                  <select
                    value={exportFormat}
                    onChange={(e) => setExportFormat(e.target.value)}
                    className="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1.5"
                  >
                    <option value="mp4">MP4 (H.264)</option>
                    <option value="webm">WebM (VP9)</option>
                    <option value="mp3">MP3 Audio</option>
                    <option value="wav">WAV Audio</option>
                    <option value="gif">GIF</option>
                    <option value="srt">SRT Subtitles</option>
                    <option value="vtt">VTT Subtitles</option>
                    <option value="json">Timeline JSON</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-[var(--text-muted)] mb-1">Resolution</label>
                  <select
                    value={exportResolution}
                    onChange={(e) => setExportResolution(e.target.value)}
                    className="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1.5"
                  >
                    <option value="480p">480p</option>
                    <option value="720p">720p HD</option>
                    <option value="1080p">1080p Full HD</option>
                    <option value="1440p">1440p QHD</option>
                    <option value="4k">4K UHD</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-[11px] text-[var(--text-muted)] mb-1">Preset</label>
                <select
                  value={exportPreset}
                  onChange={(e) => setExportPreset(e.target.value)}
                  className="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1.5"
                >
                  <option value="youtube">YouTube Standard</option>
                  <option value="shorts">YouTube Shorts</option>
                  <option value="reels">Instagram Reels</option>
                  <option value="master">High Quality Master</option>
                </select>
              </div>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={burnCaptions}
                  onChange={(e) => setBurnCaptions(e.target.checked)}
                />
                <span>Burn-in captions & text overlays</span>
              </label>
              <button
                type="button"
                onClick={() =>
                  props.onStartExport({
                    format: exportFormat,
                    resolution: exportResolution,
                    preset: exportPreset,
                    burnCaptions,
                  })
                }
                disabled={props.activeJob?.status === 'active' || props.activeJob?.status === 'queued'}
                className="w-full rounded-lg bg-[var(--accent)] py-2 font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-60 cursor-pointer"
              >
                Start Real Render
              </button>
            </div>

            {/* Active Job Progress */}
            {props.activeJob && (
              <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 space-y-2">
                <div className="flex justify-between items-center">
                  <span className="font-semibold uppercase">{props.activeJob.status}</span>
                  <span className="font-mono text-[var(--cyan)]">{props.activeJob.progress}%</span>
                </div>
                <div className="h-1.5 rounded-full bg-[var(--bg-elevated)] overflow-hidden">
                  <div className="h-full bg-[var(--accent)] transition-all" style={{ width: `${props.activeJob.progress}%` }} />
                </div>
                <p className="text-[11px] text-[var(--text-secondary)]">{props.activeJob.stage}</p>
                {props.activeJob.errorMessage && (
                  <p className="text-[11px] text-[var(--danger)]">{props.activeJob.errorMessage}</p>
                )}
                <div className="flex gap-2">
                  {(props.activeJob.status === 'queued' || props.activeJob.status === 'active') && (
                    <button
                      type="button"
                      onClick={() => props.onCancelJob(props.activeJob!._id)}
                      className="inline-flex items-center gap-1 rounded border border-[var(--danger)]/40 px-2.5 py-1 text-[11px] text-[var(--danger)] cursor-pointer"
                    >
                      <XCircle className="h-3 w-3" /> Cancel
                    </button>
                  )}
                  {(props.activeJob.status === 'failed' || props.activeJob.status === 'cancelled') && (
                    <button
                      type="button"
                      onClick={() => props.onRetryJob(props.activeJob!._id)}
                      className="rounded border border-[var(--border-subtle)] px-2.5 py-1 text-[11px] cursor-pointer"
                    >
                      Retry Job
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Export History + QA Audit */}
            <div className="space-y-2">
              <p className="font-semibold">Export History ({props.exportsList.length})</p>
              {props.exportsList.map((ex) => (
                <div key={ex._id} className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2.5 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold uppercase">
                      {ex.format} • {ex.resolution}
                    </span>
                    <MediaDownload
                      path={`/api/exports/${ex._id}/download`}
                      className="inline-flex items-center gap-1 rounded bg-[var(--success)]/15 px-2 py-1 text-[11px] font-medium text-[var(--success)] hover:bg-[var(--success)]/25"
                    >
                      <Download className="h-3 w-3" />
                      Download
                    </MediaDownload>
                  </div>
                  <p className="text-[11px] text-[var(--text-muted)]">
                    {(ex.sizeBytes / 1024).toFixed(1)} KB • {(ex.durationMs / 1000).toFixed(1)}s • {ex.encoderUsed}
                  </p>
                  {ex.qaReport && (
                    <div className="border-t border-[var(--border-subtle)] pt-1.5 space-y-0.5">
                      <p className={`text-[11px] font-medium ${ex.qaReport.passed ? 'text-[var(--success)]' : 'text-[var(--warning)]'}`}>
                        QA Audit: {ex.qaReport.passed ? 'Passed' : 'Warnings'}
                      </p>
                      {ex.qaReport.checks?.map((c) => (
                        <p key={c.name} className="text-[10px] text-[var(--text-secondary)]">
                          • {c.name}: {c.message}
                        </p>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
