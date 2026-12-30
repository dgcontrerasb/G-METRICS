// La pizarra de tiza que se dibuja sola y luego se vuelve cancha.
import * as T from 'three';
import { canvas, clamp, fitFont, rnd } from './kit.js';

/** Medidas de la pizarra: de pie en el teléfono, acostada en el computador. s = metros de pizarra por metro de cancha. */
export const boardSpec = (tall) => (tall ? { w: 1.72, h: 3.1, s: 0.0193, tall } : { w: 5.4, h: 3.1, s: 0.0335, tall });

/** Todos los trazos van en una sola imagen: el rojo guarda en qué momento aparece cada uno y el verde si es dorado. */
export function drawBoard({ w, h, s, tall }, rough, M) {
  const px = tall ? 620 : 380, cw = Math.round(w * px), ch = Math.round(h * px), k = s * px;
  const base = canvas(Math.round(cw / 4), Math.round(ch / 4), (g) => {
    g.scale(0.25, 0.25);
    g.fillStyle = '#20282a'; g.fillRect(0, 0, cw, ch);
    for (let i = 0; i < 46; i++) {
      const x = rnd() * cw, y = rnd() * ch, r = 60 + rnd() * 260, q = g.createRadialGradient(x, y, 0, x, y, r);
      const c = rnd() > 0.45 ? '205,215,210' : '8,12,12'; q.addColorStop(0, `rgba(${c},.085)`); q.addColorStop(1, `rgba(${c},0)`);
      g.fillStyle = q; g.fillRect(x - r, y - r, r * 2, r * 2);
    }
    g.lineCap = 'round';
    for (let i = 0; i < 26; i++) {
      g.strokeStyle = `rgba(215,225,220,${rnd() * 0.05})`; g.lineWidth = 20 + rnd() * 60; const x = rnd() * cw, y = rnd() * ch;
      g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + rnd() * 300 - 150, y + rnd() * 80 - 40, x + rnd() * 500 - 250, y + rnd() * 60 - 30); g.stroke();
    }
  });
  const c = document.createElement('canvas'); c.width = cw; c.height = ch;
  const g = c.getContext('2d'); g.lineCap = g.lineJoin = 'round';
  // Cancha: x a lo largo, z a lo ancho. En el teléfono, el largo va hacia arriba.
  const P = (x, z) => (tall ? [cw / 2 + z * k, ch / 2 - x * k] : [cw / 2 + x * k, ch / 2 + z * k]);
  const ink = (t, gold) => `rgb(${Math.round(clamp(t) * 250)},${gold ? 255 : 0},0)`;
  function stroke(pts, t0, t1, width = 0.34, gold = false) {
    g.lineWidth = Math.max(2.5, width * k);
    let total = 0; const at = [0];
    for (let i = 1; i < pts.length; i++) at.push((total += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])));
    for (let i = 1; i < pts.length; i++) {
      const n = Math.max(1, Math.ceil((at[i] - at[i - 1]) / 14));
      for (let j = 0; j < n; j++) {
        const m = (q) => [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * q, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * q];
        const a = m(j / n), b = m((j + 1) / n);
        g.strokeStyle = ink(t0 + (t1 - t0) * ((at[i - 1] + (at[i] - at[i - 1]) * (j / n)) / total), gold);
        g.beginPath(); g.moveTo(...a); g.lineTo(...b); g.stroke();
      }
    }
  }
  const poly = (list, ...r) => stroke(list.map((q) => P(...q)), ...r);
  const arc = (x, z, r, a, b) => Array.from({ length: 49 }, (_, i) => { const t = a + ((b - a) * i) / 48; return [x + Math.cos(t) * r, z + Math.sin(t) * r]; });
  const wood = M.id === 'baloncesto', Z = wood ? 27.9 : 34;
  poly([[-52.5, -Z], [52.5, -Z], [52.5, Z], [-52.5, Z], [-52.5, -Z]], 0, 0.22);
  poly([[0, -Z], [0, Z]], 0.14, 0.22); poly(arc(0, 0, wood ? 8.6 : 9.15, 0, Math.PI * 2), 0.18, 0.3);
  for (const d of [-1, 1]) {
    if (wood) {
      const c = Math.PI * (d > 0 ? 1 : 0), three = arc(d * 46.7, 0, 26.5, c - d * 1.19, c + d * 1.19);
      poly([[d * 52.5, three[0][1]], ...three, [d * 52.5, three[48][1]]], 0.2, 0.36);
      poly([[d * 52.5, -8.94], [d * 31.3, -8.94], [d * 31.3, 8.94], [d * 52.5, 8.94]], 0.24, 0.34);
      poly(arc(d * 31.3, 0, 6.7, c - Math.PI / 2, c + Math.PI / 2), 0.32, 0.38); poly(arc(d * 46.7, 0, 1.3, 0, Math.PI * 2), 0.34, 0.38);
      continue;
    }
    poly([[d * 52.5, -20.15], [d * 36, -20.15], [d * 36, 20.15], [d * 52.5, 20.15]], 0.22, 0.34);
    poly([[d * 52.5, -9.15], [d * 47, -9.15], [d * 47, 9.15], [d * 52.5, 9.15]], 0.28, 0.36);
    poly(arc(d * 41.5, 0, 9.15, d > 0 ? Math.PI - 0.925 : -0.925, d > 0 ? Math.PI + 0.925 : 0.925), 0.32, 0.38);
  }
  // Flechas de ataque y marcas donde luego aparecen los pronósticos.
  function arrow(a, b, c2, t0, t1) {
    const pts = Array.from({ length: 30 }, (_, i) => { const t = i / 29, u = 1 - t; return [u * u * a[0] + 2 * u * t * c2[0] + t * t * b[0], u * u * a[1] + 2 * u * t * c2[1] + t * t * b[1]]; });
    poly(pts, t0, t1, 0.55, true);
    const an = Math.atan2(b[1] - pts[26][1], b[0] - pts[26][0]);
    poly([[b[0] - Math.cos(an - 0.5) * 4, b[1] - Math.sin(an - 0.5) * 4], b, [b[0] - Math.cos(an + 0.5) * 4, b[1] - Math.sin(an + 0.5) * 4]], t1, t1 + 0.03, 0.55, true);
  }
  if (wood) { arrow([-8, -19], [40, -4], [24, -27], 0.56, 0.66); arrow([12, 19], [-40, 4], [-22, 26], 0.62, 0.72); }
  else { arrow([-17, -9], [32, -9], [8, -27], 0.56, 0.66); arrow([18, 9], [-30, 8], [-6, 27], 0.62, 0.72); }
  M.topics.forEach(({ at: [x, z] }, i) => {
    const t = 0.74 + i * 0.04, r = 2.1;
    poly([[x - r, z - r], [x + r, z + r]], t, t + 0.02, 0.6, true); poly([[x - r, z + r], [x + r, z - r]], t + 0.02, t + 0.04, 0.6, true);
  });
  function text(str, x, y, size, t0, t1, gold, align = 'left', max = cw * 0.86) {
    fitFont(g, str, size, max); g.textAlign = 'left'; g.textBaseline = 'middle';
    const m = g.measureText(str).width, left = align === 'center' ? x - m / 2 : align === 'right' ? x - m : x;
    const q = g.createLinearGradient(left, 0, left + m, 0); q.addColorStop(0, ink(t0, gold)); q.addColorStop(1, ink(t1, gold));
    g.fillStyle = q; g.fillText(str, left, y); return m;
  }
  function form(list, x, y, step, vertical, t) {
    list.forEach((v, i) => {
      const cx = vertical ? x : x + i * step, cy = vertical ? y + i * step : y, r = step * 0.4;
      stroke(Array.from({ length: 25 }, (_, j) => [cx + Math.cos(j / 3.82) * r, cy + Math.sin(j / 3.82) * r]), t + i * 0.02, t + 0.02 + i * 0.02, 0.2, v === 'G');
      text(v, cx, cy + 2, step * 0.5, t + 0.01 + i * 0.02, t + 0.02 + i * 0.02, v === 'G', 'center');
    });
  }
  if (tall) {
    for (const [team, y, t] of [[M.away, ch * 0.083, 0.38], [M.home, ch * 0.917, 0.46]]) {
      text(team.name, cw * 0.07, y - ch * 0.022, ch * 0.05, t, t + 0.06);
      if (!team.last.length) continue;
      text(`Últimos ${team.last.length}`, cw * 0.07, y + ch * 0.026, ch * 0.027, t + 0.04, t + 0.08);
      form(team.last, cw * 0.4, y + ch * 0.026, ch * 0.043, false, t + 0.05);
    }
  } else {
    for (const [team, x, t] of [[M.home, cw * 0.088, 0.38], [M.away, cw * 0.912, 0.46]]) {
      text(team.short, x, ch * 0.19, ch * 0.07, t, t + 0.06, false, 'center', cw * 0.16);
      if (!team.last.length) continue;
      text(`Últimos ${team.last.length}`, x, ch * 0.285, ch * 0.05, t + 0.04, t + 0.08, false, 'center');
      form(team.last, x, ch * 0.38, ch * 0.094, true, t + 0.05);
    }
    text(`${M.day}, ${M.time}`, cw / 2, ch * 0.066, ch * 0.062, 0.5, 0.56, true, 'center');
    if (M.past) text(M.past, cw / 2, ch * 0.938, ch * 0.05, 0.56, 0.72, false, 'center');
  }
  const inkTex = new T.CanvasTexture(c); inkTex.colorSpace = T.NoColorSpace; inkTex.anisotropy = 8;
  const mat = new T.ShaderMaterial({
    transparent: true,
    uniforms: { rough: { value: rough }, amb: { value: 1 }, base: { value: base }, ink: { value: inkTex }, d: { value: 0 }, light: { value: 1 }, wipe: { value: -1 }, size: { value: new T.Vector2(w / s, h / s) } },
    vertexShader: 'varying vec2 v; void main(){ v = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `
      uniform sampler2D base, ink, rough; uniform float d, light, wipe, amb; uniform vec2 size; varying vec2 v;
      float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
      float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h(i), h(i + vec2(1,0)), f.x), mix(h(i + vec2(0,1)), h(i + vec2(1,1)), f.x), f.y); }
      void main(){
        vec4 k = texture2D(ink, v); vec2 m = (v - 0.5) * size;
        float shown = 1.0 - smoothstep(d - 0.015, d, k.r);
        vec4 q = texture2D(rough, m / 168.0 + 0.5), o = texture2D(rough, m.yx / 330.0 + 0.45); float dusty = smoothstep(0.16, 0.6, q.a * 0.75 + (q.r + q.g - 1.0) * 1.6 + 0.12) * (0.7 + 0.45 * o.a);
        vec3 c = texture2D(base, v).rgb * (0.55 + 0.5 * q.a + 0.4 * o.a);
        c += vec3(0.05, 0.053, 0.05) * smoothstep(0.55, 0.85, o.a) * q.a;
        c = mix(c, mix(vec3(0.86, 0.87, 0.82), vec3(0.83, 0.60, 0.20), k.g), k.a * shown * dusty);
        // La tiza se vuelve césped desde el centro, con un borde irregular y un filo dorado.
        float r = length(m) + (n(m * 0.35) - 0.5) * 9.0 + (n(m * 1.6) - 0.5) * 3.0;
        float a = wipe < 0.0 ? 1.0 : smoothstep(wipe - 0.6, wipe + 0.6, r);
        float edge = wipe < 0.0 ? 0.0 : exp(-pow((r - wipe) / 1.5, 2.0));
        c *= mix(1.0, 0.5 + 0.72 * smoothstep(-0.1, 1.05, v.y) * (1.0 - 0.7 * pow(abs(v.x - 0.5) * 1.6, 2.0)), amb);
        gl_FragColor = vec4(c * light + vec3(0.9, 0.62, 0.22) * edge * 0.75, max(a, edge * 0.55));
        #include <colorspace_fragment>
      }`
  });
  return mat;
}
