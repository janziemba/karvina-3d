// Real ground relief (ČÚZK DMR 5G). One height grid serves two users:
//  - the CPU: T(x, z), for things that are placed by code (building bases, bridge profiles, the camera floor);
//  - the GPU: every built-in material's vertex stage lifts its vertices by the height under them (or, for instanced
//    objects, under the instance's own origin, so a car or a tree moves as a whole). This is done once, by patching
//    three's shader chunks, so no builder in the project has to know about the terrain.
// Materials whose heights are already absolute carry the define NO_TERRAIN.
import * as THREE from 'three';
import { ORDER } from './city.js';

const S = { ready: false, W: 1, H: 1, xmin: 0, zmin: 0, dx: 1, dz: 1, data: new Float32Array(1), h0: 0 };
const zeroTex = new THREE.DataTexture(new Uint16Array([0]), 1, 1, THREE.RedFormat, THREE.HalfFloatType); zeroTex.needsUpdate = true;
// The world is drawn lowered by the ground height under the camera ("lift"), so that everything that thinks in heights above
// the ground near the viewer (controls, fog, shadows, level of detail) keeps working unchanged. High up the lift fades out.
// It lives in a 1x1 texture because a texture is the only kind of uniform three shares between materials by reference.
const liftData = new Float32Array([0, 0, 0, 0]), liftTex = new THREE.DataTexture(liftData, 1, 1, THREE.RGBAFormat, THREE.FloatType); liftTex.needsUpdate = true;
// the same texel also carries the drifting cloud shadows: offset of the cloud field (g, b) and the cloud cover (a)
export function setCloud(ox, oz, cover) { liftData[1] = ox; liftData[2] = oz; liftData[3] = cover; liftTex.needsUpdate = true; }
export const terrainU = { uTerrain: { value: zeroTex }, uTerrainBox: { value: new THREE.Vector4(0, 0, 1, 1) }, uLift: { value: liftTex } };
export function setLift(cam) { const w = Math.min(1, Math.max(0, (cam.y - 150) / 450)); liftData[0] = T(cam.x, cam.z) * (1 - w * w * (3 - 2 * w)); liftTex.needsUpdate = true; return liftData[0]; }
export const lift = () => liftData[0];
export function setLiftValue(v) { liftData[0] = v; liftTex.needsUpdate = true; }
// height of the ground at (x, z) in the frame things are drawn in
export const G = (x, z) => T(x, z) - liftData[0];
export const terrainInfo = S;

export function T(x, z) {
  if (!S.ready) return 0;
  let fx = (x - S.xmin) / S.dx - 0.5, fz = (z - S.zmin) / S.dz - 0.5;
  fx = fx < 0 ? 0 : fx > S.W - 1.001 ? S.W - 1.001 : fx; fz = fz < 0 ? 0 : fz > S.H - 1.001 ? S.H - 1.001 : fz;
  const i = fx | 0, j = fz | 0, a = fx - i, b = fz - j, o = j * S.W + i, d = S.data;
  return (d[o] * (1 - a) + d[o + 1] * a) * (1 - b) + (d[o + S.W] * (1 - a) + d[o + S.W + 1] * a) * b;
}

