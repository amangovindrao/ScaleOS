import Link from 'next/link';
import type { ReactNode } from 'react';

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-background px-4 py-10">
      <Link
        href="/login"
        className="mb-6 flex items-center gap-2 focus-visible:outline-2 focus-visible:outline-focus-ring"
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/brand/logo-mark.svg"
          alt=""
          width={36}
          height={36}
          aria-hidden="true"
          className="h-9 w-9 shrink-0 rounded-[10px] shadow-button"
        />
        <span className="font-display text-lg font-bold tracking-tight text-text">
          Scale<span className="text-primary">Os</span>
        </span>
      </Link>
      <div className="w-full max-w-md rounded-lg border border-border bg-surface p-6 shadow-sm sm:p-8">
        {children}
      </div>
      <p className="mt-6 text-xs text-text-subtle">One workspace for every agency team.</p>
    </div>
  );
}
