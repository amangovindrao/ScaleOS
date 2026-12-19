'use client';

import { useSyncExternalStore, type ButtonHTMLAttributes } from 'react';
import { cn } from '../cn';
import {
  applyThemeClass,
  nextTheme,
  readStoredTheme,
  resolveTheme,
  storeThemePreference,
  subscribeToTheme,
  type ThemePreference,
} from '../theme';

const LABELS: Record<ThemePreference, string> = {
  light: 'Light',
  dark: 'Dark',
  system: 'System',
};

function getServerPreference(): ThemePreference {
  return 'system';
}

export function ThemeToggle({ className, ...rest }: ButtonHTMLAttributes<HTMLButtonElement>) {
  const preference = useSyncExternalStore(subscribeToTheme, readStoredTheme, getServerPreference);

  function handleClick() {
    const next = nextTheme(preference);
    storeThemePreference(next);
    const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    applyThemeClass(document.documentElement, resolveTheme(next, prefersDark));
  }

  return (
    <button
      type="button"
      onClick={handleClick}
      aria-label={`Theme: ${LABELS[preference]}. Switch to ${LABELS[nextTheme(preference)]}.`}
      className={cn(
        'inline-flex h-9 items-center gap-2 rounded-md border border-border-strong bg-surface px-3 text-sm text-text-muted',
        'hover:bg-surface-subtle hover:text-text',
        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring',
        className,
      )}
      {...rest}
    >
      <span aria-hidden="true">Theme</span>
      <span className="font-medium text-text">{LABELS[preference]}</span>
    </button>
  );
}
