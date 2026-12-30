// Camerino, túnel y cámara de la entrada. El estadio y la pizarra viven en sus propios archivos.
import * as T from 'three';
import { FONT, V, canvas, clamp, ease, fitFont, glowTex, goldCap, rnd, weld } from './kit.js';
import { materials } from './materials.js';
import { buildStadium } from './stadium.js';

/** Lo que se lee en los muros del túnel. */
const STEPS = [
  { title: 'Reunimos los datos', text: ['Resultados recientes', 'e historial de los', 'dos equipos.'] },
  { title: 'Calculamos', text: ['Qué es más probable', 'en cada partido, en', 'una escala de 0 a 100.'] }
];

/** Los dos primeros pasos llevan texto; el tercero muestra el pronóstico del día como sale en la app. */
const stepSign = (i) => canvas(720, 840, (g, w) => {
  signFrame(g, w, i + 1, 300, 316);
  const { title, text } = STEPS[i];
  g.fillStyle = '#f2ede2'; g.font = `800 88px ${FONT}`; g.fillText(title, 66, 452);
  g.fillStyle = '#d9d5ca'; g.font = '600 59px "Hanken Grotesk"'; text.forEach((l, k) => g.fillText(l, 66, 566 + k * 84));
});
function signFrame(g, w, n, size, y) {
  g.fillStyle = '#1c2124'; g.fillRect(0, 0, w, 840); g.strokeStyle = '#b8903f'; g.lineWidth = 7; g.strokeRect(20, 20, w - 40, 800);
  g.textAlign = 'left'; g.textBaseline = 'alphabetic'; g.fillStyle = '#d8b04f'; g.font = `800 ${size}px ${FONT}`; g.fillText(n, 66, y);
}
const appSign = (M, crest) => canvas(720, 840, (g, w) => {
  signFrame(g, w, 3, 190, 206);
  g.fillStyle = '#f2ede2'; g.font = `800 84px ${FONT}`; g.fillText('Te decimos', 190, 130); g.fillText('por qué', 190, 206);
  const x = 70, y = 244, sw = w - 140, sh = 552, body = '"Hanken Grotesk"';
  g.save(); g.beginPath(); g.roundRect(x, y, sw, sh, 22); g.clip();
  g.fillStyle = '#2a2f32'; g.fillRect(x, y, sw, sh);
  g.fillStyle = M.home.color; g.fillRect(x, y, sw, 196);
  g.fillStyle = M.away.color; g.beginPath(); g.moveTo(x + sw * 0.56, y); g.lineTo(x + sw, y); g.lineTo(x + sw, y + 196); g.lineTo(x + sw * 0.44, y + 196); g.fill();
  g.fillStyle = '#14181a8c'; g.fillRect(x, y, sw, 196);
  g.textAlign = 'center'; g.fillStyle = '#fff';
  for (const [side, cx] of [['home', x + 104], ['away', x + sw - 104]]) {
    const img = crest[side], r = Math.min(112 / img.width, 112 / img.height); g.drawImage(img, cx - (img.width * r) / 2, y + 74 - (img.height * r) / 2, img.width * r, img.height * r);
    fitFont(g, M[side].name, 40, 190); g.fillText(M[side].name, cx, y + 176);
  }
  g.font = `800 76px ${FONT}`; g.fillText(M.time, w / 2, y + 100); g.font = `600 30px ${body}`; g.fillText(M.day, w / 2, y + 142);
  g.textAlign = 'left'; g.fillStyle = '#d2d7d9'; g.font = `600 27px ${body}`; g.fillText('Pronóstico principal', x + 26, y + 246);
  g.textAlign = 'right'; g.fillStyle = '#dcb966'; g.font = `800 88px ${FONT}`; g.fillText(`${M.main.prob}%`, x + sw - 24, y + 306);
  g.textAlign = 'left'; g.fillStyle = '#f2ede2'; fitFont(g, M.main.label, 58, sw - 220); g.fillText(M.main.label, x + 26, y + 304);
  g.font = `500 32px ${body}`; let at = y + 362;
  for (const reason of M.main.reasons) {
    const rows = ['']; for (const word of reason.split(' ')) { const next = `${rows.at(-1)} ${word}`.trim(); if (g.measureText(next).width > sw - 84) rows.push(word); else rows[rows.length - 1] = next; }
    if (at + (rows.length - 1) * 40 > y + sh - 16) break;
    g.fillStyle = '#dcb966'; g.save(); g.translate(x + 34, at - 11); g.rotate(Math.PI / 4); g.fillRect(-7, -7, 14, 14); g.restore();
    g.fillStyle = '#dce0e1'; rows.forEach((row, k) => g.fillText(row, x + 58, at + k * 40)); at += rows.length * 40 + 14;
  }
  g.restore(); g.strokeStyle = '#8b6a2e'; g.lineWidth = 6; g.beginPath(); g.roundRect(x, y, sw, sh, 22); g.stroke();
});

