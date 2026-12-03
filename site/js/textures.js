// Procedurally painted textures (no image downloads needed): foliage cards, bare twigs,
// conifer needles and a 4-channel surface detail map (grass, asphalt, paving, roof tiles).
import * as THREE from 'three';

function rng(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return ((s >>> 0) % 1e9) / 1e9; }; }

function canvas(w, h) {
  const c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h });
  return c;
}

// value noise for pixel loops
function makeNoise(seed) {
  const r = rng(seed); const P = new Float32Array(256 * 256); for (let i = 0; i < P.length; i++) P[i] = r();
  const at = (x, y) => P[((y & 255) << 8) | (x & 255)];
  return (x, y) => {
    const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
    const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
    const a = at(xi, yi), b = at(xi + 1, yi), c = at(xi, yi + 1), d = at(xi + 1, yi + 1);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };
}


// Swap a procedural canvas texture for a scanned one (CC0 leaf scans) once it has loaded.
function upgrade(t, c, url) {
  fetch(url).then(r => r.ok ? r.blob() : Promise.reject(r.status))
    .then(b => createImageBitmap(b, { premultiplyAlpha: 'none' }))
    .then(bm => { const g = c.getContext('2d'); g.clearRect(0, 0, c.width, c.height); g.drawImage(bm, 0, 0, c.width, c.height); bm.close?.(); t.needsUpdate = true; })
    .catch(() => {});
}

// Foliage atlas: left half = leafy cluster, right half = bare twigs. Grey values, alpha cut-out.
export function foliageTexture() {
  const W = 2048, H = 1024; const c = canvas(W, H); const g = c.getContext('2d');
  const r = rng(7);
  g.clearRect(0, 0, W, H);
  const C = 512, R0 = 470;
  // leaves painted back to front: deep ones darker, outer/upper ones lighter
  const leaves = [];
  for (let i = 0; i < 7000; i++) {
    const a = r() * Math.PI * 2, rad = Math.pow(r(), 0.6) * R0;
    leaves.push({ x: C + Math.cos(a) * rad, y: C + Math.sin(a) * rad * 0.95, d: r(), rad });
  }
  leaves.sort((p, q) => p.d - q.d);
  for (const L of leaves) {
    const s = 9 + r() * 14; const ang = r() * Math.PI * 2;
    const light = 0.35 + 0.55 * L.d - 0.25 * (L.y - C) / R0 * 0.5;
    const v = Math.max(30, Math.min(255, Math.floor(255 * light)));
    g.save(); g.translate(L.x, L.y); g.rotate(ang);
    const grd = g.createLinearGradient(-s, 0, s, 0);
    grd.addColorStop(0, `rgb(${v * 0.7 | 0},${v * 0.7 | 0},${v * 0.7 | 0})`); grd.addColorStop(1, `rgb(${Math.min(255, v * 1.15) | 0},${Math.min(255, v * 1.15) | 0},${Math.min(255, v * 1.15) | 0})`);
    g.fillStyle = grd;
    g.beginPath(); g.moveTo(-s, 0); g.quadraticCurveTo(0, -s * 0.55, s, 0); g.quadraticCurveTo(0, s * 0.55, -s, 0); g.fill();
    g.strokeStyle = `rgba(0,0,0,0.18)`; g.lineWidth = 1; g.beginPath(); g.moveTo(-s * 0.9, 0); g.lineTo(s * 0.9, 0); g.stroke();
    g.restore();
  }
  // dense core so far-away crowns sampled at the centre are never see-through
  g.globalCompositeOperation = 'destination-over';
  g.fillStyle = 'rgb(70,70,70)'; g.beginPath(); g.arc(C, C, 90, 0, Math.PI * 2); g.fill();
  g.globalCompositeOperation = 'source-over';
  // twigs: recursive branching strokes, thinning towards the tips
  g.lineCap = 'round';
  const branch = (x, y, ang, len, w, depth) => {
    const x2 = x + Math.cos(ang) * len, y2 = y + Math.sin(ang) * len;
    const v = 120 + depth * 12; g.strokeStyle = `rgb(${v},${v},${v})`;
    g.lineWidth = w; g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo((x + x2) / 2 + (r() - 0.5) * len * 0.3, (y + y2) / 2, x2, y2); g.stroke();
    if (depth > 0) {
      const n = 2 + (r() < 0.45 ? 1 : 0);
      for (let k = 0; k < n; k++) branch(x2, y2, ang + (r() - 0.5) * 1.3, len * (0.62 + r() * 0.18), Math.max(1, w * 0.62), depth - 1);
    }
  };
  for (let k = 0; k < 8; k++) branch(1536 + (r() - 0.5) * 120, 1010, -Math.PI / 2 + (r() - 0.5) * 1.2, 200 + r() * 90, 13, 6);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  upgrade(t, c, 'tex/foliage.webp');
  return t;
}

