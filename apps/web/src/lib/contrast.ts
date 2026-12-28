/** WCAG 2.x relative luminance and contrast ratio for #rrggbb colours. */

function channel(value: number): number {
  const c = value / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

export function relativeLuminance(hex: string): number {
  const match = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!match) throw new Error(`Expected a #rrggbb colour, got "${hex}"`);
  const n = parseInt(match[1]!, 16);
  const r = channel((n >> 16) & 255);
  const g = channel((n >> 8) & 255);
  const b = channel(n & 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x) as [
    number,
    number,
  ];
  return (hi + 0.05) / (lo + 0.05);
}

/** Reads `--s-*: value;` declarations from the first `:root { … }` block and resolves var() aliases. */
export function parseRootTokens(css: string): Record<string, string> {
  const start = css.indexOf(':root');
  if (start < 0) return {};
  const open = css.indexOf('{', start);
  const close = css.indexOf('\n}', open);
  const body = css.slice(open + 1, close);
  const raw: Record<string, string> = {};
  for (const match of body.matchAll(/(--s-[a-z0-9-]+)\s*:\s*([^;]+);/gi)) {
    raw[match[1]!] = match[2]!.trim();
  }
  const resolve = (value: string, depth = 0): string => {
    const alias = /^var\((--s-[a-z0-9-]+)\)$/i.exec(value);
    if (!alias || depth > 5) return value;
    const target = raw[alias[1]!];
    return target ? resolve(target, depth + 1) : value;
  };
  const resolved: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw)) resolved[key] = resolve(value);
  return resolved;
}
