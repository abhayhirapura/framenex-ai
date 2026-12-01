import Link from 'next/link';
import { BrandLogo } from '@/components/Logo';

export default function PrivacyPlaceholderPage() {
  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <header className="border-b border-[var(--border-subtle)] px-6 py-4">
        <BrandLogo />
      </header>
      <main className="mx-auto max-w-3xl px-4 py-12 space-y-4">
        <span className="inline-block rounded bg-[var(--warning)]/15 px-2.5 py-1 text-xs font-semibold text-[var(--warning)]">
          Placeholder Pending Legal Review
        </span>
        <h1 className="text-3xl font-semibold">Privacy Policy (Draft)</h1>
        <p className="text-sm text-[var(--text-secondary)] leading-relaxed">
          This document is a placeholder clearly marked for formal legal review before public commercial
          deployment. FrameNex AI keeps uploaded user media private by default, isolates project and asset
          records by authenticated owner, and deletes media files when users remove assets or delete accounts.
        </p>
        <Link href="/" className="inline-block text-sm text-[var(--accent-hover)] hover:underline">
          ← Back to home
        </Link>
      </main>
    </div>
  );
}
