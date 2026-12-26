'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bot,
  CheckCircle2,
  Copy,
  Film,
  Folder,
  LogOut,
  Palette,
  Pencil,
  Plus,
  RotateCcw,
  Scissors,
  Search,
  Settings,
  Shield,
  Sparkles,
  Star,
  Trash2,
  Video,
} from 'lucide-react';
import { BrandLogo } from '@/components/Logo';
import { ThemeToggle } from '@/components/ThemeToggle';
import { apiFetch, getStoredToken, setStoredToken } from '@/lib/api';
import { useMediaUrl } from '@/lib/useMediaUrls';

interface ProjectItem {
  _id: string;
  title: string;
  description: string;
  mode: string;
  aspectRatio: string;
  folder: string;
  isFavorite: boolean;
  trashedAt: string | null;
  activeVersionNumber: number;
  updatedAt: string;
  thumbnailMediaId?: string | null;
  timeline?: { clips?: Array<{ durationTicks?: number }> };
}

interface UserProfile {
  id: string;
  name: string;
  email: string;
  role: 'user' | 'admin';
  storageUsedBytes: number;
  storageQuotaBytes: number;
  aiMemory?: {
    preferredFont?: string;
    preferredCaptionColor?: string;
    preferredMusicStyle?: string;
  };
}

const CREATION_MODES = [
  { id: 'autopilot', label: 'AI Autopilot', desc: 'Upload raw footage & let AI edit', icon: Bot, ready: true },
  { id: 'manual_editor', label: 'Pro Manual Editor', desc: 'Multi-track timeline & FFmpeg export', icon: Scissors, ready: true },
  { id: 'prompt_to_video', label: 'Prompt to Video', desc: 'Script, voiceover, music & captions', icon: Sparkles, ready: true, href: '/studio/prompt-to-video' },
  { id: 'shorts_reels', label: 'Shorts & Reels', desc: '9:16 vertical clip extraction', icon: Video, ready: true },
  { id: 'podcast_studio', label: 'Podcast Studio', desc: 'Silence removal & cleanup', icon: Film, ready: true },
  { id: 'product_ad', label: 'Product Ad Studio', desc: 'Promo pacing & text hooks', icon: Palette, ready: true },
];

function ProjectThumbnail({ project }: { project: ProjectItem }) {
  const thumbnailUrl = useMediaUrl(project.thumbnailMediaId ? `/api/media/${project.thumbnailMediaId}/thumbnail` : '');

  if (!project.thumbnailMediaId) {
    return (
      <div className="flex aspect-video items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[linear-gradient(135deg,var(--bg-elevated),var(--bg-canvas))] text-[var(--text-muted)]">
        <Film className="h-7 w-7 opacity-50" />
      </div>
    );
  }

  return (
    <div className="relative aspect-video overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-black">
      {thumbnailUrl ? (
        <img src={thumbnailUrl} alt="" className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]" />
      ) : (
        <div className="h-full w-full animate-pulse-subtle bg-[var(--bg-elevated)]" />
      )}
      <span className="absolute bottom-2 left-2 rounded bg-black/70 px-1.5 py-0.5 text-[10px] font-medium text-white">{project.aspectRatio}</span>
    </div>
  );
}