const GLSL = /* glsl */`
uniform sampler2D uTerrain; uniform vec4 uTerrainBox; uniform sampler2D uLift;
float terrainH(vec2 p) { return texture2D(uTerrain, clamp((p - uTerrainBox.xy) * uTerrainBox.zw, 0.0, 1.0)).r; }
float terrainLift() { return texture2D(uLift, vec2(0.5)).r; }
float gTerrOff = 0.0;
varying float vCloudShade;
float tcHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float tcNoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(tcHash(i), tcHash(i + vec2(1.0, 0.0)), f.x), mix(tcHash(i + vec2(0.0, 1.0)), tcHash(i + vec2(1.0, 1.0)), f.x), f.y); }
`;
let patched = false;
function patchChunks() {
  if (patched) return; patched = true;
  const C = THREE.ShaderChunk, rep = (name, a, b) => { if (!C[name].includes(a)) console.warn('terrain: chunk ' + name + ' not as expected'); C[name] = C[name].replace(a, b); };
  C.common = GLSL + C.common;
  rep('project_vertex', 'mvPosition = modelViewMatrix * mvPosition;', `
{ vec4 tW = modelMatrix * mvPosition;
#ifdef NO_TERRAIN
  gTerrOff = 0.0;
#elif defined( USE_INSTANCING )
  gTerrOff = terrainH((modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xz);
#else
  gTerrOff = terrainH(tW.xz);
#endif
  vec4 tC = texture2D(uLift, vec2(0.5)); gTerrOff -= tC.r; tW.y += gTerrOff; mvPosition = viewMatrix * tW;
  // shadows of the clouds drifting over the land: only when the sky is partly covered
  vec2 cq = (tW.xz + tC.gb) / 520.0; float cn = tcNoise(cq) * 0.62 + tcNoise(cq * 2.7 + 3.1) * 0.38;
  float cs = 0.6 * smoothstep(0.06, 0.3, tC.a) * (1.0 - smoothstep(0.78, 0.98, tC.a));
  vCloudShade = 1.0 - cs * smoothstep(-0.09, 0.09, cn - (1.0 - tC.a * 1.05)) + cs * 0.3 * tC.a; }`);
  rep('worldpos_vertex', 'worldPosition = modelMatrix * worldPosition;', 'worldPosition = modelMatrix * worldPosition; worldPosition.y += gTerrOff;');
  // the flat ground layers (land use, roads, markings ...) are drawn in order without writing depth and are tested against a
  // depth-only copy of the ground; their triangles never follow the relief exactly, so they get some slack towards the eye,
  // more of it the lower the camera is (the lower it is, the more a small gap in height is a long way along the view ray)
  rep('logdepthbuf_fragment', 'gl_FragDepth = vIsPerspective == 0.0 ? gl_FragCoord.z : log2( vFragDepth ) * logDepthBufFC * 0.5;', `
#ifdef GROUND_LAYER
  { float lb = clamp(0.3 / max(1.2, cameraPosition.y), 0.0004, 0.2);
    gl_FragDepth = vIsPerspective == 0.0 ? gl_FragCoord.z : log2( max( 1.0001, vFragDepth * ( 1.0 - lb ) - 0.12 ) ) * logDepthBufFC * 0.5; }
#else
  gl_FragDepth = vIsPerspective == 0.0 ? gl_FragCoord.z : log2( vFragDepth ) * logDepthBufFC * 0.5;
#endif`);
  // ... and are lit by the slope they lie on
  rep('beginnormal_vertex', 'vec3 objectNormal = vec3( normal );', `vec3 objectNormal = vec3( normal );
#if defined( GROUND_LAYER ) && ! defined( USE_INSTANCING )
  { vec2 tp = (modelMatrix * vec4(position, 1.0)).xz; const float te = 8.0;
    objectNormal = normalize(vec3(terrainH(tp - vec2(te, 0.0)) - terrainH(tp + vec2(te, 0.0)), 2.0 * te, terrainH(tp - vec2(0.0, te)) - terrainH(tp + vec2(0.0, te)))); }
#endif`);
  rep('lights_fragment_begin', 'getDirectionalLightInfo( directionalLight, directLight );', 'getDirectionalLightInfo( directionalLight, directLight ); directLight.color *= vCloudShade;');
  for (const k in THREE.ShaderLib) { THREE.ShaderLib[k].uniforms.uTerrain = terrainU.uTerrain; THREE.ShaderLib[k].uniforms.uTerrainBox = terrainU.uTerrainBox; THREE.ShaderLib[k].uniforms.uLift = terrainU.uLift; }
}

// buf: header JSON + Uint16 grid (see NOTES). Must run before the first material is compiled.
export function initTerrain(buf) {
  patchChunks();
  if (!buf) return false;
  const dv = new DataView(buf), hl = dv.getUint32(0, true), hdr = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, hl)));
  // heights: per row, differences to the left neighbour, low bytes of all cells first, then the high bytes
  const n = hdr.W * hdr.H, by = new Uint8Array(buf, 4 + hl), half = new Uint16Array(n), data = new Float32Array(n);
  for (let j = 0, k = 0; j < hdr.H; j++) { let acc = 0; for (let i = 0; i < hdr.W; i++, k++) { acc = (acc + by[k] + (by[n + k] << 8)) & 65535; half[k] = THREE.DataUtils.toHalfFloat(hdr.min + acc * hdr.unit); data[k] = THREE.DataUtils.fromHalfFloat(half[k]); } }
  Object.assign(S, { W: hdr.W, H: hdr.H, xmin: hdr.xmin, zmin: hdr.zmin, dx: hdr.dx, dz: hdr.dz, data, h0: hdr.h0, ready: true });
  const tex = new THREE.DataTexture(half, hdr.W, hdr.H, THREE.RedFormat, THREE.HalfFloatType);
  tex.minFilter = tex.magFilter = THREE.LinearFilter; tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping; tex.needsUpdate = true;
  terrainU.uTerrain.value = tex; terrainU.uTerrainBox.value.set(hdr.xmin, hdr.zmin, 1 / (hdr.W * hdr.dx), 1 / (hdr.H * hdr.dz));
  for (const k in THREE.ShaderLib) { THREE.ShaderLib[k].uniforms.uTerrain = terrainU.uTerrain; THREE.ShaderLib[k].uniforms.uTerrainBox = terrainU.uTerrainBox; THREE.ShaderLib[k].uniforms.uLift = terrainU.uLift; }
  return true;
}

