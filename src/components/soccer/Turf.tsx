import React from 'react';

export type Point = [number, number];

/* Cancha en perspectiva: (u, v) van de 0 a 1 a lo largo y a lo ancho del campo. */
export const project = (u: number, v: number): Point => {
  const top = 250, bottom = 348, y0 = 16, y1 = 246;
  const q = (v * top) / (bottom * (1 - v) + v * top);
  return [180 + (u - 0.5) * (top + (bottom - top) * q), y0 + (y1 - y0) * q];
};
export const path = (pts: Point[]) =>
  pts.map((pt, i) => (i ? 'L' : 'M') + project(...pt).map((n) => n.toFixed(1)).join(' ')).join('');
export const rect = (a: number, b: number, c: number, d: number) => path([[a, b], [c, b], [c, d], [a, d], [a, b]]);
const arc = (cx: number, cy: number, rx: number, ry: number, from: number, to: number) =>
  path(Array.from({ length: 41 }, (_, i): Point => {
    const t = from + ((to - from) * i) / 40;
    return [cx + rx * Math.cos(t), cy + ry * Math.sin(t)];
  }));
const goal = (u: number, dir: number) => {
  const a = project(u, 0.42), b = project(u, 0.58), h = 26, k = dir * 11;
  return `M${a[0]} ${a[1]}v${-h}L${b[0]} ${b[1] - h}v${h}M${a[0]} ${a[1] - h}l${k} 5v${h - 5}M${b[0]} ${b[1] - h}l${k} 5v${h - 5}M${a[0] + k} ${a[1] - h + 5}L${b[0] + k} ${b[1] - h + 5}`;
};
const LINES =
  rect(0, 0, 1, 1) + path([[0.5, 0], [0.5, 1]]) + arc(0.5, 0.5, 0.087, 0.135, 0, 2 * Math.PI) +
  rect(0, 0.2, 0.157, 0.8) + rect(0.843, 0.2, 1, 0.8) + rect(0, 0.365, 0.052, 0.635) + rect(0.948, 0.365, 1, 0.635) +
  arc(0.105, 0.5, 0.087, 0.135, -0.93, 0.93) + arc(0.895, 0.5, 0.087, 0.135, Math.PI - 0.93, Math.PI + 0.93);
export const BOARD_EDGE = ([[-0.03, -0.05], [1.03, -0.05], [1.03, 1.03], [-0.03, 1.03]] as Point[]).map((pt) => project(...pt).join(' '));

/** Césped, líneas y arcos. Lo que va encima se dibuja como hijo del mismo SVG. */
export const Turf: React.FC<{ children?: React.ReactNode }> = ({ children }) => (
  <svg viewBox="0 0 360 262" fill="none" aria-hidden="true">
    <defs>
      <linearGradient id="gx-light" x1="0" y1="0" x2="0" y2="1">
        <stop stopColor="#000" stopOpacity=".38" /><stop offset=".45" stopColor="#fff" stopOpacity=".07" /><stop offset="1" stopColor="#fff" stopOpacity=".13" />
      </linearGradient>
    </defs>
    <path d={`M${BOARD_EDGE.join('L')}Z`} fill="#2c5a34" />
    <path d={`M${BOARD_EDGE[3]}L${BOARD_EDGE[2]}l-3 9H${project(-0.03, 1.03)[0] + 3}Z`} fill="#1c3b22" />
    {Array.from({ length: 10 }, (_, i) => (
      <path key={i} d={rect(i / 10, 0, (i + 1) / 10, 1)} fill={i % 2 ? '#376e3e' : '#3f7a45'} />
    ))}
    <path d={rect(0, 0, 1, 1)} fill="url(#gx-light)" />
    <path d={LINES} stroke="#fffc" strokeWidth="1.6" />
    <path d={goal(0, -1) + goal(1, 1)} stroke="#fff" strokeWidth="2" />
    {children}
  </svg>
);
