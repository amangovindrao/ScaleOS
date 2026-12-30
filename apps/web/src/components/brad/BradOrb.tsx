'use client';

import { useEffect, useRef } from 'react';

/**
 * Brad's mind: Ultron's classic neural web, a rotating sphere of glowing strands with sparks
 * running along them, drawn on a 2D canvas. `active` speeds it up while Brad listens or speaks.
 * Kept light: ~260 neurons, paused when the tab is hidden, still when the user prefers reduced motion.
 */
type Mesh = { pts: Float32Array; edges: Uint16Array; sparks: Float32Array };

function makeMesh(shell = 200, inner = 60, links = 3, sparks = 40): Mesh {
  const n = shell + inner;
  const pts = new Float32Array(n * 3);
  let s = 7;
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < n; i += 1) {
    let x: number, y: number, z: number, r: number;
    if (i < shell) {
      y = 1 - (i / (shell - 1)) * 2;
      const ring = Math.sqrt(1 - y * y);
      x = Math.cos(golden * i) * ring;
      z = Math.sin(golden * i) * ring;
      r = 0.72 + rnd() * 0.32;
    } else {
      const u = rnd() * 2 - 1,
        a = rnd() * Math.PI * 2,
        ring = Math.sqrt(1 - u * u);
      x = Math.cos(a) * ring;
      y = u;
      z = Math.sin(a) * ring;
      r = 0.08 + Math.pow(rnd(), 0.7) * 0.6;
    }
    pts.set([x * r, y * r, z * r], i * 3);
  }
  const edges: number[] = [];
  const seen = new Set<number>();
  for (let i = 0; i < n; i += 1) {
    const near: Array<[number, number]> = [];
    for (let j = 0; j < n; j += 1) {
      if (j === i) continue;
      const dx = (pts[i * 3] ?? 0) - (pts[j * 3] ?? 0);
      const dy = (pts[i * 3 + 1] ?? 0) - (pts[j * 3 + 1] ?? 0);
      const dz = (pts[i * 3 + 2] ?? 0) - (pts[j * 3 + 2] ?? 0);
      near.push([dx * dx + dy * dy + dz * dz, j]);
    }
    near.sort((a, b) => a[0] - b[0]);
    for (const [, j] of near.slice(0, links)) {
      const key = Math.min(i, j) * n + Math.max(i, j);
      if (!seen.has(key)) {
        seen.add(key);
        edges.push(i, j);
      }
    }
  }
  const sp = new Float32Array(sparks * 2);
  for (let k = 0; k < sparks; k += 1) {
    sp[k * 2] = Math.floor(rnd() * (edges.length / 2));
    sp[k * 2 + 1] = rnd();
  }
  return { pts, edges: Uint16Array.from(edges), sparks: sp };
}

let shared: Mesh | null = null;

