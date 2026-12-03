// Façades of blocks of flats cut from photographs (tex/panel/index.json lists them with their authors and licences). Each tile is
// straightened and cropped to whole bays and three floors, and its alpha channel marks the glazing. The building shader (city.js)
// lays one out along the walls of most blocks of flats: the same tile for a whole row of houses, whole bays only, plain wall where
// no bay fits. Which part of a tile a wall shows depends on the side of the house it is on (city.js works that out):
//   1 the balcony side  - the tile as photographed, or only its plain window bays where the tile has a stair bay
//   2 the entrance side - plain window bays, with the stair bay (if the tile has one) in the middle of a long wall; a door there,
//                         or in place of a window every eighteen metres or so
//   3 a gable end       - bare wall
//   4 the other sides of a tower block - plain window bays
//   5 a house under a pitched roof - no panel house at all: it keeps its drawn façade
// layout() below and panelLay() in the shader are the same rule written twice; details.js uses the first to hang balconies in
// front of the photographed windows.
import * as THREE from 'three';

const N = 8, W = 400, H = 300;
export const PANELS = { tiles: [], n: 0 };
const f32 = Math.fround, fr = (v) => f32(v - Math.floor(v));
// the tile a row of houses wears (-1: none), from the row's own number - the shader makes the same choice
export function panelOf(kind, eave, rs) {
  if (!PANELS.n || kind !== 1 || !(eave > 10.5) || !(fr(f32(f32(rs) * f32(71.9))) < 0.66)) return -1;
  return Math.min(PANELS.n - 1, Math.floor(fr(f32(f32(rs) * f32(43.7))) * PANELS.n));
}
// bays of one stretch of wall L metres long: [{ x0, x1, kind: 'win' | 'stair' | 'tile' }], in metres from its start
export function layout(L, t, role) {
  const tw = t.width, [p0, p1, pz] = t.plain, out = [], ent = role === 2;
  if (role === 3) return out;
  if (ent || role === 4 || t.plainOnly) {
    const bw = (p1 - p0) * tw / pz, sw = ent && L >= 9 ? Math.max(t.stair[1] - t.stair[0], 0) * tw : 0;
    let k = Math.floor((L - sw) / bw + 0.15); if (k < 1 && sw < 0.01) return out; k = Math.max(k, 0);
    const tot = sw + k * bw, st = Math.min(L / tot, 1.12), m = (L - tot * st) / 2, kl = Math.floor(k / 2);
    for (let j = 0; j < k; j++) { const a = j * bw + (j >= kl ? sw : 0); out.push({ x0: m + a * st, x1: m + (a + bw) * st, kind: 'win' }); }
    if (sw > 0.01) out.push({ x0: m + kl * bw * st, x1: m + (kl * bw + sw) * st, kind: 'stair' });
    return out;
  }
  const kT = Math.floor(L / tw + 0.08), rem = L - kT * tw, w0 = t.bays[0] * tw, w1 = t.bays[1] * tw, ex = rem >= w1 * 0.93 ? 2 : (rem >= w0 * 0.88 ? 1 : 0);
  const tot = kT * tw + (ex === 2 ? w1 : ex === 1 ? w0 : 0); if (tot < 0.5) return out;
  const st = Math.min(L / tot, 1.12), m = (L - tot * st) / 2, cuts = [0, t.bays[0], t.bays[1], 1];
  for (let i = 0; i <= kT; i++) for (let j = 0; j < (i < kT ? 3 : ex); j++) out.push({ x0: m + (i + cuts[j]) * tw * st, x1: m + (i + cuts[j + 1]) * tw * st, kind: t.balconies ? 'win' : 'tile' });
  return out;
}
// the entrance side of a long house is laid out stretch by stretch, one entrance to each
export const sections = (L) => Math.max(1, Math.floor(L / 19 + 0.5));

