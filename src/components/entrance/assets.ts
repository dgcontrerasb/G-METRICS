/** Imágenes de la entrada: texturas para la tarjeta gráfica y escudos listos para dibujar. */

const TEXTURES = import.meta.glob<string>('./scene/textures/*.webp', { eager: true, query: '?url', import: 'default' });

export function loadImage(src: string): Promise<HTMLImageElement> {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.src = src;
  return img.decode().then(() => img);
}

async function texture(url: string): Promise<ImageBitmap | HTMLCanvasElement> {
  try {
    const blob = await (await fetch(url)).blob();
    return await createImageBitmap(blob, { imageOrientation: 'flipY', premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  } catch {
    const img = await loadImage(url);
    const c = document.createElement('canvas');
    c.width = img.width;
    c.height = img.height;
    const g = c.getContext('2d')!;
    g.translate(0, c.height);
    g.scale(1, -1);
    g.drawImage(img, 0, 0);
    return c;
  }
}

export async function loadTextures(): Promise<Record<string, ImageBitmap | HTMLCanvasElement>> {
  const list = Object.entries(TEXTURES).map(async ([path, url]) => [path.match(/([^/]+)\.webp$/)![1], await texture(url)] as const);
  return Object.fromEntries(await Promise.all(list));
}

/** Escudo sin márgenes. Si es muy oscuro lleva un borde claro, y si no carga queda la inicial del equipo. */
export async function loadCrest(url: string, name: string): Promise<HTMLCanvasElement> {
  const size = 360;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  try {
    // La segunda dirección evita una copia guardada que el navegador no deja dibujar.
    const img = await loadImage(url).catch(() => loadImage(`${url}${url.includes('?') ? '&' : '?'}entrada=1`));
    const r = Math.min(size / img.width, size / img.height);
    const w = img.width * r;
    const h = img.height * r;
    g.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
    const { data } = g.getImageData(0, 0, size, size);
    let [x0, y0, x1, y1, light, count] = [size, size, 0, 0, 0, 0];
    for (let y = 0; y < size; y += 2) for (let x = 0; x < size; x += 2) {
      const i = (y * size + x) * 4;
      if (data[i + 3] < 40) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      light += data[i] * 0.3 + data[i + 1] * 0.59 + data[i + 2] * 0.11;
      count++;
    }
    if (!count) throw new Error('escudo vacío');
    const cut = document.createElement('canvas');
    const pad = 10;
    cut.width = x1 - x0 + 2 + pad * 2;
    cut.height = y1 - y0 + 2 + pad * 2;
    const k = cut.getContext('2d')!;
    if (light / count < 62) { k.shadowColor = '#fff'; k.shadowBlur = 9; }
    k.drawImage(c, x0, y0, x1 - x0 + 2, y1 - y0 + 2, pad, pad, x1 - x0 + 2, y1 - y0 + 2);
    if (k.shadowBlur) k.drawImage(cut, 0, 0);
    return cut;
  } catch {
    g.clearRect(0, 0, size, size);
    g.fillStyle = '#33393d';
    g.strokeStyle = '#c9a556';
    g.lineWidth = 14;
    g.beginPath();
    g.arc(size / 2, size / 2, size / 2 - 12, 0, Math.PI * 2);
    g.fill();
    g.stroke();
    g.fillStyle = '#f0ece3';
    g.font = '800 200px "Big Shoulders Display"';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(name[0] || '?', size / 2, size / 2 + 10);
    return c;
  }
}