export function BradOrb({
  size,
  active = false,
  level = 0,
}: {
  size: number;
  active?: boolean;
  level?: number;
}) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  const state = useRef({ active, level });
  useEffect(() => {
    state.current = { active, level };
  }, [active, level]);

  useEffect(() => {
    const canvas = ref.current;
    const g = canvas?.getContext('2d');
    if (!canvas || !g) return;
    shared ??= makeMesh();
    const mesh = shared;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = size * dpr;
    canvas.height = size * dpr;
    g.scale(dpr, dpr);
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const proj = new Float32Array((mesh.pts.length / 3) * 3);
    const col = '#ff3b1f';
    let frame = 0;

    const draw = (t: number) => {
      const { active: busy, level: voice } = state.current;
      const energy = Math.min(1, (busy ? 0.45 : 0.12) + voice);
      const c = size / 2;
      const R = size * 0.36 * (1 + 0.08 * Math.sin(t * 0.0006) + energy * 0.08);
      const ay = t * (busy ? 0.00045 : 0.00018);
      const ax = 0.35 + Math.sin(t * 0.00007) * 0.25;
      const cx = Math.cos(ax),
        sx = Math.sin(ax),
        cy = Math.cos(ay),
        sy = Math.sin(ay);
      for (let i = 0; i < mesh.pts.length / 3; i += 1) {
        const x0 = mesh.pts[i * 3] ?? 0,
          y0 = mesh.pts[i * 3 + 1] ?? 0,
          z0 = mesh.pts[i * 3 + 2] ?? 0;
        const x1 = x0 * cy + z0 * sy,
          z1 = -x0 * sy + z0 * cy;
        const y2 = y0 * cx - z1 * sx,
          z2 = y0 * sx + z1 * cx;
        const p = 3.2 / (3.2 - z2);
        proj[i * 3] = c + x1 * R * p;
        proj[i * 3 + 1] = c + y2 * R * p;
        proj[i * 3 + 2] = z2;
      }
      g.clearRect(0, 0, size, size);
      g.save();
      g.globalCompositeOperation = 'lighter';
      const halo = g.createRadialGradient(c, c, 0, c, c, R * 1.3);
      halo.addColorStop(0, `${col}66`);
      halo.addColorStop(0.5, `${col}1a`);
      halo.addColorStop(1, `${col}00`);
      g.fillStyle = halo;
      g.fillRect(0, 0, size, size);
      const lw = Math.max(0.5, R / 90);
      for (let layer = 0; layer < 3; layer += 1) {
        g.beginPath();
        for (let e = 0; e < mesh.edges.length; e += 2) {
          const a = mesh.edges[e] ?? 0,
            b = mesh.edges[e + 1] ?? 0;
          const z = ((proj[a * 3 + 2] ?? 0) + (proj[b * 3 + 2] ?? 0)) / 2;
          if ((z < -0.33 ? 0 : z < 0.33 ? 1 : 2) !== layer) continue;
          g.moveTo(proj[a * 3] ?? 0, proj[a * 3 + 1] ?? 0);
          g.lineTo(proj[b * 3] ?? 0, proj[b * 3 + 1] ?? 0);
        }
        g.strokeStyle = layer === 2 ? '#ffb59e' : col;
        g.globalAlpha = (0.2 + layer * 0.25) * (0.85 + energy * 0.5);
        g.lineWidth = lw * (0.6 + layer * 0.4);
        g.stroke();
      }
      const speed = 0.0004 + energy * 0.0025;
      g.fillStyle = '#ffffff';
      for (let k = 0; k < mesh.sparks.length; k += 2) {
        const e = (mesh.sparks[k] ?? 0) * 2;
        const u = ((mesh.sparks[k + 1] ?? 0) + t * speed) % 1;
        const a = mesh.edges[e] ?? 0,
          b = mesh.edges[e + 1] ?? 0;
        const x = (proj[a * 3] ?? 0) + ((proj[b * 3] ?? 0) - (proj[a * 3] ?? 0)) * u;
        const y = (proj[a * 3 + 1] ?? 0) + ((proj[b * 3 + 1] ?? 0) - (proj[a * 3 + 1] ?? 0)) * u;
        g.globalAlpha = 0.35 + (0.5 * ((proj[a * 3 + 2] ?? 0) + 1)) / 2;
        g.beginPath();
        g.arc(x, y, Math.max(0.4, lw * 1.2), 0, Math.PI * 2);
        g.fill();
      }
      const r = R * (0.24 + energy * 0.25 + 0.02 * Math.sin(t / 500));
      const core = g.createRadialGradient(c, c, 0, c, c, r);
      core.addColorStop(0, '#ffffff');
      core.addColorStop(0.25, '#ffd2b8cc');
      core.addColorStop(0.6, `${col}55`);
      core.addColorStop(1, `${col}00`);
      g.globalAlpha = 0.9;
      g.fillStyle = core;
      g.beginPath();
      g.arc(c, c, r, 0, Math.PI * 2);
      g.fill();
      g.restore();
    };

    if (reduced) {
      draw(0);
      return;
    }
    const view = canvas.ownerDocument.defaultView ?? window;
    const doc = canvas.ownerDocument;
    const loop = (t: number) => {
      if (!doc.hidden) draw(t);
      frame = view.requestAnimationFrame(loop);
    };
    frame = view.requestAnimationFrame(loop);
    return () => view.cancelAnimationFrame(frame);
  }, [size]);

  return (
    <canvas
      ref={ref}
      style={{ width: size, height: size, pointerEvents: 'none' }}
      aria-hidden="true"
    />
  );
}
