import Link from 'next/link';
import { BrandLogo } from '@/components/Logo';

export default function TermsPlaceholderPage() {
  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <header className="border-b border-[var(--border-subtle)] px-6 py-4">
        <BrandLogo />
      </header>
      <main className="mx-auto max-w-3xl px-4 py-12 space-y-4">
        <span className="inline-block rounded bg-[var(--warning)]/15 px-2.5 py-1 text-xs font-semibold text-[var(--warning)]">
          Placeholder Pending Legal Review
        </span>
        <h1 className="text-3xl font-semibold">Terms of Service (Draft)</h1>
        <p className="text-sm text-[var(--text-secondary)] leading-relaxed">
          This document is a placeholder clearly marked for formal legal review prior to commercial launch.
          Users retain ownership of uploaded footage and exported outputs and must only process media or voice
          likenesses they are authorized to use.
        </p>
        <Link href="/" className="inline-block text-sm text-[var(--accent-hover)] hover:underline">
          ← Back to home
        </Link>
      </main>
    </div>
  );
}