// shadow pass for meshes whose material has NO_TERRAIN
let depthMat = null;
export function bakedDepth(mesh) {
  if (!depthMat) { depthMat = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }); depthMat.defines = { NO_TERRAIN: 1 }; }
  mesh.customDepthMaterial = depthMat; return mesh;
}
export function noTerrain(mat) { mat.defines = Object.assign(mat.defines || {}, { NO_TERRAIN: 1 }); return mat; }

// ---------------------------------------------------------------- the ground itself
// Camera-centred nested rings of square cells: 3 m near the camera, doubling outwards. Each ring overlaps the hole of the
// next coarser one by a couple of cells, so there are no cracks to hide.
export function buildGround(mat, levels = 9, cell0 = 3, N = 96) {
  const group = new THREE.Group(); group.name = 'ground';
  const depthOnly = new THREE.MeshBasicMaterial({ colorWrite: false }); const list = [];
  for (let l = 0; l < levels; l++) {
    const c = cell0 * 2 ** l, h = N / 2, hole = l ? h / 2 - 3 : 0, pos = [], idx = [], id = new Map();
    const v = (i, j) => { const k = i * 1000 + j; let q = id.get(k); if (q === undefined) { q = pos.length / 3; pos.push((i - h) * c, 0, (j - h) * c); id.set(k, q); } return q; };
    for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
      if (hole && i >= h - hole && i < h + hole && j >= h - hole && j < h + hole) continue;
      const a = v(i, j), b = v(i + 1, j), d = v(i + 1, j + 1), e = v(i, j + 1); idx.push(a, e, d, a, d, b);
    }
    const g = new THREE.BufferGeometry(), n = pos.length / 3;
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(n * 3).map((_, k) => (k % 3 === 1 ? 1 : 0)), 3));
    g.setAttribute('aType', new THREE.Float32BufferAttribute(new Float32Array(n * 2).map((_, k) => (k % 2 ? 0 : 28)), 2));
    g.setIndex(idx);
    const m = new THREE.Mesh(g, mat); m.renderOrder = ORDER.ground - 0.5 + (levels - l) * 0.04; m.receiveShadow = true; m.frustumCulled = false;
    const d = new THREE.Mesh(g, depthOnly); d.position.y = -0.05; d.renderOrder = ORDER.sky + 1; d.frustumCulled = false; m.add(d);
    m.userData.snap = 2 * c; group.add(m); list.push(m);
  }
  group.userData.update = (cam) => { for (const m of list) { const s = m.userData.snap; m.position.set(Math.round(cam.x / s) * s, 0, Math.round(cam.z / s) * s); } };
  return group;
}

// ---------------------------------------------------------------- helpers for the builders
// Split triangles until no edge is longer than maxEdge (in plan), so a flat mesh can follow the relief. Shared edges are
// split at one shared vertex, so the result has no T-junctions. All float attributes are interpolated.
export function tessellate(geo, maxEdge) {
  if (!geo.index) return geo;
  const names = Object.keys(geo.attributes), A = names.map((n) => ({ n, s: geo.attributes[n].itemSize, a: Array.from(geo.attributes[n].array), norm: geo.attributes[n].normalized, ctor: geo.attributes[n].array.constructor }));
  const P = A[names.indexOf('position')].a; let idx = Array.from(geo.index.array); const mid = new Map(), m2 = maxEdge * maxEdge;
  const d2 = (a, b) => { const x = P[3 * a] - P[3 * b], z = P[3 * a + 2] - P[3 * b + 2]; return x * x + z * z; };
  const midpoint = (a, b) => {
    const k = a < b ? a * 16777216 + b : b * 16777216 + a; let m = mid.get(k); if (m !== undefined) return m;
    m = P.length / 3; for (const t of A) for (let q = 0; q < t.s; q++) t.a.push((t.a[a * t.s + q] + t.a[b * t.s + q]) / 2); mid.set(k, m); return m;
  };
  for (let pass = 0; pass < 14; pass++) {
    const out = []; let split = 0;
    for (let t = 0; t < idx.length; t += 3) {
      const a = idx[t], b = idx[t + 1], c = idx[t + 2], ab = d2(a, b), bc = d2(b, c), ca = d2(c, a), mx = Math.max(ab, bc, ca);
      if (mx <= m2) { out.push(a, b, c); continue; }
      split++;
      if (mx === ab) { const m = midpoint(a, b); out.push(a, m, c, m, b, c); } else if (mx === bc) { const m = midpoint(b, c); out.push(a, b, m, a, m, c); } else { const m = midpoint(c, a); out.push(a, b, m, m, b, c); }
    }
    idx = out; if (!split) break;
  }
  const g = new THREE.BufferGeometry();
  for (const t of A) g.setAttribute(t.n, new THREE.BufferAttribute(new t.ctor(t.a), t.s, t.norm));
  g.setIndex(idx); if (geo.boundingSphere) g.computeBoundingSphere();
  return g;
}