export async function startScene(el, { matches, sport, crests, surfaces, pins: firstPins, onSlow }) {
  const tallNow = () => el.clientWidth / el.clientHeight < 0.9;
  const renderer = new T.WebGLRenderer({ canvas: el, antialias: true, powerPreference: 'high-performance' });
  const inside = new T.Scene();
  const cam = new T.PerspectiveCamera(55, 1, 0.1, 460);
  const glow = glowTex(), mat3d = materials(surfaces, renderer), cap = goldCap(), gold = mat3d.brass(cap, 0.8), goldLit = mat3d.brass(cap, 0.9, true);
  const shine = (color, opacity) => new T.MeshBasicMaterial({ map: glow, color, opacity, transparent: true, blending: T.AdditiveBlending, depthWrite: false });
  const picture = (img, size = 256) => canvas(size, size, (g) => { const r = Math.min(size / img.width, size / img.height); g.drawImage(img, (size - img.width * r) / 2, (size - img.height * r) / 2, img.width * r, img.height * r); });
  const logoTex = picture(crests.logo, 512);
  // El logo en relieve: la misma imagen repetida hacia atrás le da grosor de metal, sin cambiar su dibujo.
  function relief(size, depth, shade) {
    const g = new T.Group(), geo = new T.PlaneGeometry(size, size), edge = new T.MeshBasicMaterial({ map: logoTex, color: '#3d2f17', alphaTest: 0.5, side: T.DoubleSide });
    for (let i = 1; i <= 14; i++) { const m = new T.Mesh(geo, edge); m.position.z = (-depth * i) / 14; g.add(m); }
    const face = new T.Mesh(geo, mat3d.crest(logoTex, shade)); face.position.z = 0.002; face.renderOrder = 6; g.add(face);
    return g;
  }
  let dirty = 60, pins = [], asked = '';

  // ---------- Túnel: luz calculada una sola vez ----------
  const HALF = 3.2, TOP = 3.6, BACK = 16, END = -27, LEN = BACK - END, mid = (BACK + END) / 2;
  const lamps = [[V(0, TOP - 0.05, 12.1), 4.6, [1, 0.87, 0.68]], [V(0.6, 1.62, 15.2), 0.5, [1, 0.8, 0.52]], [V(-0.6, 1.62, 15.2), 0.5, [1, 0.8, 0.52]]];
  for (let z = 4; z > END + 3; z -= 5.5) lamps.push([V(0, TOP - 0.05, z), 3.4, [1, 0.86, 0.66]]);
  for (const x of [-1.4, 0, 1.4]) lamps.push([V(x, TOP - 0.1, END + 1.3), 1.9, [1, 0.88, 0.68]]);
  const p = V(0, 0, 0), n = V(0, 0, 0), l = V(0, 0, 0);
  /** Guarda en cada vértice cuánta luz llega y desde dónde; las esquinas quedan más oscuras. */
  function bake(geo) {
    const pos = geo.attributes.position, nor = geo.attributes.normal, out = new Float32Array(pos.count * 3), dirs = new Float32Array(pos.count * 4), sum = V(0, 0, 0);
    for (let i = 0; i < pos.count; i++) {
      p.fromBufferAttribute(pos, i); n.fromBufferAttribute(nor, i); sum.set(0, 0, 0); let all = 0;
      const s = [0.05, 0.052, 0.056];
      for (const [q, power, rgb] of lamps) {
        l.copy(q).sub(p); const d2 = l.lengthSq() + 0.6; if (d2 > 120) continue;
        const k = (power * (0.22 + 0.78 * Math.max(0, l.normalize().dot(n)))) / d2;
        s[0] += k * rgb[0]; s[1] += k * rgb[1]; s[2] += k * rgb[2]; sum.addScaledVector(l, k); all += k;
      }
      const near = (d) => 0.42 + 0.58 * clamp(d / 0.6), ax = Math.abs(n.x), ay = Math.abs(n.y);
      const ao = (ay < 0.6 ? near(p.y) * (0.6 + 0.4 * clamp((TOP - p.y) / 0.5)) : 1) * (ax < 0.6 ? near(HALF - Math.abs(p.x) + 0.12) : 1);
      const w = all ? clamp(sum.length() / all) : 0; sum.normalize();
      out.set(s.map((x) => x * ao), i * 3); dirs.set([sum.x, sum.y, sum.z, w], i * 4);
    }
    geo.setAttribute('color', new T.BufferAttribute(out, 3)); geo.setAttribute('ldir', new T.BufferAttribute(dirs, 4)); return geo;
  }
  function panel(w, h, sw, sh, move, material) { const g = new T.PlaneGeometry(w, h, sw, sh); move(g); return new T.Mesh(bake(g), material); }
  const raw = mat3d.surface({ tint: '#a39a8a', bump: 1.25, shine: 0.05 }), dark = mat3d.surface({ tint: '#2f3539', bump: 0.8, shine: 0.16, gloss: 20 }), roofing = mat3d.surface({ tint: '#7b766c', bump: 1.2 });
  const tunnel = new T.Group();
  for (const s of [-1, 1]) {
    const side = (y) => (g) => { g.rotateY((-s * Math.PI) / 2); g.translate(s * HALF, y, mid); };
    tunnel.add(panel(LEN, TOP - 1.15, 80, 7, side((TOP + 1.15) / 2), raw));
    tunnel.add(panel(LEN, 1.15, 80, 4, (g) => { side(0.575)(g); g.translate(-s * 0.05, 0, 0); }, dark));
    const rail = new T.Mesh(bake(new T.BoxGeometry(0.06, 0.09, LEN, 1, 1, 90).translate(s * (HALF - 0.06), 1.18, mid)), goldLit); tunnel.add(rail);
  }
  tunnel.add(panel(HALF * 2, LEN, 8, 80, (g) => { g.rotateX(Math.PI / 2); g.translate(0, TOP, mid); }, roofing));
  tunnel.add(panel(HALF * 2, TOP, 24, 14, (g) => g.translate(0, TOP / 2, END), raw));
  for (let z = 1.25; z > END + 3; z -= 5.5) for (const [w, h, x, y] of [[0.28, TOP, -HALF + 0.14, TOP / 2], [0.28, TOP, HALF - 0.14, TOP / 2], [HALF * 2, 0.24, 0, TOP - 0.12]]) {
    const g = new T.BoxGeometry(w, h, 0.42, 4, 6, 1); g.translate(x, y, z); tunnel.add(new T.Mesh(bake(g), raw));
  }
  // Tubería a la vista y lámparas de tubo con su carcasa
  const pipe = mat3d.surface({ tint: '#4d5254', bump: 0.5, shine: 0.3, gloss: 26, size: 1.1 });
  for (const [x, r] of [[-2.55, 0.06], [-2.34, 0.035], [2.5, 0.09]]) tunnel.add(new T.Mesh(bake(new T.CylinderGeometry(r, r, LEN - 6, 10, 60, true).rotateX(Math.PI / 2).translate(x, TOP - 0.32, mid + 3)), pipe));
  const lampMat = new T.MeshBasicMaterial({ map: canvas(256, 64, (g, w, h) => {
    g.fillStyle = '#5d564a'; g.fillRect(0, 0, w, h);
    for (const y of [18, 46]) { const q = g.createLinearGradient(0, y - 11, 0, y + 11); q.addColorStop(0, '#6d6250'); q.addColorStop(0.3, '#fff3da'); q.addColorStop(0.7, '#fff3da'); q.addColorStop(1, '#6d6250'); g.fillStyle = q; g.fillRect(12, y - 11, w - 24, 22); const e = g.createLinearGradient(0, 0, w, 0); e.addColorStop(0, '#6b4a22'); e.addColorStop(0.12, '#6b4a2200'); e.addColorStop(0.88, '#6b4a2200'); e.addColorStop(1, '#6b4a22'); g.fillStyle = e; g.fillRect(12, y - 11, w - 24, 22); }
    g.fillStyle = '#3a362f'; for (const x of [0, 60, 124, 188, 248]) g.fillRect(x, 0, 8, h);
  }) });
  for (const z of [12.1, 4, -1.5, -7, -12.5, -18, -23.5]) {
    const g = new T.Mesh(new T.BoxGeometry(1.7, 0.05, 0.3), lampMat); g.position.set(0, TOP - 0.03, z);
    const h = new T.Mesh(new T.PlaneGeometry(4.6, 2.3), shine('#ffd9a0', 0.2)); h.position.set(0, TOP - 0.08, z + 0.05); h.renderOrder = 3; tunnel.add(g, h);
  }
  // Datos pintados en las paredes
  const shots = {}; for (const id in matches) shots[id] = appSign(matches[id], crests[id]);
  const signs = [[-1, -6.9], [1, -12.4], [-1, -17.9]].map(([s, z], i) => {
    const at = V(s * (HALF - 0.012), 2.37, z), g = new T.PlaneGeometry(1.97, 2.3, 4, 5).rotateY((-s * Math.PI) / 2).translate(at.x, at.y, at.z);
    const m = new T.Mesh(bake(g), mat3d.surface({ decal: i < 2 ? stepSign(i) : shots[sport], bump: 1.1, shine: 0.04 }, { DECAL: 1 })); m.renderOrder = 1; m.userData.moves = true; tunnel.add(m); at.mat = m.material; return at;
  });
  // ---------- Camerino: dos casilleros, uno por deporte ----------
  const ROOM = 15.95, woodLit = mat3d.surface({ map: mat3d.grainWood, tint: '#84593a', size: 0.9, bump: 0.7, shine: 0.1, gloss: 22 }, { TURN: 1 });
  const seatMat = mat3d.surface({ map: mat3d.grainWood, tint: '#b98558', size: 0.8, bump: 0.6, shine: 0.16, gloss: 24 });
  tunnel.add(panel(HALF * 2, TOP, 24, 14, (g) => { g.rotateY(Math.PI); g.translate(0, TOP / 2, BACK); }, raw));
  // Marco de concreto por donde se sale al túnel
  for (const [w, h, x, y] of [[1.3, TOP, -2.55, TOP / 2], [1.3, TOP, 2.55, TOP / 2], [HALF * 2, 0.95, 0, TOP - 0.47]]) { const g = new T.BoxGeometry(w, h, 0.44, 5, 8, 1); g.translate(x, y, 7.6); tunnel.add(new T.Mesh(bake(g), raw)); }
  const plank = (w, h, d, x, y, z, m = woodLit) => { const g = new T.BoxGeometry(w, h, d, Math.max(1, Math.round(w / 0.25)), Math.max(1, Math.round(h / 0.25)), Math.max(1, Math.round(d / 0.2))); g.translate(x, y, z); tunnel.add(new T.Mesh(bake(g), m)); };
  const LW = 1.2, LH = 1.92, LD = 0.62, front = ROOM - LD;
  for (let i = -2; i <= 2; i++) plank(0.05, LH, LD, i * LW, 0.1 + LH / 2, ROOM - LD / 2);
  plank(LW * 4 + 0.05, 0.06, LD + 0.04, 0, 0.1 + LH, ROOM - LD / 2 - 0.02, seatMat); plank(LW * 4 + 0.05, 0.1, LD, 0, 0.05, ROOM - LD / 2);
  for (let i = -1.5; i <= 1.5; i++) {
    plank(LW - 0.05, LH, 0.03, i * LW, 0.1 + LH / 2, ROOM - 0.03); plank(LW - 0.05, 0.07, LD - 0.03, i * LW, 0.44, ROOM - LD / 2, seatMat);
    plank(LW - 0.05, 0.03, LD - 0.05, i * LW, 1.66, ROOM - LD / 2);
    const rod = new T.Mesh(new T.CylinderGeometry(0.012, 0.012, LW - 0.06, 8).rotateZ(Math.PI / 2), gold); rod.position.set(i * LW, 1.585, ROOM - 0.34); tunnel.add(rod);
  }
  // Toallas dobladas en los casilleros de los lados
  const towel = mat3d.surface({ map: mat3d.cloth, tint: '#b9b2a4', size: 0.16, bump: 1.3, shine: 0 });
  for (const s of [-1, 1]) for (let k = 0; k < 3; k++) plank(0.44 - k * 0.02, 0.055, 0.3, s * 1.5 * LW + k * 0.01, 0.505 + k * 0.058, ROOM - 0.32, towel);
  // Camisetas en su percha. La tela se simuló y se fotografió aparte: aquí ya llega con pliegues y sombras propias.
  function shirt(kind) {
    const img = surfaces[`camiseta-${kind}`], w = 0.98, h = (w * img.height) / img.width, map = new T.Texture(img);
    map.flipY = false; map.colorSpace = T.SRGBColorSpace; map.anisotropy = 8; map.needsUpdate = true;
    const geo = new T.PlaneGeometry(w, h, 16, 12), pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) pos.setZ(i, -((Math.abs(pos.getX(i)) / 0.49) ** 2) * 0.05);
    geo.computeVertexNormals(); geo.rotateY(Math.PI);
    // La misma silueta, pequeña y borrosa, es la sombra en el fondo del casillero.
    const soft = canvas(40, 44, (g) => { g.globalAlpha = 0.12; for (let i = 0; i < 24; i++) g.drawImage(img, 5 + Math.cos(i) * (i / 9), 5 + Math.sin(i) * (i / 9), 30, 33); });
    soft.flipY = false;
    const shadow = new T.Mesh(new T.PlaneGeometry(w * 1.33, h * 1.33).rotateY(Math.PI), new T.MeshBasicMaterial({ map: soft, color: '#000', opacity: 0.62, transparent: true, depthWrite: false }));
    return { geo, map, h, shadow };
  }
  const lockers = {};
  for (const [kind, x, label] of [['futbol', LW / 2, 'FÚTBOL'], ['baloncesto', -LW / 2, 'BALONCESTO']]) {
    const { geo, map, h, shadow } = shirt(kind), y = 1.604 - h / 2; geo.translate(x, y, ROOM - 0.352); bake(geo);
    shadow.position.set(x + 0.02, y - 0.05, ROOM - 0.05); shadow.renderOrder = 1; shadow.userData.moves = true; tunnel.add(shadow);
    const cloth = mat3d.surface({ map: mat3d.cloth, decal: map, size: 0.12, bump: 0, shine: 0 }, { DECAL: 1, CLOTH: 1 });
    const m = new T.Mesh(geo, cloth); m.userData.moves = true; m.renderOrder = 2; tunnel.add(m);
    const r = kind === 'futbol' ? 0.12 : 0.135, ballMesh = new T.Mesh(new T.SphereGeometry(r, 40, 28), mat3d.ball(kind === 'futbol' ? mat3d.leather : mat3d.hoopLeather, '#1a130c', 0.8)); ballMesh.position.set(x + (kind === 'futbol' ? -0.36 : 0.35), 0.475 + r, ROOM - 0.43); ballMesh.rotation.set(0.5, 0.7, 0.3); ballMesh.userData.moves = true; tunnel.add(ballMesh);
    const contact = new T.Mesh(new T.PlaneGeometry(r * 3, r * 2.6).rotateX(-Math.PI / 2), new T.MeshBasicMaterial({ map: glow, color: '#000', transparent: true, depthWrite: false })); contact.position.set(ballMesh.position.x, 0.482, ballMesh.position.z); contact.renderOrder = 1; contact.userData.moves = true; tunnel.add(contact);
    const plate = new T.Mesh(new T.PlaneGeometry(0.62, 0.105).rotateY(Math.PI), new T.MeshBasicMaterial({ map: canvas(496, 84, (g, w, h) => { const q = g.createLinearGradient(0, 0, w, h); q.addColorStop(0, '#c9a65c'); q.addColorStop(0.5, '#a5813c'); q.addColorStop(1, '#8b6a2e'); g.fillStyle = q; g.fillRect(0, 0, w, h); for (let i = 0; i < 260; i++) { g.fillStyle = `rgba(${rnd() > 0.5 ? '255,240,200' : '40,25,5'},${rnd() * 0.12})`; g.fillRect(rnd() * w - 60, rnd() * h, 60 + rnd() * 200, 1); } g.fillStyle = '#1f1708'; g.font = `800 62px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(label, w / 2, h / 2 + 4); }) }));
    plate.position.set(x, 0.1 + LH + 0.002, front - 0.055); plate.userData.moves = true; tunnel.add(plate);
    const lamp = new T.Mesh(new T.PlaneGeometry(1.5, 2.3).rotateY(Math.PI), shine('#ffc880', 0.3)); lamp.position.set(x, 1.45, ROOM - 0.12); lamp.renderOrder = 2; lamp.userData.moves = true; tunnel.add(lamp);
    const tube = new T.Mesh(new T.BoxGeometry(LW - 0.14, 0.018, 0.03), new T.MeshBasicMaterial({ color: '#ffe0ac' })); tube.position.set(x, 1.63, front + 0.06); tube.userData.moves = true; tunnel.add(tube);
    lockers[kind] = { at: V(x, 1.1, front), cloth, lamp, tube, on: kind === sport ? 1 : 0.35 };
  }
  const mark = relief(0.94, 0.07, 0.6); mark.rotation.y = Math.PI; mark.position.set(0, 2.6, ROOM - 0.08); tunnel.add(mark);

  // El logo recibe al visitante, colgado a la entrada del túnel.
  const welcome = relief(1.62, 0.13, 1); tunnel.add(welcome);
  const aura = new T.Mesh(new T.PlaneGeometry(4.2, 4.2), shine('#ffca6e', 0.16)); aura.position.z = -0.4; aura.renderOrder = 2; welcome.add(aura);
  const rods = [-0.42, 0.42].map((x) => { const m = new T.Mesh(new T.CylinderGeometry(0.012, 0.012, 1, 8), gold); m.position.x = x; m.position.z = -0.06; welcome.add(m); return m; });
  weld(tunnel);
  const boardGroup = new T.Group(); boardGroup.position.set(0, 1.82, END + 0.1); tunnel.add(boardGroup);
  // El reflejo se dibuja aparte y pequeño: el piso lo desenfoca donde está gastado y lo deja nítido donde está pulido.
  const below = new T.Scene(), mirror = new T.Group(); mirror.scale.y = -1; below.add(mirror);
  const deep = renderer.extensions.has('EXT_color_buffer_float') || renderer.extensions.has('EXT_color_buffer_half_float');
  const pool = new T.WebGLRenderTarget(256, 256, { type: deep ? T.HalfFloatType : T.UnsignedByteType, generateMipmaps: true, minFilter: T.LinearMipmapLinearFilter });
  const scrap = new T.WebGLRenderTarget(64, 64);
  const floorMat = mat3d.surface({ map: mat3d.floor, tint: '#6f6c66', size: 4, bump: 0.8, shine: 0.1, gloss: 18 }, { FLOOR: 1 }); floorMat.uniforms.reflection.value = pool.texture;
  const floor = panel(HALF * 2, LEN, 16, 90, (g) => { g.rotateX(-Math.PI / 2); g.translate(0, 0, mid); }, floorMat);
  inside.add(tunnel, floor);
  const dustGeo = new T.BufferGeometry();
  dustGeo.setAttribute('position', new T.Float32BufferAttribute(Array.from({ length: 150 }, () => [rnd() * 5.6 - 2.8, rnd() * 3.2 + 0.2, BACK - rnd() * LEN]).flat(), 3));
  const dust = new T.Points(dustGeo, new T.PointsMaterial({ map: glow, size: 0.022, color: '#ffe8c0', opacity: 0.3, transparent: true, blending: T.AdditiveBlending, depthWrite: false }));
  dust.renderOrder = 5; inside.add(dust);

  const worlds = {}; let world = null, live = null, drawn = 0;
  const get = (id) => (worlds[id] ||= buildStadium(matches[id], { crests, mat3d, gold, glow, shine, picture, logoTex, relief }));

  // ---------- Cámara ----------
  const HALF_FOV = Math.tan((55 * Math.PI) / 360), Y = V(0, 1, 0);
  let width = 0, height = 0, quality = Math.min(window.devicePixelRatio || 1, 2), F, S, tall = false;
  const mat4 = new T.Matrix4();
  const look = (from, to) => new T.Quaternion().setFromRotationMatrix(new T.Matrix4().lookAt(from, to, Y));
  function fitPool() { renderer.getDrawingBufferSize(floorMat.uniforms.screen.value); const k = Math.min(1, 420 / Math.max(width, height)); pool.setSize(Math.round(width * k), Math.round(height * k)); }
  function layout() {
    width = el.clientWidth; height = el.clientHeight; tall = tallNow(); const aspect = width / height;
    const b0 = world.useBoard(tall);
    if (b0 !== live) { live = b0; boardGroup.clear(); boardGroup.add(live.group); mirror.clear(); mirror.add(tunnel.clone()); }
    welcome.position.set(tall ? 0 : 0.55, 2.3, tall ? 0.2 : 0.4); const ws = tall ? 0.78 : 1; welcome.scale.setScalar(ws);
    rods.forEach((m) => { const top = (TOP - welcome.position.y) / ws; m.scale.y = top - 0.62; m.position.y = 0.62 + (top - 0.62) / 2; });
    F = tall ? V(1, 0, 0) : V(0, 0, -1);
    const b = live, face = END + 0.1, cy0 = 1.82;
    const [fw, fh] = tall ? [0.9, 0.5] : [0.56, 0.74];
    const dist = Math.max(b.h / fh / (2 * HALF_FOV), b.w / fw / (2 * HALF_FOV * aspect));
    const cut = Math.min((b.h * 0.95) / (2 * HALF_FOV), (b.w * 0.95) / (2 * HALF_FOV * aspect));
    const at = (x, z, to, cx, cy) => { const pos = V(x, 1.7, z); return { pos, q: look(pos, to), cx, cy }; };
    const near = tall ? 2 : 2.4;
    // En el camerino: de frente a los casilleros, y luego media vuelta hacia el túnel.
    const roomD = tall ? Math.max(5.5, 2.62 / (2 * HALF_FOV * aspect)) : 4.5;
    S = {
      room: { pos: V(0, 1.7, Math.max(8.6, front - roomD)), cx: tall ? 0.5 : 0.66, cy: tall ? 0.3 : 0.5 },
      way: [
        [0, at(0, 4.4, V(0, 1.72, -30), tall ? 0.5 : 0.66, tall ? 0.36 : 0.5)],
        ...[[0.2, 0.3], [0.46, 0.56], [0.7, 0.8]].flatMap(([a, b], i) => { const s = i % 2 ? -1 : 1, g = signs[i]; return [[a, at(1.5 * s, g.z + near, g, 0.5, 0.46)], [b, at(1.45 * s, g.z + near - 0.45, g, 0.5, 0.46)]]; }),
        [1, { pos: V(0, cy0, face + dist), q: new T.Quaternion(), cx: tall ? 0.5 : 0.335, cy: tall ? 0.345 : 0.5 }]
      ],
      cut: { pos: V(0, cy0, face + cut), q: new T.Quaternion(), cx: 0.5, cy: 0.5 },
      // En la cancha la cámara se define por punto de mira, inclinación y distancia.
      top: { t: V(0, 0, 0), a: Math.PI / 2, d: cut / b.s, fov: 55, cx: 0.5, cy: 0.5 },
      view: tall ? { t: V(9, 0, 0), a: 0.84, d: 88, fov: 72, cx: 0.5, cy: 0.41 } : { t: V(0, 0, 0), a: 0.85, d: 86, fov: 55, cx: 0.335, cy: 0.5 },
      end: { t: F.clone().multiplyScalar(4).setY(0.9), a: tall ? (world.arena ? 0.07 : 0.15) : 0.13, d: tall ? 18.4 : 17, fov: tall ? 72 : 55, cx: tall ? 0.5 : 0.32, cy: tall ? 0.29 : 0.6 }
    };
    renderer.setPixelRatio(quality); renderer.setSize(width, height, false); fitPool(); cam.aspect = aspect; dirty = 10;
  }
  const mix = (a, b, f) => a + (b - a) * f;
  function setCam(cx, cy, fov) { cam.fov = fov; cam.setViewOffset(width, height, (0.5 - cx) * width, (0.5 - cy) * height, width, height); }
  function between(a, b, f) { cam.position.lerpVectors(a.pos, b.pos, f); cam.quaternion.slerpQuaternions(a.q, b.q, f); setCam(mix(a.cx, b.cx, f), mix(a.cy, b.cy, f), 55); }
  const dir = V(0, 0, 0), up = V(0, 0, 0), eye = V(0, 0, 0), tgt = V(0, 0, 0);
  function orbit(a, b, f, g = f) {
    const an = mix(a.a, b.a, f), d = Math.exp(mix(Math.log(a.d), Math.log(b.d), g));
    tgt.lerpVectors(a.t, b.t, f); dir.copy(F).multiplyScalar(Math.cos(an)).addScaledVector(Y, -Math.sin(an));
    up.copy(F).multiplyScalar(Math.sin(an)).addScaledVector(Y, Math.cos(an));
    eye.copy(tgt).addScaledVector(dir, -d); eye.y = Math.max(eye.y, 0.5);
    cam.position.copy(eye); cam.quaternion.setFromRotationMatrix(mat4.lookAt(eye, eye.clone().add(dir), up));
    setCam(mix(a.cx, b.cx, f), mix(a.cy, b.cy, f), mix(a.fov, b.fov, f));
  }

  const CUT = 0.2;
  let checks = 0, born = 0, target = -1, now = -1, last = 0, raf = 0, slow = 0, frames = 0, sum = 0, stopped = false, kick = 0, kicked = false, loading = false;
  const v = V(0, 0, 0);
  function frame(t) {
    raf = requestAnimationFrame(frame);
    born ||= t; const real = (t - last) / 1000 || 0.016, dt = Math.min(0.1, real); last = t;
    if (el.clientWidth !== width || Math.abs(el.clientHeight - height) > 1) layout();
    const gap = target - now; now += gap * (1 - Math.exp(-dt * 7)); if (Math.abs(gap) < 0.0004) now = target;
    const want = now > 0.86 ? 1.02 : 0, before = drawn;
    drawn = want ? Math.min(want, drawn + dt / 3.4) : now < 0.7 ? 0 : drawn;
    if (now > 1.04) drawn = Math.min(1.02, drawn + dt * 1.6);
    if (now > 1 + CUT * 0.8) drawn = 1.02;
    if (kicked && kick < 1) { kick = Math.min(1, kick + dt / 1.9); dirty = 3; }
    const out = now >= 1 + CUT;
    if (now === target && (out || now === -1) && dirty <= 0 && drawn === before) { frames = sum = 0; return; }
    // Al comienzo dibuja sin pausa hasta medir dos veces qué tan rápido va el equipo.
    if (checks < 2) dirty = 2; else dirty--;
    for (const id in lockers) { const k = lockers[id], to = id === world.M.id ? 1 : 0.35; if (k.on !== to) { dirty = 4; k.on += (to - k.on) * (1 - Math.exp(-dt * 6)); if (Math.abs(to - k.on) < 0.01) k.on = to; } k.cloth.uniforms.lift.value = 0.5 + k.on * 0.95; k.lamp.material.opacity = 0.03 + k.on * 0.24; k.tube.material.color.setRGB(k.on, k.on * 0.75, k.on * 0.42); }
    if (!out) {
      if (now < 0) {
        const f = now + 1, a = S.room, b = S.way[0][1], turn = ease(clamp(f / 0.62)), walk = ease(clamp((f - 0.22) / 0.78));
        cam.position.lerpVectors(a.pos, b.pos, walk); cam.position.y += Math.sin(walk * 14) * 0.018 * Math.sin(walk * Math.PI);
        cam.rotation.set(0, Math.PI * (1 - turn), 0); setCam(mix(a.cx, b.cx, turn), mix(a.cy, b.cy, turn), 55);
      } else if (now <= 1) {
        let i = 0; while (i < S.way.length - 2 && now > S.way[i + 1][0]) i++;
        const [a, A] = S.way[i], [b, B] = S.way[i + 1], f = ease(clamp((now - a) / (b - a))); between(A, B, f);
        if (i === 0) cam.position.x += Math.sin(f * Math.PI) * (tall ? 1.25 : 1.1);
        cam.position.y += Math.sin(cam.position.z * 2.1) * 0.02 * Math.sin(f * Math.PI);
      } else between(S.way.at(-1)[1], S.cut, ease(clamp((now - 1) / CUT)));
      live.mat.uniforms.d.value = drawn;
      live.marks.forEach((m, i) => { const k = clamp((drawn - 0.42 - i * 0.08) / 0.07), s = k ? 1 + Math.sin(k * Math.PI) * 0.18 : 0; m.scale.setScalar(Math.max(0.0001, k * s)); });
      dust.position.y = Math.sin(t / 5200) * 0.12; dust.position.x = Math.sin(t / 7600) * 0.16;
      live.mat.uniforms.amb.value = 1 - ease(clamp((now - 1) / CUT));
      if (now < 1 + CUT * 0.7) { renderer.setRenderTarget(pool); renderer.render(below, cam); renderer.setRenderTarget(null); }
      renderer.render(inside, cam);
    } else {
      const f = clamp((now - 1 - CUT) / (1 - CUT)), g = clamp(now - 2);
      if (now <= 2) orbit(S.top, S.view, ease(clamp((f - 0.22) / 0.78)), ease(clamp((f - 0.1) / 0.9)));
      else orbit(S.view, S.end, ease(g), ease(g));
      const grow = ease(clamp(f / 0.5)); live.onField.uniforms.wipe.value = grow * 96 - 8; live.cover.visible = f < 0.52;
      // La gradería se levanta alrededor mientras la cámara baja.
      const rise = ease(clamp((f - 0.3) / 0.6)); world.bowl.scale.y = Math.max(0.002, rise); world.bowl.visible = f > 0.3;
      world.sky.visible = f > 0.2;
      const pop = clamp((f - 0.72) / 0.28), gone = clamp(1 - g * 4);
      world.spots.forEach((s, i) => { const k = ease(clamp(pop * 2 - i * 0.3)) * gone; s.visible = k > 0.01; s.scale.setScalar(Math.max(0.001, k)); });
      const roll = 1 - Math.pow(1 - kick, 2.4), away = roll * (world.arena && tall ? 46.9 : 30);
      world.ball.position.copy(F).multiplyScalar(away); world.ball.position.y = world.BALL + 0.05 + (world.arena && tall ? (roll < 0.985 ? roll * 11.6 + Math.sin(roll * Math.PI) * 9 : 11.6 * (1 - (roll - 0.985) / 0.015)) : Math.abs(Math.sin(roll * 9)) * 1.1 * (1 - roll));
      world.ball.setRotationFromAxisAngle(v.crossVectors(Y, F), away / world.BALL + 0.5); world.shade.position.copy(F).multiplyScalar(away).setY(0.07); world.shade.material.opacity = 1;
      world.ball.visible = world.shade.visible = g > 0.15; world.emblems.forEach((m) => (m.material.uniforms.opacity.value = 0.93 * (1 - ease(g))));
      if (tall && world.arena) world.board.visible = false; else if (tall) world.board.scale.setScalar(Math.max(0.001, 0.64 * ease(clamp((g - 0.3) / 0.4))));
      // El techo aparece cuando la cámara ya bajó de él.
      world.lid.visible = now > 1.9;
      renderer.render(world.outside, cam);
      cam.updateMatrixWorld();
      world.M.topics.forEach(({ at: [x, z] }, i) => {
        const k = ease(clamp(pop * 2 - i * 0.3)) * gone; v.set(x, 0.2, z).project(cam);
        pins[i].style.transform = `translate(${((v.x + 1) / 2) * width}px,${((1 - v.y) / 2) * height}px) translate(-50%,-100%) scale(${(0.7 + 0.3 * k).toFixed(3)})`;
        pins[i].style.opacity = k.toFixed(2);
        pins[i].style.visibility = k > 0.02 ? 'visible' : 'hidden';
      });
    }
    if (!out) for (const e of pins) e.style.visibility = 'hidden';
    // Si el teléfono no alcanza, primero baja la nitidez y luego pasa a la versión fija.
    if (!loading && document.visibilityState === 'visible' && t - born > 3000 && real < 2) {
      sum += real; frames++;
      if (frames === 50 || sum > 1.5) {
        const ms = (sum / frames) * 1000; frames = sum = 0; api.ms = ms; checks++;
        if (ms > 110) { if (++slow > 1) onSlow?.(); }
        else if (ms > 26 && quality > 1) { quality = Math.max(1, quality - 0.35); renderer.setPixelRatio(quality); renderer.setSize(width, height, false); fitPool(); }
        else if (ms > 48 && ++slow > 2) onSlow?.();
      }
    }
  }
  const api = {
    ms: 0,
    go: (x, instant) => { target = x - 1; if (!x) { kick = 0; kicked = false; } if (instant) { now = target; dirty = 5; } },
    lockers: () => Object.fromEntries(Object.entries(lockers).map(([id, { at }]) => { v.copy(at).project(cam); return [id, [((v.x + 1) / 2) * width, ((1 - v.y) / 2) * height]]; })),
    async sport(id, list) {
      if (id === world?.M.id) { asked = id; loading = false; return; }
      asked = id; loading = true;
      const w = get(id); w.useBoard(tallNow()); if (raf) await renderer.compileAsync(w.outside, cam);
      if (stopped || asked !== id) return;
      // Armar el otro estadio detiene la imagen un momento: eso no cuenta como equipo lento.
      loading = false; born = frames = sum = slow = 0;
      for (const e of pins) e.style.visibility = 'hidden'; pins = list; kick = 0; kicked = false; world = w; drawn = 0; signs[2].mat.uniforms.decal.value = shots[id]; layout(); warm();
    },
    kick: () => { kicked = true; dirty = 3; },
    get info() { return { now, quality, ms: api.ms }; },
    stop: () => { if (!stopped) { stopped = true; cancelAnimationFrame(raf); renderer.dispose(); renderer.forceContextLoss(); } }
  };
  /** Dibuja todo una vez antes de mostrarlo, para que ningún cambio de escena dé un salto. */
  function warm() {
    live.cover.visible = true; world.lid.visible = true; world.spots.forEach((s) => { s.visible = true; s.scale.setScalar(1); }); live.onField.uniforms.wipe.value = 30; world.bowl.visible = world.sky.visible = true; orbit(S.view, S.end, 0);
    renderer.setRenderTarget(pool); renderer.render(world.outside, cam); between(S.way.at(-1)[1], S.cut, 0); renderer.render(below, cam); renderer.setRenderTarget(scrap); renderer.render(inside, cam); renderer.setRenderTarget(null); dirty = 20;
  }
  renderer.debug.checkShaderErrors = false; world = get(sport); layout();
  await Promise.all([renderer.compileAsync(inside, cam), renderer.compileAsync(world.outside, cam)]);
  world = null; await api.sport(sport, firstPins); raf = requestAnimationFrame(frame);
  return api;
}
