/** Cancha en 3D que mueve el balón por los lugares publicados de cada jugada. */
import * as THREE from 'three';
const GOLD = '#e6bd66', WINE = '#a52a48';
const image = (src) => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = src; });
const canvas = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });
const texture = (source) => { const t = new THREE.CanvasTexture(source); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t; };
const ease = (k) => (k < .5 ? 2 * k * k : 1 - (2 - 2 * k) ** 2 / 2);
const SIZE = { f: { L: 105, W: 68, m: 6, ball: 1, eye: 1 }, b: { L: 28.65, W: 15.24, m: 1.9, ball: .27, eye: .265 } };

export async function createCourt(box, files) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'low-power' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2)); box.textContent = ""; box.append(renderer.domElement);
  const im = Object.fromEntries(await Promise.all(Object.entries(files).map(async ([k, v]) => [k, await image(v)])));
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const camera = new THREE.PerspectiveCamera(36, 1.2, .1, 600);
  let world, S, sport, ball, shade, ring, layer, heat, marks, card, boards = [], paper, follow = true, mode = null, flash = 0;
  const look = new THREE.Vector3(), eye = new THREE.Vector3(), pos = new THREE.Vector3();

  const floorPx = 2048;
  const toPx = (u, v) => { const k = floorPx / (S.L + 2 * S.m); return [(S.m + u * S.L) * k, (S.m + v * S.W) * k, k]; };
  const to3 = ([u, v], h = 0) => new THREE.Vector3((u - .5) * S.L, h, (v - .5) * S.W);
  const sheet = () => canvas(floorPx, Math.round(floorPx * (S.W + 2 * S.m) / (S.L + 2 * S.m)));

  function paintFloor() {
    const c = sheet(), g = c.getContext('2d'), [x0, y0, k] = toPx(0, 0), w = S.L * k, h = S.W * k, f = sport === 'f';
    const line = (lw) => { g.lineWidth = lw * k; g.strokeStyle = f ? '#fbf8efe8' : '#fbf6eaf0'; };
    const arc = (x, y, r, a, b) => { g.beginPath(); g.arc(x0 + x * k, y0 + y * k, r * k, a, b); g.stroke(); };
    const box = (x, y, bw, bh) => g.strokeRect(x0 + x * k, y0 + y * k, bw * k, bh * k);
    const glow = (x, y, r, inner, blend) => { g.globalCompositeOperation = blend; const q = g.createRadialGradient(x, y, 0, x, y, r); q.addColorStop(0, inner); q.addColorStop(1, inner.slice(0, 7) + '00'); g.fillStyle = q; g.fillRect(0, 0, c.width, c.height); g.globalCompositeOperation = 'source-over'; };
    if (f) {
      const tile = 13 * k; for (let x = 0; x < c.width; x += tile) for (let y = 0; y < c.height; y += tile) g.drawImage(im.cesped, x, y, tile + 1, tile + 1);
      g.globalCompositeOperation = 'multiply'; g.fillStyle = '#9fb58c'; g.fillRect(0, 0, c.width, c.height); g.globalCompositeOperation = 'source-over';
      // Corte del césped en dos sentidos
      for (let i = 0; i < 18; i++) { g.fillStyle = i % 2 ? '#e9ffd012' : '#04180833'; g.fillRect(x0 + i * w / 18, y0, w / 18 + 1, h); }
      for (let i = 0; i < 10; i++) { g.fillStyle = i % 2 ? '#e9ffd00d' : '#04180822'; g.fillRect(x0, y0 + i * h / 10, w, h / 10 + 1); }
      // Desgaste frente a los arcos y en el centro
      for (const x of [3, 102]) { g.save(); g.translate(x0 + x * k, y0 + 34 * k); g.scale(.55, 1); const q = g.createRadialGradient(0, 0, 0, 0, 0, 8 * k); q.addColorStop(0, '#6b5a3266'); q.addColorStop(1, '#6b5a3200'); g.fillStyle = q; g.fillRect(-9 * k, -9 * k, 18 * k, 18 * k); g.restore(); }
      g.fillStyle = '#0a160dcc'; g.fillRect(0, 0, c.width, y0 - 2.6 * k); g.fillRect(0, y0 + h + 2.6 * k, c.width, y0); g.fillRect(0, 0, x0 - 2.6 * k, c.height); g.fillRect(x0 + w + 2.6 * k, 0, x0, c.height);
      for (const [x, y] of [[.22, .2], [.78, .2], [.22, .85], [.78, .85]]) glow(x0 + x * w, y0 + y * h, 34 * k, '#fff2c82e', 'soft-light');
    } else {
      const tile = 3.8 * k; for (let x = 0; x < c.width; x += tile) for (let y = 0; y < c.height; y += tile) g.drawImage(im.duela, x, y, tile + 1, tile + 1);
      g.globalCompositeOperation = 'soft-light'; g.fillStyle = '#ffd9a055'; g.fillRect(0, 0, c.width, c.height); g.globalCompositeOperation = 'source-over';
      // Franja oscura alrededor y dentro del triple, como una duela de dos tonos
      g.fillStyle = '#2a160a66'; for (const r of [0, 1]) { const X = (d) => x0 + (r ? S.L - d : d) * k, a = Math.asin(22 / 23.75), F = r ? Math.PI : 0; g.beginPath(); g.moveTo(X(0), y0 + .914 * k); g.arc(X(1.6), y0 + h / 2, 7.24 * k, F - (r ? -a : a), F + (r ? -a : a), Boolean(r)); g.lineTo(X(0), y0 + (S.W - .914) * k); g.fill(); }
      const q = g.createLinearGradient(0, 0, 0, c.height); q.addColorStop(0, '#24211e'); q.addColorStop(1, '#171513'); g.fillStyle = q; g.fillRect(0, 0, c.width, y0); g.fillRect(0, y0 + h, c.width, y0); g.fillRect(0, 0, x0, c.height); g.fillRect(x0 + w, 0, x0, c.height);
      g.strokeStyle = '#d8b566'; g.lineWidth = .06 * k; g.strokeRect(x0 - .45 * k, y0 - .45 * k, w + .9 * k, h + .9 * k);
      const keys = [['#6d1a30', '#43101e'], ['#c79a3a', '#86621a']]; [0, 1].forEach((r) => { const a = x0 + (r ? w - 5.79 * k : 0), p = g.createLinearGradient(a, 0, a + 5.79 * k, 0); p.addColorStop(r, keys[r][1]); p.addColorStop(1 - r, keys[r][0]); g.globalAlpha = .88; g.fillStyle = p; g.fillRect(a, y0 + h * .34, 5.79 * k, h * .32); g.globalAlpha = 1; });
      g.fillStyle = '#d8b566'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = `800 ${1.05 * k}px "Big Shoulders Display","Arial Narrow",sans-serif`;
      for (const x of [.25, .75]) g.fillText('G METRICS', x0 + w * x, y0 + h + 1.12 * k);
      for (const r of [0, 1]) { g.save(); g.translate(x0 + (r ? w + 1.12 * k : -1.12 * k), y0 + h / 2); g.rotate(r ? Math.PI / 2 : -Math.PI / 2); g.fillText('G METRICS', 0, 0); g.restore(); }
    }
    const lw = S.W * (f ? .4 : .37); g.globalAlpha = f ? .8 : .95; g.drawImage(im.logo, x0 + w / 2 - lw * k / 2, y0 + h / 2 - lw * k * .5, lw * k, lw * k); g.globalAlpha = 1;
    if (f) {
      line(.2); box(0, 0, 105, 68); g.beginPath(); g.moveTo(x0 + w / 2, y0); g.lineTo(x0 + w / 2, y0 + 20 * k); g.moveTo(x0 + w / 2, y0 + 48 * k); g.lineTo(x0 + w / 2, y0 + h); g.stroke(); arc(52.5, 34, 14, 0, 7);
      for (const r of [0, 1]) { const X = (d, n) => (r ? 105 - d - n : d); box(X(0, 16.5), 13.84, 16.5, 40.32); box(X(0, 5.5), 24.84, 5.5, 18.32); const F = r ? Math.PI : 0; arc(r ? 94 : 11, 34, 9.15, F - .925, F + .925); g.fillStyle = '#fbf8ef'; g.beginPath(); g.arc(x0 + (r ? 94 : 11) * k, y0 + 34 * k, .32 * k, 0, 7); g.fill(); for (const y of [0, 68]) { const up = y ? -1 : 1; const from = r ? (up > 0 ? Math.PI / 2 : Math.PI) : up > 0 ? 0 : -Math.PI / 2; arc(r ? 105 : 0, y, 1.3, from, from + Math.PI / 2); } }
    } else {
      line(.07); box(0, 0, S.L, S.W); g.beginPath(); g.moveTo(x0 + w / 2, y0); g.lineTo(x0 + w / 2, y0 + h * .31); g.moveTo(x0 + w / 2, y0 + h * .69); g.lineTo(x0 + w / 2, y0 + h); g.stroke();
      for (const r of [0, 1]) { const F = r ? Math.PI : 0, X = (d) => (r ? S.L - d : d), a = Math.asin(22 / 23.75); box(r ? S.L - 5.79 : 0, S.W * .34, 5.79, S.W * .32); arc(X(5.79), S.W / 2, 1.83, F - 1.571, F + 1.571); arc(X(1.6), S.W / 2, 7.24, F - a, F + a); arc(X(1.6), S.W / 2, 1.22, F - 1.571, F + 1.571);
        for (const y of [.914, S.W - .914]) { g.beginPath(); g.moveTo(x0 + X(0) * k, y0 + y * k); g.lineTo(x0 + X(4.33) * k, y0 + y * k); g.stroke(); } }
      // Reflejo de las luces en la madera encerada
      for (const [x, y] of [[.2, .3], [.5, .18], [.8, .3], [.35, .8], [.65, .8]]) glow(x0 + x * w, y0 + y * h, 4.6 * k, '#fff4dc2b', 'screen');
    }
    return texture(c);
  }

  /** Letrero de las vallas: el nombre y, con un gol, el aviso. */
  function sign(text, color) {
    const c = canvas(2048, 64), b = c.getContext('2d'); b.fillStyle = color ? '#d8b566' : '#141618'; b.fillRect(0, 0, 2048, 64); if (!color) { b.fillStyle = '#d8b566'; b.fillRect(0, 0, 2048, 3); }
    b.font = '800 40px "Big Shoulders Display","Arial Narrow",sans-serif'; b.textBaseline = 'middle'; b.fillStyle = color ? '#221a07' : '#d8b566';
    for (let x = 40; x < 2048; x += 402) { b.drawImage(im.logo, x, 8, 48, 48); b.fillText(text, x + 60, 35); }
    return texture(c);
  }

  function arena() {
    const g = new THREE.Group(), k = S.eye, W = S.L + 2 * S.m, D = S.W + 2 * S.m;
    const base = texture(im.publico); base.wrapS = base.wrapT = THREE.RepeatWrapping;
    boards = []; paper = [sign('G METRICS'), sign('¡GOL!', true)];
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(W * 3, D * 3), new THREE.MeshBasicMaterial({ color: sport === 'f' ? '#15201a' : '#1a1816' })); ground.rotation.x = -Math.PI / 2; ground.position.y = -.05 * k; g.add(ground);
    const side = (len) => {
      const crowd = base.clone(); crowd.repeat.set(len / W * 5, 1); crowd.needsUpdate = true;
      const s = new THREE.Group();
      const wall = new THREE.Mesh(new THREE.PlaneGeometry(len, 3 * k), new THREE.MeshBasicMaterial({ map: paper[0] })); wall.position.y = 1.5 * k; boards.push(wall);
      const stand = new THREE.Mesh(new THREE.PlaneGeometry(len * 1.35, 26 * k), new THREE.MeshBasicMaterial({ map: crowd, color: '#b9b3a8' })); stand.position.set(0, 12.5 * k, -11 * k); stand.rotation.x = -.62;
      const rail = new THREE.Mesh(new THREE.PlaneGeometry(len * 1.35, 1.1 * k), new THREE.MeshBasicMaterial({ color: '#b8944b' })); rail.position.set(0, 23.6 * k, -18.4 * k);
      const upper = new THREE.Mesh(new THREE.PlaneGeometry(len * 1.5, 26 * k), new THREE.MeshBasicMaterial({ map: crowd, color: '#77736c' })); upper.position.set(0, 36 * k, -26 * k); upper.rotation.x = -.5; s.add(rail, upper);
      s.add(wall, stand); return s;
    };
    const far = side(W); far.position.z = -D / 2; g.add(far);
    for (const r of [-1, 1]) { const e = side(D); e.position.x = r * W / 2; e.rotation.y = -r * Math.PI / 2; g.add(e); }
    return g;
  }

  const bar = (a, b, r, color) => { const d = b.clone().sub(a), m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, d.length(), 10), new THREE.MeshStandardMaterial({ color, roughness: .55, metalness: .25 })); m.position.copy(a).addScaledVector(d, .5); m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()); return m; };
  const V = (x, y, z) => new THREE.Vector3(x, y, z);
  function net(points, color, opacity) { return new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(points), new THREE.LineBasicMaterial({ color, transparent: true, opacity })); }
  function targets() {
    const g = new THREE.Group();
    if (sport === 'f') for (const x of [-52.5, 52.5]) for (const z of [-34, 34]) { const flag = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 1), new THREE.MeshBasicMaterial({ color: '#d8b566', side: THREE.DoubleSide })); flag.position.set(x + .75, 2.5, z); g.add(bar(V(x, 0, z), V(x, 3, z), .09, '#f3eee4'), flag); }
    for (const r of [-1, 1]) {
      const X = r * S.L / 2;
      if (sport === 'f') {
        const a = 3.66, h = 2.9, d = r * 2.6; // arco un poco más alto de lo real para que se vea en el celular
        g.add(bar(V(X, 0, -a), V(X, h, -a), .16, '#fff'), bar(V(X, 0, a), V(X, h, a), .16, '#fff'), bar(V(X, h, -a), V(X, h, a), .16, '#fff'));
        const p = []; for (let i = 0; i <= 14; i++) { const z = -a + i * a / 7; p.push(V(X, h, z), V(X + d, 0, z)); } for (let i = 0; i <= 6; i++) { const t = i / 6; p.push(V(X + d * t, h * (1 - t), -a), V(X + d * t, h * (1 - t), a)); for (const z of [-a, a]) p.push(V(X, h * (1 - t), z), V(X + d * t, h * (1 - t), z)); }
        g.add(net(p, '#ffffff', .5));
      } else {
        const hx = X - r * 1.6, bx = X - r * 1.22;
        const glass = new THREE.Mesh(new THREE.BoxGeometry(.05, 1.07, 1.83), new THREE.MeshStandardMaterial({ color: '#dfe7ea', transparent: true, opacity: .28, roughness: .3 })); glass.position.set(bx, 3.42, 0);
        const edge = new THREE.LineSegments(new THREE.EdgesGeometry(glass.geometry), new THREE.LineBasicMaterial({ color: '#fff' })); edge.position.copy(glass.position);
        const rim = new THREE.Mesh(new THREE.TorusGeometry(.25, .025, 8, 28), new THREE.MeshStandardMaterial({ color: '#c8571f', roughness: .5 })); rim.rotation.x = Math.PI / 2; rim.position.set(hx, 3.05, 0);
        const p = []; for (let i = 0; i < 12; i++) { const t = i * Math.PI / 6, q = t + Math.PI / 6; p.push(V(hx + .25 * Math.cos(t), 3.05, .25 * Math.sin(t)), V(hx + .15 * Math.cos(q), 2.6, .15 * Math.sin(q)), V(hx + .25 * Math.cos(q), 3.05, .25 * Math.sin(q)), V(hx + .15 * Math.cos(t), 2.6, .15 * Math.sin(t))); }
        g.add(glass, edge, rim, net(p, '#ffffff', .75), bar(V(X + r * 1.1, 0, 0), V(X + r * .9, 2.9, 0), .13, '#24282b'), bar(V(X + r * .9, 2.9, 0), V(bx, 3.3, 0), .08, '#24282b'));
      }
    }
    return g;
  }

  const flat = (map, y, extra = {}) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(S.L + 2 * S.m, S.W + 2 * S.m), new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false, ...extra })); m.rotation.x = -Math.PI / 2; m.position.y = y; return m; };

  function setMatch(kind) {
    if (world) { paper.forEach((t) => t.dispose()); world.traverse((o) => { o.geometry?.dispose(); [o.material].flat().forEach((m) => { m?.map?.dispose(); m?.dispose(); }); }); }
    sport = kind; S = SIZE[kind]; world = new THREE.Scene(); world.background = new THREE.Color('#131517'); world.fog = new THREE.Fog('#131517', 230 * S.eye, 420 * S.eye);
    world.add(new THREE.HemisphereLight('#fff6e4', '#3a3a36', 2.1)); const sun = new THREE.DirectionalLight('#fff3da', 1.9); sun.position.set(-20, 50, 30); world.add(sun);
    const floor = flat(paintFloor(), 0, { transparent: false, depthWrite: true }); world.add(floor, arena(), targets());
    layer = sheet(); layer.width /= 2; layer.height = Math.round(layer.height / 2); heat = flat(texture(layer), .012 * S.eye * 4); heat.renderOrder = 1; world.add(heat);
    ball = new THREE.Mesh(new THREE.SphereGeometry(S.ball, 32, 24), new THREE.MeshStandardMaterial({ map: texture(kind === 'f' ? im.balon : im.balonmano), roughness: .85 })); ball.position.set(0, S.ball, 0);
    const sc = canvas(128, 128), sg = sc.getContext('2d'), gr = sg.createRadialGradient(64, 64, 4, 64, 64, 62); gr.addColorStop(0, '#000c'); gr.addColorStop(1, '#0000'); sg.fillStyle = gr; sg.fillRect(0, 0, 128, 128);
    shade = new THREE.Mesh(new THREE.PlaneGeometry(S.ball * 3.4, S.ball * 3.4), new THREE.MeshBasicMaterial({ map: texture(sc), transparent: true, depthWrite: false })); shade.rotation.x = -Math.PI / 2; shade.renderOrder = 2;
    ring = new THREE.Mesh(new THREE.RingGeometry(S.ball * 1.5, S.ball * 1.78, 48), new THREE.MeshBasicMaterial({ color: GOLD, transparent: true, depthWrite: false })); ring.rotation.x = -Math.PI / 2; ring.renderOrder = 3;
    card = new THREE.Mesh(new THREE.BoxGeometry(3.4, 4.8, .16), new THREE.MeshStandardMaterial({ color: '#f2c230', roughness: .5, emissive: '#000' })); card.visible = false;
    const n = 170, geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3)); const col = new Float32Array(n * 3); for (let i = 0; i < n; i++) new THREE.Color(['#e6bd66', '#f4efe3', '#a52a48', '#c9a556'][i % 4]).toArray(col, i * 3); geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    marks = new THREE.Points(geo, new THREE.PointsMaterial({ size: 1.1 * S.eye * (kind === 'b' ? 1.4 : 1), vertexColors: true })); marks.visible = false; marks.frustumCulled = false; marks.userData = { v: new Float32Array(n * 3), t: 9 };
    world.add(shade, ring, ball, card, marks); mode = null; flash = 0; pos.set(0, S.ball, 0); place(0);
  }

  const color = (side) => (side === 1 ? WINE : GOLD);
  const wipe = () => { const g = layer.getContext('2d'); g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, layer.width, layer.height); g.setTransform(.5, 0, 0, .5, 0, 0); g.globalAlpha = 1; return g; };
  const flush = () => { heat.material.map.needsUpdate = true; };
  /** Fútbol: los últimos pases, de donde salieron a donde llegaron. Baloncesto: los últimos tiros. */
  function drawTrail(list) {
    const g = wipe(), k = toPx(0, 0)[2]; g.lineCap = 'round';
    list.forEach((e, i) => {
      const a = (i + 1) / list.length, [x, y] = toPx(...e.at); g.strokeStyle = g.fillStyle = e.side === 1 ? '#f08aa2' : '#ffd97a';
      if (sport === 'f' && e.to) { const [u, v] = toPx(...e.to); g.globalAlpha = .12 + .55 * a; g.lineWidth = .42 * k; g.beginPath(); g.moveTo(x, y); g.lineTo(u, v); g.stroke(); g.beginPath(); g.arc(x, y, .62 * k, 0, 7); g.fill(); }
      if (sport === 'b') { g.globalAlpha = .3 + .7 * a; g.lineWidth = .09 * k; g.beginPath(); g.arc(x, y, .3 * k, 0, 7); if (e.made) g.fill(); else { g.beginPath(); g.moveTo(x - .22 * k, y - .22 * k); g.lineTo(x + .22 * k, y + .22 * k); g.moveTo(x + .22 * k, y - .22 * k); g.lineTo(x - .22 * k, y + .22 * k); g.stroke(); } }
    }); g.globalAlpha = 1; flush();
  }
  /** Mapa por zonas: cada baldosa crece con las jugadas que hubo ahí y toma el color del equipo que más tuvo. */
  function drawHeat(events) {
    const g = wipe(), k = toPx(0, 0)[2], R = sport === 'f' ? 3.5 : .74, dx = Math.sqrt(3) * R, dy = 1.5 * R, cells = new Map();
    for (const e of events) {
      const x = e.at[0] * S.L, y = e.at[1] * S.W; let best = null;
      for (let r = Math.floor(y / dy) - 1; r <= Math.floor(y / dy) + 2; r++) for (let c = Math.floor(x / dx) - 1; c <= Math.floor(x / dx) + 2; c++) { const cx = (c + (r & 1 ? .5 : 0)) * dx, cy = r * dy, d = (cx - x) ** 2 + (cy - y) ** 2; if (!best || d < best.d) best = { d, cx, cy, id: r + ':' + c }; }
      const q = cells.get(best.id) || { ...best, n: [0, 0] }; q.n[e.side]++; cells.set(best.id, q);
    }
    const all = [...cells.values()], sums = all.map((q) => q.n[0] + q.n[1]).sort((a, b) => a - b), top = Math.max(2, sums[Math.floor(sums.length * .95)] || 1);
    g.save(); g.beginPath(); g.rect(...toPx(0, 0).slice(0, 2), S.L * k, S.W * k); g.clip();
    for (const q of all) {
      if (sport === 'f' && q.n[0] + q.n[1] < top * .12) continue;
      const t = Math.max(sport === 'b' ? .45 : 0, Math.min(1, (q.n[0] + q.n[1]) / top)), side = q.n[1] > q.n[0] ? 1 : 0, r = R * (.42 + .53 * Math.sqrt(t)) * k, [x0, y0] = toPx(0, 0), x = x0 + q.cx * k, y = y0 + q.cy * k;
      const hex = (m, o = 0) => { g.beginPath(); for (let i = 0; i < 6; i++) g.lineTo(x + m * Math.sin(i * Math.PI / 3), y + o + m * Math.cos(i * Math.PI / 3)); g.closePath(); };
      g.globalAlpha = .3 + .3 * t; g.fillStyle = '#0b0906'; hex(r, r * .14); g.fill();
      const p = g.createLinearGradient(0, y - r, 0, y + r); (side ? ['#d4506f', '#7d1c34'] : ['#ffdf8f', '#b98528']).forEach((c, i) => p.addColorStop(i, c)); g.globalAlpha = .4 + .56 * t; g.fillStyle = p; hex(r); g.fill();
      g.globalAlpha = .35 + .5 * t; g.lineWidth = Math.max(1.2, r * .07); g.strokeStyle = side ? '#ffc3cf' : '#fff3cf'; hex(r * .93); g.stroke();
    }
    g.restore(); flush();
  }
  /** Sin posiciones: el largo de la cancha es el reloj, con el local arriba y el visitante abajo. */
  function drawTimeline(events) {
    const g = wipe(), k = toPx(0, 0)[2]; g.textAlign = 'center'; g.textBaseline = 'middle'; const font = (n) => { g.font = `800 ${n * k}px "Big Shoulders Display","Arial Narrow",sans-serif`; };
    for (const v of [.26, .74]) { const [a, y] = toPx(.04, v), [b] = toPx(.96, v); g.strokeStyle = '#ffffff66'; g.lineWidth = .35 * k; g.beginPath(); g.moveTo(a, y); g.lineTo(b, y); g.stroke(); }
    font(3); g.fillStyle = '#ffffffc9'; for (const m of [0, 15, 30, 45, 60, 75, 90]) { const [x, y] = toPx(.04 + .92 * m / 90, .955); g.fillText(m + "'", x, y); }
    const used = {};
    for (const e of events.filter((q) => q.minute)) {
      const u = .04 + .92 * Math.min(90, e.minute) / 90, key = e.side + ':' + Math.round(u * 28), n = used[key] = (used[key] || 0) + 1, dir = e.side ? 1 : -1; const [x, y0] = toPx(u, e.side ? .74 : .26), y = y0 + dir * (n - 1) * 6 * k;
      g.fillStyle = '#0007'; g.beginPath(); g.arc(x + .3 * k, y + .5 * k, 2.9 * k, 0, 7); g.fill(); g.fillStyle = e.kind === 'gol' ? '#d8b566' : '#f4efe3'; g.beginPath(); g.arc(x, y, 2.7 * k, 0, 7); g.fill();
      if (e.kind === 'amarilla' || e.kind === 'roja') { g.fillStyle = e.kind === 'roja' ? '#b3202f' : '#e9b51d'; g.strokeStyle = '#3a2c05'; g.lineWidth = .2 * k; g.fillRect(x - 1.05 * k, y - 1.55 * k, 2.1 * k, 3.1 * k); g.strokeRect(x - 1.05 * k, y - 1.55 * k, 2.1 * k, 3.1 * k); }
      else if (e.kind === 'cambio') { for (const [d, c] of [[-1, '#2f7a43'], [1, '#a3243c']]) { g.fillStyle = c; g.beginPath(); g.moveTo(x + d * .95 * k - .85 * k, y + (d < 0 ? .7 : -.7) * k); g.lineTo(x + d * .95 * k + .85 * k, y + (d < 0 ? .7 : -.7) * k); g.lineTo(x + d * .95 * k, y + (d < 0 ? -1.2 : 1.2) * k); g.fill(); } }
      else { font(2.5); g.fillStyle = '#221a07'; g.fillText(e.kind === 'gol' ? 'GOL' : 'PEN', x, y + .15 * k); }
    }
    flush();
  }
  const hide = (v) => { ball.visible = shade.visible = ring.visible = !v; };
  function view(kind, events) { mode = kind; hide(kind !== null); if (kind === null) drawTrail(events); else if (kind === 'heat') drawHeat(events); else if (kind === 'time') drawTimeline(events); else { wipe(); flush(); } }
  /** Celebración del gol: vallas, papelitos y el arco que se sacude. Tarjeta: sube sobre la jugada. */
  function goal(side) {
    flash = 5; if (still) return; const x = (side === 1 ? -1 : 1) * S.L * .46, { v } = marks.userData, a = marks.geometry.attributes.position.array;
    for (let i = 0; i < a.length; i += 3) { a[i] = x; a[i + 1] = 3; a[i + 2] = (Math.random() - .5) * 10; const w = Math.random() * 6.3, s = 3 + Math.random() * 9; v[i] = Math.cos(w) * s - Math.sign(x) * 5; v[i + 1] = 12 + Math.random() * 13; v[i + 2] = Math.sin(w) * s; } marks.userData.t = 0; marks.visible = true;
  }
  let cardT = 9; function showCard(red) { card.material.color.set(red ? '#c4202f' : '#f2c230'); cardT = 0; card.visible = !mode; card.position.set(pos.x, 5, pos.z); }

  /** Recorrido del balón entre dos momentos, en segundos. Los tramos salen de los puntos publicados. */
  function plan(e, start, target, room) {
    const segs = [], from = e.at ? to3(e.at, S.ball) : start.clone(), gap = start.distanceTo(from); let end = from, used = 0; if (gap > S.L * .012) { used = Math.min(1.3, Math.max(.3, gap / (sport === 'f' ? 16 : 7.5))); segs.push({ a: start.clone(), b: from, h: 0, t: 0, s: used }); } let hit = 0; const add = (a, b, s, h = 0) => { segs.push({ a, b, h, t: used, s }); used += s; end = b; };
    if (e.hoop !== undefined) {
      const x = (e.hoop === 0 ? 1 : -1) * (S.L / 2 - 1.6), rim = V(x, 3.05 + S.ball * .6, 0), d = from.distanceTo(rim); segs.push({ a: from, b: from, h: 0, t: used, s: .45 }); used += .45;
      add(from, rim, .85 + d * .05, 1 + d * .16); add(rim, e.made ? V(x, S.ball, 0) : V(x - Math.sign(x) * .7, S.ball, .5), e.made ? .5 : .6, e.made ? 0 : .35);
    } else if (e.to) { const b = to3(e.to, S.ball); if (e.kind === 'gol') b.x += Math.sign(b.x) * 1.4; const d = from.distanceTo(b); add(from, b, Math.max(.45, d / (e.kind === 'gol' || e.kind === 'remate' ? 24 : 19)), d > 24 || e.high ? d * .13 : d * .015); }
    hit = used;
    if (target) { const b = to3(target, S.ball), d = end.distanceTo(b), min = sport === 'f' ? Math.max(.25, d / 13) : Math.max(.5, d / 7.5); const free = Math.max(min, room - used), s = free > 6 ? Math.max(1.1, min) : free; if (d > .02) { const t = used + free - s; segs.push({ a: end, b, h: 0, t, s }); used += free; end = b; } }
    return { segs, need: used, end, hit };
  }
  function move(p, t) { if (!p?.segs.length) return; let q = p.segs[0]; for (const s of p.segs) if (s.t <= t) q = s; const k = Math.min(1, Math.max(0, (t - q.t) / q.s)), old = pos.clone(); pos.lerpVectors(q.a, q.b, q.h > .5 ? k : sport === 'b' && q.s > .6 ? ease(k) : k); pos.y += q.h * 4 * k * (1 - k); const d = pos.clone().sub(old); if (d.length() < S.L * .2) { ball.rotateOnWorldAxis(V(0, 0, 1), -d.x / S.ball * .5); ball.rotateOnWorldAxis(V(1, 0, 0), d.z / S.ball * .5); } }

  /** La cámara acompaña el balón y nunca lo deja salir del cuadro. dt = 0: salta directo. */
  function place(dt) {
    const k = S.eye, tight = follow && !mode, wide = Math.max(1, 1.04 / camera.aspect), z = sport === 'f' ? 1 : 1.32, f = dt ? 1 - Math.exp(-dt * 3.2) : 1;
    const target = tight ? V(pos.x * .93, 0, pos.z * .8) : V(0, 0, 1 * k), from = tight ? V(pos.x * .8, 46 * k * z, 56 * k * z + pos.z * .8) : V(0, 146 * k * wide, 100 * k * wide);
    look.lerp(target, f); eye.lerp(from, f);
    if (tight) { const lim = (sport === 'f' ? 11 : 3.6) * Math.min(1.3, camera.aspect), dx = pos.x - look.x, dz = pos.z - look.z, mx = Math.sign(dx) * Math.max(0, Math.abs(dx) - lim), mz = Math.sign(dz) * Math.max(0, Math.abs(dz) - lim); look.x += mx; eye.x += mx; look.z += mz; eye.z += mz; }
    camera.position.copy(eye); camera.lookAt(look);
  }
  const clock = new THREE.Clock(); let size = '', visible = true, onFrame = null;
  const watch = new IntersectionObserver(([e]) => { visible = e.isIntersecting; }); watch.observe(box);
  let frame = 0, slow = 0, stopped = false; function tick() {
    if (stopped) return; frame = requestAnimationFrame(tick); const dt = Math.min(.2, clock.getDelta()); if (!world || !visible || document.hidden) return;
    const s = `${box.clientWidth}x${box.clientHeight}`; if (s !== size && box.clientWidth) { size = s; renderer.setSize(box.clientWidth, box.clientHeight); camera.aspect = box.clientWidth / box.clientHeight; camera.updateProjectionMatrix(); place(0); }
    onFrame?.(dt); ball.position.copy(pos);
    // Si el teléfono no alcanza, baja la nitidez antes que la fluidez.
    if (slow >= 0) { slow = dt > .04 ? slow + 1 : Math.max(0, slow - 1); if (slow > 45) { slow = -1; renderer.setPixelRatio(1); size = ''; } }
    const p = clock.elapsedTime % 1.8 / 1.8, high = Math.max(0, pos.y - S.ball); ring.scale.setScalar(1 + p * .7); ring.material.opacity = high > .4 * S.eye ? 0 : .75 * (1 - p); ring.position.set(pos.x, .1 * S.eye, pos.z);
    shade.position.set(pos.x, .08 * S.eye, pos.z); shade.scale.setScalar(1 + high * .05 / S.eye * .5); shade.material.opacity = 1 / (1 + high * .12 / S.eye * .5);
    if (flash > 0) { flash -= dt; const on = flash > 0 && (still || Math.floor(flash * 3) % 2 === 0); boards.forEach((b) => { b.material.map = paper[on ? 1 : 0]; }); }
    const m = marks.userData; if (marks.visible) { m.t += dt; const a = marks.geometry.attributes.position; for (let i = 0; i < a.array.length; i += 3) { m.v[i + 1] -= 11 * dt; for (let n = 0; n < 3; n++) a.array[i + n] += m.v[i + n] * dt; if (a.array[i + 1] < .1) { a.array[i + 1] = .1; m.v[i] = m.v[i + 2] = 0; } } a.needsUpdate = true; if (m.t > 5) marks.visible = false; }
    if (card.visible) { cardT += dt; const u = Math.min(1, cardT / .5); card.position.y = 3 + 4.5 * ease(u); card.rotation.y = still ? 0 : (1 - u) * 6; if (cardT > 3 || mode) card.visible = false; }
    place(dt); renderer.render(world, camera);
  }
  tick();
  const clean = () => { paper?.forEach((t) => t.dispose()); world?.traverse((o) => { o.geometry?.dispose(); [o.material].flat().forEach((m) => { m?.map?.dispose(); m?.dispose(); }); }); };
  return {
    setMatch, view, goal, showCard, plan, move, setFollow: (v) => { follow = v; }, onFrame: (f) => { onFrame = f; },
    jump: (to) => { if (to) pos.copy(to); flash = 0; marks.visible = card.visible = false; boards.forEach((b) => { b.material.map = paper[0]; }); place(0); },
    /** Dónde se ve un punto sobre el balón, de 0 a 1. */
    spot: (up) => { const q = pos.clone().setY(up).project(camera); return [(q.x + 1) / 2, (1 - q.y) / 2]; },
    where: () => pos.clone(),
    stop: () => { stopped = true; cancelAnimationFrame(frame); watch.disconnect(); clean(); renderer.dispose(); renderer.forceContextLoss(); renderer.domElement.remove(); }
  };
}
