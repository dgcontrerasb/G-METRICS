import React, { useId } from 'react';
import { BOARD_EDGE, path, project, rect, type Point } from '../soccer/Turf';

/* Medidas oficiales en pies: 94 de largo por 50 de ancho. El centro del aro queda a 5.25 de la línea de fondo. */
const LENGTH = 94;
const WIDTH = 50;
const HOOP = 5.25;

const arc = (cx: number, cy: number, r: number, from: number, to: number) =>
  path(Array.from({ length: 41 }, (_, i): Point => {
    const t = from + ((to - from) * i) / 40;
    return [(cx + r * Math.cos(t)) / LENGTH, (cy + r * Math.sin(t)) / WIDTH];
  }));

const half = (right: boolean) => {
  const u = (feet: number) => (right ? LENGTH - feet : feet) / LENGTH;
  const x = (feet: number) => (right ? LENGTH - feet : feet);
  const face = right ? Math.PI : 0;
  const three = Math.asin(22 / 23.75);
  return (
    path([[u(0), 0.06], [u(14.2), 0.06]]) + path([[u(0), 0.94], [u(14.2), 0.94]]) +
    arc(x(HOOP), 25, 23.75, face - three, face + three) +
    rect(u(0), 0.34, u(19), 0.66) +
    arc(x(19), 25, 6, face - Math.PI / 2, face + Math.PI / 2) +
    arc(x(HOOP), 25, 4, face - Math.PI / 2, face + Math.PI / 2)
  );
};
const LINES = rect(0, 0, 1, 1) + path([[0.5, 0], [0.5, 1]]) + arc(47, 25, 6, 0, 2 * Math.PI) + half(false) + half(true);

const Hoop: React.FC<{ right?: boolean }> = ({ right }) => {
  const d = right ? -1 : 1;
  const [x, y] = project((right ? LENGTH - 4 : 4) / LENGTH, 0.5);
  const [baseX, baseY] = project(right ? 1 : 0, 0.5);
  return (
    <>
      <path d={`M${baseX - d * 7} ${baseY}V${y - 44}L${x} ${y - 46}`} stroke="#2a2f32" strokeWidth="3.5" />
      <path d={`M${x} ${y - 62}l${d} 0v24`} stroke="#f3eee4" strokeWidth="4" />
      <ellipse cx={x + d * 8} cy={y - 40} rx="7" ry="2.6" stroke="#e08a3c" strokeWidth="2" />
      <path d={`M${x + d * 8 - 6} ${y - 39}l2.5 10h7l2.5-10`} stroke="#fffa" />
    </>
  );
};

const PLANKS = ['#7a573a', '#745236', '#7f5c3e', '#775538'];
const paint = (color: string) => ({ fill: `color-mix(in srgb, ${color} 45%, #3a2a1c)` });

/** Punto de un tiro sobre la cancha: el local ataca hacia la derecha y el visitante hacia la izquierda. */
export const shotPoint = (side: 0 | 1, x: number, y: number): Point => {
  const u = (HOOP + y) / LENGTH;
  const v = x / WIDTH;
  return side === 0 ? project(1 - u, v) : project(u, 1 - v);
};

/** Piso de madera con la zona de cada equipo en su color. Lo que va encima se dibuja como hijo del mismo SVG. */
export const Parquet: React.FC<{ home: string; away: string; children?: React.ReactNode }> = ({ home, away, children }) => {
  const light = useId();
  return (
    <svg viewBox="0 0 360 262" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id={light} x1="0" y1="0" x2="0" y2="1">
          <stop stopColor="#000" stopOpacity=".34" /><stop offset=".5" stopColor="#fff" stopOpacity=".05" /><stop offset="1" stopColor="#fff" stopOpacity=".12" />
        </linearGradient>
      </defs>
      <path d={`M${BOARD_EDGE.join('L')}Z`} fill="#3a2a1c" />
      <path d={`M${BOARD_EDGE[3]}L${BOARD_EDGE[2]}l-3 9H${project(-0.03, 1.03)[0] + 3}Z`} fill="#241910" />
      {Array.from({ length: 20 }, (_, i) => <path key={i} d={rect(0, i / 20, 1, (i + 1) / 20)} fill={PLANKS[(i * 7) % 4]} />)}
      <path d={rect(0, 0.34, 19 / LENGTH, 0.66)} style={paint(away)} />
      <path d={rect(75 / LENGTH, 0.34, 1, 0.66)} style={paint(home)} />
      <path d={rect(0, 0, 1, 1)} fill={`url(#${light})`} />
      <path d={LINES} stroke="#fff3dccc" strokeWidth="1.4" />
      {children}
      <Hoop /><Hoop right />
    </svg>
  );
};
