// Materiales con textura real. La luz del túnel se calcula una vez y se guarda en cada superficie:
// en cada cuadro solo queda leer una imagen y girar su relieve hacia la lámpara.
import * as T from 'three';

const tile = (t, srgb) => { t.flipY = false; // las imágenes ya llegan volteadas
   t.wrapS = t.wrapT = T.RepeatWrapping; t.anisotropy = 8; if (srgb) t.colorSpace = T.SRGBColorSpace; t.needsUpdate = true; return t; };
/** Junta en una sola imagen el relieve (rg), un dato extra (b) y el tono (a). Lo hace la tarjeta gráfica, al instante. */
function packer(renderer) {
  const scene = new T.Scene(), cam = new T.Camera(), plain = (i) => { const t = tile(new T.Texture(i)); t.generateMipmaps = false; t.minFilter = T.LinearFilter; return t; };
  const mat = new T.ShaderMaterial({
    depthTest: false, uniforms: { h: { value: null }, a: { value: null }, x: { value: null }, k: { value: 1 }, px: { value: 1 } },
    vertexShader: 'varying vec2 v; void main(){ v = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: `uniform sampler2D h, a, x; uniform float k, px; varying vec2 v; float H(float i, float j){ return texture2D(h, v + vec2(i, j) * px).r; }
      void main(){ vec3 n = normalize(vec3((H(-1.0, 0.0) - H(1.0, 0.0)) * k, (H(0.0, -1.0) - H(0.0, 1.0)) * k, 1.0)); gl_FragColor = vec4(n.xy * 0.5 + 0.5, texture2D(x, v).r, texture2D(a, v).r); }`
  });
  mat.blending = T.NoBlending; scene.add(new T.Mesh(new T.PlaneGeometry(2, 2), mat));
  return (height, tone, extra, strength) => {
    const n = height.width, rt = new T.WebGLRenderTarget(n, n, { generateMipmaps: true, minFilter: T.LinearMipmapLinearFilter, depthBuffer: false }), u = mat.uniforms; tile(rt.texture);
    const used = [height, tone, extra].map(plain); [u.h.value, u.a.value, u.x.value] = used; u.k.value = strength; u.px.value = 1 / n;
    renderer.setRenderTarget(rt); renderer.render(scene, cam); renderer.setRenderTarget(null); used.forEach((t) => t.dispose()); return rt.texture;
  };
}

const surfaceVertex = `
  attribute vec3 color; attribute vec4 ldir; uniform float size;
  varying vec3 vP, vN, vC, vT, vB; varying vec4 vL; varying vec2 vUv, vW;
  void main(){
    vP = position; vN = normal; vC = color; vL = ldir; vUv = uv; vec3 a = abs(normal);
    if (a.x > 0.6) { vW = position.zy; vT = vec3(0,0,1); vB = vec3(0,1,0); }
    else if (a.y > 0.6) { vW = position.xz; vT = vec3(1,0,0); vB = vec3(0,0,1); }
    else { vW = position.xy; vT = vec3(1,0,0); vB = vec3(0,1,0); }
    vW /= size;
    #ifdef TURN
      vW = vW.yx; vec3 k = vT; vT = vB; vB = k;
    #endif
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }`;
const surfaceFragment = `
  uniform sampler2D map, decal, reflection; uniform vec3 tint; uniform float bump, shine, gloss, lift; uniform vec2 screen;
  varying vec3 vP, vN, vC, vT, vB; varying vec4 vL; varying vec2 vUv, vW;
  float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
  void main(){
    vec4 t = texture2D(map, vW); float broad = texture2D(map, vW * 0.137 + 0.31).a;
    vec3 n0 = normalize(vN), n = normalize(n0 + (vT * (t.r * 2.0 - 1.0) + vB * (t.g * 2.0 - 1.0)) * bump);
    vec3 L = normalize(vL.xyz + 1e-4), E = normalize(cameraPosition - vP);
    float relief = mix(1.0, clamp(max(dot(n, L), 0.0) / max(dot(n0, L), 0.16), 0.0, 2.6), vL.w);
    float tone = t.a * (0.62 + 0.66 * broad); vec3 paint = tint * tone * 1.45; float alpha = 1.0;
    #ifdef DECAL
      vec4 d = texture2D(decal, vUv); alpha = d.a * smoothstep(0.2, 0.46, t.b) * (0.55 + 0.45 * smoothstep(0.12, 0.45, t.a)) * 0.97;
      paint = d.rgb * (0.95 + 0.85 * tone);
      #ifdef CLOTH
        alpha = smoothstep(0.3, 0.7, d.a); paint = d.rgb * (1.02 + 0.3 * t.a);
      #endif
    #endif
    float spec = pow(max(dot(n, normalize(L + E)), 0.0), gloss) * shine * vL.w;
    vec3 c = paint * vC * relief * lift + vC * spec * (0.4 + t.a);
    #ifdef FLOOR
      float wet = t.b * smoothstep(0.1, 0.75, broad), f = 0.05 + 0.75 * pow(1.0 - max(dot(n0, E), 0.0), 3.2);
      vec2 s = gl_FragCoord.xy / screen + (t.rg - 0.5) * vec2(0.05, 0.12) / (1.0 + 0.12 * length(cameraPosition - vP));
      vec3 r = textureLod(reflection, s, mix(4.6, 1.1, wet)).rgb;
      c = c * (1.0 - f * 0.4) + r * f * (0.6 + 1.5 * wet);
    #endif
    c += (hash(gl_FragCoord.xy) - 0.5) * 0.006;
    gl_FragColor = vec4(c, alpha);
    #include <colorspace_fragment>
  }`;

export function materials(img, renderer) {
  const pack = packer(renderer);
  const concrete = pack(img.concretoH, img.concretoA, img.concretoH, 5), floor = pack(img.pisoH, img.pisoA, img.pisoG, 4);
  const color = (i) => { const t = new T.Texture(i); return tile(t, true); };
  const metal = tile(new T.Texture(img.metal)), wood = color(img.madera), grass = color(img.cesped);
  const surface = (o, defines = {}) => new T.ShaderMaterial({
    defines, transparent: !!defines.DECAL, vertexShader: surfaceVertex, fragmentShader: surfaceFragment,
    uniforms: { map: { value: o.map || concrete }, decal: { value: o.decal || null }, reflection: { value: null }, screen: { value: new T.Vector2(1, 1) }, tint: { value: new T.Color(o.tint || '#fff') }, size: { value: o.size || 2.45 }, bump: { value: o.bump ?? 1 }, lift: { value: 1 }, shine: { value: o.shine ?? 0.03 }, gloss: { value: o.gloss ?? 12 } }
  });
  /** Latón envejecido: el cepillado rompe el brillo y la suciedad lo apaga. */
  const brass = (cap, bright = 1, lit = false) => new T.ShaderMaterial({
    uniforms: { cap: { value: cap }, map: { value: metal }, bright: { value: bright } }, defines: lit ? { LIT: 1 } : {},
    vertexShader: `varying vec3 vN, vP, vC; varying vec2 vW;
      #ifdef LIT
        attribute vec3 color;
      #endif
      void main(){ vN = normalMatrix * normal; vec4 m = modelViewMatrix * vec4(position, 1.0); vP = m.xyz; vec3 a = abs(normal);
        vW = a.x > 0.6 ? position.zy : a.y > 0.6 ? position.xz : position.xy; vC = vec3(1.0);
        #ifdef LIT
          vC = color;
        #endif
        gl_Position = projectionMatrix * m; }`,
    fragmentShader: `uniform sampler2D cap, map; uniform float bright; varying vec3 vN, vP, vC; varying vec2 vW;
      void main(){ float s = texture2D(map, vW * vec2(1.3, 3.1)).r, g = texture2D(map, vW * 0.37 + 0.2).r;
        vec3 n = normalize(vN); n.y += (s - 0.6) * 0.75; n = normalize(n);
        vec3 e = normalize(vP), x = normalize(vec3(e.z, 0.0, -e.x)), y = cross(e, x);
        vec3 c = texture2D(cap, vec2(dot(x, n), dot(y, n)) * 0.47 + 0.5).rgb; float l = dot(c, vec3(0.33));
        c = mix(c, vec3(l) * vec3(1.05, 0.86, 0.6), 0.35) * (0.3 + 0.95 * s) * smoothstep(0.1, 0.62, g);
        gl_FragColor = vec4(c * bright * min(vC * 2.2, vec3(1.25)), 1.0);
        #include <colorspace_fragment>
      }`
  });
  /** El logo conserva su dibujo; solo recibe la luz de la lámpara y el cepillado del metal. */
  const crest = (logo, shade) => new T.ShaderMaterial({
    transparent: true, depthWrite: false, uniforms: { map: { value: logo }, metal: { value: metal }, shade: { value: shade } },
    vertexShader: 'varying vec2 v; varying vec3 e; void main(){ v = uv; vec4 m = modelViewMatrix * vec4(position, 1.0); e = -m.xyz; gl_Position = projectionMatrix * m; }',
    fragmentShader: `uniform sampler2D map, metal; uniform float shade; varying vec2 v; varying vec3 e;
      void main(){ vec4 t = texture2D(map, v); float s = texture2D(metal, v * vec2(1.4, 2.6)).r, g = texture2D(metal, v * 0.8 + 0.4).r;
        float l = dot(t.rgb, vec3(0.3, 0.6, 0.1)), gold = smoothstep(0.02, 0.2, t.r - t.b);
        vec3 c = t.rgb * mix(1.0, 0.5 + 0.85 * s, 0.8) * (0.72 + 0.42 * g); c = c / (1.0 + 0.55 * l) * 1.18;
        c *= mix(1.0, 0.42 + 0.78 * smoothstep(0.0, 1.0, v.y), shade);
        float band = (v.x - 0.5) * 0.8 + (v.y - 0.5) * 0.5 + normalize(e).x * 1.7 + (s - 0.6) * 0.35;
        c += vec3(1.0, 0.8, 0.48) * exp(-band * band * 26.0) * gold * l * 0.75 * s;
        gl_FragColor = vec4(c, t.a);
        #include <colorspace_fragment>
      }`
  });
  const gleam = `
    // Las lámparas del techo se reflejan en el barniz: se calcula dónde cae cada una, sin dibujar nada dos veces.
    vec3 gleam(vec3 p, float rough){ vec3 E = normalize(cameraPosition - p), n = normalize(vec3((rough - 0.6) * 0.05, 1.0, (rough - 0.6) * 0.035)), r = reflect(-E, n);
      float f = 0.035 + 0.6 * pow(1.0 - max(E.y, 0.0), 4.0); if (r.y < 0.02) return vec3(0.0); vec2 h = p.xz + r.xz * ((74.0 - p.y) / r.y), g = abs(fract(h / vec2(34.0, 26.0) + 0.5) - 0.5);
      float l = smoothstep(0.24, 0.08, g.x) * smoothstep(0.2, 0.03, g.y) * step(abs(h.x), 85.0) * step(abs(h.y), 65.0);
      return vec3(1.0, 0.95, 0.86) * f * (l * 1.5 + 0.13); }`;
  const worldVertex = 'varying vec3 vP; varying vec2 vUv; void main(){ vUv = uv; vec4 w = modelMatrix * vec4(position, 1.0); vP = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }';
  const blades = `uniform sampler2D grass; varying vec3 vP; varying vec2 vUv;
    vec3 near(){ return texture2D(grass, vP.xz / 1.9).rgb; }
    float light(){ return 1.32 - 0.62 * clamp(length(vP.xz / vec2(66.0, 48.0)), 0.0, 1.0); }`;
  const pitch = new T.ShaderMaterial({
    uniforms: { grass: { value: grass }, noise: { value: concrete } }, vertexShader: worldVertex,
    fragmentShader: `uniform sampler2D noise; ${blades}
      void main(){ vec2 p = vP.xz; vec3 a = near(), b = texture2D(grass, mat2(0.8, 0.6, -0.6, 0.8) * p / 7.3).rgb;
        float big = texture2D(noise, p / 71.0).a, mid = texture2D(noise, p.yx / 17.0 + 0.3).a, l = dot(a, vec3(0.33));
        vec3 c = a * (0.62 + 2.6 * dot(b, vec3(0.33))) ;
        float inside = step(abs(p.x), 52.5) * step(abs(p.y), 34.0), w = p.x / 5.8333 + (mid - 0.6) * 0.035;
        float stripe = smoothstep(-0.06, 0.06, sin(w * 3.14159)); c *= mix(0.9, mix(0.8, 1.2, stripe), inside);
        c = mix(vec3(dot(c, vec3(0.3, 0.6, 0.1))) * vec3(1.02, 1.0, 0.72), c, 0.7 + 0.12 * big); c *= 0.66 + 0.5 * big + 0.26 * (mid - 0.5);
        float worn = max(exp(-dot((abs(p) - vec2(49.0, 0.0)) / vec2(4.6, 7.0), (abs(p) - vec2(49.0, 0.0)) / vec2(4.6, 7.0))), 0.0);
        c = mix(c, vec3(0.13, 0.105, 0.05) * (0.5 + 5.0 * l), smoothstep(0.3, 1.0, worn * (0.1 + mid * 1.1)) * 0.5);
        gl_FragColor = vec4(pow(c * light(), vec3(1.16)) * vec3(0.8, 0.84, 0.72), 1.0);
        #include <colorspace_fragment>
      }`
  });
  /** Pintura sobre el césped: las hojas la rompen y se nota de cerca. */
  const paint = (map, tone = '#e9e6da') => new T.ShaderMaterial({
    transparent: true, depthWrite: false, defines: map ? { MAP: 1 } : {}, uniforms: { grass: { value: grass }, map: { value: map }, tone: { value: new T.Color(tone) }, opacity: { value: 0.93 } }, vertexShader: worldVertex,
    fragmentShader: `uniform sampler2D map; uniform vec3 tone; uniform float opacity; ${blades}
      void main(){ vec3 g = near(); float l = dot(g, vec3(0.33)); vec4 t = vec4(tone, 1.0);
        #ifdef MAP
          t = texture2D(map, vUv); t.rgb = t.rgb / (1.0 + 0.5 * dot(t.rgb, vec3(0.33)));
        #endif
        vec3 c = t.rgb * (0.34 + 5.2 * l) + g * 0.1;
        gl_FragColor = vec4(c * light() * 0.8, t.a * opacity * smoothstep(0.004, 0.05, l));
        #include <colorspace_fragment>
      }`
  });
  const planks = color(img.duela);
  const court = new T.ShaderMaterial({
    uniforms: { planks: { value: planks }, noise: { value: concrete } }, vertexShader: worldVertex,
    fragmentShader: `uniform sampler2D planks, noise; varying vec3 vP; varying vec2 vUv; ${gleam}
      void main(){ vec2 p = vP.xz, q = abs(p); vec3 a = texture2D(planks, p / 19.0).rgb; float big = texture2D(noise, p / 83.0).a, mid = texture2D(noise, p.yx / 19.0).a, l = dot(a, vec3(0.33));
        float aa = fwidth(p.x) + fwidth(p.y) + 0.01, key = smoothstep(31.3 - aa, 31.3, q.x) * smoothstep(8.94 + aa, 8.94, q.y), out1 = max(smoothstep(52.5, 52.5 + aa, q.x), smoothstep(27.9, 27.9 + aa, q.y));
        vec3 dark = vec3(0.034, 0.038, 0.042) * (0.4 + 2.4 * l); vec3 c = a * vec3(0.86, 0.8, 0.72); c = mix(c, dark, max(key, out1)); c *= 0.62 + 0.42 * big + 0.24 * mid;
        float lamp = 1.12 - 0.5 * clamp(length(p / vec2(80.0, 52.0)), 0.0, 1.0);
        gl_FragColor = vec4(c * lamp + gleam(vP, mid * 0.7 + l * 0.5), 1.0);
        #include <colorspace_fragment>
      }`
  });
  const varnish = (map, tone = '#e9e6da') => new T.ShaderMaterial({
    transparent: true, depthWrite: false, defines: map ? { MAP: 1 } : {}, uniforms: { planks: { value: planks }, map: { value: map }, tone: { value: new T.Color(tone) }, opacity: { value: 0.95 } }, vertexShader: worldVertex,
    fragmentShader: `uniform sampler2D planks, map; uniform vec3 tone; uniform float opacity; varying vec3 vP; varying vec2 vUv; ${gleam}
      void main(){ float l = dot(texture2D(planks, vP.xz / 19.0).rgb, vec3(0.33)); vec4 t = vec4(tone, 1.0);
        #ifdef MAP
          t = texture2D(map, vUv); t.rgb = t.rgb / (1.0 + 0.35 * dot(t.rgb, vec3(0.33)));
        #endif
        gl_FragColor = vec4(t.rgb * (0.55 + 0.95 * l) + gleam(vP, l + 0.2), t.a * opacity);
        #include <colorspace_fragment>
      }`
  });
  const ball = (map, bounce = '#354c22', bright = 1) => new T.ShaderMaterial({
    uniforms: { map: { value: map }, noise: { value: concrete }, bounce: { value: new T.Color(bounce) }, bright: { value: bright } },
    vertexShader: 'varying vec2 v; varying vec3 n, p; void main(){ v = uv; n = mat3(modelMatrix) * normal; vec4 w = modelMatrix * vec4(position, 1.0); p = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
    fragmentShader: `uniform sampler2D map, noise; uniform vec3 bounce; uniform float bright; varying vec2 v; varying vec3 n, p;
      void main(){ vec4 r = texture2D(noise, v * vec2(5.0, 2.5)), q = texture2D(noise, v * vec2(1.0, 0.5) + 0.2); vec3 N = normalize(n + (r.rgr - 0.5) * 0.28), E = normalize(cameraPosition - p);
        vec3 c = texture2D(map, v).rgb * (0.66 + 0.42 * r.a) * (0.66 + 0.4 * q.a); c = mix(c, vec3(0.16, 0.15, 0.08), smoothstep(0.62, 0.36, q.a) * 0.4);
        float up = N.y * 0.5 + 0.5; vec3 L = mix(bounce, vec3(0.94, 0.92, 0.86), smoothstep(0.12, 0.98, up));
        c = c * L + vec3(1.0, 0.95, 0.85) * pow(max(dot(N, normalize(vec3(0.25, 1.0, 0.2) + E)), 0.0), 26.0) * 0.1;
        gl_FragColor = vec4(c * bright, 1.0);
        #include <colorspace_fragment>
      }`
  });
  const grainWood = pack(img.madera, img.madera, img.madera, 2.5), cloth = pack(img.tela, img.tela, img.tela, 3);
  return { grainWood, cloth, court, varnish, hoopLeather: color(img.balonmano), concrete, floor, metal, wood, grass, surface, brass, crest, pitch, paint, ball, crowd: color(img.publico), roof: color(img.techo), leather: color(img.balon) };
}