export const PANEL_GLSL = /* glsl */`
  // where a point x metres along a stretch of wall L metres long falls on photographed façade i:
  // x: across the tile, y: 1 on the photograph, z: number of the window for its light, w: on the entrance side, metres from the
  // middle of the stair bay or of this window bay (the caller picks the bay that gets the door), 1e3 elsewhere
  vec4 panelLay(float x, float L, int i, float role) {
    float tw = uPanelW[i]; vec3 P = uPanelP[i], S = uPanelS[i], T = uPanelT[i];
    bool ent = role > 1.5 && role < 2.5;
    if (ent || role > 3.5 || S.z > 0.5) {
      float bw = (P.y - P.x) * tw / P.z, sw = (ent && L >= 9.) ? max(S.y - S.x, 0.) * tw : 0.;
      float k = floor((L - sw) / bw + 0.15);
      if (k < 0.5 && sw < 0.01) return vec4(0., 0., 0., 1e3);
      k = max(k, 0.);
      float tot = sw + k * bw, st = min(L / tot, 1.12), xx = (x - (L - tot * st) * 0.5) / st;
      if (xx < 0. || xx > tot) return vec4(0., 0., 0., 1e3);
      float kl = floor(k * 0.5), xl = kl * bw;
      if (sw > 0.01 && xx >= xl && xx < xl + sw) return vec4(S.x + (xx - xl) / tw, 1., 97., xx - xl - sw * 0.5);
      float xb = xx < xl ? xx : xx - sw, ub = xb / bw, bi = floor(ub);
      return vec4(P.x + (mod(bi, P.z) + ub - bi) * bw / tw, 1., bi, (ent && sw < 0.01) ? xb - (bi + 0.5) * bw : 1e3);
    }
    float kT = floor(L / tw + 0.08), rem = L - kT * tw, w0 = T.x * tw, w1 = T.y * tw;
    float tot = kT * tw + (rem >= w1 * 0.93 ? w1 : (rem >= w0 * 0.88 ? w0 : 0.));
    if (tot < 0.5) return vec4(0., 0., 0., 1e3);
    float st = min(L / tot, 1.12), xx = (x - (L - tot * st) * 0.5) / st;
    if (xx < 0. || xx > tot) return vec4(0., 0., 0., 1e3);
    return vec4(xx / tw, 1., floor(xx / tw * T.z), 1e3);
  }
`;

export function panelUniforms(U) {
  if (!U.uPanel) {
    const t = new THREE.DataArrayTexture(new Uint8Array(4 * N).fill(128), 1, 1, N); t.needsUpdate = true;
    const v3 = () => Array.from({ length: N }, () => new THREE.Vector3(0, 1, 3));
    U.uPanel = { value: t }; U.uPanelN = { value: 0 }; U.uPanelW = { value: new Array(N).fill(9) }; U.uPanelAvg = { value: Array.from({ length: N }, () => new THREE.Color(0.5, 0.5, 0.5)) };
    U.uPanelP = { value: v3() }; U.uPanelS = { value: v3().map((v) => v.set(0, 0, 0)) }; U.uPanelT = { value: v3().map((v) => v.set(1 / 3, 2 / 3, 3)) }; U.uPanelD = { value: v3().map((v) => v.set(0.4, 0.55, 0)) };
  }
  return { uPanel: U.uPanel, uPanelN: U.uPanelN, uPanelW: U.uPanelW, uPanelAvg: U.uPanelAvg, uPanelP: U.uPanelP, uPanelS: U.uPanelS, uPanelT: U.uPanelT, uPanelD: U.uPanelD };
}
// meta: resolved when the list of tiles is known (the balconies need it), done: when the pictures are on the graphics card
export function loadPanels(U, anisotropy = 4) {
  panelUniforms(U);
  const meta = fetch('tex/panel/index.json').then((r) => (r.ok ? r.json() : null)).catch(() => null).then((idx) => {
    const tiles = ((idx && idx.tiles) || []).slice(0, N).filter((t) => t.width > 1 && t.plain && t.bays);
    tiles.forEach((t, i) => {
      t.stair = t.stair || [0, 0];
      U.uPanelW.value[i] = t.width; U.uPanelAvg.value[i].set(t.wall); U.uPanelP.value[i].set(t.plain[0], t.plain[1], t.plain[2]);
      U.uPanelS.value[i].set(t.stair[0], t.stair[1], t.plainOnly ? 1 : 0); U.uPanelT.value[i].set(t.bays[0], t.bays[1], t.cells || 3);
      if (t.stairWall) U.uPanelD.value[i].set(t.stairWall[0], t.stairWall[1], 0);
    });
    PANELS.tiles = tiles; PANELS.n = tiles.length; return tiles;
  });
  const done = meta.then(async (tiles) => {
    if (!tiles.length) return 0;
    const data = new Uint8Array(W * H * 4 * N), cv = document.createElement('canvas'); cv.width = W; cv.height = H; const cx = cv.getContext('2d', { willReadFrequently: true });
    // alpha never falls below 100 in these pictures, so the canvas (which keeps colour multiplied by alpha) loses nothing that shows
    const pics = await Promise.all(tiles.map(async (t) => { const im = new Image(); im.src = 'tex/panel/' + t.file; await im.decode(); return im; }));
    cx.globalCompositeOperation = 'copy';
    pics.forEach((im, i) => { cx.drawImage(im, 0, 0, W, H); data.set(cx.getImageData(0, 0, W, H).data, i * W * H * 4); });
    const tex = new THREE.DataArrayTexture(data, W, H, N); tex.colorSpace = THREE.SRGBColorSpace; tex.generateMipmaps = true; tex.minFilter = THREE.LinearMipmapLinearFilter; tex.magFilter = THREE.LinearFilter;
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.anisotropy = anisotropy; tex.needsUpdate = true;
    const old = U.uPanel.value; U.uPanel.value = tex; U.uPanelN.value = tiles.length; old.dispose(); return tiles.length;
  }).catch((e) => { console.warn('photographed façades not loaded', e); return 0; });
  return { meta, done };
}
