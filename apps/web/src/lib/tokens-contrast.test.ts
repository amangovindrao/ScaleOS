import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { contrastRatio, parseRootTokens } from './contrast';

const css = readFileSync(
  new URL('../../../../packages/ui/src/tokens.css', import.meta.url),
  'utf8',
);
const tokens = parseRootTokens(css);

function color(name: string): string {
  const value = tokens[`--s-color-${name}`];
  if (!value) throw new Error(`Missing token --s-color-${name}`);
  return value;
}

/** [foreground, background] pairs for text: WCAG 2.2 AA 1.4.3 needs 4.5:1. */
const TEXT_PAIRS: Array<[string, string]> = [
  ['text', 'surface'],
  ['text', 'background'],
  ['text', 'surface-subtle'],
  ['text-muted', 'surface'],
  ['text-muted', 'background'],
  ['text-muted', 'surface-subtle'],
  ['text-subtle', 'surface'],
  ['text-subtle', 'background'],
  ['text-subtle', 'surface-subtle'],
  ['primary', 'surface'],
  ['primary', 'background'],
  ['primary', 'primary-soft'],
  ['primary-hover', 'primary-soft'],
  ['primary-text', 'primary'],
  ['primary-text', 'primary-hover'],
  ['paid', 'surface'],
  ['paid', 'background'],
  ['paid', 'paid-soft'],
  ['due', 'surface'],
  ['due', 'background'],
  ['due', 'due-soft'],
  ['overdue', 'surface'],
  ['overdue', 'background'],
  ['overdue', 'overdue-soft'],
  ['info', 'info-soft'],
  ['surface', 'danger-fill'],
];

/** Controls, focus indicators and meaningful graphics: WCAG 2.2 AA 1.4.11 needs 3:1. */
const NON_TEXT_PAIRS: Array<[string, string]> = [
  ['border-strong', 'surface'],
  ['border-strong', 'background'],
  ['border-strong', 'surface-subtle'],
  ['focus-ring', 'surface'],
  ['focus-ring', 'background'],
  ['focus-ring', 'primary-soft'],
  ['proposed-fill', 'surface'],
  ['primary', 'surface'],
  ['due-fill', 'surface'],
  ['paid-fill', 'surface'],
  ['overdue-fill', 'surface'],
];

describe('design token contrast (WCAG 2.2 AA)', () => {
  it('parses the light tokens', () => {
    expect(color('background')).toBe('#f4f7fc');
    expect(color('surface')).toBe('#ffffff');
    expect(color('text')).toBe('#17213a');
    expect(color('primary')).toBe('#2f55e6');
  });

  it('keeps the requested brand values as fills', () => {
    expect(color('paid-fill')).toBe('#0f8a5f');
    expect(color('due-fill')).toBe('#b86e00');
    expect(color('overdue-fill')).toBe('#c9364f');
  });

  it.each(TEXT_PAIRS)('%s text on %s is at least 4.5:1', (fg, bg) => {
    expect(contrastRatio(color(fg), color(bg))).toBeGreaterThanOrEqual(4.5);
  });

  it.each(NON_TEXT_PAIRS)('%s on %s is at least 3:1', (fg, bg) => {
    expect(contrastRatio(color(fg), color(bg))).toBeGreaterThanOrEqual(3);
  });
});
