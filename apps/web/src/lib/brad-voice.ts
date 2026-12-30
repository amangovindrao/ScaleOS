/**
 * Ultron's voice effect, applied in the browser after decoding: metallic resonance (comb at
 * ~118 Hz), a second voice 21 ms late, a low boost under 260 Hz and a faint 46 Hz ring.
 * Same formula as OpenUltron's ultron_voice.fx().
 */
export function ultronFx(input: Float32Array, sampleRate: number, amount = 1): Float32Array {
  const n = input.length;
  if (amount <= 0) return input;
  const d = Math.floor(sampleRate * 0.0085);
  const comb = new Float32Array(n);
  for (let i = 0; i < n; i += 1)
    comb[i] = (input[i] ?? 0) + 0.5 * (i >= d ? (comb[i - d] ?? 0) : 0);
  const late = Math.floor(sampleRate * 0.021);
  const w = Math.tan((Math.PI * 260) / sampleRate);
  const k = 1 + Math.SQRT2 * w + w * w;
  const b0 = (w * w) / k;
  const a1 = (2 * (w * w - 1)) / k;
  const a2 = (1 - Math.SQRT2 * w + w * w) / k;
  let x1 = 0,
    x2 = 0,
    y1 = 0,
    y2 = 0;
  const out = new Float32Array(n);
  let peak = 0;
  for (let i = 0; i < n; i += 1) {
    const x = input[i] ?? 0;
    const low = b0 * x + 2 * b0 * x1 + b0 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = low;
    const v =
      x +
      amount *
        (0.32 * (comb[i] ?? 0) +
          0.28 * (i >= late ? (input[i - late] ?? 0) : 0) +
          0.55 * low +
          0.12 * x * Math.sin((2 * Math.PI * 46 * i) / sampleRate));
    out[i] = v;
    peak = Math.max(peak, Math.abs(v));
  }
  const scale = peak > 0 ? 0.9 / peak : 1;
  for (let i = 0; i < n; i += 1) out[i] = (out[i] ?? 0) * scale;
  return out;
}