export default function DashboardPage() {
  const router = useRouter();
  const dialogRef = useRef<HTMLDialogElement>(null);

  const [user, setUser] = useState<UserProfile | null>(null);
  const [projects, setProjects] = useState<ProjectItem[]>([]);
  const [view, setView] = useState<'projects' | 'trash' | 'brand-kits' | 'settings'>('projects');
  const [search, setSearch] = useState('');
  const [folderFilter, setFolderFilter] = useState('All');
  const [sortBy, setSortBy] = useState<'recent' | 'name' | 'favorites'>('recent');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // New project dialog state
  const [newTitle, setNewTitle] = useState('');
  const [newMode, setNewMode] = useState('autopilot');
  const [newAspect, setNewAspect] = useState<'16:9' | '9:16' | '1:1' | '4:5' | '21:9'>('16:9');
  const [newFolder, setNewFolder] = useState('General');
  const [creating, setCreating] = useState(false);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');

  // Brand kits
  const [brandKits, setBrandKits] = useState<Array<{ _id: string; name: string; primaryColor: string; accentColor: string; fontFamily: string }>>([]);
  const [kitName, setKitName] = useState('');
  const [kitPrimary, setKitPrimary] = useState('#6366F1');
  const [kitAccent, setKitAccent] = useState('#FACC15');

  useEffect(() => {
    if (!getStoredToken()) {
      router.push('/auth?mode=login');
      return;
    }
    loadDashboard();
  }, [view]);

  async function loadDashboard() {
    setLoading(true);
    setError(null);
    try {
      const me = await apiFetch<{ user: UserProfile }>('/api/auth/me');
      setUser(me.user);
      if (view === 'brand-kits') {
        const res = await apiFetch<{ brandKits: any[] }>('/api/projects/brand-kits');
        setBrandKits(res.brandKits);
      } else {
        const qs = new URLSearchParams();
        if (view === 'trash') qs.set('trashed', 'true');
        if (search) qs.set('q', search);
        if (folderFilter !== 'All') qs.set('folder', folderFilter);
        const res = await apiFetch<{ projects: ProjectItem[] }>(`/api/projects?${qs.toString()}`);
        setProjects(res.projects);
      }
    } catch (err: unknown) {
      if (err instanceof Error && /auth|token|expired/i.test(err.message)) {
        setStoredToken(null);
        router.push('/auth?mode=login');
      } else {
        setError(err instanceof Error ? err.message : 'Failed to load dashboard');
      }
    } finally {
      setLoading(false);
    }
  }

  const [timelineFile, setTimelineFile] = useState<File | null>(null);

  async function handleCreateProject(e: React.FormEvent) {
    e.preventDefault();
    if (!newTitle.trim()) return;
    setCreating(true);
    try {
      if (timelineFile && timelineFile.size > 3_500_000) throw new Error('Timeline JSON exceeds the 3.5 MB import limit');
      const timeline = timelineFile ? JSON.parse(await timelineFile.text()) : undefined;
      if (timelineFile && (!timeline || typeof timeline !== 'object' || Array.isArray(timeline))) {
        throw new Error('Choose a FrameNex timeline JSON file');
      }
      const res = await apiFetch<{ project: ProjectItem }>('/api/projects', {
        method: 'POST',
        body: JSON.stringify({
          title: newTitle.trim(),
          mode: newMode,
          aspectRatio: newAspect,
          folder: newFolder,
          timeline,
        }),
      });
      dialogRef.current?.close();
      router.push(`/editor/${res.project._id}`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to create project');
    } finally {
      setCreating(false);
    }
  }

  async function toggleFavorite(p: ProjectItem) {
    await apiFetch(`/api/projects/${p._id}`, {
      method: 'PATCH',
      body: JSON.stringify({ isFavorite: !p.isFavorite }),
    });
    loadDashboard();
  }

  async function duplicateProject(id: string) {
    await apiFetch(`/api/projects/${id}/duplicate`, { method: 'POST' });
    loadDashboard();
  }

  async function renameProject(project: ProjectItem) {
    const title = renameValue.trim();
    if (!title || title === project.title) {
      setRenamingId(null);
      return;
    }
    try {
      await apiFetch(`/api/projects/${project._id}`, { method: 'PATCH', body: JSON.stringify({ title }) });
      setRenamingId(null);
      await loadDashboard();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to rename project');
    }
  }

  async function trashOrDelete(p: ProjectItem) {
    if (p.trashedAt) {
      await apiFetch(`/api/projects/${p._id}`, { method: 'DELETE' });
    } else {
      await apiFetch(`/api/projects/${p._id}/trash`, { method: 'POST' });
    }
    loadDashboard();
  }

  async function restoreProject(id: string) {
    await apiFetch(`/api/projects/${id}/restore`, { method: 'POST' });
    loadDashboard();
  }

  async function createBrandKit(e: React.FormEvent) {
    e.preventDefault();
    if (!kitName.trim()) return;
    await apiFetch('/api/projects/brand-kits', {
      method: 'POST',
      body: JSON.stringify({ name: kitName.trim(), primaryColor: kitPrimary, accentColor: kitAccent }),
    });
    setKitName('');
    loadDashboard();
  }

  const usedMb = user ? (user.storageUsedBytes / (1024 * 1024)).toFixed(1) : '0';
  const sortedProjects = useMemo(() => {
    return [...projects].sort((a, b) => {
      if (sortBy === 'name') return a.title.localeCompare(b.title, undefined, { sensitivity: 'base' });
      if (sortBy === 'favorites') {
        const favoriteDelta = Number(b.isFavorite) - Number(a.isFavorite);
        if (favoriteDelta !== 0) return favoriteDelta;
      }
      return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
    });
  }, [projects, sortBy]);
  const quotaGb = user ? (user.storageQuotaBytes / (1024 * 1024 * 1024)).toFixed(1) : '5.0';

  return (
    <div className="min-h-screen flex bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Sidebar */}
      <aside className="hidden md:flex w-64 shrink-0 flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-panel)] p-4">
        <div className="px-2 py-1">
          <BrandLogo href="/dashboard" />
        </div>

        <button
          type="button"
          onClick={() => {
            setNewTitle('');
            setNewMode('autopilot');
            dialogRef.current?.showModal();
          }}
          className="mt-6 inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[var(--accent-hover)] transition-colors cursor-pointer"
        >
          <Plus className="h-4 w-4" />
          New Project
        </button>

        <nav className="mt-6 flex-1 space-y-1 text-sm">
          <button
            type="button"
            onClick={() => setView('projects')}
            className={`w-full flex items-center gap-2.5 rounded-lg px-3 py-2 text-left cursor-pointer ${
              view === 'projects' ? 'bg-[var(--accent-soft)] text-[var(--text-primary)] font-medium' : 'text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]'
            }`}
          >
            <Folder className="h-4 w-4" />
            Projects
          </button>
          <Link
            href="/studio/prompt-to-video"
            className="w-full flex items-center gap-2.5 rounded-lg px-3 py-2 text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
          >
            <Sparkles className="h-4 w-4 text-[var(--cyan)]" />
            Prompt to Video
          </Link>
          <button
            type="button"
            onClick={() => setView('brand-kits')}
            className={`w-full flex items-center gap-2.5 rounded-lg px-3 py-2 text-left cursor-pointer ${
              view === 'brand-kits' ? 'bg-[var(--accent-soft)] text-[var(--text-primary)] font-medium' : 'text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]'
            }`}
          >
            <Palette className="h-4 w-4" />
            Brand Kits
          </button>
          <button
            type="button"
            onClick={() => setView('trash')}
            className={`w-full flex items-center gap-2.5 rounded-lg px-3 py-2 text-left cursor-pointer ${
              view === 'trash' ? 'bg-[var(--accent-soft)] text-[var(--text-primary)] font-medium' : 'text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]'
            }`}
          >
            <Trash2 className="h-4 w-4" />
            Trash
          </button>
          <button
            type="button"
            onClick={() => setView('settings')}
            className={`w-full flex items-center gap-2.5 rounded-lg px-3 py-2 text-left cursor-pointer ${
              view === 'settings' ? 'bg-[var(--accent-soft)] text-[var(--text-primary)] font-medium' : 'text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]'
            }`}
          >
            <Settings className="h-4 w-4" />
            AI Memory & Settings
          </button>
          {user?.role === 'admin' && (
            <Link
              href="/admin"
              className="w-full flex items-center gap-2.5 rounded-lg px-3 py-2 text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
            >
              <Shield className="h-4 w-4 text-[var(--warning)]" />
              Admin Monitor
            </Link>
          )}
        </nav>

        <div className="border-t border-[var(--border-subtle)] pt-4 space-y-3">
          <div className="rounded-lg bg-[var(--bg-elevated)] p-3 text-xs">
            <div className="flex justify-between text-[var(--text-secondary)]">
              <span>Local Storage</span>
              <span>
                {usedMb} MB / {quotaGb} GB
              </span>
            </div>
            <div className="mt-2 h-1.5 rounded-full bg-[var(--bg-canvas)] overflow-hidden">
              <div
                className="h-full bg-[var(--accent)]"
                style={{
                  width: `${Math.min(100, user ? (user.storageUsedBytes / Math.max(1, user.storageQuotaBytes)) * 100 : 0)}%`,
                }}
              />
            </div>
          </div>
          <div className="flex items-center justify-between px-1 text-xs">
            <div className="truncate">
              <p className="font-medium truncate">{user?.name || 'Creator'}</p>
              <p className="text-[var(--text-muted)] truncate">{user?.email}</p>
            </div>
            <button
              type="button"
              onClick={() => {
                setStoredToken(null);
                router.push('/');
              }}
              title="Sign out"
              className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--danger)] cursor-pointer"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-panel)] px-6 py-3.5">
          <div className="flex items-center gap-3 md:hidden">
            <BrandLogo href="/dashboard" />
          </div>
          <div className="hidden md:block">
            <h1 className="text-lg font-semibold capitalize">{view.replace('-', ' ')}</h1>
          </div>
          <div className="flex items-center gap-3">
            <ThemeToggle />
            <button
              type="button"
              onClick={() => dialogRef.current?.showModal()}
              className="md:hidden inline-flex items-center gap-1 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-white"
            >
              <Plus className="h-3.5 w-3.5" />
              New
            </button>
          </div>
        </header>

        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] px-4 py-3 md:hidden">
          <select
            aria-label="Dashboard section"
            value={view}
            onChange={(event) => setView(event.currentTarget.value as typeof view)}
            className="min-h-10 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-3 text-sm text-[var(--text-primary)]"
          >
            <option value="projects">Projects</option>
            <option value="brand-kits">Brand Kits</option>
            <option value="trash">Trash</option>
            <option value="settings">AI Memory &amp; Settings</option>
          </select>
          <button
            type="button"
            onClick={() => {
              setStoredToken(null);
              router.push('/');
            }}
            className="min-h-10 rounded-lg px-3 text-sm text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]"
          >
            Sign out
          </button>
        </div>

        <main className="flex-1 px-4 py-6 sm:px-6 max-w-7xl w-full mx-auto space-y-8">
          {error && (
            <div role="alert" className="rounded-lg border border-[var(--danger)]/40 bg-[var(--danger)]/10 p-3 text-sm text-[var(--danger)]">
              {error}
            </div>
          )}

          {view === 'projects' && (
            <>
              {/* Creation Modes */}
              <section>
                <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  Start Creating
                </h2>
                <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {CREATION_MODES.map((m) =>
                    m.href ? (
                      <Link
                        key={m.id}
                        href={m.href}
                        className="flex items-start gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-4 hover:border-[var(--accent)] transition-colors"
                      >
                        <div className="rounded-lg bg-[var(--accent-soft)] p-2 text-[var(--accent-hover)]">
                          <m.icon className="h-5 w-5" />
                        </div>
                        <div>
                          <p className="text-sm font-semibold">{m.label}</p>
                          <p className="text-xs text-[var(--text-secondary)] mt-0.5">{m.desc}</p>
                        </div>
                      </Link>
                    ) : (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => {
                          setNewMode(m.id);
                          setNewAspect(m.id === 'shorts_reels' ? '9:16' : '16:9');
                          setNewTitle(`${m.label} Project`);
                          dialogRef.current?.showModal();
                        }}
                        className="flex items-start gap-3 text-left rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-4 hover:border-[var(--accent)] transition-colors cursor-pointer"
                      >
                        <div className="rounded-lg bg-[var(--accent-soft)] p-2 text-[var(--accent-hover)]">
                          <m.icon className="h-5 w-5" />
                        </div>
                        <div>
                          <p className="text-sm font-semibold">{m.label}</p>
                          <p className="text-xs text-[var(--text-secondary)] mt-0.5">{m.desc}</p>
                        </div>
                      </button>
                    )
                  )}
                </div>
              </section>

              {/* Search & Filter */}
              <section className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <search className="flex-1 min-w-[220px] max-w-sm">
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        loadDashboard();
                      }}
                      className="relative"
                    >
                      <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[var(--text-muted)]" />
                      <input
                        type="search"
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        placeholder="Search projects..."
                        className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-panel)] pl-9 pr-3 py-2 text-sm"
                      />
                    </form>
                  </search>
                  <div className="flex items-center gap-2">
                    {['All', 'General', 'Shorts & Reels', 'YouTube'].map((f) => (
                      <button
                        key={f}
                        type="button"
                        onClick={() => {
                          setFolderFilter(f);
                          setTimeout(loadDashboard, 0);
                        }}
                        className={`rounded-lg px-3 py-1.5 text-xs font-medium cursor-pointer ${
                          folderFilter === f
                            ? 'bg-[var(--accent)] text-white'
                            : 'bg-[var(--bg-panel)] border border-[var(--border-subtle)] text-[var(--text-secondary)]'
                        }`}
                      >
                        {f}
                      </button>
                    ))}
                    <label className="sr-only" htmlFor="project-sort">Sort projects</label>
                    <select
                      id="project-sort"
                      value={sortBy}
                      onChange={(event) => setSortBy(event.target.value as typeof sortBy)}
                      className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2.5 py-1.5 text-xs text-[var(--text-secondary)]"
                    >
                      <option value="recent">Recently edited</option>
                      <option value="favorites">Favorites first</option>
                      <option value="name">Name A–Z</option>
                    </select>
                  </div>
                </div>

                {/* Projects Grid */}
                {loading ? (
                  <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                    {[1, 2, 3].map((i) => (
                      <div key={i} className="h-44 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] animate-pulse-subtle" />
                    ))}
                  </div>
                ) : projects.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-panel)] p-12 text-center">
                    <Film className="mx-auto h-10 w-10 text-[var(--text-muted)]" />
                    <h3 className="mt-3 text-base font-semibold">No projects yet</h3>
                    <p className="mt-1 text-sm text-[var(--text-secondary)]">
                      Create your first video project or launch Prompt-to-Video Studio.
                    </p>
                    <button
                      type="button"
                      onClick={() => dialogRef.current?.showModal()}
                      className="mt-4 inline-flex items-center gap-2 rounded-lg bg-[var(--accent)] px-4 py-2 text-sm font-medium text-white cursor-pointer"
                    >
                      <Plus className="h-4 w-4" />
                      Create Project
                    </button>
                  </div>
                ) : (
                  <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                    {sortedProjects.map((p) => (
                      <div
                        key={p._id}
                        className="group flex flex-col justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-4 hover:border-[var(--border-strong)] transition-colors"
                      >
                        <ProjectThumbnail project={p} />
                        <div>
                          <div className="flex items-start justify-between gap-2">
                            {renamingId === p._id ? (
                              <form className="flex min-w-0 flex-1 items-center gap-1" onSubmit={(event) => { event.preventDefault(); void renameProject(p); }}>
                                <input
                                  autoFocus
                                  aria-label={`Rename ${p.title}`}
                                  value={renameValue}
                                  onChange={(event) => setRenameValue(event.target.value)}
                                  maxLength={120}
                                  className="min-w-0 flex-1 rounded border border-[var(--accent)] bg-[var(--bg-canvas)] px-2 py-1 text-sm"
                                />
                                <button type="submit" aria-label="Save project name" className="rounded p-1 text-[var(--success)] hover:bg-[var(--bg-elevated)] cursor-pointer"><CheckCircle2 className="h-4 w-4" /></button>
                                <button type="button" aria-label="Cancel rename" onClick={() => setRenamingId(null)} className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] cursor-pointer">×</button>
                              </form>
                            ) : (
                              <Link href={`/editor/${p._id}`} className="min-w-0 font-semibold text-sm hover:text-[var(--accent-hover)] line-clamp-1">
                                {p.title}
                              </Link>
                            )}
                            <button
                              type="button"
                              onClick={() => toggleFavorite(p)}
                              aria-label="Toggle favorite"
                              className="text-[var(--text-muted)] hover:text-yellow-400 cursor-pointer"
                            >
                              <Star className={`h-4 w-4 ${p.isFavorite ? 'fill-yellow-400 text-yellow-400' : ''}`} />
                            </button>
                          </div>
                          {renamingId !== p._id && (
                            <button
                              type="button"
                              onClick={() => { setRenamingId(p._id); setRenameValue(p.title); }}
                              title="Rename project"
                              aria-label={`Rename ${p.title}`}
                              className="mt-2 inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                            >
                              <Pencil className="h-3 w-3" /> Rename
                            </button>
                          )}
                          <p className="mt-1 text-xs text-[var(--text-muted)]">
                            {p.aspectRatio} • {p.mode.replace('_', ' ')} • v{p.activeVersionNumber} • {new Date(p.updatedAt).toLocaleDateString()}
                          </p>
                          {p.description && (
                            <p className="mt-2 text-xs text-[var(--text-secondary)] line-clamp-2">{p.description}</p>
                          )}
                        </div>

                        <div className="mt-4 pt-3 border-t border-[var(--border-subtle)] flex items-center justify-between">
                          <Link
                            href={`/editor/${p._id}`}
                            className="rounded-lg bg-[var(--accent-soft)] px-3 py-1.5 text-xs font-medium text-[var(--accent-hover)] hover:bg-[var(--accent)] hover:text-white transition-colors"
                          >
                            Open Editor
                          </Link>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => duplicateProject(p._id)}
                              title="Duplicate"
                              className="p-1.5 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                            >
                              <Copy className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => trashOrDelete(p)}
                              title="Move to Trash"
                              className="p-1.5 rounded text-[var(--text-muted)] hover:text-[var(--danger)] cursor-pointer"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </>
          )}

          {view === 'trash' && (
            <section className="space-y-4">
              <p className="text-sm text-[var(--text-secondary)]">Recover trashed projects or delete them permanently.</p>
              {projects.length === 0 ? (
                <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-8 text-center text-sm text-[var(--text-muted)]">
                  Trash is empty.
                </div>
              ) : (
                <div className="space-y-2">
                  {projects.map((p) => (
                    <div key={p._id} className="flex items-center justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-4">
                      <div>
                        <p className="text-sm font-medium">{p.title}</p>
                        <p className="text-xs text-[var(--text-muted)]">{p.aspectRatio} • {p.folder}</p>
                      </div>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => restoreProject(p._id)}
                          className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] px-3 py-1.5 text-xs hover:bg-[var(--bg-elevated)] cursor-pointer"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          Restore
                        </button>
                        <button
                          type="button"
                          onClick={() => trashOrDelete(p)}
                          className="rounded-lg bg-[var(--danger)]/15 px-3 py-1.5 text-xs text-[var(--danger)] cursor-pointer"
                        >
                          Delete Forever
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {view === 'brand-kits' && (
            <section className="space-y-6">
              <form onSubmit={createBrandKit} className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-5 flex flex-wrap items-end gap-4">
                <div>
                  <label className="block text-xs font-medium mb-1">Brand Kit Name</label>
                  <input
                    type="text"
                    required
                    value={kitName}
                    onChange={(e) => setKitName(e.target.value)}
                    placeholder="Creator Channel Kit"
                    className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Primary Color</label>
                  <input type="color" value={kitPrimary} onChange={(e) => setKitPrimary(e.target.value)} className="h-9 w-16 rounded cursor-pointer" />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Caption Accent</label>
                  <input type="color" value={kitAccent} onChange={(e) => setKitAccent(e.target.value)} className="h-9 w-16 rounded cursor-pointer" />
                </div>
                <button type="submit" className="rounded-lg bg-[var(--accent)] px-4 py-2 text-sm font-medium text-white cursor-pointer">
                  Save Brand Kit
                </button>
              </form>
              <div className="grid gap-4 sm:grid-cols-3">
                {brandKits.map((k) => (
                  <div key={k._id} className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-4">
                    <p className="font-semibold text-sm">{k.name}</p>
                    <div className="mt-3 flex items-center gap-2 text-xs text-[var(--text-secondary)]">
                      <span className="h-4 w-4 rounded" style={{ backgroundColor: k.primaryColor }} />
                      <span>{k.primaryColor}</span>
                      <span className="h-4 w-4 rounded ml-2" style={{ backgroundColor: k.accentColor }} />
                      <span>{k.accentColor}</span>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {view === 'settings' && user && (
            <section className="max-w-xl rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-6 space-y-4">
              <h2 className="text-base font-semibold">Personal AI Editor Memory</h2>
              <p className="text-xs text-[var(--text-secondary)]">
                Saved editing preferences guide future AI Autopilot plans.
              </p>
              <div className="space-y-3 text-sm">
                <div className="flex justify-between border-b border-[var(--border-subtle)] pb-2">
                  <span className="text-[var(--text-muted)]">Preferred Font</span>
                  <span>{user.aiMemory?.preferredFont || 'Inter'}</span>
                </div>
                <div className="flex justify-between border-b border-[var(--border-subtle)] pb-2">
                  <span className="text-[var(--text-muted)]">Preferred Caption Color</span>
                  <span>{user.aiMemory?.preferredCaptionColor || '#FFFFFF'}</span>
                </div>
                <div className="flex justify-between pb-2">
                  <span className="text-[var(--text-muted)]">Preferred Music Mood</span>
                  <span className="capitalize">{user.aiMemory?.preferredMusicStyle || 'cinematic'}</span>
                </div>
              </div>
            </section>
          )}
        </main>
      </div>

      {/* Native Accessible Modal Dialog for New Project */}
      <dialog ref={dialogRef} aria-labelledby="new-proj-title" className="w-full max-w-md">
        <form onSubmit={handleCreateProject} className="p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 id="new-proj-title" className="text-lg font-semibold">Create New Project</h2>
            <button
              type="button"
              onClick={() => dialogRef.current?.close()}
              className="text-sm text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              ✕
            </button>
          </div>
          <div>
            <label htmlFor="proj-title" className="block text-xs font-medium mb-1">Project Title</label>
            <input
              id="proj-title"
              type="text"
              required
              autoFocus
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="My YouTube Episode #1"
              className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm"
            />
          </div>
          <label className="block text-xs">
            Import FrameNex timeline (optional)
            <input type="file" accept=".json,application/json" className="mt-1 block w-full"
              onChange={(event) => setTimelineFile(event.target.files?.[0] ?? null)} />
            {timelineFile && <span className="block">Uses the timeline’s canvas and media already in your workspace.</span>}
          </label>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="proj-aspect" className="block text-xs font-medium mb-1">Aspect Ratio</label>
              <select
                id="proj-aspect"
                value={newAspect}
                onChange={(e) => setNewAspect(e.target.value as any)}
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm"
              >
                <option value="16:9">16:9 Landscape</option>
                <option value="9:16">9:16 Vertical (Shorts)</option>
                <option value="1:1">1:1 Square</option>
                <option value="4:5">4:5 Instagram</option>
                <option value="21:9">21:9 Cinema</option>
              </select>
            </div>
            <div>
              <label htmlFor="proj-folder" className="block text-xs font-medium mb-1">Folder</label>
              <input
                id="proj-folder"
                type="text"
                value={newFolder}
                onChange={(e) => setNewFolder(e.target.value)}
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => dialogRef.current?.close()}
              className="rounded-lg border border-[var(--border-subtle)] px-4 py-2 text-sm cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={creating}
              className="rounded-lg bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-white cursor-pointer"
            >
              {creating ? 'Creating...' : 'Open in Editor'}
            </button>
          </div>
        </form>
      </dialog>
    </div>
  );
}