// Height profile of an elevated run of road or rail (bridge with its ramps). pts flat [x, z, ...], ys = height above the old
// flat ground. Returns absolute heights: the real ground with its dips closed over (span), and never lower than the old
// design height above the line joining the two ends.
export function bridgeProfile(pts, ys) {
  const n = pts.length / 2, t = new Float32Array(n), cum = new Float32Array(n), out = new Float32Array(n);
  for (let k = 0; k < n; k++) { t[k] = T(pts[2 * k], pts[2 * k + 1]); if (k) cum[k] = cum[k - 1] + Math.hypot(pts[2 * k] - pts[2 * k - 2], pts[2 * k + 1] - pts[2 * k - 1]); }
  const L = cum[n - 1] || 1;
  // closing over the elevated points: highest ground on each side, the lower of the two
  const left = new Float32Array(n), right = new Float32Array(n); let m = -1e9;
  for (let k = 0; k < n; k++) { m = Math.max(m, t[k]); left[k] = m; } m = -1e9; for (let k = n - 1; k >= 0; k--) { m = Math.max(m, t[k]); right[k] = m; }
  for (let k = 0; k < n; k++) {
    const y = ys ? ys[k] : 0, chord = t[0] + (t[n - 1] - t[0]) * cum[k] / L;
    out[k] = y > 0.3 ? Math.max(Math.min(left[k], right[k]), chord + y, t[k] + Math.min(y, 0.3)) : t[k] + y;
  }
  return out;
}

// Bridge decks as built (centre lines with absolute heights), so that whatever drives or walks over a bridge is put at the
// height of the deck that is actually drawn.
const decks = new Map(), dkey = (x, z) => Math.floor(x / 16) * 100003 + Math.floor(z / 16);
export function deckAdd(pts, ya) {
  for (let k = 0; k + 1 < ya.length; k++) {
    const s = [pts[2 * k], pts[2 * k + 1], ya[k], pts[2 * k + 2], pts[2 * k + 3], ya[k + 1]], L = Math.hypot(s[3] - s[0], s[4] - s[1]), m = Math.max(1, Math.ceil(L / 8)), seen = new Set();
    for (let q = 0; q <= m; q++) for (let gx = -1; gx <= 1; gx++) for (let gz = -1; gz <= 1; gz++) {
      const key = dkey(s[0] + (s[3] - s[0]) * q / m + gx * 8, s[1] + (s[4] - s[1]) * q / m + gz * 8); if (seen.has(key)) continue; seen.add(key);
      let l = decks.get(key); if (!l) decks.set(key, l = []); l.push(s);
    }
  }
}
export function deckAt(x, z, hint) {
  const l = decks.get(dkey(x, z)); if (!l) return undefined; let best, bd = 81;
  for (const s of l) {
    const ex = s[3] - s[0], ez = s[4] - s[1], L2 = ex * ex + ez * ez || 1; let t = ((x - s[0]) * ex + (z - s[1]) * ez) / L2; t = t < 0 ? 0 : t > 1 ? 1 : t;
    const px = s[0] + ex * t - x, pz = s[1] + ez * t - z, y = s[2] + (s[5] - s[2]) * t; let d = px * px + pz * pz; if (hint !== undefined) d += (y - hint) * (y - hint) * 0.2;
    if (d < bd) { bd = d; best = y; }
  }
  return best;
}
