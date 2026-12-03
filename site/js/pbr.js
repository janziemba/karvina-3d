// CC0 surface textures (ambientCG via GitHub mirror / Poly Haven), packed into two texture arrays (albedo + normal).
import * as THREE from 'three';

export const LAYERS = ['plaster', 'brick', 'roof', 'flatroof', 'metal', 'asphalt', 'paving', 'cobble', 'grass', 'forest', 'gravel', 'concrete'];
export const SIZES = [2.0, 2.0, 1.8, 2.0, 2.4, 3.0, 0.8, 0.8, 2.0, 2.0, 1.5, 3.0];
export const L = Object.fromEntries(LAYERS.map((k, i) => [k, i]));

// GLSL helpers shared by the patched materials (uniforms declared by patch()).
export const PBR_GLSL = /* glsl */`
// real-world size (m) covered by one repeat of each texture
float texSize(float l){ return ${SIZES.map((v, i) => i < SIZES.length - 1 ? `l < ${i}.5 ? ${v.toFixed(2)} :` : v.toFixed(2)).join(' ')}; }
// uv arguments are in metres
vec3 texD(float layer, vec2 m){ return texture(uTexD, vec3(m / texSize(layer), layer)).rgb; }
vec3 texN(float layer, vec2 m){ return texture(uTexN, vec3(m / texSize(layer), layer)).xyz * 2. - 1.; }
vec3 texAvg(float layer){ vec3 a = vec3(0.5); for (int k = 0; k < ${LAYERS.length}; k++) { if (abs(float(k) - layer) < 0.5) a = uTexAvg[k]; } return a; }
// albedo modulation relative to the texture's own average colour
vec3 texRatio(float layer, vec2 uv){ vec3 r = clamp(texD(layer, uv) / max(texAvg(layer), vec3(0.02)), 0.25, 2.2); return mix(vec3(dot(r, vec3(0.3, 0.59, 0.11))), r, 0.65); }
`;

export async function loadPBR(U, size = 1024) {
  U.uTexOn.value = 0;
  try {
    const res = await fetch('tex/index.json'); if (!res.ok) return false;
    const idx = await res.json();
    const n = LAYERS.length;
    const dData = new Uint8Array(size * size * 4 * n), nData = new Uint8Array(size * size * 4 * n);
    const cv = new OffscreenCanvas(size, size); const g = cv.getContext('2d', { willReadFrequently: true });
    const avg = [];
    const draw = async (file, fallback) => {
      try {
        const r = await fetch('tex/' + file); if (!r.ok) throw 0;
        const bm = await createImageBitmap(await r.blob(), { colorSpaceConversion: 'none' });
        g.drawImage(bm, 0, 0, size, size); bm.close?.();
      } catch { g.fillStyle = fallback; g.fillRect(0, 0, size, size); }
      return g.getImageData(0, 0, size, size).data;
    };
    for (let i = 0; i < n; i++) {
      const key = LAYERS[i];
      const d = await draw(`tex_${key}_d.jpg`, '#808080');
      dData.set(d, i * size * size * 4);
      // average colour (linear) for detail normalisation
      let r = 0, gg = 0, b = 0, c = 0;
      for (let p = 0; p < d.length; p += 4 * 97) { r += (d[p] / 255) ** 2.2; gg += (d[p + 1] / 255) ** 2.2; b += (d[p + 2] / 255) ** 2.2; c++; }
      avg.push(new THREE.Color(r / c, gg / c, b / c));
      const nm = await draw(`tex_${key}_n.jpg`, '#8080ff');
      nData.set(nm, i * size * size * 4);
    }
    const mk = (data, srgb) => {
      const t = new THREE.DataArrayTexture(data, size, size, n);
      t.format = THREE.RGBAFormat; t.type = THREE.UnsignedByteType;
      t.wrapS = t.wrapT = THREE.RepeatWrapping; t.generateMipmaps = true;
      t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.anisotropy = 8;
      t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; t.needsUpdate = true;
      return t;
    };
    U.uTexD.value = mk(dData, true); U.uTexN.value = mk(nData, false);
    U.uTexAvg.value = avg; U.uTexOn.value = 1;
    return idx;
  } catch (e) { console.warn('surface textures unavailable', e); return false; }
}