// Conifer tier texture: vertical needle streaks, ragged lower edge.
export function needleTexture() {
  const W = 512, H = 512; const c = canvas(W, H); const g = c.getContext('2d'); const r = rng(11);
  const img = g.createImageData(W, H); const n = makeNoise(3);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4;
    const streak = n(x * 0.9, y * 0.06) * 0.6 + n(x * 0.2, y * 0.2) * 0.4;
    const v = 70 + streak * 150;
    const edge = 1 - y / H; // v=0 at bottom of cone in geometry -> make ragged teeth near uv.y small
    const teeth = 0.12 + 0.12 * Math.abs(Math.sin(x * 0.35 + n(x * 0.1, 0) * 6));
    img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
    img.data[i + 3] = edge > teeth ? 255 : 0;
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = THREE.RepeatWrapping; t.anisotropy = 4;
  upgrade(t, c, 'tex/needles.webp');
  return t;
}

// RGBA detail map, tiles every 4 m (grass, asphalt) / 2 m (paving, roof tiles) in shaders.
export function detailTexture() {
  const W = 512; const c = canvas(W, W); const g = c.getContext('2d');
  const img = g.createImageData(W, W); const d = img.data;
  const n1 = makeNoise(21), n2 = makeNoise(37), n3 = makeNoise(53);
  const r = rng(99);
  // R: grass, start from soft noise
  const grass = new Float32Array(W * W);
  for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) grass[y * W + x] = 0.45 + 0.2 * (n1(x / 9, y / 9) - 0.5) + 0.12 * (n2(x / 2.5, y / 2.5) - 0.5);
  for (let k = 0; k < 9000; k++) { // blades
    const x = r() * W, y = r() * W, L = 3 + r() * 7, a = -Math.PI / 2 + (r() - 0.5) * 0.9, v = (r() - 0.45) * 0.35;
    for (let t = 0; t < L; t++) { const px = Math.floor(x + Math.cos(a) * t) & (W - 1), py = Math.floor(y + Math.sin(a) * t) & (W - 1); grass[py * W + px] += v * (1 - t / L); }
  }
  for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4;
    d[i] = Math.max(0, Math.min(255, grass[y * W + x] * 255));
    // G: asphalt grain + aggregate speckles
    let a = 0.5 + 0.12 * (n2(x / 1.3, y / 1.3) - 0.5) + 0.08 * (n3(x / 6, y / 6) - 0.5);
    if (r() < 0.03) a += (r() - 0.3) * 0.5;
    d[i + 1] = Math.max(0, Math.min(255, a * 255));
    // B: paving stones 8x8 per tile with joints, per-stone tone
    const sx = Math.floor(x / 64), sy = Math.floor(y / 64), fx = (x % 64) / 64, fy = (y % 64) / 64;
    const off = (sy % 2) * 0.5; const fx2 = ((x / 64 + off) % 1);
    const sxo = Math.floor(x / 64 + off);
    const tone = 0.5 + 0.18 * (n1(sxo * 13.1 + sy * 7.7, sy * 3.3) - 0.5) + 0.05 * (n2(x / 2, y / 2) - 0.5);
    const joint = Math.min(fx2, 1 - fx2, fy, 1 - fy) < 0.05 ? 0.25 : 1;
    d[i + 2] = Math.max(0, Math.min(255, tone * joint * 255));
    // A: roof tiles, rows every 32 px (0.25 m) with rounded tile shapes every 26 px
    const row = Math.floor(y / 32), ry = (y % 32) / 32, shift = (row % 2) * 13;
    const tx = ((x + shift) % 26) / 26;
    const bump = Math.sin(tx * Math.PI);
    const shade = 0.55 + 0.3 * bump * (0.4 + 0.6 * ry) - (ry > 0.88 ? 0.35 : 0) + 0.08 * (n3(x / 3, y / 3) - 0.5) + 0.1 * (n1(Math.floor((x + shift) / 26) * 5.3, row * 2.1) - 0.5);
    d[i + 3] = Math.max(0, Math.min(255, shade * 255));
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.NoColorSpace; t.anisotropy = 8;
  t.premultiplyAlpha = false;
  return t;
}
