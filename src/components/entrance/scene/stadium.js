// El estadio de cada deporte: cancha, gradería, tablero, pronósticos y su pizarra.
import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { boardSpec, drawBoard } from './board.js';
import { FONT, V, canvas, fitFont, weld } from './kit.js';

/** Dónde van los escudos de los equipos en cada cancha y de qué tamaño. */
const CREST = { futbol: { x: [-27, 25], r: 6.4 }, baloncesto: { x: [-14.6, 14.6], r: 5.6 } };

export function buildStadium(M, { crests, mat3d, gold, glow, shine, picture, logoTex, relief }) {
  const crest = CREST[M.id];
  const arena = M.id === 'baloncesto', homeTex = picture(crests[M.id].home), awayTex = picture(crests[M.id].away), paintOn = arena ? mat3d.varnish : mat3d.paint;
  const outside = new T.Scene(), field = new T.Group(), bowl = new T.Group(), lid = new T.Group(); outside.add(field); field.add(bowl); bowl.add(lid);
  const sky = new T.Mesh(new T.SphereGeometry(300, 24, 16), new T.MeshBasicMaterial(arena ? { side: T.BackSide, depthWrite: false, color: '#0d1012' } : { side: T.BackSide, depthWrite: false, map: canvas(8, 512, (g, w, h) => {
    const q = g.createLinearGradient(0, 0, 0, h);
    q.addColorStop(0, '#0d1215'); q.addColorStop(0.28, '#1a2329'); q.addColorStop(0.42, '#3a4850'); q.addColorStop(0.5, '#8d7f68'); q.addColorStop(1, '#4b4a44');
    g.fillStyle = q; g.fillRect(0, 0, w, h);
  }) }));
  field.add(sky);
  const ground = new T.Mesh(new T.PlaneGeometry(150, 110).rotateX(-Math.PI / 2), arena ? mat3d.court : mat3d.pitch); ground.position.y = -0.01; field.add(ground);
  const chalk = paintOn(null), metalWhite = new T.MeshBasicMaterial({ color: '#c9c8c2' });
  const flat = (m, y) => { m.rotation.x = -Math.PI / 2; m.position.y = y; m.renderOrder = 2; field.add(m); return m; };
  const line = (w, d, x, z) => { const m = flat(new T.Mesh(new T.PlaneGeometry(w, d), chalk), 0.012); m.position.x = x; m.position.z = z; };
  const ring = (r, x, z, a = 0, b = Math.PI * 2) => { const m = flat(new T.Mesh(new T.RingGeometry(r - 0.07, r + 0.07, 96, 1, a, b), chalk), 0.013); m.position.x = x; m.position.z = z; };
  const W = 0.14;
  if (arena) hoops(); else goals();
  function goals() {
  line(105, W, 0, 34); line(105, W, 0, -34); line(W, 68, 0, 0); ring(9.15, 0, 0);
  flat(new T.Mesh(new T.CircleGeometry(0.11, 24), chalk), 0.014);
  const net = [];
  for (const s of [-1, 1]) {
    line(W, 68, s * 52.5, 0);
    for (const [d, w] of [[16.5, 40.3], [5.5, 18.3]]) { line(W, w, s * (52.5 - d), 0); line(d, W, s * (52.5 - d / 2), w / 2); line(d, W, s * (52.5 - d / 2), -w / 2); }
    ring(9.15, s * 41.5, 0, s > 0 ? Math.PI - 0.925 : -0.925, 1.85);
    const x = s * 52.5, post = (a, b) => { const len = a.distanceTo(b), m = new T.Mesh(new T.CylinderGeometry(0.07, 0.07, len, 8), metalWhite); m.position.copy(a).add(b).multiplyScalar(0.5); m.quaternion.setFromUnitVectors(V(0, 1, 0), b.clone().sub(a).normalize()); bowl.add(m); };
    post(V(x, 0, -3.66), V(x, 2.44, -3.66)); post(V(x, 0, 3.66), V(x, 2.44, 3.66)); post(V(x, 2.44, -3.66), V(x, 2.44, 3.66));
    for (let k = -3.6; k <= 3.7; k += 0.3) net.push(x, 2.44, k, x + s * 1.9, 0, k);
    for (let k = 0; k <= 8; k++) net.push(x + s * 1.9 * (k / 8), 2.44 * (1 - k / 8), -3.66, x + s * 1.9 * (k / 8), 2.44 * (1 - k / 8), 3.66);
  }
  const netGeo = new T.BufferGeometry(); netGeo.setAttribute('position', new T.Float32BufferAttribute(net, 3));
  bowl.add(new T.LineSegments(netGeo, new T.LineBasicMaterial({ color: '#e8e6dc', transparent: true, opacity: 0.35 })));

  }
  /** Cancha de baloncesto con medidas reales, llevada a la misma escala de la de fútbol (1 m = 3,665). */
  function hoops() {
    const w = 0.2, l = (a, b, x, z) => line(a, b, x, z), net = [];
    l(105, w, 0, 27.9); l(105, w, 0, -27.9); l(w, 55.8, 0, 0); ring(8.6, 0, 0);
    const glass = new T.MeshBasicMaterial({ color: '#cfd8dc', transparent: true, opacity: 0.16, side: T.DoubleSide, depthWrite: false }), white = new T.MeshBasicMaterial({ color: '#e6e4dc' }), steel = new T.MeshBasicMaterial({ color: '#23282b' }), rim = new T.MeshBasicMaterial({ color: '#c2562a' });
    const add = (g, m, x, y, z) => { const o = new T.Mesh(g, m); o.position.set(x, y, z); bowl.add(o); return o; };
    for (const s of [-1, 1]) {
      l(w, 55.8, s * 52.5, 0); l(w, 17.9, s * 31.3, 0); l(21.2, w, s * 41.9, 8.94); l(21.2, w, s * 41.9, -8.94);
      const c = s > 0 ? Math.PI : 0; ring(26.5, s * 46.7, 0, c - 1.19, 2.38); ring(6.7, s * 31.3, 0, c - Math.PI / 2, Math.PI); ring(4.47, s * 46.7, 0, c - Math.PI / 2, Math.PI);
      for (const z of [-24.6, 24.6]) l(15.7, w, s * 44.7, z);
      add(new T.PlaneGeometry(6.7, 3.9).rotateY(Math.PI / 2), glass, s * 48.05, 12.6, 0).renderOrder = 6;
      for (const z of [-3.35, 3.35]) add(new T.BoxGeometry(0.16, 3.9, 0.16), white, s * 48, 12.6, z);
      for (const y of [10.65, 14.55]) add(new T.BoxGeometry(0.16, 0.16, 6.85), white, s * 48, y, 0);
      for (const y of [11.5, 13.15]) add(new T.BoxGeometry(0.1, 0.12, 2.2), white, s * 48, y, 0); for (const z of [-1.1, 1.1]) add(new T.BoxGeometry(0.1, 1.7, 0.12), white, s * 48, 12.3, z);
      add(new T.TorusGeometry(0.86, 0.07, 8, 32).rotateX(Math.PI / 2), rim, s * 46.9, 11.2, 0);
      add(new T.BoxGeometry(8.2, 0.9, 0.9), steel, s * 52.2, 11.4, 0).rotation.z = s * 0.16; add(new T.BoxGeometry(1.5, 12, 1.5), steel, s * 56.2, 6, 0); add(new T.BoxGeometry(4.4, 1.7, 3.6), steel, s * 57, 0.85, 0);
      for (let k = 0; k < 12; k++) for (const d of [1, -1]) for (let j = 0; j < 3; j++) { const q = (n) => { const a = ((k + d * n * 0.5) / 12) * Math.PI * 2, r = 0.86 - n * 0.13; return [s * 46.9 + Math.cos(a) * r, 11.2 - n * 0.55, Math.sin(a) * r]; }; net.push(...q(j), ...q(j + 1)); }
    }
    const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(net, 3)); bowl.add(new T.LineSegments(g, new T.LineBasicMaterial({ color: '#f0eee6', transparent: true, opacity: 0.75 })));
  }

  // Gradería: un perfil que recorre un rectángulo de esquinas redondas.
  const path = [], R = 20, HX = 60, HZ = 41;
  const arc = (cx, cz, a0) => { for (let i = 0; i <= 14; i++) { const a = a0 + (i / 14) * (Math.PI / 2); path.push([cx + Math.cos(a) * R, cz + Math.sin(a) * R, Math.cos(a), Math.sin(a)]); } };
  arc(-HX + R, HZ - R, Math.PI / 2); arc(-HX + R, -HZ + R, Math.PI); arc(HX - R, -HZ + R, 1.5 * Math.PI); arc(HX - R, HZ - R, 0); path.push(path[0]);
  function sweep(a, b, map, tileX, tileY, k0, k1, tint = '#ffffff', into = bowl) {
    const pos = [], uv = [], col = [], idx = [], c = new T.Color(tint); let run = 0;
    path.forEach(([x, z, nx, nz], i) => {
      if (i) run += Math.hypot(x + nx * a[0] - path[i - 1][0] - path[i - 1][2] * a[0], z + nz * a[0] - path[i - 1][1] - path[i - 1][3] * a[0]);
      for (const [q, v, k] of [[a, 0, k0], [b, 1, k1]]) {
        pos.push(x + nx * q[0], q[1], z + nz * q[0]); uv.push(run / tileX, v * tileY); col.push(c.r * k, c.g * k, c.b * k);
      }
      if (i) { const j = i * 2; idx.push(j - 2, j - 1, j, j, j - 1, j + 1); }
    });
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2)); g.setAttribute('color', new T.Float32BufferAttribute(col, 3)); g.setIndex(idx);
    into.add(new T.Mesh(g, new T.MeshBasicMaterial({ map, vertexColors: true, side: T.DoubleSide })));
  }
  const crowd = mat3d.crowd, roof = mat3d.roof; outside.fog = arena ? new T.Fog('#1b1f22', 70, 420) : new T.Fog('#4a5054', 45, 330); sky.material.fog = false;
  const ribbon = canvas(1024, 64, (g, w, h) => {
    g.fillStyle = '#1d2124'; g.fillRect(0, 0, w, h); g.fillStyle = '#d3ae5c'; g.fillRect(0, 0, w, 4); g.fillRect(0, h - 4, w, 4);
    g.font = '800 42px "Big Shoulders Display"'; g.textBaseline = 'middle'; g.textAlign = 'center';
    g.drawImage(crests.marca, 190, 12, 235, 42); g.drawImage(crests.logo, 122, 3, 58, 58); g.fillStyle = '#a9b1b5'; g.fillText('FÚTBOL Y BALONCESTO', 768, 34);
  }, true);
  sweep([0, 0], [0, 1.3], ribbon, 22, 1, 0.95, 0.95);
  if (arena) {
    sweep([0.6, 1.3], [33, 21], crowd, 96, 0.74, 1.25, 0.62); sweep([33, 21], [33, 27.5], roof, 9, 0.4, 0.05, 0.12); sweep([31, 27.5], [31, 30], ribbon, 40, 1, 0.8, 0.8);
    sweep([31.2, 30], [64, 58], crowd, 96, 0.9, 0.6, 0.2); sweep([64, 58], [64, 78], null, 1, 1, 0.02, 0.012); sweep([64, 78], [-20, 78], roof, 22, 4, 0.05, 0.16, '#ffffff', lid);
  } else {
    sweep([0.6, 1.3], [17, 9.5], crowd, 47, 0.8, 1.7, 1.15);
    sweep([17, 9.5], [17, 12.3], roof, 7, 0.4, 0.05, 0.1);
    sweep([15, 12.3], [15, 13.7], ribbon, 24, 1, 0.85, 0.85);
    sweep([15.2, 13.7], [37, 29], crowd, 47, 1.1, 1.35, 0.55);
    sweep([37, 29], [39, 36], null, 1, 1, 0.03, 0.02);
    sweep([39, 36], [9, 33.5], roof, 16, 3, 0.05, 0.42, '#c9ccd0');
    sweep([9, 33.5], [9, 35.2], roof, 9, 0.5, 0.75, 0.45, '#a08a5a');
  }
  const bulbs = [];
  if (arena) {
    const cans = []; for (let x = -68; x <= 68; x += 34) for (let z = -52; z <= 52; z += 26) { cans.push(new T.PlaneGeometry(8.5, 3.4).rotateX(Math.PI / 2).translate(x, 74, z)); bulbs.push(x, 73.8, z); }
    lid.add(new T.Mesh(mergeGeometries(cans), new T.MeshBasicMaterial({ color: '#fff3dc', fog: false })));
  } else path.forEach(([x, z, nx, nz], i) => {
    const q = path[i + 1]; if (!q) return;
    const steps = Math.max(1, Math.round(Math.hypot(q[0] - x, q[1] - z) / 4.5));
    for (let k = 0; k < steps; k++) { const f = k / steps; bulbs.push(x + (q[0] - x) * f + nx * 9.4, 33.1, z + (q[1] - z) * f + nz * 9.4); }
  });
  const bulbGeo = new T.BufferGeometry(); bulbGeo.setAttribute('position', new T.Float32BufferAttribute(bulbs, 3));
  const bulb = (size, opacity, color) => { const m = new T.Points(bulbGeo, new T.PointsMaterial({ map: glow, size, opacity, color, transparent: true, blending: T.AdditiveBlending, depthWrite: false })); m.renderOrder = 6; (arena ? lid : bowl).add(m); };
  bulb(2.6, 1, '#fffaf0'); bulb(15, 0.12, '#dfe6ee');


  // Tablero con el partido real
  const board = new T.Group(); board.rotation.order = 'YXZ'; bowl.add(board);
  const boardTex = canvas(1024, 448, (g, w) => {
    g.fillStyle = '#1b1f22'; g.fillRect(0, 0, w, 448); g.textAlign = 'center'; g.textBaseline = 'middle';
    const put = (img, x) => { const r = Math.min(236 / img.width, 236 / img.height); g.drawImage(img, x - (img.width * r) / 2, 158 - (img.height * r) / 2, img.width * r, img.height * r); };
    put(crests[M.id].home, 180); put(crests[M.id].away, 844);
    g.fillStyle = '#f0ece3'; g.font = `800 190px ${FONT}`; g.fillText(M.time, 512, 168);
    g.fillStyle = '#353c40'; g.fillRect(40, 306, w - 80, 3);
    g.fillStyle = '#d8b566'; fitFont(g, `${M.day}: ${M.count}`, 84, w - 100); g.fillText(`${M.day}: ${M.count}`, 512, 378);
  });
  const bw = 25, bh = 10.9, boardBack = new T.Mesh(new T.BoxGeometry(bw + 0.9, bh + 0.9, 0.8), gold); boardBack.position.z = -0.45;
  board.add(boardBack, new T.Mesh(new T.PlaneGeometry(bw, bh), new T.MeshBasicMaterial({ map: boardTex })));
  const crown = relief(7.6, 0.7, 0.3); crown.position.set(0, bh / 2 + 4, 0); board.add(crown);
  // Escudos pintados en el césped
  const still = new T.Group(); field.children.filter((o) => o.isMesh && o !== sky).forEach((o) => still.add(o)); weld(still); weld(bowl); field.add(still);
  const emblem = (tex, x) => { const m = new T.Mesh(new T.CircleGeometry(crest.r, 48), paintOn(tex)); m.rotation.order = 'YXZ'; m.rotation.x = -Math.PI / 2; m.position.set(x, 0.05, 0); m.renderOrder = 4; field.add(m); return m; };
  const emblems = [emblem(homeTex, crest.x[0]), emblem(awayTex, crest.x[1])];
  const centre = emblem(logoTex, 0); centre.geometry = new T.PlaneGeometry(16.4, 16.4); 
  // Luz dorada bajo cada pronóstico
  const spots = M.topics.map(({ at: [x, z] }) => {
    const g = new T.Group(); g.position.set(x, 0, z);
    const a = new T.Mesh(new T.RingGeometry(1.9, 2.35, 48), new T.MeshBasicMaterial({ color: '#e2ba62', transparent: true })); a.rotation.x = -Math.PI / 2; a.position.y = 0.07; a.renderOrder = 5;
    const b = new T.Mesh(new T.PlaneGeometry(13, 13), shine('#f0c468', 0.55)); b.rotation.x = -Math.PI / 2; b.position.y = 0.06; b.renderOrder = 5;
    g.add(a, b); field.add(g); return g;
  });
  const BALL = 0.55;
  const ball = new T.Mesh(new T.SphereGeometry(BALL, 48, 32), arena ? mat3d.ball(mat3d.hoopLeather, '#4a2f16') : mat3d.ball(mat3d.leather)); field.add(ball);
  const shade = new T.Mesh(new T.PlaneGeometry(2.6, 2.1), new T.MeshBasicMaterial({ map: glow, color: '#000', transparent: true, depthWrite: false })); shade.rotation.x = -Math.PI / 2; shade.renderOrder = 5; field.add(shade);

  // ---------- Pizarra: la misma imagen cuelga en el túnel y cubre la cancha ----------
  const specs = {}; let live = null; const wood = new T.MeshBasicMaterial({ map: mat3d.wood, color: '#6d6a66' });
  function useBoard(tall) {
    const key = tall ? 'tall' : 'wide';
    if (!specs[key]) {
      const spec = boardSpec(tall), mat = drawBoard(spec, mat3d.floor, M), g = new T.Group();
      mat.uniforms.rough.value = null; const onField = mat.clone(); mat.uniforms.rough.value = onField.uniforms.rough.value = mat3d.floor; onField.uniforms.base.value = mat.uniforms.base.value; onField.uniforms.ink.value = mat.uniforms.ink.value; onField.uniforms.d.value = 2; onField.uniforms.wipe.value = 0; onField.depthWrite = false;
      mat.transparent = false;
      g.add(new T.Mesh(new T.PlaneGeometry(spec.w, spec.h), mat));
      const e = 0.09, part = (w, d, z, x, y, turn = 0) => { const b = new T.BoxGeometry(w, d, z), uv = b.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * w * 0.7 + x, uv.getY(i) * d * 1.9 + y * 0.37); const m = new T.Mesh(b, wood); m.position.set(x, y, 0.03); m.rotation.z = turn; g.add(m); return m; };
      for (const q of [-1, 1]) { part(spec.w + e * 2, e, 0.09, 0, q * (spec.h / 2 + e / 2)); part(spec.h, e, 0.085, q * (spec.w / 2 + e / 2), 0, Math.PI / 2); }
      part(spec.w * 0.62, 0.035, 0.15, 0, -spec.h / 2 - e - 0.015).position.z = 0.1;
      const bit = new T.CylinderGeometry(0.012, 0.012, 0.09, 8).rotateZ(Math.PI / 2);
      [['#d9d6cc', -0.2], ['#d9d6cc', -0.03], ['#b08a3c', 0.12]].forEach(([c, x], i) => { const m = new T.Mesh(bit, new T.MeshBasicMaterial({ color: c })); m.position.set(x, -spec.h / 2 - e + 0.014, 0.13); m.rotation.y = i * 0.5 - 0.3; g.add(m); });
      const marks = [[homeTex, crest.x[0]], [awayTex, crest.x[1]], [logoTex, 0]].map(([tex, x]) => { const m = new T.Mesh(x ? new T.CircleGeometry(crest.r * spec.s, 48) : new T.PlaneGeometry(16.4 * spec.s, 16.4 * spec.s), new T.MeshBasicMaterial({ map: tex, transparent: true })); m.position.set(tall ? 0 : x * spec.s, tall ? x * spec.s : 0, 0.012); m.renderOrder = 2; g.add(m); return m; });
      const cover = new T.Mesh(new T.PlaneGeometry(spec.w / spec.s, spec.h / spec.s), onField);
      cover.rotation.order = 'YXZ'; cover.rotation.set(-Math.PI / 2, tall ? -Math.PI / 2 : 0, 0); cover.position.y = 0.04; cover.renderOrder = 3;
      specs[key] = { ...spec, group: g, mat, marks, cover, onField };
    }
    const b = specs[key];
    if (b !== live) {
      if (live) field.remove(live.cover);
      live = b; field.add(b.cover);
      for (const m2 of [...emblems, centre]) m2.rotation.y = tall ? -Math.PI / 2 : 0;
      board.rotation.set(0.1, tall ? -Math.PI / 2 : 0, 0);
      board.scale.setScalar(tall ? 0.64 : 1);
      crown.scale.setScalar(tall ? 1.3 : 1); crown.position.y = bh / 2 + (tall ? 5.1 : 4);
      board.visible = true; tall ? board.position.set(HX + 2, 10.2, 0) : board.position.set(0, 20.4, -HZ - 15.4);
    }
  }
  return { M, arena, lid, outside, field, bowl, sky, spots, ball, shade, emblems, board, BALL, useBoard: (t) => { useBoard(t); return live; } };
}