// ---------------------------------------------------------------- wall finishes
// 16 photographed wall materials (tex/walls_d.webp + walls_n.webp, 4 x 4 tiles): every building gets one of them.
export const WALLS = ['smooth', 'flaking', 'ruined', 'render', 'coarse', 'aggregate', 'panels', 'concrete', 'brick', 'klinker', 'oldbrick', 'palebrick', 'paintedbrick', 'boards', 'sheet', 'tiles'];
export const WALL_SIZES = [2.0, 2.4, 2.6, 1.8, 1.8, 1.4, 2.8, 2.4, 1.2, 0.75, 1.2, 1.2, 1.5, 1.8, 2.0, 1.2];
export const WALL_GLSL = /* glsl */`
float wallSize(float l){ return ${WALL_SIZES.map((v, i) => i < WALL_SIZES.length - 1 ? `l < ${i}.5 ? ${v.toFixed(2)} :` : v.toFixed(2)).join(' ')}; }
vec3 wallD(float l, vec2 m){ return texture(uWallD, vec3(m / wallSize(l), l)).rgb; }
vec3 wallN(float l, vec2 m){ return texture(uWallN, vec3(m / wallSize(l), l)).xyz * 2. - 1.; }
vec3 wallAvg(float l){ vec3 a = vec3(0.5); for (int k = 0; k < ${WALLS.length}; k++) { if (abs(float(k) - l) < 0.5) a = uWallAvg[k]; } return a; }
vec3 wallRatio(float l, vec2 uv){ vec3 r = clamp(wallD(l, uv) / max(wallAvg(l), vec3(0.02)), 0.3, 2.2); return mix(vec3(dot(r, vec3(0.3, 0.59, 0.11))), r, 0.6); }
`;
export function wallUniforms(U) {
  const blank = () => { const t = new THREE.DataArrayTexture(new Uint8Array(4 * WALLS.length).fill(128), 1, 1, WALLS.length); t.needsUpdate = true; return t; };
  U.uWallD = U.uWallD || { value: blank() }; U.uWallN = U.uWallN || { value: blank() };
  U.uWallAvg = U.uWallAvg || { value: WALLS.map(() => new THREE.Color(0.5, 0.5, 0.5)) }; U.uWallOn = U.uWallOn || { value: 0 };
  return { uWallD: U.uWallD, uWallN: U.uWallN, uWallAvg: U.uWallAvg, uWallOn: U.uWallOn };
}
export async function loadWalls(U) {
  wallUniforms(U);
  try {
    const T = 512, n = WALLS.length, cv = new OffscreenCanvas(4 * T, 4 * T), g = cv.getContext('2d', { willReadFrequently: true });
    const slice = async (file) => {
      const r = await fetch('tex/' + file); if (!r.ok) throw new Error(file);
      const bm = await createImageBitmap(await r.blob(), { colorSpaceConversion: 'none' }); g.drawImage(bm, 0, 0, 4 * T, 4 * T); bm.close?.();
      const out = new Uint8Array(T * T * 4 * n); for (let k = 0; k < n; k++) out.set(g.getImageData((k % 4) * T, Math.floor(k / 4) * T, T, T).data, k * T * T * 4); return out;
    };
    const d = await slice('walls_d.webp'), nm = await slice('walls_n.webp'), avg = [];
    for (let k = 0; k < n; k++) { let r = 0, gg = 0, b = 0, c = 0; for (let p = k * T * T * 4, e = p + T * T * 4; p < e; p += 4 * 53) { r += (d[p] / 255) ** 2.2; gg += (d[p + 1] / 255) ** 2.2; b += (d[p + 2] / 255) ** 2.2; c++; } avg.push(new THREE.Color(r / c, gg / c, b / c)); }
    const mk = (data, srgb) => { const t = new THREE.DataArrayTexture(data, T, T, n); t.format = THREE.RGBAFormat; t.type = THREE.UnsignedByteType; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.anisotropy = 8; t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; t.needsUpdate = true; return t; };
    U.uWallD.value = mk(d, true); U.uWallN.value = mk(nm, false); U.uWallAvg.value = avg; U.uWallOn.value = 1; return true;
  } catch (e) { console.warn('wall finishes unavailable', e); return false; }
}
