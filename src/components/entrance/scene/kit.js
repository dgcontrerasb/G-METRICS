// Piezas sueltas que comparten la pizarra, el estadio y el túnel.
import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export const V = (x, y, z) => new T.Vector3(x, y, z);
export const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
export const ease = (t) => t * t * t * (t * (t * 6 - 15) + 10);
let seed = 7;
export const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

// ---------- Texturas dibujadas por código ----------
export function canvas(w, h, draw, repeat) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new T.CanvasTexture(c);
  t.colorSpace = T.SRGBColorSpace;
  t.anisotropy = 8;
  if (repeat) t.wrapS = t.wrapT = T.RepeatWrapping;
  return t;
}
export const glowTex = () => canvas(128, 128, (g) => {
  const q = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  q.addColorStop(0, 'rgba(255,255,255,1)'); q.addColorStop(0.18, 'rgba(255,255,255,.55)');
  q.addColorStop(0.5, 'rgba(255,255,255,.12)'); q.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = q; g.fillRect(0, 0, 128, 128);
});
export const goldCap = () => canvas(256, 256, (g) => {
  const q = g.createLinearGradient(40, 0, 210, 256);
  q.addColorStop(0, '#fbe7b0'); q.addColorStop(0.25, '#d3ae5c'); q.addColorStop(0.5, '#8a662a');
  q.addColorStop(0.62, '#c39a4a'); q.addColorStop(0.8, '#5f4317'); q.addColorStop(1, '#2d1f0a');
  g.fillStyle = q; g.fillRect(0, 0, 256, 256);
  const r = g.createRadialGradient(92, 70, 0, 92, 70, 70);
  r.addColorStop(0, 'rgba(255,248,222,.95)'); r.addColorStop(1, 'rgba(255,240,200,0)');
  g.fillStyle = r; g.fillRect(0, 0, 256, 256);
});

export const FONT = '"Big Shoulders Display"';
/** Escribe sin salirse de `max`: si el texto es largo, baja el tamaño de la letra. */
export function fitFont(g, text, size, max, weight = 800, family = FONT) {
  g.font = `${weight} ${size}px ${family}`;
  const wide = g.measureText(text).width;
  if (wide > max) g.font = `${weight} ${(size * max) / wide}px ${family}`;
}

/** Une las piezas quietas del mismo material: el teléfono recibe una orden de dibujo en vez de decenas. */
export function weld(group) {
  const sets = new Map();
  for (const m of [...group.children]) {
    if (!m.isMesh || m.userData.moves) continue;
    m.updateMatrix(); const key = m.material.uuid + m.renderOrder, g = (m.geometry.index ? m.geometry.toNonIndexed() : m.geometry).applyMatrix4(m.matrix);
    if (!sets.has(key)) sets.set(key, { material: m.material, order: m.renderOrder, list: [] });
    sets.get(key).list.push(g); group.remove(m);
  }
  for (const { material, order, list } of sets.values()) { const m = new T.Mesh(mergeGeometries(list), material); m.renderOrder = order; group.add(m); }
}
