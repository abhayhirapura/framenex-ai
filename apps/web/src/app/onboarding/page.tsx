'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ArrowRight, Check, Sparkles } from 'lucide-react';
import { BrandLogo } from '@/components/Logo';
import { apiFetch } from '@/lib/api';

const VIDEO_TYPES = ['YouTube Videos', 'Reels / Shorts', 'Podcasts', 'Product Ads', 'Tutorials / Courses', 'Storytelling'];
const PLATFORMS = ['YouTube', 'Instagram', 'TikTok', 'LinkedIn', 'X / Twitter'];
const STYLES = ['cinematic', 'motivational', 'professional', 'documentary', 'minimalist', 'fast-paced'];

export default function OnboardingPage() {
  const router = useRouter();
  const [videoTypes, setVideoTypes] = useState<string[]>(['YouTube Videos']);
  const [experienceLevel, setExperienceLevel] = useState<'beginner' | 'intermediate' | 'pro'>('beginner');
  const [platforms, setPlatforms] = useState<string[]>(['YouTube', 'Instagram']);
  const [preferredLanguage, setPreferredLanguage] = useState<'en' | 'hi' | 'hinglish'>('en');
  const [preferredStyle, setPreferredStyle] = useState('cinematic');
  const [saving, setSaving] = useState(false);

  const toggleItem = (list: string[], setList: (v: string[]) => void, item: string) => {
    setList(list.includes(item) ? list.filter((x) => x !== item) : [...list, item]);
  };

  async function submitOnboarding(skipped: boolean) {
    setSaving(true);
    try {
      await apiFetch('/api/auth/onboarding', {
        method: 'PUT',
        body: JSON.stringify({
          skipped,
          videoTypes,
          experienceLevel,
          platforms,
          preferredLanguage,
          preferredStyle,
        }),
      });
      router.push('/dashboard');
    } catch {
      router.push('/dashboard');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <header className="flex items-center justify-between border-b border-[var(--border-subtle)] px-6 py-4">
        <BrandLogo href="/dashboard" />
        <button
          type="button"
          onClick={() => submitOnboarding(true)}
          className="text-sm text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
        >
          Skip onboarding →
        </button>
      </header>

      <main className="mx-auto max-w-2xl px-4 py-12">
        <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[var(--accent-hover)]">
          <Sparkles className="h-4 w-4" />
          Personalize Your AI Director
        </div>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight">Tell us how you create</h1>
        <p className="mt-1.5 text-sm text-[var(--text-secondary)]">
          These preferences configure your default AI editing memory. You can update them anytime.
        </p>

        <div className="mt-8 space-y-8 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-6">
          <div>
            <h2 className="text-sm font-semibold">1. What type of videos do you create?</h2>
            <div className="mt-3 flex flex-wrap gap-2">
              {VIDEO_TYPES.map((t) => {
                const active = videoTypes.includes(t);
                return (
                  <button
                    key={t}
                    type="button"
                    onClick={() => toggleItem(videoTypes, setVideoTypes, t)}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium cursor-pointer ${
                      active
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--text-primary)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]'
                    }`}
                  >
                    {active && <Check className="h-3.5 w-3.5 text-[var(--accent-hover)]" />}
                    {t}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <h2 className="text-sm font-semibold">2. What is your editing experience?</h2>
            <div className="mt-3 grid grid-cols-3 gap-2.5">
              {(['beginner', 'intermediate', 'pro'] as const).map((lvl) => (
                <button
                  key={lvl}
                  type="button"
                  onClick={() => setExperienceLevel(lvl)}
                  className={`rounded-lg border px-3 py-2.5 text-xs font-medium capitalize cursor-pointer ${
                    experienceLevel === lvl
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--text-primary)]'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]'
                  }`}
                >
                  {lvl}
                </button>
              ))}
            </div>
          </div>

          <div>
            <h2 className="text-sm font-semibold">3. Which platforms do you publish to?</h2>
            <div className="mt-3 flex flex-wrap gap-2">
              {PLATFORMS.map((p) => {
                const active = platforms.includes(p);
                return (
                  <button
                    key={p}
                    type="button"
                    onClick={() => toggleItem(platforms, setPlatforms, p)}
                    className={`rounded-lg border px-3 py-1.5 text-xs font-medium cursor-pointer ${
                      active
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--text-primary)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]'
                    }`}
                  >
                    {p}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid gap-6 sm:grid-cols-2">
            <div>
              <label htmlFor="lang" className="block text-sm font-semibold">
                4. Preferred language
              </label>
              <select
                id="lang"
                value={preferredLanguage}
                onChange={(e) => setPreferredLanguage(e.target.value as 'en' | 'hi' | 'hinglish')}
                className="mt-2 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm"
              >
                <option value="en">English</option>
                <option value="hi">Hindi (हिन्दी)</option>
                <option value="hinglish">Hinglish</option>
              </select>
            </div>
            <div>
              <label htmlFor="style" className="block text-sm font-semibold">
                5. Preferred editing style
              </label>
              <select
                id="style"
                value={preferredStyle}
                onChange={(e) => setPreferredStyle(e.target.value)}
                className="mt-2 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm capitalize"
              >
                {STYLES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex items-center justify-end gap-3 pt-2 border-t border-[var(--border-subtle)]">
            <button
              type="button"
              onClick={() => submitOnboarding(true)}
              className="rounded-lg border border-[var(--border-subtle)] px-4 py-2 text-sm text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              Skip
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => submitOnboarding(false)}
              className="inline-flex items-center gap-2 rounded-lg bg-[var(--accent)] px-5 py-2 text-sm font-semibold text-white hover:bg-[var(--accent-hover)] cursor-pointer"
            >
              Continue to Studio
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      </main>
    </div>
  );
}
