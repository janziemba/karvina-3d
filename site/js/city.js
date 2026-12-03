// Static city geometry: ground, land use, water, roads, rails, buildings, trees, lamps, structures.
import * as THREE from 'three';
import { LANDMARK_RINGS, CANOPY_RINGS, CUT_RINGS, POOLS, buildLandmarks } from './landmarks.js';
import { RESTYLE } from './restyle.js';
import { panelUniforms, PANEL_GLSL } from './panels.js';
import earcut from './vendor/earcut.js';
import { ORTHO_GLSL, orthoUniformNames } from './ortho.js';
import { PBR_GLSL, WALL_GLSL, wallUniforms } from './pbr.js';
import { TREE_TILES, TREE_BARE } from './treeatlas.js';
const ORTHO_FUNCS = ORTHO_GLSL + PBR_GLSL + `
vec3 gNW = vec3(0., 1., 0.); float gNK = 0.;
vec3 safeN(vec3 v){ float l = length(v); return l > 1e-5 ? v / l : vec3(0., 1., 0.); }
vec3 perturb(vec3 N, vec3 T, vec3 B, vec3 tn, float k){ return safeN(N * max(tn.z, 0.3) + (T * tn.x + B * tn.y) * k); }
`;
const NORMAL_HOOK = 'if (gNK > 0.5) normal = safeN((viewMatrix * vec4(gNW, 0.)).xyz);';
function surfU(U) { const o = { uTexD: U.uTexD, uTexN: U.uTexN, uTexAvg: U.uTexAvg, uTexOn: U.uTexOn }; for (const k of orthoUniformNames()) o[k] = U[k]; return o; }

import { terrainU, buildGround, tessellate, T as TH, bakedDepth, noTerrain, bridgeProfile, deckAdd } from './terrain.js';
export const ORDER = { sky: -100, ground: 0, areas: 1, water: 2, rail: 3, roads: 4, pools: 6, world: 10 };

export const GLSL_NOISE = /* glsl */`
float hash12(vec2 p){ vec3 p3 = fract(vec3(p.xyx)*.1031); p3 += dot(p3, p3.yzx+33.33); return fract((p3.x+p3.y)*p3.z); }
float hash13(vec3 p3){ p3 = fract(p3*.1031); p3 += dot(p3, p3.zyx+31.32); return fract((p3.x+p3.y)*p3.z); }
float vnoise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(hash12(i),hash12(i+vec2(1.,0.)),f.x), mix(hash12(i+vec2(0.,1.)),hash12(i+vec2(1.,1.)),f.x), f.y); }
float fbm(vec2 p){ float s=0., a=.5; for(int i=0;i<4;i++){ s+=a*vnoise(p); p=p*2.03+17.1; a*=.5; } return s; }
`;

// ------------------------------------------------------------------ decoding
export function dec(arr) {
  const out = new Float32Array(arr.length);
  let x = 0, z = 0;
  for (let i = 0; i < arr.length; i += 2) { x += arr[i]; z += arr[i + 1]; out[i] = x * 0.1; out[i + 1] = z * 0.1; }
  return out;
}
function ringArea(r) {
  let a = 0; const n = r.length / 2;
  for (let i = 0; i < n; i++) { const j = (i + 1) % n; a += r[2 * i] * r[2 * j + 1] - r[2 * j] * r[2 * i + 1]; }
  return a / 2;
}

// ------------------------------------------------------------------ geometry accumulator
class Acc {
  constructor(spec) { // spec: {name: itemSize}
    this.spec = spec; this.a = {}; for (const k in spec) this.a[k] = []; this.idx = []; this.n = 0;
  }
  geometry() {
    const g = new THREE.BufferGeometry();
    for (const k in this.spec) {
      const s = this.spec[k];
      if (k === 'color') g.setAttribute('color', new THREE.BufferAttribute(new Uint8Array(this.a[k]), 3, true));
      else g.setAttribute(k, new THREE.BufferAttribute(new Float32Array(this.a[k]), s));
    }
    g.setIndex(this.n > 65535 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
    g.computeBoundingSphere(); g.computeBoundingBox();
    return g;
  }
}

// shared shader-uniform injection helper
export function patch(mat, U, { vertHead = '', vertBody = '', fragHead = '', color = '', rough = '', emissive = '', beginVertex = '', normal = '' }) {
  mat.onBeforeCompile = (sh) => {
    for (const k in U) sh.uniforms[k] = U[k];
    const uniDecl = Object.keys(U).map(k => {
      const v = U[k].value;
      if (Array.isArray(v)) return `uniform ${typeof v[0] === 'number' ? 'float' : 'vec3'} ${k}[${v.length}];`;
      if (v && v.isDataArrayTexture) return `uniform sampler2DArray ${k};`;
      if (v && v.isTexture) return `uniform sampler2D ${k};`;
      const t = typeof v === 'number' ? 'float' : v.isColor ? 'vec3' : v.isVector3 ? 'vec3' : v.isVector2 ? 'vec2' : v.isVector4 ? 'vec4' : 'float';
      return `uniform ${t} ${k};`;
    }).join('\n');
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\n${uniDecl}\n${GLSL_NOISE}\n${vertHead}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${beginVertex}`)
      .replace('#include <project_vertex>', `${vertBody}\n#include <project_vertex>`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\n${uniDecl}\n${GLSL_NOISE}\n${fragHead}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${color}`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n${rough}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${normal}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${emissive}`);
  };
  mat.customProgramCacheKey = () => mat.name;
  return mat;
}

// ------------------------------------------------------------------ BUILDINGS
function clipHalf(pts, A, B, C) {
  const out = []; const n = pts.length / 2;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const x1 = pts[2 * i], z1 = pts[2 * i + 1], x2 = pts[2 * j], z2 = pts[2 * j + 1];
    const d1 = A * x1 + B * z1 + C, d2 = A * x2 + B * z2 + C;
    if (d1 <= 0) out.push(x1, z1);
    if ((d1 < 0 && d2 > 0) || (d1 > 0 && d2 < 0)) { const t = d1 / (d1 - d2); out.push(x1 + (x2 - x1) * t, z1 + (z2 - z1) * t); }
  }
  return out;
}

const _c = new THREE.Color();
function pushColor(arr, hex, f = 1) {
  arr.push(Math.min(255, ((hex >> 16) & 255) * f), Math.min(255, ((hex >> 8) & 255) * f), Math.min(255, (hex & 255) * f));
}

function offsetRing(r, d) {
  const n = r.length / 2, sign = ringArea(r) > 0 ? 1 : -1, out = new Float32Array(r.length);
  for (let i = 0; i < n; i++) {
    const p = (i + n - 1) % n, q = (i + 1) % n;
    const ax = r[2 * i] - r[2 * p], az = r[2 * i + 1] - r[2 * p + 1], bx = r[2 * q] - r[2 * i], bz = r[2 * q + 1] - r[2 * i + 1];
    const la = Math.hypot(ax, az) || 1, lb = Math.hypot(bx, bz) || 1;
    const n1x = sign * az / la, n1z = -sign * ax / la, n2x = sign * bz / lb, n2z = -sign * bx / lb;
    let mx = n1x + n2x, mz = n1z + n2z; const ml = Math.hypot(mx, mz) || 1; mx /= ml; mz /= ml;
    const k = d / Math.max(0.35, mx * n2x + mz * n2z);
    out[2 * i] = r[2 * i] + mx * k; out[2 * i + 1] = r[2 * i + 1] + mz * k;
  }
  return out;
}

function pushQuad(acc, a, b, c, d, nx, ny, nz, col, win, lev) {
  // a,b,c,d counter-clockwise seen from the normal side
  const A = acc.a, v0 = acc.n;
  A.position.push(...a, ...b, ...c, ...d);
  for (let k = 0; k < 4; k++) { A.normal.push(nx, ny, nz); pushColor(A.color, col); A.aWin.push(...win[k]); A.aLev.push(...lev); }
  acc.idx.push(v0, v0 + 1, v0 + 2, v0, v0 + 2, v0 + 3); acc.n += 4;
}
function addBox(acc, cx, cz, ang, hw, hd, y0, y1, col, seed) {
  const c = Math.cos(ang), s = Math.sin(ang);
  const P = [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]].map(([u, v]) => [cx + u * c - v * s, cz + u * s + v * c]);
  const lev = [3, y1 - y0];
  for (let k = 0; k < 4; k++) {
    const p = P[k], q = P[(k + 1) % 4];
    const dx = q[0] - p[0], dz = q[1] - p[1], l = Math.hypot(dx, dz) || 1;
    // ring P is counter-clockwise in (x,z) with positive area -> outward normal (dz,-dx)
    const nx = dz / l, nz = -dx / l;
    const w = [[0, 0, seed, 4], [l, 0, seed, 4], [l, y1 - y0, seed, 4], [0, y1 - y0, seed, 4]];
    pushQuad(acc, [p[0], y0, p[1]], [p[0], y1, p[1]], [q[0], y1, q[1]], [q[0], y0, q[1]], nx, 0, nz, col, [w[0], w[3], w[2], w[1]], lev);
  }
  pushQuad(acc, [P[0][0], y1, P[0][1]], [P[3][0], y1, P[3][1]], [P[2][0], y1, P[2][1]], [P[1][0], y1, P[1][1]], 0, 1, 0, col, [[0, y1 - y0, seed, -1], [0, y1 - y0, seed, -1], [0, y1 - y0, seed, -1], [0, y1 - y0, seed, -1]], lev);
}

function addBuilding(acc, rings, P) {
  const { base, top, roof, rh, ang, cx, cz, hl, hw, kind, wc, rc, lvh, seed, area } = P;
  const planes = [];
  if (roof && rh > 0.3 && hw > 0.3) {
    const c = Math.cos(ang), s = Math.sin(ang);
    const mk = (k0, k1, k2) => { const a = k1 * c - k2 * s, b = k1 * s + k2 * c; return [a, b, k0 - a * cx - b * cz]; };
    if (roof === 4) { const sl = rh / (2 * hw); planes.push(mk(sl * hw, 0, sl)); }
    else {
      const sl = rh / hw;
      planes.push(mk(sl * hw, 0, -sl), mk(sl * hw, 0, sl));
      if (roof === 2 || roof === 3) planes.push(mk(sl * hl, -sl, 0), mk(sl * hl, sl, 0));
    }
  }
  const planeMin = (x, z) => { let m = 1e9; for (const p of planes) { const v = p[0] * x + p[1] * z + p[2]; if (v < m) m = v; } return m; };
  const roofH = (x, z) => planes.length ? Math.max(0, Math.min(planeMin(x, z), rh)) : 0;
  const A = acc.a;
  const wallH = top - base;
  const flat = !planes.length;
  const parapet = flat && kind !== 0 && kind !== 4 && kind !== 7 && area > 60 ? (kind === 1 ? 0.55 : 0.4) : 0;
  // ---- walls (and inner parapet faces)
  for (const r of rings) {
    const n = r.length / 2; if (n < 3) continue;
    const sign = ringArea(r) > 0 ? 1 : -1;
    let u = 0;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const x0 = r[2 * i], z0 = r[2 * i + 1], x1 = r[2 * j], z1 = r[2 * j + 1];
      const dx = x1 - x0, dz = z1 - z0, len = Math.hypot(dx, dz);
      if (len < 0.05) continue;
      const nx = sign * dz / len, nz = -sign * dx / len;
      const ts = [0, 1];
      for (let a = 0; a < planes.length; a++) for (let b = a + 1; b < planes.length; b++) {
        const pa = planes[a], pb = planes[b];
        const g0 = (pa[0] - pb[0]) * x0 + (pa[1] - pb[1]) * z0 + pa[2] - pb[2];
        const g1 = (pa[0] - pb[0]) * x1 + (pa[1] - pb[1]) * z1 + pa[2] - pb[2];
        if (g0 * g1 < 0) ts.push(g0 / (g0 - g1));
      }
      ts.sort((p, q) => p - q);
      for (let k = 0; k < ts.length - 1; k++) {
        const ta = ts[k], tb = ts[k + 1]; if (tb - ta < 1e-4) continue;
        const xa = x0 + dx * ta, za = z0 + dz * ta, xb = x0 + dx * tb, zb = z0 + dz * tb;
        const ha = top + roofH(xa, za) + parapet, hb = top + roofH(xb, zb) + parapet;
        const ua = u + len * ta, ub = u + len * tb;
        const v0 = acc.n;
        A.position.push(xa, base, za, xb, base, zb, xb, hb, zb, xa, ha, za);
        for (let q = 0; q < 4; q++) { A.normal.push(nx, 0, nz); pushColor(A.color, wc); }
        A.aWin.push(ua, 0, seed, kind, ub, 0, seed, kind, ub, hb - base, seed, kind, ua, ha - base, seed, kind);
        A.aLev.push(lvh, wallH, lvh, wallH, lvh, wallH, lvh, wallH);
        if (sign > 0) acc.idx.push(v0, v0 + 2, v0 + 1, v0, v0 + 3, v0 + 2);
        else acc.idx.push(v0, v0 + 1, v0 + 2, v0, v0 + 2, v0 + 3);
        acc.n += 4;
        if (parapet) { // inner face of the parapet, facing the roof
          const w0 = acc.n, y0 = top, y1 = top + parapet;
          A.position.push(xa, y0, za, xb, y0, zb, xb, y1, zb, xa, y1, za);
          for (let q = 0; q < 4; q++) { A.normal.push(-nx, 0, -nz); pushColor(A.color, wc, 0.82); A.aWin.push(0, 0, seed, 4); A.aLev.push(lvh, wallH); }
          if (sign > 0) acc.idx.push(w0, w0 + 1, w0 + 2, w0, w0 + 2, w0 + 3);
          else acc.idx.push(w0, w0 + 2, w0 + 1, w0, w0 + 3, w0 + 2);
          acc.n += 4;
        }
      }
      u += len;
    }
  }
  // ---- roof
  const emitPoly = (flatPts, holes, plane, opts = {}) => {
    const tri = earcut(flatPts, holes);
    if (!tri.length) return;
    const v0 = acc.n; const n = flatPts.length / 2;
    let nx = 0, ny = 1, nz = 0;
    if (plane) { const l = Math.hypot(plane[0], 1, plane[1]); nx = -plane[0] / l; ny = 1 / l; nz = -plane[1] / l; }
    const under = !!opts.under, dy = opts.dy || 0, col = opts.col ?? rc, kindTag = opts.kind ?? -1;
    for (let i = 0; i < n; i++) {
      const x = flatPts[2 * i], z = flatPts[2 * i + 1];
      const h = plane ? Math.min(plane[0] * x + plane[1] * z + plane[2], rh) : 0;
      const y = top + (opts.eave ? h : Math.max(0, h)) + dy;
      A.position.push(x, y, z);
      if (under) A.normal.push(-nx, -ny, -nz); else A.normal.push(nx, ny, nz);
      pushColor(A.color, col, opts.shade ?? 1);
      A.aWin.push(0, y - base, seed, kindTag); A.aLev.push(lvh, wallH);
    }
    for (let t = 0; t < tri.length; t += 3) {
      const a = tri[t], b = tri[t + 1], c = tri[t + 2];
      const ex = flatPts[2 * b] - flatPts[2 * a], ez = flatPts[2 * b + 1] - flatPts[2 * a + 1];
      const fx = flatPts[2 * c] - flatPts[2 * a], fz = flatPts[2 * c + 1] - flatPts[2 * a + 1];
      const up = ez * fx - ex * fz >= 0;
      if (up !== under) acc.idx.push(v0 + a, v0 + b, v0 + c); else acc.idx.push(v0 + a, v0 + c, v0 + b);
    }
    acc.n += n;
  };
  if (flat) {
    const pts = []; const holes = [];
    rings.forEach((r, k) => { if (k > 0) holes.push(pts.length / 2); for (let i = 0; i < r.length; i++) pts.push(r[i]); });
    emitPoly(pts, holes.length ? holes : null, null);
    // rooftop machine rooms on blocks of flats, small vents on big sheds
    if (kind === 1 && area > 250 && hl > 6) {
      const c = Math.cos(ang), s = Math.sin(ang);
      const nbx = hl > 22 ? 2 : 1;
      for (let k = 0; k < nbx; k++) {
        const t = nbx === 1 ? 0 : (k === 0 ? -0.35 : 0.35) * hl;
        addBox(acc, cx + c * t, cz + s * t, ang, 2.2, 1.8, top, top + 2.6, 0xb4b1aa, seed);
      }
    } else if ((kind === 3 || kind === 2) && area > 600) {
      const c = Math.cos(ang), s = Math.sin(ang);
      for (let k = 0; k < 3; k++) {
        const t = (fract(seed * 13.7 + k * 0.37) - 0.5) * hl * 1.2, v = (fract(seed * 7.1 + k * 0.61) - 0.5) * hw * 1.1;
        addBox(acc, cx + c * t - s * v, cz + s * t + c * v, ang, 0.7, 0.7, top, top + 1.0, 0x8e8c88, seed);
      }
    }
  } else {
    // pitched roof with overhanging eaves and a dark soffit underneath
    const eave = kind === 0 ? 0.5 : 0.35;
    const outer = Array.from(rings.length === 1 ? offsetRing(rings[0], eave) : rings[0]);
    for (let k = 0; k < planes.length; k++) {
      let poly = outer;
      for (let j = 0; j < planes.length && poly.length >= 6; j++) {
        if (j === k) continue;
        const A_ = planes[k][0] - planes[j][0], B_ = planes[k][1] - planes[j][1], C_ = planes[k][2] - planes[j][2];
        if (Math.abs(A_) + Math.abs(B_) < 1e-9) { if (C_ > 0) poly = []; continue; }
        poly = clipHalf(poly, A_, B_, C_);
      }
      if (poly.length >= 6) {
        emitPoly(poly, null, planes[k], { eave: true });
        emitPoly(poly, null, planes[k], { eave: true, under: true, dy: -0.12, col: wc, shade: 0.55, kind: -2 });
      }
    }
    // chimney on family houses
    if (kind === 0 && area > 45 && area < 400 && seed > 0.22 && roof !== 4) {
      const c = Math.cos(ang), s = Math.sin(ang);
      const t = (seed > 0.6 ? 1 : -1) * hl * 0.35, v = hw * (seed > 0.4 ? 0.22 : -0.22);
      const x = cx + c * t - s * v, z = cz + s * t + c * v;
      const y0 = top + roofH(x, z) - 0.4;
      addBox(acc, x, z, ang, 0.28, 0.28, y0, top + rh + 0.7, seed > 0.5 ? 0x8a4a3a : wc, seed);
    }
  }
}
function fract(x) { return x - Math.floor(x); }

export function buildBuildings(B, U, onProgress) {
  const CH = 600;
  const chunks = new Map();
  const n = B.h.length;
  const index = [];
  for (let i = 0; i < n; i++) {
    const rings = B.rings[i].map(dec);
    const o = B.obb[i];
    const r0 = rings[0];
    let mnx = 1e9, mnz = 1e9, mxx = -1e9, mxz = -1e9;
    for (let k = 0; k < r0.length; k += 2) { const x = r0[k], z = r0[k + 1]; if (x < mnx) mnx = x; if (x > mxx) mxx = x; if (z < mnz) mnz = z; if (z > mxz) mxz = z; }
    const key = Math.floor((mnx + mxx) / 2 / CH) + ',' + Math.floor((mnz + mxz) / 2 / CH);
    let acc = chunks.get(key);
    if (!acc) { acc = new Acc({ position: 3, normal: 3, color: 3, aWin: 4, aLev: 2 }); chunks.set(key, acc); }
    const P = {
      base: B.mh[i] / 10, top: B.h[i] / 10, roof: B.roof[i], rh: B.rh[i] / 10, ang: B.ang[i] / 1000,
      cx: o[0] / 10, cz: o[1] / 10, hl: o[2] / 10, hw: o[3] / 10, kind: B.kind[i], wc: B.wc[i], rc: B.rc[i],
      lvh: B.lv[i] / 10, seed: B.seed[i] / 999, area: Math.abs(ringArea(r0)),
    };
    const v0 = acc.a.position.length;
    addBuilding(acc, rings, P);
    const tilt = B.tilt && B.tilt[i];
    if (tilt) { // lean the whole volume towards the south, pivoting at ground level
      const t = Math.tan(tilt * Math.PI / 180), pos = acc.a.position;
      for (let k = v0; k < pos.length; k += 3) pos[k + 2] += pos[k + 1] * t;
    }
    index.push({ r: r0, top: P.top + P.rh, base: P.base, mnx, mnz, mxx, mxz });
    if (onProgress && i % 2000 === 0) onProgress(i / n);
  }
  const mat = buildingMaterial(U);
  const group = new THREE.Group(); group.name = 'buildings';
  for (const acc of chunks.values()) {
    const mesh = new THREE.Mesh(acc.geometry(), mat);
    mesh.castShadow = true; mesh.receiveShadow = true; mesh.renderOrder = ORDER.world;
    group.add(mesh);
  }
  return { group, index, material: mat };
}

// Buildings reconstructed offline (roofs.py): cadastral outlines with roof faces fitted to the
// ČÚZK surface model. Binary chunks: Int16 positions (dm), wall coordinate, seed, kind, colour, level data.
// Roofs come from a laser-scanned surface: many small triangles that are nearly, but not exactly, coplanar, sharing
// their corners across ridges and hips. Grow each roof plane from neighbouring triangles that face the same way,
// give every plane its own copy of the corners it shares with others, and one normal. Planes then shade flat with
// crisp ridges, and tile courses (laid by the normal) run straight along the eaves.
function splitRoofCreases(pos, K, I, attrs) {
  const nv = K.length, index = new Uint32Array(I), nt = index.length / 3, fn = new Float32Array(nt * 3), roof = new Uint8Array(nt), edges = new Map();
  for (let t = 0; t < nt; t++) {
    const a = index[3 * t], b = index[3 * t + 1], c = index[3 * t + 2]; if (K[a] >= 0 || K[b] >= 0 || K[c] >= 0) continue;
    const ux = pos[3 * b] - pos[3 * a], uy = pos[3 * b + 1] - pos[3 * a + 1], uz = pos[3 * b + 2] - pos[3 * a + 2], vx = pos[3 * c] - pos[3 * a], vy = pos[3 * c + 1] - pos[3 * a + 1], vz = pos[3 * c + 2] - pos[3 * a + 2];
    fn[3 * t] = uy * vz - uz * vy; fn[3 * t + 1] = uz * vx - ux * vz; fn[3 * t + 2] = ux * vy - uy * vx;     // length = twice the area: an area weight for free
    if (Math.hypot(fn[3 * t], fn[3 * t + 1], fn[3 * t + 2]) < 1e-9) continue; roof[t] = 1;
    for (let k = 0; k < 3; k++) { const p = index[3 * t + k], q = index[3 * t + (k + 1) % 3], key = p < q ? p * 4294967296 + q : q * 4294967296 + p; const l = edges.get(key); if (l) l.push(t); else edges.set(key, [t]); }
  }
  const region = new Int32Array(nt).fill(-1), means = [], stack = [];
  for (let t0 = 0; t0 < nt; t0++) {
    if (!roof[t0] || region[t0] >= 0) continue;
    const id = means.length / 3; let mx = fn[3 * t0], my = fn[3 * t0 + 1], mz = fn[3 * t0 + 2]; region[t0] = id; stack.push(t0);
    while (stack.length) {
      const t = stack.pop();
      for (let k = 0; k < 3; k++) {
        const p = index[3 * t + k], q = index[3 * t + (k + 1) % 3], l = edges.get(p < q ? p * 4294967296 + q : q * 4294967296 + p); if (!l) continue;
        for (const u of l) {
          if (region[u] >= 0) continue; const ux = fn[3 * u], uy = fn[3 * u + 1], uz = fn[3 * u + 2];
          if ((ux * mx + uy * my + uz * mz) / (Math.hypot(ux, uy, uz) * Math.hypot(mx, my, mz)) < 0.93) continue;       // more than ~21 degrees off: another plane
          region[u] = id; mx += ux; my += uy; mz += uz; stack.push(u);
        }
      }
    }
    const L = Math.hypot(mx, my, mz) || 1; means.push(mx / L, my / L, mz / L);
  }
  // corners: the first plane to use a corner keeps it, every other plane gets a copy
  const owner = new Map(), dup = [], vreg = new Map();
  for (let t = 0; t < nt; t++) {
    const id = region[t]; if (id < 0) continue;
    for (let k = 0; k < 3; k++) {
      const v = index[3 * t + k]; let l = owner.get(v); if (!l) owner.set(v, l = []);
      let hit = -1; for (let q = 0; q < l.length; q += 2) if (l[q] === id) { hit = l[q + 1]; break; }
      if (hit < 0) { hit = l.length === 0 ? v : nv + dup.push(v) - 1; l.push(id, hit); vreg.set(hit, id); }
      index[3 * t + k] = hit;
    }
  }
  const out = dup.length ? attrs.map(([arr, n]) => { const o = new arr.constructor((nv + dup.length) * n); o.set(arr); for (let d = 0; d < dup.length; d++) for (let k = 0; k < n; k++) o[(nv + d) * n + k] = arr[dup[d] * n + k]; return o; }) : attrs.map((a) => a[0]);
  return { attrs: out, index, setNormals: (nrm) => { for (const [v, id] of vreg) { nrm[3 * v] = means[3 * id]; nrm[3 * v + 1] = means[3 * id + 1]; nrm[3 * v + 2] = means[3 * id + 2]; } } };
}
// Which side of its house each wall of a block of flats is on (1 the balcony side, 2 the entrance side, 3 a gable end, 4 the other
// sides of a tower), and a number shared by a whole row of houses, so that the row wears one façade (panels.js). Houses that share
// a party wall are one row, and the party walls tell the gable ends from the long sides; a house standing alone is read from its
// own outline. Written to the walls (for the balconies in details.js) and to the vertices (attribute aSide, for the shader).
function wallSides(walls, geos, seedK) {
  const fr = (v) => v - Math.floor(v), hh = (a, b) => fr(Math.sin(a * 127.1 + b * 311.7) * 43758.5453);
  const B = new Map(), seen = new Set(), list = [];
  for (const w of walls) {
    if (w.kind !== 1) continue;
    let b = B.get(w.key); if (!b) B.set(w.key, b = { walls: [], key: w.key, up: null, len: 0 });
    const k = w.key + ',' + Math.round(w.ox * 2) + ',' + Math.round(w.oz * 2) + ',' + Math.round(Math.atan2(w.ez, w.ex) * 20); if (seen.has(k)) continue; seen.add(k);
    b.walls.push(w); b.len += w.len; w.b = b; list.push(w);
  }
  const root = (b) => { while (b.up) b = b.up; return b; };
  const CS = 4, grid = new Map(), cell = (x, z) => Math.floor(x / CS) * 100003 + Math.floor(z / CS);
  for (const w of list) for (let t = 0, last = -1; t <= w.len + 1.99; t += 2) { const s = Math.min(t, w.len), k = cell(w.ox + w.ex * s, w.oz + w.ez * s); if (k === last) continue; last = k; let l = grid.get(k); if (!l) grid.set(k, l = []); l.push(w); }
  for (const w of list) {
    let hit = 0, other = null;
    for (const f of [0.25, 0.5, 0.75]) {
      const x = w.ox + w.ex * w.len * f, z = w.oz + w.ez * w.len * f; let ok = false;
      for (let dx = -1; dx <= 1 && !ok; dx++) for (let dz = -1; dz <= 1 && !ok; dz++) for (const o of grid.get(cell(x + dx * CS, z + dz * CS)) || []) {
        if (o.b === w.b || o.nx * w.nx + o.nz * w.nz > -0.85) continue;
        const rx = x - o.ox, rz = z - o.oz, along = rx * o.ex + rz * o.ez; if (along > -0.3 && along < o.len + 0.3 && Math.abs(rx * o.nx + rz * o.nz) < 0.9) { ok = true; other = o.b; break; }
      }
      if (ok) hit++;
    }
    if (hit >= 2) { w.party = true; const a = root(w.b), b = root(other); if (a !== b) { if (a.key < b.key) b.up = a; else a.up = b; } }
  }
  for (const b of B.values()) {
    let a = 0, c = 0, d = 0, np = 0; for (const w of b.walls) if (w.party) { a += w.len * w.nx * w.nx; d += w.len * w.nx * w.nz; c += w.len * w.nz * w.nz; np++; }
    b.tower = false;
    if (!np) { for (const w of b.walls) { a += w.len * w.ex * w.ex; d += w.len * w.ex * w.ez; c += w.len * w.ez * w.ez; } const m = (a + c) / 2, q = Math.hypot((a - c) / 2, d); b.tower = m + q < 1.6 * (m - q); }
    const th = 0.5 * Math.atan2(2 * d, a - c); b.gx = Math.cos(th); b.gz = Math.sin(th);                // the way the gable ends face
  }
  // one direction for the whole row, so that its balconies are all on the same side
  for (const b of B.values()) { const r = root(b); if (!r.ref || b.len > r.ref.len) r.ref = b; }
  for (const b of B.values()) {
    const r = root(b), ref = r.ref; if (b !== ref && b.gx * ref.gx + b.gz * ref.gz < 0) { b.gx = -b.gx; b.gz = -b.gz; }
    b.rs = (Math.floor(hh(r.key % 9973, Math.floor(r.key / 9973)) * 4094) + 1) / 4096;
    b.flip = hh(b.rs * 255, 5.1) < 0.5 ? 1 : -1;
  }
  // a house under a pitched roof is no panel house, whatever its size: 5 = it keeps its drawn façade
  geos.forEach((g, ci) => {
    const P = g.attributes.position.array, W = g.attributes.aWin.array, I = g.index.array;
    for (let t = 0; t < I.length; t += 3) {
      const i0 = I[t], i1 = I[t + 1], i2 = I[t + 2]; if (W[4 * i0 + 3] !== -1 || i1 === i0) continue;
      const b = B.get(ci * 65536 + Math.round(W[4 * i0 + 2] * seedK)); if (!b) continue;
      const ax = P[3 * i1] - P[3 * i0], ay = P[3 * i1 + 1] - P[3 * i0 + 1], az = P[3 * i1 + 2] - P[3 * i0 + 2], bx = P[3 * i2] - P[3 * i0], by = P[3 * i2 + 1] - P[3 * i0 + 1], bz = P[3 * i2 + 2] - P[3 * i0 + 2];
      const nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx, ar = Math.hypot(nx, ny, nz); if (ar < 1e-6) continue;
      b.roof = (b.roof || 0) + ar; if (Math.abs(ny) / ar < 0.96) b.steep = (b.steep || 0) + ar;
    }
  });
  // ... and nothing in the old town round Masarykovo náměstí (the origin of the map) is one either
  let pitched = 0; for (const b of B.values()) { let x = 0, z = 0; for (const w of b.walls) { x += w.ox; z += w.oz; } b.pitched = (b.steep || 0) > 0.4 * (b.roof || 1e-9) || Math.hypot(x / b.walls.length, z / b.walls.length - 20) < 250; if (b.pitched) pitched++; }
  const side = (b, nx, nz) => (b.pitched ? 5 : Math.abs(nx * b.gx + nz * b.gz) >= 0.6 ? (b.tower ? 4 : 3) : ((nz * b.gx - nx * b.gz) * b.flip >= 0 ? 1 : 2));
  for (const w of walls) { const b = w.kind === 1 && B.get(w.key); if (b && !b.pitched) { w.role = side(b, w.nx, w.nz); w.rs = b.rs; } }
  geos.forEach((g, ci) => {
    const P = g.attributes.position.array, W = g.attributes.aWin.array, L = g.attributes.aLev.array, I = g.index.array, S = new Float32Array(P.length / 3 * 2);
    for (let t = 0; t < I.length; t += 3) {
      const i0 = I[t], i1 = I[t + 1], i2 = I[t + 2]; if (W[4 * i0 + 3] !== 1 || L[2 * i0] >= 0 || i1 === i0) continue;
      const b = B.get(ci * 65536 + Math.round(W[4 * i0 + 2] * seedK)); if (!b) continue;
      const ax = P[3 * i1] - P[3 * i0], ay = P[3 * i1 + 1] - P[3 * i0 + 1], az = P[3 * i1 + 2] - P[3 * i0 + 2], bx = P[3 * i2] - P[3 * i0], by = P[3 * i2 + 1] - P[3 * i0 + 1], bz = P[3 * i2 + 2] - P[3 * i0 + 2];
      let nx = ay * bz - az * by, nz = ax * by - ay * bx; const l = Math.hypot(nx, nz); if (l < 1e-6) continue; nx /= l; nz /= l;
      const r = side(b, nx, nz); for (const i of [i0, i1, i2]) { S[2 * i] = r; S[2 * i + 1] = b.rs; }
    }
    g.setAttribute('aSide', new THREE.BufferAttribute(S, 2));
  });
  let rows = 0, alone = 0, towers = 0; for (const b of B.values()) if (!b.up) { if (b.walls.some((w) => w.party)) rows++; else if (b.tower) towers++; else alone++; }
  return { houses: B.size, rows, alone, towers, pitched };
}

export function buildBuildingMesh(buf, U) {
  const dv = new DataView(buf); const hl = dv.getUint32(0, true);
  const hdr = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, hl))); const base = 4 + hl;
  const mat = noTerrain(buildingMaterial(U)); const group = new THREE.Group(); group.name = 'buildings';
  const walls = [], roofChunks = [], roofGrid = new Map(), geos = [];
  // height of the roof surface above a point (undefined where there is no roof)
  const roofAt = (x, z) => {
    const l = roofGrid.get(Math.floor(x / 6) * 100003 + Math.floor(z / 6)); if (!l) return undefined; let best;
    for (let i = 0; i < l.length; i += 2) {
      const { pos, I, vb } = roofChunks[l[i]], t = l[i + 1], a = 3 * I[t], b = 3 * I[t + 1], c = 3 * I[t + 2];
      const d = (pos[b + 2] - pos[c + 2]) * (pos[a] - pos[c]) + (pos[c] - pos[b]) * (pos[a + 2] - pos[c + 2]); if (Math.abs(d) < 1e-9) continue;
      const u = ((pos[b + 2] - pos[c + 2]) * (x - pos[c]) + (pos[c] - pos[b]) * (z - pos[c + 2])) / d, v = ((pos[c + 2] - pos[a + 2]) * (x - pos[c]) + (pos[a] - pos[c]) * (z - pos[c + 2])) / d, w = 1 - u - v;
      if (u < -0.001 || v < -0.001 || w < -0.001) continue; const y = u * pos[a + 1] + v * pos[b + 1] + w * pos[c + 1] - vb[I[t]]; if (best === undefined || y > best) best = y;
    }
    return best;
  };
  let roofFlat = 0; const roofFlatAt = [];
  for (const c of hdr.chunks) {
    const o = c.off.map(v => base + v), nv = c.nv;
    const P = new Int16Array(buf, o[0], nv * 3), Uw = new Int16Array(buf, o[1], nv), S = hdr.seed16 ? new Uint16Array(buf, o[2], nv) : new Uint8Array(buf, o[2], nv), K = new Int8Array(buf, o[3], nv);
    const C = new Uint8Array(buf, o[4], nv * 3), LV = new Int16Array(buf, o[5], nv), T = new Int16Array(buf, o[6], nv), I = new Uint32Array(buf, o[7], c.ni);
    const pos = new Float32Array(nv * 3), win = new Float32Array(nv * 4), lev = new Float32Array(nv * 2);
    for (let i = 0; i < nv; i++) {
      const y = P[3 * i + 1] / 10;
      pos[3 * i] = P[3 * i] / 10 + c.cx; pos[3 * i + 1] = y; pos[3 * i + 2] = P[3 * i + 2] / 10 + c.cz;
      win[4 * i] = Uw[i] / 10; win[4 * i + 1] = y; win[4 * i + 2] = hdr.seed16 ? ((S[i] >> 8) + (S[i] & 255) / 256) / 255 : S[i] / 255; win[4 * i + 3] = K[i];
      lev[2 * i] = (K[i] >= 0 && LV[i] > 0) ? -LV[i] / 10 : 3; lev[2 * i + 1] = T[i] / 10;  // negative = wall length (bays fitted to it)
    }
    // the two churches built by hand (landmarks.js) take the place of their measured meshes: those triangles are dropped
    for (const r of LANDMARK_RINGS) {
      let mnx = 1e9, mxx = -1e9, mnz = 1e9, mxz = -1e9; for (let k = 0; k < r.length; k += 2) { mnx = Math.min(mnx, r[k]); mxx = Math.max(mxx, r[k]); mnz = Math.min(mnz, r[k + 1]); mxz = Math.max(mxz, r[k + 1]); }
      for (let t = 0; t < c.ni; t += 3) {
        const a = 3 * I[t], b = 3 * I[t + 1], d = 3 * I[t + 2], x = (pos[a] + pos[b] + pos[d]) / 3, z = (pos[a + 2] + pos[b + 2] + pos[d + 2]) / 3; if (x < mnx - 2 || x > mxx + 2 || z < mnz - 2 || z > mxz + 2) continue;
        let ins = false, near = false; for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) { const xi = r[i], zi = r[i + 1], xj = r[j], zj = r[j + 1]; if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) ins = !ins;
          const ex = xj - xi, ez = zj - zi, tt = Math.max(0, Math.min(1, ((x - xi) * ex + (z - zi) * ez) / (ex * ex + ez * ez || 1))); if (Math.hypot(x - xi - ex * tt, z - zi - ez * tt) < 1.6) near = true; }
        if (ins || near) I[t + 1] = I[t + 2] = I[t];
      }
    }
    // a roof on posts built by hand stands where the measured model has a solid block: that block goes, and only that one
    // (it touches the station) - the building whose triangles lie well inside the outline
    for (const r of CANOPY_RINGS) {
      let mnx = 1e9, mxx = -1e9, mnz = 1e9, mxz = -1e9; for (let k = 0; k < r.length; k += 2) { mnx = Math.min(mnx, r[k]); mxx = Math.max(mxx, r[k]); mnz = Math.min(mnz, r[k + 1]); mxz = Math.max(mxz, r[k + 1]); }
      const own = new Map(), mid = (t) => { const a = 3 * I[t], b = 3 * I[t + 1], d = 3 * I[t + 2]; return [(pos[a] + pos[b] + pos[d]) / 3, (pos[a + 2] + pos[b + 2] + pos[d + 2]) / 3]; };
      for (let t = 0; t < c.ni; t += 3) {
        const [x, z] = mid(t); if (x < mnx || x > mxx || z < mnz || z > mxz || I[t + 1] === I[t]) continue;
        let ins = false, dmin = 1e9; for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) { const xi = r[i], zi = r[i + 1], xj = r[j], zj = r[j + 1]; if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) ins = !ins;
          const ex = xj - xi, ez = zj - zi, tt = Math.max(0, Math.min(1, ((x - xi) * ex + (z - zi) * ez) / (ex * ex + ez * ez || 1))); dmin = Math.min(dmin, Math.hypot(x - xi - ex * tt, z - zi - ez * tt)); }
        if (ins && dmin > 1.2) own.set(S[I[t]], (own.get(S[I[t]]) || 0) + 1);
      }
      let best = -1, bn = 0; for (const [sd, n] of own) if (n > bn) { bn = n; best = sd; }
      if (best >= 0) for (let t = 0; t < c.ni; t += 3) { if (S[I[t]] !== best) continue; const [x, z] = mid(t); if (x > mnx - 3 && x < mxx + 3 && z > mnz - 3 && z < mxz + 3) I[t + 1] = I[t + 2] = I[t]; }
    }
    // a part of a building rebuilt by hand (the town hall tower): what stands inside its outline goes, with a narrow margin
    for (const { ring: r, m, walls: wallsOnly } of CUT_RINGS) {
      let mnx = 1e9, mxx = -1e9, mnz = 1e9, mxz = -1e9; for (let k = 0; k < r.length; k += 2) { mnx = Math.min(mnx, r[k]); mxx = Math.max(mxx, r[k]); mnz = Math.min(mnz, r[k + 1]); mxz = Math.max(mxz, r[k + 1]); }
      for (let t = 0; t < c.ni; t += 3) {
        if (wallsOnly && K[I[t]] < 0) continue;
        const a = 3 * I[t], b = 3 * I[t + 1], d = 3 * I[t + 2], x = (pos[a] + pos[b] + pos[d]) / 3, z = (pos[a + 2] + pos[b + 2] + pos[d + 2]) / 3; if (x < mnx - 2 || x > mxx + 2 || z < mnz - 2 || z > mxz + 2) continue;
        let ins = false, near = false; for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) { const xi = r[i], zi = r[i + 1], xj = r[j], zj = r[j + 1]; if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) ins = !ins;
          const ex = xj - xi, ez = zj - zi, tt = Math.max(0, Math.min(1, ((x - xi) * ex + (z - zi) * ez) / (ex * ex + ez * ez || 1))); if (Math.hypot(x - xi - ex * tt, z - zi - ez * tt) < m) near = true; }
        if (ins || near) I[t + 1] = I[t + 2] = I[t];
      }
    }
    // Blocks whose measured roof came out as one tilted or melted surface (the surface model smears the edges of tall
    // buildings, and the higher the building the more its roof is shifted against the outline): they get back the flat roof
    // they have, at the level of the high part of what was measured, and their walls go up to it all round. This is done
    // for every high building (roof above 19 m) with an uneven roof, and for lower blocks of flats whose roof is one plane
    // tilted to one side. Pitched roofs with a ridge, houses, churches and what stands higher than the roof are left alone.
    { const roofs = new Map(), kinds = new Map();
      for (let t = 0; t < c.ni; t += 3) {
        const a = I[t], b = I[t + 1], d = I[t + 2]; if (b === a) continue;
        if (K[a] >= 0) { if (!kinds.has(S[a])) kinds.set(S[a], K[a]); continue; }
        if (K[b] >= 0 || K[d] >= 0) continue;
        const ux = pos[3 * b] - pos[3 * a], uy = pos[3 * b + 1] - pos[3 * a + 1], uz = pos[3 * b + 2] - pos[3 * a + 2], vx = pos[3 * d] - pos[3 * a], vy = pos[3 * d + 1] - pos[3 * a + 1], vz = pos[3 * d + 2] - pos[3 * a + 2];
        let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; if (Math.abs(ny) < 1e-4) continue; if (ny < 0) { nx = -nx; ny = -ny; nz = -nz; }
        let l = roofs.get(S[a]); if (!l) roofs.set(S[a], l = []); l.push((pos[3 * a + 1] + pos[3 * b + 1] + pos[3 * d + 1]) / 3, ny, nx, nz);
      }
      const level = new Map();
      for (const [sd, l] of roofs) {
        const kind = kinds.get(sd); if (kind === undefined || kind < 0.5 || kind === 4 || kind > 5.5) continue;
        const n = l.length / 4, ord = Array.from({ length: n }, (_, i) => i).sort((p, q) => l[4 * p] - l[4 * q]); let A = 0; for (let i = 0; i < n; i++) A += l[4 * i + 1];
        const pct = (f, lo) => { let tot = 0; for (const i of ord) if (l[4 * i] >= lo) tot += l[4 * i + 1]; let acc = 0; for (const i of ord) { if (l[4 * i] < lo) continue; acc += l[4 * i + 1]; if (acc >= tot * f) return l[4 * i]; } return 0; };
        const H = pct(0.85, -1e9); if (H < 9 || A < 60) continue;
        const lo = H * 0.5, spread = pct(0.95, lo) - pct(0.1, lo); let sx = 0, sz = 0, sh = 0, sv = 0; for (let i = 0; i < n; i++) { if (l[4 * i] < lo) continue; sx += l[4 * i + 2]; sz += l[4 * i + 3]; sh += Math.hypot(l[4 * i + 2], l[4 * i + 3]); sv += l[4 * i + 1]; }
        const mono = Math.hypot(sx, sz) / (sh || 1), tan = sh / (sv || 1);
        if ((H >= 19 && spread > 2) || (kind > 0.5 && kind < 1.5 && spread > 2.5 && mono > 0.6 && tan > 0.14)) level.set(sd, H);
      }
      if (level.size) { roofFlat += level.size; const seen = new Set(); for (let v = 0; v < nv; v++) { const H = level.get(S[v]); if (H === undefined) continue; if (!seen.has(S[v])) { seen.add(S[v]); if (roofFlatAt.length < 1500) roofFlatAt.push(Math.round(pos[3 * v]), Math.round(pos[3 * v + 2]), Math.round(H)); } const lo = H * 0.5, hi = H + 1.5, y = pos[3 * v + 1];
        if (y > lo && y < hi) { pos[3 * v + 1] = H; win[4 * v + 1] = H; }
        if (K[v] >= 0) { const tv = T[v] / 10; if (tv > lo && tv < hi) { T[v] = Math.round(H * 10); lev[2 * v + 1] = H; } } } }
    }
    // buildings given a look of their own (restyle.js). The measured model has the cadastre's outlines, the list the map's,
    // so a building is matched by where the middle of its walls lies: inside an outline of the list, it takes that look.
    { const mids = new Map();
      for (let t = 0; t < c.ni; t += 3) { const v = I[t]; if (K[v] < 0 || I[t + 1] === v) continue; let m = mids.get(S[v]); if (!m) mids.set(S[v], m = [0, 0, 0]); m[0] += pos[3 * v] + pos[3 * I[t + 1]] + pos[3 * I[t + 2]]; m[1] += pos[3 * v + 2] + pos[3 * I[t + 1] + 2] + pos[3 * I[t + 2] + 2]; m[2] += 3; }
      const look = new Map();
      for (const [sd, m] of mids) { const x = m[0] / m[2], z = m[1] / m[2];
        for (const rs of RESTYLE) { const r = rs.ring; let ins = false; for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) { const xi = r[i], zi = r[i + 1], xj = r[j], zj = r[j + 1]; if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) ins = !ins; } if (ins) { look.set(sd, rs); rs.hit = (rs.hit || 0) + 1; break; } } }
      if (look.size) for (let v = 0; v < nv; v++) { if (K[v] < 0) continue; const rs = look.get(S[v]); if (!rs) continue; K[v] = rs.kind; win[4 * v + 3] = rs.kind; C[3 * v] = (rs.wall >> 16) & 255; C[3 * v + 1] = (rs.wall >> 8) & 255; C[3 * v + 2] = rs.wall & 255; }
    }
    // walls and roof surfaces, kept for the 3-D details (balconies, chimneys, roof plant)
    // each building stands on the lowest ground along its walls
    const vb = new Float32Array(nv);
    { const mb = new Map(); for (let i = 0; i < nv; i++) if (K[i] >= 0 && pos[3 * i + 1] < 0.3) { const t = TH(pos[3 * i], pos[3 * i + 2]), o = mb.get(S[i]); if (o === undefined || t < o) mb.set(S[i], t); }
      for (let i = 0; i < nv; i++) { const b = mb.get(S[i]); vb[i] = b === undefined ? TH(pos[3 * i], pos[3 * i + 2]) : b; } }
    const ci = roofChunks.push({ pos, I, vb }) - 1;
    for (let t = 0; t < c.ni; t += 3) {
      const a = I[t];
      if (K[a] < 0) {
        const b = I[t + 1], d = I[t + 2]; if (K[b] >= 0 || K[d] >= 0) continue;
        const x0 = Math.floor(Math.min(pos[3 * a], pos[3 * b], pos[3 * d]) / 6), x1 = Math.floor(Math.max(pos[3 * a], pos[3 * b], pos[3 * d]) / 6), z0 = Math.floor(Math.min(pos[3 * a + 2], pos[3 * b + 2], pos[3 * d + 2]) / 6), z1 = Math.floor(Math.max(pos[3 * a + 2], pos[3 * b + 2], pos[3 * d + 2]) / 6);
        if ((x1 - x0 + 1) * (z1 - z0 + 1) > 400) continue;
        for (let gx = x0; gx <= x1; gx++) for (let gz = z0; gz <= z1; gz++) { const k = gx * 100003 + gz; let l = roofGrid.get(k); if (!l) roofGrid.set(k, l = []); l.push(ci, t); }
        continue;
      }
      if (LV[a] <= 0 || pos[3 * a + 1] > 0.3) continue;
      let b = -1, out = true;
      for (let q = 1; q < 3; q++) { const v = I[t + q]; if (Math.abs(pos[3 * v + 1] - pos[3 * a + 1]) < 0.05 && Math.hypot(pos[3 * v] - pos[3 * a], pos[3 * v + 2] - pos[3 * a + 2]) > 0.3) { b = v; out = q === 1; } }
      if (b < 0) continue;
      let dx = pos[3 * b] - pos[3 * a], dz = pos[3 * b + 2] - pos[3 * a + 2]; const l = Math.hypot(dx, dz); dx /= l; dz /= l;
      const s = win[4 * b] >= win[4 * a] ? 1 : -1;
      walls.push({ ox: pos[3 * a] - dx * s * win[4 * a], oz: pos[3 * a + 2] - dz * s * win[4 * a], ex: dx * s, ez: dz * s, nx: out ? -dz : dz, nz: out ? dx : -dx, len: LV[a] / 10, eave: T[a] / 10, base: vb[a], sz: win[4 * a + 2], kind: K[a], col: [C[3 * a] / 255, C[3 * a + 1] / 255, C[3 * a + 2] / 255], key: ci * 65536 + S[a] });
    }
    for (let i = 0; i < nv; i++) pos[3 * i + 1] += vb[i];
    const sp = splitRoofCreases(pos, K, I, [[pos, 3], [new Uint8Array(C), 3], [win, 4], [lev, 2]]);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(sp.attrs[0], 3));
    g.setAttribute('color', new THREE.BufferAttribute(sp.attrs[1], 3, true));
    g.setAttribute('aWin', new THREE.BufferAttribute(sp.attrs[2], 4)); g.setAttribute('aLev', new THREE.BufferAttribute(sp.attrs[3], 2));
    g.setIndex(new THREE.BufferAttribute(sp.index, 1));
    g.computeVertexNormals(); sp.setNormals(g.attributes.normal.array); g.computeBoundingSphere();
    const mesh = bakedDepth(new THREE.Mesh(g, mat)); mesh.castShadow = true; mesh.receiveShadow = true; mesh.renderOrder = ORDER.world;
    group.add(mesh); geos.push(g);
  }
  group.userData.sides = wallSides(walls, geos, hdr.seed16 ? 65280 : 255);
  group.userData.roofFlat = roofFlat; group.userData.roofFlatAt = roofFlatAt;
  for (const g of buildLandmarks(TH)) { const mesh = bakedDepth(new THREE.Mesh(g, mat)); mesh.castShadow = true; mesh.receiveShadow = true; mesh.renderOrder = ORDER.world; mesh.name = 'landmark'; group.add(mesh); }
  const index = hdr.index.map(e => {
    const r = Float32Array.from(e.slice(1)); let mnx = 1e9, mnz = 1e9, mxx = -1e9, mxz = -1e9;
    for (let k = 0; k < r.length; k += 2) { mnx = Math.min(mnx, r[k]); mxx = Math.max(mxx, r[k]); mnz = Math.min(mnz, r[k + 1]); mxz = Math.max(mxz, r[k + 1]); }
    let gy = 1e9; for (let i = 0; i < r.length; i += 2) gy = Math.min(gy, TH(r[i], r[i + 1]));
    return { r, top: e[0], base: 0, gy, mnx, mnz, mxx, mxz };
  });
  return { group, index, material: mat, count: index.length, walls, roofAt };
}

export function buildingMaterial(U) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0.0 });
  m.name = 'building';
  return patch(m, {
    uSnow: U.uSnow, uNight: U.uNight, uLit: U.uLit, uWet: U.uWet, uDetail: U.uDetail, uGreen: U.uGreen, uAutumn: U.uAutumn, uLeaf: U.uLeaf,
    uSkyZen: U.uSkyZen, uSkyHor: U.uSkyHor, uAmb: U.uAmb, uSunCol: U.uSunCol, uSunDir: U.uSunDir,
    ...surfU(U), ...wallUniforms(U), ...panelUniforms(U),
  }, {
    vertHead: 'attribute vec4 aWin; attribute vec2 aLev; attribute vec2 aSide; varying vec4 vWin; varying vec2 vLev; varying vec2 vSide; varying vec3 vWN; varying vec3 vWP;',
    beginVertex: 'vWin = aWin; vLev = aLev; vSide = aSide; vWN = normal; vWP = position;',
    fragHead: ORTHO_FUNCS + WALL_GLSL + PANEL_GLSL + 'varying vec4 vWin; varying vec2 vLev; varying vec2 vSide; varying vec3 vWN; varying vec3 vWP; float gWin = 0.; float gLit = 0.; float gRough = 0.88; vec3 gLitCol = vec3(1.); vec3 gRefl = vec3(0.);',
    color: /* glsl */`
      float kind = vWin.w;
      gWin = 0.; gLit = 0.; gRefl = vec3(0.);
      float camD = length(vWP - cameraPosition);
      float near = 1. - smoothstep(30., 260., camD);
      vec3 base = diffuseColor.rgb;
      if (kind > -0.5 && kind < 6.5 && abs(kind - 4.) > 0.5) {
        float lvh = vLev.x;
        float sz = floor(vWin.z * 65280. + 0.5) / 65280.;      // style seed, snapped so interpolation noise cannot flip a hash
        float cw = kind < 0.5 ? 2.7 : (kind < 1.5 ? 2.9 : (kind < 2.5 ? 3.4 : (kind < 3.5 ? 6.5 : (kind < 5.5 ? 3.3 : 4.2))));
        float wallLen = 1e4, eave = vLev.y;
        if (vLev.x < 0.) {
          // measured building: whole storeys between ground and eave, whole window bays along each wall
          wallLen = -vLev.x;
          float lvhN = kind < 0.5 ? 2.95 : (kind < 1.5 ? 2.8 : (kind < 2.5 ? 3.7 : (kind < 3.5 ? 6.0 : (kind < 5.5 ? 3.8 : 5.0))));
          float floors = max(1., floor(max(eave, 2.6) / lvhN + 0.35));
          lvh = max(eave, 2.6) / floors;
          float cwN = cw * (0.85 + 0.35 * fract(sz * 13.1));
          cw = wallLen / max(1., floor(wallLen / cwN + 0.5));
        }
        float fl = vWin.y / lvh; float fi = floor(fl); float fy = fract(fl);
        float cu = vWin.x / cw; float ci = floor(cu); float cx = fract(cu);
        float bs = fract(sz * 7.31);
        // every building gets its own set of style values
        float sd = sz * 255.;
        float h1 = hash12(vec2(sd, 1.7)), h2 = hash12(vec2(sd, 5.3)), h3s = hash12(vec2(sd, 9.1)), h4 = hash12(vec2(sd, 13.9));
        float h5 = hash12(vec2(sd, 21.3)), h6 = hash12(vec2(sd, 33.7)), h7 = hash12(vec2(sd, 47.1)), h8 = hash12(vec2(sd, 59.9));
        bool resid = kind < 1.5 || kind > 4.5;
        bool oldSt = (kind < 0.5 && h1 < 0.34) || (kind > 4.5 && h1 < 0.62);     // masonry look: tall windows, surrounds, cornices
        base *= vec3(0.94 + 0.12 * h2, 0.94 + 0.12 * h3s, 0.94 + 0.12 * h4) * (0.93 + 0.14 * h5);
        vec2 fw = max(vec2(fwidth(cu), fwidth(fl)), vec2(1e-4));
        float far = smoothstep(0.16, 0.45, max(fw.x, fw.y));
        float inWall = step(0.6, vWin.y) * step(vWin.y, vLev.y - 0.3);
        // facade colour schemes of renovated blocks of flats
        if (kind > 0.5 && kind < 1.5 && bs > 0.25) {
          float h3 = fract(sz * 3.77);
          vec3 acc = h3 < 0.2 ? vec3(0.78, 0.42, 0.20) : h3 < 0.4 ? vec3(0.25, 0.55, 0.58) : h3 < 0.6 ? vec3(0.85, 0.70, 0.30) : h3 < 0.8 ? vec3(0.62, 0.30, 0.28) : vec3(0.32, 0.45, 0.66);
          float period = 3. + floor(bs * 5.);
          float stripe = step(mod(ci + floor(bs * 9.), period), 0.5 + step(0.7, bs));
          float band = step(0.6, fract(sz * 11.3)) * step(mod(fi, 2. + floor(bs * 3.)), 0.5);
          base = mix(base, acc * acc * 1.6, clamp(stripe + band * 0.6, 0., 1.) * 0.7);
        }
        float gfb = 0.;
        if (eave > 5.5 && wallLen < 9000. && ((kind < 0.5 && h6 < 0.3) || (kind > 0.5 && kind < 1.5 && h6 < 0.5) || (kind > 4.5 && h6 < 0.6) || (kind > 1.5 && kind < 2.5 && h6 < 0.7))) {
          // ground floor in another finish, with a string course above it
          gfb = step(vWin.y, lvh);
          vec3 gcol = h4 < 0.35 ? base * 0.74 : (h4 < 0.7 ? mix(base, vec3(0.5, 0.48, 0.45), 0.7) : mix(base, vec3(0.4, 0.23, 0.17), 0.55));
          base = mix(base, gcol, gfb);
          if (oldSt) base *= 1. - 0.1 * gfb * step(0.9, fract(vWin.y / 0.42)) * (1. - smoothstep(0.015, 0.05, fw.y * lvh));
          float sc = 1. - smoothstep(0.08, 0.08 + fw.y * lvh, abs(vWin.y - lvh));
          base = mix(base, base * 1.22 + 0.04, sc * (1. - far) * step(h2, 0.6));
        }
        if (oldSt && wallLen > 3.5 && wallLen < 9000.) {
          if (h5 < 0.45) { float qd = min(vWin.x, wallLen - vWin.x), qw = 0.3 + 0.12 * step(0.5, fract(vWin.y / 0.56)) * (1. - smoothstep(0.05, 0.2, fw.y * lvh)); base = mix(base, base * 1.2 + 0.05, step(qd, qw) * inWall * 0.8 * (1. - far)); }
          // moulded cornice under the eaves
          float cn = smoothstep(eave - 0.62, eave - 0.56, vWin.y) * step(vWin.y, eave - 0.3);
          base = mix(base, base * 1.2 + 0.05, cn * (1. - far));
        }
        if (kind > 0.5 && kind < 1.5 && wallLen < 9000.) {
          // renovated blocks of flats: large colour fields, a different top floor
          float topF = step(eave - lvh, vWin.y);
          if (h8 < 0.3) base = mix(base, base * 0.78 + vec3(0.02, 0.03, 0.05), topF);
          else if (h8 < 0.5) { float fld = step(hash13(vec3(sd, floor(fi / 2.), floor((ci + 0.5) / 3.))), 0.28); vec3 fc = h3s < 0.33 ? vec3(0.8, 0.36, 0.12) : (h3s < 0.66 ? vec3(0.2, 0.42, 0.5) : vec3(0.72, 0.6, 0.18)); base = mix(base, fc * fc * 1.5, fld * 0.6); }
        }
        // weathering: large blotches, rain streaks from the roof edge, grime towards the ground
        {
          float age = fract(sz * 17.9);
          float blot = fbm(vec2(vWin.x * 0.18, vWin.y * 0.12) + sz * 7.);
          float st = vnoise(vec2(vWin.x * 1.9, vWin.y * 0.05) + sz * 13.);
          float fromTop = smoothstep(vLev.y - 3.5 - 4. * age, vLev.y, vWin.y);
          base *= 0.93 + 0.14 * blot;
          base *= 1. - (0.05 + 0.13 * age) * smoothstep(0.45, 0.85, st) * fromTop;
          base *= 1. - (0.04 + 0.08 * age) * (1. - smoothstep(0.3, 2.2, vWin.y));
          base = mix(base, base * vec3(0.96, 0.97, 0.9), age * 0.5);
        }
        float r = hash13(vec3(sz * 97.1, fi, ci));
        // window rectangle
        float ww = (kind > 2.5 && kind < 3.5) ? 0.34 : ((kind > 1.5 && kind < 2.5) ? 0.62 : 0.46);
        float wh = (kind > 1.5 && kind < 2.5) ? 0.56 : ((kind > 5.5) ? 0.72 : 0.47);
        float shop = (kind > 1.5 && kind < 2.5 && fi < 0.5) ? 1. : 0.;
        if (shop > 0.5) { ww = 0.84; wh = 0.66; }
        else if (kind < 2.5 || kind > 4.5) {
          ww *= 0.86 + 0.34 * h6; wh *= 0.9 + 0.2 * h7;
          if (oldSt) { ww *= 0.78; wh = min(wh * 1.2, 0.64); }
          if (kind > 1.5 && kind < 2.5 && h1 < 0.3) { ww = 0.97; wh = 0.5; }     // ribbon glazing
        }
        float wc_ = 0.54;
        float ex = abs(cx - .5) - ww * .5, ey = abs(fy - wc_) - wh * .5;
        float inX = 1. - smoothstep(-fw.x, fw.x, ex), inY = 1. - smoothstep(-fw.y, fw.y, ey);
        if (kind > 2.5 && kind < 3.5 && vLev.x < 0.) { ww = 0.92; wh = 0.16 + 0.1 * bs; wc_ = 0.78; ex = abs(cx - .5) - ww * .5; ey = abs(fract(vWin.y / max(eave, 3.)) - wc_) - wh * .5; inX = 1. - smoothstep(-fw.x, fw.x, ex); inY = 1. - smoothstep(-fw.y, fw.y, ey); }
        float w = inX * inY * inWall * step(1.6, wallLen);
        if (kind < 0.5) w *= step(0.16, r);
        float lx = (cx - .5) / ww, ly = (fy - wc_) / wh;      // window-local coordinates, -0.5 .. 0.5
        if (oldSt && h8 < 0.3 && shop < 0.5) { float ah = min(0.5 * ww * cw / (wh * lvh), 0.45), ty = ly - (0.5 - ah); if (ty > 0.) w *= 1. - smoothstep(0.92, 1.0, lx * lx * 4. + ty * ty / (ah * ah)); }
        // stair core of blocks of flats: a tall strip of glazing above the entrance
        float core = 0.;
        if (kind > 0.5 && kind < 1.5 && wallLen > 11. && wallLen < 9000. && h4 < 0.7) {
          float per = 5. + floor(h5 * 4.);
          if (mod(ci + floor(h6 * per), per) < 0.5) { core = 1.; w = (1. - smoothstep(-fw.x, fw.x, abs(cx - .5) - 0.2)) * step(lvh * 0.82, vWin.y) * step(vWin.y, eave - 0.6) * (1. - 0.75 * step(0.86, fract(fl + 0.5))); }
        }
        // door on the ground floor
        float door = 0.;
        if (fi < 0.5 && (kind < 1.5 || kind > 4.5)) {
          float dh = hash13(vec3(sz * 31.3, ci, 7.));
          if (dh < (kind < 0.5 ? 0.12 : 0.08) || core > 0.5) { door = (1. - smoothstep(-fw.x, fw.x, abs(cx - .5) - 0.2)) * (1. - smoothstep(-fw.y, fw.y, fy - 0.8)) * step(0.02, fy); w *= 1. - door; }
        }
        // frame and glass
        float fr = 0.065;
        float gX = 1. - smoothstep(-fw.x, fw.x, ex + fr * 0.8), gY = 1. - smoothstep(-fw.y, fw.y, ey + fr);
        float glass = w * gX * gY;
        float frame = clamp(w - glass, 0., 1.);
        // glazing bars: single pane, two, T, three, or a cross
        float pl = floor(h3s * 5.);
        if (kind > 0.5 && kind < 1.5) pl = h3s < 0.5 ? 1. : (h3s < 0.8 ? 2. : 3.);
        if (kind > 1.5 && kind < 4.5) pl = ww > 0.8 ? 3. : 0.;
        float tv = 0.028 / (cw * ww), th = 0.028 / (lvh * wh), mv = 0., mh = 0.;
        float px = fw.x / ww + 1e-4, py = fw.y / wh + 1e-4, kv = clamp(1.6 * tv / px, 0., 1.), kh = clamp(1.6 * th / py, 0., 1.);   // thin bars fade instead of shimmering
        if ((pl > 0.5 && pl < 2.5) || pl > 3.5) mv = (1. - smoothstep(tv, tv + px, abs(lx))) * kv;
        if (pl > 2.5 && pl < 3.5) mv = (1. - smoothstep(tv, tv + px, abs(abs(lx) - 0.167))) * kv;
        if (pl > 1.5 && pl < 2.5) mh = (1. - smoothstep(th, th + py, abs(ly - 0.2))) * kh;
        if (pl > 3.5) mh = (1. - smoothstep(th, th + py, abs(ly))) * kh;
        float mull = core > 0.5 ? 0. : max(mv, mh) * glass;
        glass *= 1. - mull; frame += mull;
        // sill and lintel shadow
        float sill = inX * inWall * (1. - smoothstep(0., fw.y * 1.5 + 0.01, abs(fy - (wc_ - wh * .5) + 0.03) - 0.025));
        float lintel = glass * smoothstep(wc_ + wh * .5 - 0.12, wc_ + wh * .5 - fr, fy);
        float drip = inX * inWall * step(fy, wc_ - wh * .5 - 0.05) * smoothstep(wc_ - wh * .5 - 0.5, wc_ - wh * .5 - 0.06, fy) * vnoise(vec2(cx * 14. + ci * 3., fi));
        base *= 1. - 0.12 * drip * fract(sz * 17.9) * (1. - far);
        // balconies on blocks of flats
        float balc = 0.;
        if (kind > 0.5 && kind < 1.5 && fi > 0.5 && vLev.y > 9.) {
          float bp = 2. + floor(bs * 3.);
          if (mod(ci + floor(fract(sz * 5.3) * 4.), bp) < 0.5 && bs < 0.85) {
            balc = (1. - smoothstep(-fw.x, fw.x, abs(cx - .5) - 0.47)) * (1. - smoothstep(-fw.y, fw.y, fy - 0.4)) * inWall;
          }
        }
        float frameLight = step(h7, 0.55);
        vec3 frameCol = h7 < 0.55 ? vec3(0.84, 0.84, 0.82) : (h7 < 0.75 ? vec3(0.24, 0.15, 0.09) : (h7 < 0.9 ? vec3(0.13, 0.14, 0.16) : vec3(0.16, 0.26, 0.2)));
        vec3 glassCol = mix(vec3(0.055, 0.07, 0.085), vec3(0.18, 0.22, 0.26), r * 0.6);
        float curtain = step(0.55, fract(r * 13.7));
        glassCol = mix(glassCol, vec3(0.55, 0.52, 0.46), curtain * 0.35 * smoothstep(0.62, 0.7, fy));
        float litK = 0.65 + 0.35 * fract(r * 9.7);
        if (resid && core < 0.5) {
          // roller blinds and net curtains, different in every window
          float bl = hash13(vec3(sd, fi * 3.1 + 0.7, ci * 1.3)), blAmt = bl < 0.62 ? 0. : (bl - 0.62) * 1.7;
          vec3 blCol = h2 < 0.5 ? vec3(0.64, 0.63, 0.6) : (h2 < 0.8 ? vec3(0.5, 0.46, 0.4) : vec3(0.3, 0.31, 0.33));
          glassCol = mix(glassCol, blCol * (0.94 + 0.06 * (step(0.5, fract(ly * 16.)) * 2. - 1.) * (1. - smoothstep(0.015, 0.05, fw.y / wh))), step(0.5 - blAmt, ly) * 0.92);
          glassCol = mix(glassCol, vec3(0.62, 0.62, 0.6), step(0.8, fract(bl * 7.3)) * 0.4 * (1. - step(0.5 - blAmt, ly)));
          litK *= mix(1., 0.4, step(0.5 - blAmt, ly));
        }
        glassCol *= 1. - 0.6 * lintel;
        // most blocks of flats wear a façade cut from a photograph of such a house (panels.js); the walls too short for it,
        // and the plinth, take the colour of its wall
        // The whole row of houses wears the same one (vSide.y is the row's number); vSide.x says which side of the house this wall is.
        float role = floor(vSide.x + 0.5), rs = vSide.y > 0. ? floor(vSide.y * 4096. + 0.5) / 4096. : sz;
        float pLi = min(floor(fract(rs * 43.7) * uPanelN), max(uPanelN - 1., 0.));
        bool photoB = uPanelN > 0.5 && kind > 0.5 && kind < 1.5 && eave > 10.5 && wallLen < 9e3 && role < 4.5 && fract(rs * 71.9) < 0.66;
        if (photoB) {
          base = uPanelAvg[int(pLi)] * (0.95 + 0.1 * fract(rs * 3.3)) * (0.95 + 0.1 * fbm(vec2(vWin.x * 0.18, vWin.y * 0.12) + sz * 7.));
          // a gable end: bare wall, often with a broad stripe of a second colour up the middle
          if (role > 2.5 && role < 3.5 && wallLen > 6. && fract(rs * 17.3) < 0.6) {
            float gu = abs(vWin.x / wallLen - 0.5), gf = fwidth(vWin.x) / wallLen + 1e-4, gw = 0.16 + 0.1 * fract(rs * 23.9);
            base = mix(base, fract(rs * 31.7) < 0.5 ? base * 0.72 : mix(base, vec3(0.85, 0.84, 0.8), 0.75), (1. - smoothstep(-gf, gf, gu - gw)) * step(0.6, vWin.y) * step(vWin.y, eave - 0.3));
          }
        }
        else if (kind > 0.5 && kind < 1.5 && eave > 10.5 && fract(sz * 61.3) < 0.86) {
          // Blocks of flats in the colours they were given when they were insulated: a pale ground with a second colour in bands, the
          // way the estates of Karviná, Orlová and Havířov look today. The pairs of colours were read off photographs of such
          // houses (Wikimedia Commons, listed in data/photos.json under "reference").
          float hsch = fract(sz * 91.7), hpat = fract(sz * 57.3), nb = wallLen < 9e3 ? floor(wallLen / cw + 0.5) : 600., nF = floor(max(eave, 2.6) / lvh + 0.5), band = 0.; vec3 pb, pa;
          if (hsch < 0.10) { pb = vec3(0.859, 0.752, 0.580); pa = vec3(0.875, 0.410, 0.130); }   // cream with orange (Orlová)
          else if (hsch < 0.20) { pb = vec3(0.843, 0.680, 0.494); pa = vec3(0.619, 0.330, 0.053); }   // beige with ochre
          else if (hsch < 0.30) { pb = vec3(0.797, 0.767, 0.730); pa = vec3(0.399, 0.062, 0.038); }   // white with brick red (Karviná towers)
          else if (hsch < 0.40) { pb = vec3(0.774, 0.652, 0.465); pa = vec3(0.399, 0.220, 0.117); }   // sand with brown (Karviná)
          else if (hsch < 0.50) { pb = vec3(0.836, 0.797, 0.573); pa = vec3(0.374, 0.500, 0.151); }   // pale yellow with green
          else if (hsch < 0.60) { pb = vec3(0.745, 0.812, 0.723); pa = vec3(0.216, 0.384, 0.267); }   // mint
          else if (hsch < 0.70) { pb = vec3(0.828, 0.680, 0.632); pa = vec3(0.442, 0.122, 0.076); }   // pale pink with terracotta
          else if (hsch < 0.80) { pb = vec3(0.782, 0.782, 0.767); pa = vec3(0.259, 0.280, 0.311); }   // light grey with grey
          else if (hsch < 0.90) { pb = vec3(0.883, 0.797, 0.560); pa = vec3(0.752, 0.488, 0.194); }   // pale with yellow
          else { pb = vec3(0.767, 0.797, 0.828); pa = vec3(0.160, 0.280, 0.470); }   // white with blue
          if (hpat < 0.38) { float per = nb < 500. ? max(3., floor(nb / max(1., floor(nb / 6. + 0.5)) + 0.5)) : 6.; band = step(mod(ci + floor(per * 0.5), per), 0.5); }      // a band up every staircase
          else if (hpat < 0.62) band = max(step(ci, 0.5) + step(nb - 1.5, ci), step(nF - 1.5, fi));                                                  // the end bays and the top floor
          else if (hpat < 0.84) band = step(fy, 0.3) * step(0.5, fi);                                                                                // the strip under every row of windows
          else band = max(step(fi, 0.5), step(nF - 1.5, fi));                                                                                        // the ground floor and the top floor
          base = mix(pb, pa, clamp(band, 0., 1.)) * (0.9 + 0.16 * fract(sz * 3.3));
        }
        // plinth and cornice
        float plinth = 1. - smoothstep(0.5, 0.56, vWin.y);
        base = mix(base, vec3(0.42, 0.41, 0.39) * (0.8 + 0.4 * fract(sz * 17.)), plinth * 0.8);
        float cornice = smoothstep(vLev.y - 0.45, vLev.y - 0.35, vWin.y) * step(vWin.y, vLev.y + 0.05);
        base *= 1. - 0.12 * cornice;
        if (kind > 0.5 && kind < 1.5 && !photoB) { // panel joints
          float jh = 1. - smoothstep(0., fw.y * 1.6, min(fy, 1. - fy));
          float jv = 1. - smoothstep(0., fw.x * 1.6, min(cx, 1. - cx));
          base *= 1. - 0.09 * max(jh, jv * 0.7) * (1. - far);
        }
        // wall material: plaster, brick or bare concrete, as real textures up close
        float hb = fract(sz * 53.7);
        float wl = 0.;
        if (kind > 2.5 && kind < 3.5) wl = hb < 0.5 ? 1. : 11.;
        else if (kind < 0.5 && hb < 0.14) wl = 1.;
        else if (kind > 5.5 && hb < 0.3) wl = 1.;
        // red-brick walls (colliery houses, mine buildings) are told apart by their colour
        vec3 bc0 = diffuseColor.rgb;
        if (bc0.r > 0.08 && bc0.r > bc0.g * 1.45 && bc0.r > bc0.b * 1.7 && dot(bc0, vec3(0.3, 0.59, 0.11)) < 0.32) wl = 1.;
        bool brick = wl > 0.5 && wl < 1.5;
        vec3 Nw = safeN(vWN); vec3 Tw = normalize(vec3(Nw.z, 0., -Nw.x) + vec3(1e-5, 0., 0.));
        vec2 wuv = vec2(dot(vWP.xz, Tw.xz), vWP.y);
        // one of sixteen photographed finishes for every building, chosen by its kind, its colour and its own number
        float wm = 0.; { float hm = fract(sz * 71.3), hv = fract(sz * 113.9);
          if (kind > 0.5 && kind < 1.5) wm = hm < 0.3 ? 5. : (hm < 0.42 ? 6. : (hm < 0.75 ? 0. : 3.));                         // flats: bare panels or rendered insulation
          else if (kind > 1.5 && kind < 2.5) wm = hm < 0.2 ? 15. : (hm < 0.36 ? 14. : (hm < 0.5 ? 7. : (hm < 0.78 ? 0. : 3.)));   // shops, offices
          else if (kind > 2.5 && kind < 3.5) wm = hm < 0.16 ? 10. : (hm < 0.22 ? 9. : (hm < 0.52 ? 14. : (hm < 0.7 ? 6. : (hm < 0.9 ? 1. : 2.))));
          else if (kind < 0.5) wm = hm < 0.05 ? 12. : (hm < 0.07 ? 13. : (hm < 0.36 ? 3. : (hm < 0.52 ? 4. : (hm < 0.68 ? 1. : (hm < 0.71 ? 2. : 0.)))));
          else wm = hm < 0.52 ? 0. : (hm < 0.78 ? 3. : 1.);                 // bare brick only where the building's own colour says brick (below)
          if (brick) wm = hv < 0.4 ? 8. : (hv < 0.75 ? 10. : 9.);
          if (kind > 0.5 && kind < 1.5 && wm > 4.5 && gfb < 0.5 && fract(sz * 37.1) < 0.5) wm = 0.;       // most flats have been insulated since
          if (photoB) wm = fract(rs * 5.7) < 0.6 ? 0. : 3.;                                                // and so have the photographed ones
        }
        bool trueCol = wm > 7.5 && wm < 11.5 || wm > 12.5 && wm < 13.5;       // brick and timber keep their own colour
        if (uWallOn > 0.5) {
          if (trueCol) { vec3 own = mix(wallAvg(wm), wallD(wm, wuv), near); base = mix(base, own * mix(vec3(1.), base / max(dot(base, vec3(0.3, 0.59, 0.11)), 0.05) * 0.5 + 0.5, 0.35) * (brick ? 1.05 : 0.95), 0.88); }
          else base *= mix(vec3(1.), wallRatio(wm, wuv), near) * (wm > 4.5 && wm < 7.5 ? vec3(0.84, 0.85, 0.87) : vec3(1.));
        } else if (uTexOn > 0.5) {
          if (brick) base = mix(base, mix(texAvg(1.), texD(1., wuv), near) * 1.05, 0.85);
          else base *= mix(vec3(1.), texRatio(wl, wuv), near);
        } else {
          vec4 det = texture2D(uDetail, vec2(vWin.x, vWin.y) * 0.31);
          base *= mix(1., 0.86 + 0.28 * det.g, near);
        }
        base *= mix(0.8, 1.0, smoothstep(0.0, 1.2, vWin.y));
        vec3 c = base;
        if ((oldSt || (kind < 1.5 && h5 < 0.22)) && shop < 0.5 && core < 0.5) {
          float bx = 0.12 / cw, by = 0.12 / lvh;
          float sur = (1. - smoothstep(-fw.x, fw.x, ex - bx)) * (1. - smoothstep(-fw.y, fw.y, ey - by)) * inWall * step(1.6, wallLen) * step(0.16, kind < 0.5 ? r : 1.) * (1. - w);
          c = mix(c, h4 < 0.55 ? base * 1.22 + 0.04 : vec3(0.84, 0.83, 0.8), sur * (1. - far));
        }
        {
          // shadow line of the reveal around every opening
          float ox = 0.035 / cw, oy = 0.035 / lvh;
          float rv = (1. - smoothstep(-fw.x, fw.x, ex - ox)) * (1. - smoothstep(-fw.y, fw.y, ey - oy)) * inWall * step(1.6, wallLen) * step(0.16, kind < 0.5 ? r : 1.) * (1. - w) * (1. - core);
          c = mix(c, c * 0.5, rv * (1. - far) * clamp(1.5 * ox / (fw.x + 1e-4), 0., 1.));
          if (kind < 0.5) sill *= step(0.16, r);
        }
        c = mix(c, vec3(0.55, 0.55, 0.53), sill * 0.7 * (1. - far));
        c = mix(c, frameCol, frame * (1. - far));
        c = mix(c, glassCol, glass * (1. - far));
        vec3 balCol = mix(base * 1.05, vec3(0.75, 0.75, 0.72), step(0.5, fract(sz * 23.1)));
        c = mix(c, balCol * (0.85 + 0.15 * step(0.03, fy)), balc * (1. - far));
        c = mix(c, (frameLight > 0.5 ? vec3(0.32, 0.22, 0.15) : vec3(0.2, 0.22, 0.24)), door * (1. - far));
        // shop signage band
        if (shop > 0.5) c = mix(c, vec3(0.65, 0.12, 0.1) * (0.6 + 0.8 * fract(sz * 41.)), (1. - far) * step(0.86, fy) * step(fy, 0.97) * step(0.5, fract(ci * 0.5 + sz)));
        float pane = 0.;
        if (photoB) {
          // ---- a photographed façade in place of the drawn one (panels.js)
          int pI = int(pLi); float tw = uPanelW[pI];
          bool ent = role > 1.5 && role < 2.5;
          float nS = ent ? max(1., floor(wallLen / 19. + 0.5)) : 1., Ls = wallLen / nS, si = min(floor(vWin.x / Ls), nS - 1.);
          vec4 lay = role > 2.5 && role < 3.5 ? vec4(0., 0., 0., 1e3) : panelLay(vWin.x - si * Ls, Ls, pI, role);
          float stairB = step(96.5, lay.z) * step(lay.z, 97.5) * lay.y;
          vec2 guv = vec2(vWin.x / tw, -fl / 3.);
          // on the ground floor a stair bay shows the wall between two of its windows: the door goes there
          float pv = (stairB > 0.5 && fi < 0.5) ? mix(uPanelD[pI].y, uPanelD[pI].x, fy) : -fl / 3.;
          vec4 ph = textureGrad(uPanel, vec3(lay.x, pv, pLi), dFdx(guv), dFdy(guv));
          float m = lay.y * inWall;
          pane = clamp((1. - ph.a) * 1.645, 0., 1.) * m * (1. - stairB * step(fi, 0.5));
          vec3 grain = uWallOn > 0.5 ? wallRatio(wm, wuv) : vec3(1.);
          vec3 pc = ph.rgb * (0.95 + 0.1 * fract(rs * 3.3)) * mix(vec3(1.), grain, near * (1. - pane) * 0.7) * mix(0.8, 1.0, smoothstep(0.0, 1.2, vWin.y));
          c = mix(base, pc, m);
          float sgU = dFdx(vWin.x) * dFdx(wuv.x) + dFdy(vWin.x) * dFdy(wuv.x) < 0. ? -1. : 1.;      // which way along the street the wall is drawn
          float bwP = (uPanelP[pI].y - uPanelP[pI].x) * tw / uPanelP[pI].z;
          if (lay.w < 900. && fi < 0.5 && (stairB > 0.5 || fract((wuv.x - sgU * lay.w) / 18. + rs * 7.7) < bwP / 18.)) {
            // the entrance: a glazed double door under a concrete canopy, in the stair bay or in place of the middle window
            float dm = abs(lay.w), fx = fwidth(vWin.x) + 1e-4, fyy = fwidth(vWin.y) + 1e-4, hw = 0.82 + 0.13 * stairB;
            float bay = stairB > 0.5 ? 0. : step(dm, bwP * 0.5) * inWall;
            c = mix(c, base, bay);
            float inD = (1. - smoothstep(-fx, fx, dm - hw)) * step(0.1, vWin.y) * (1. - smoothstep(-fyy, fyy, vWin.y - 2.3));
            float dg = (1. - smoothstep(-fx, fx, dm - hw + 0.1)) * smoothstep(-fx, fx, dm - 0.04) * step(0.32, vWin.y) * step(vWin.y, 2.2) * (1. - step(1.0, vWin.y) * step(vWin.y, 1.09)) * inD;
            float can = (1. - smoothstep(-fx, fx, dm - hw - 0.5)) * step(2.36, vWin.y) * step(vWin.y, 2.54);
            c = mix(c, fract(rs * 29.3) < 0.5 ? vec3(0.2, 0.22, 0.24) : vec3(0.3, 0.2, 0.14), inD);
            c = mix(c, vec3(0.06, 0.075, 0.09), dg);
            c = mix(c, vec3(0.6, 0.6, 0.58) * (0.8 + 0.2 * step(2.42, vWin.y)), can);
            pane = pane * (1. - max(max(inD, can), bay)) + dg;
          }
          // every window has its own light
          ci = lay.z + si * 131.; r = hash13(vec3(rs * 97.1 + sz * 3.7, fi, ci)); litK = 0.65 + 0.35 * fract(r * 9.7);
          glass = pane * 0.5; frame = 0.; balc = 0.; door = 0.; sill = 0.; far = 0.;
        }
        // far: average appearance of windows
        c = mix(c, mix(base, glassCol * 0.9 + frameCol * 0.1, 0.22 * inWall), far);
        gWin = (glass + balc * 0.0) * (1. - far);
        {
          // what the panes mirror: sky above, a dark skyline of whatever stands opposite, the street below.
          // Every pane sits a touch out of true, so neighbouring windows never show quite the same picture.
          vec3 Vg = normalize(cameraPosition - vWP), Ng = safeN(vWN), Tg = normalize(vec3(Ng.z, 0., -Ng.x) + vec3(1e-5, 0., 0.));
          vec2 tilt = (vec2(hash13(vec3(sz * 7.1, fi, ci)), hash13(vec3(sz * 3.3, ci + 5., fi))) - 0.5) * 0.085 * (1. - far);
          vec3 Np = normalize(Ng + Tg * tilt.x + vec3(0., tilt.y, 0.));
          vec3 Rg = reflect(-Vg, Np);
          float fres = pow(1. - clamp(dot(Vg, Np), 0., 1.), 4.);
          float az = atan(Rg.z, Rg.x);
          float sl = 0.03 + 0.3 * fbm(vec2(az * 2.6 + sz * 9., floor(vWP.y / 3.) * 0.13)) - vWP.y * 0.004;   // skyline height of the far side
          float skyK = smoothstep(-0.015, 0.03, Rg.y - sl);
          vec3 skyC = mix(uSkyHor * 1.05, uSkyZen, smoothstep(0.0, 0.75, Rg.y));
          skyC += uSunCol * 1.6 * pow(max(dot(Rg, uSunDir), 0.), 180.);
          vec3 oppC = mix(vec3(0.2, 0.2, 0.19), vec3(0.11, 0.15, 0.08), step(0.5, fract(az * 3.7 + sz * 5.))) * (0.3 + 0.7 * uAmb) * (0.7 + 0.5 * vnoise(vec2(az * 40., Rg.y * 30.)));
          vec3 gndC = vec3(0.17, 0.17, 0.16) * (0.3 + 0.7 * uAmb);
          vec3 refl = Rg.y < -0.02 ? gndC : mix(oppC, skyC, skyK);
          float amt = glass * (1. - far) + 0.2 * inWall * far;
          gRefl = refl * (0.2 + 0.8 * fres) * amt;
        }
        if (uTexOn > 0.5 && near > 0.001) {
          float wallOnly = clamp(1. - glass - frame - balc - door - sill, 0., 1.) * (1. - far);
          gNW = perturb(Nw, Tw, vec3(0., 1., 0.), uWallOn > 0.5 ? wallN(wm, wuv) : texN(wl, wuv), near * wallOnly * (wm > 4.5 ? 1.0 : 0.6)); gNK = 1.;
        }
        float lf = uLit * ((kind > 2.5 && kind < 3.5) ? 0.35 : 1.);
        float on = step(r, lf);
        gLit = mix(glass * on * litK, 0.07 * lf * inWall, far);
        float tint = hash13(vec3(sz * 13.7, fi * 1.7, ci * 3.1));
        gLitCol = tint < 0.55 ? vec3(1.0, 0.66, 0.36) : (tint < 0.85 ? vec3(1.0, 0.82, 0.6) : vec3(0.55, 0.68, 1.0));
        if (photoB) { gWin = pane * 0.8; gLit = pane * on * litK * (0.55 + 1.3 * dot(c, vec3(0.3, 0.6, 0.1))); }
        diffuseColor.rgb = c;
        gRough = mix(0.88, 0.12, gWin);
      } else if (kind < -0.5 && kind > -1.5) {
        // roofs: aerial photo where it lines up, procedural tiles up close
        vec3 c = base;
        float up = smoothstep(0.3, 0.75, vWN.y);
        float pitched = 1. - step(0.985, vWN.y);
        vec2 sd = normalize(vWN.xz + vec2(1e-5));
        vec2 tuv = vec2(dot(vWP.xz, vec2(-sd.y, sd.x)), dot(vWP.xz, sd) / max(vWN.y, 0.3) + vWP.y * 0.0) * 0.25;
        vec4 det = texture2D(uDetail, tuv);
        // tile courses follow the eaves of each roof plane
        vec3 Nw = safeN(vWN);
        vec3 Tw = pitched > 0.5 ? normalize(vec3(Nw.z, 0., -Nw.x) + vec3(1e-5, 0., 0.)) : vec3(1., 0., 0.);
        vec3 Bw = normalize(cross(Nw, Tw));
        vec2 ruv = vec2(dot(vWP, Tw), dot(vWP, Bw));
        float rseed = fract(vWin.z * 91.3);
        float rl = pitched > 0.5 ? 2. : (rseed < 0.35 ? 4. : 3.);
        vec4 ph = orthoSample(vWP.xz);
        float trust = ph.a * (1. - smoothstep(10., 34., vWP.y)) * up;
        vec3 photo = gradePhoto(ph.rgb, 1., 0., 1.) * 1.05;
        c = mix(c, photo, trust * 0.85);
        // grey pitched roofs are often seamed sheet metal rather than tiles
        float redRoof = smoothstep(1.15, 1.5, c.r / max(c.b, 0.02));
        if (pitched > 0.5 && redRoof < 0.4 && rseed > 0.55) rl = 4.;
        if (uTexOn > 0.5) {
          c *= mix(vec3(1.), texRatio(rl, ruv), max(near, pitched * 0.3));
          gNW = perturb(Nw, Tw, Bw, texN(rl, ruv), near * (pitched > 0.5 ? 1.25 : 0.7)); gNK = 1.;
        } else c *= mix(1., mix(0.8 + 0.4 * det.g, 0.55 + 0.75 * det.a, pitched), near * 0.85);
        float nn = vnoise(vWP.xz * 0.4);
        {
          float rb = fbm(vWP.xz * (pitched > 0.5 ? 0.21 : 0.09) + vWin.z * 5.);
          c *= mix(0.86 + 0.28 * rb, 0.8 + 0.4 * rb, 1. - pitched);
          if (pitched < 0.5) c = mix(c, c * vec3(0.9, 0.95, 0.85), smoothstep(0.6, 0.75, fbm(vWP.xz * 0.27 + 3.1)) * 0.6);
          else c = mix(c, c * vec3(0.78, 0.82, 0.7), smoothstep(0.62, 0.8, rb) * 0.5 * (1. - smoothstep(0.3, 0.9, fract(vWin.z * 29.3))));
        }
        c = mix(c, vec3(0.92, 0.94, 0.97), clamp(uSnow * 1.3 - nn * 0.35, 0., 1.) * up);
        c *= 1. - 0.25 * uWet;
        diffuseColor.rgb = c;
        gRough = mix(0.85, 0.35, uWet);
      } else if (kind < -2.5) {
        // glazing built by hand (a curtain wall): the colour as given, smooth
        diffuseColor.rgb = base; gRough = 0.08;
      } else if (kind < -1.5) {
        diffuseColor.rgb = base;
      } else {
        // windowless walls, rooftop boxes, chimneys
        vec4 det = texture2D(uDetail, vec2(vWin.x, vWin.y) * 0.31);
        vec3 c = base * mix(1., 0.85 + 0.3 * det.g, near * (1. - uTexOn)) * mix(0.82, 1., smoothstep(0., 1., vWin.y));
        if (uTexOn > 0.5 && vWN.y < 0.5) {
          vec3 Nw = safeN(vWN); vec3 Tw = normalize(vec3(Nw.z, 0., -Nw.x) + vec3(1e-5, 0., 0.));
          float kl = fract(vWin.z * 53.7) < 0.3 ? 1. : 11.;
          vec2 kuv = vec2(dot(vWP.xz, Tw.xz), vWP.y);
          c *= mix(vec3(1.), texRatio(kl, kuv), near);
          gNW = perturb(Nw, Tw, vec3(0., 1., 0.), texN(kl, kuv), near * 0.8); gNK = 1.;
        }
        if (vWN.y > 0.9) c = mix(c, vec3(0.92, 0.94, 0.97), uSnow);
        diffuseColor.rgb = c;
      }
    `,
    rough: 'roughnessFactor = gRough;',
    normal: NORMAL_HOOK,
    emissive: 'totalEmissiveRadiance += gLitCol * gLit * uNight * 0.8 + gRefl;',
  });
}

// ------------------------------------------------------------------ AREAS / GROUND
// palette indexes match process.py AREA_T codes; 28 = base ground
export const AREA_COUNT = 30;
export function buildAreas(A, U, W = null, bounds = null) {
  const land = new Acc({ position: 3, normal: 3, aType: 2 });
  const water = new Acc({ position: 3, aFlow: 1 });
  const flow = flowField(W, bounds), riverPts = flow.riverPts;
  const add = (acc, rings, extra, y = 0) => {
    const flat = []; const holes = [];
    rings.forEach((r, k) => { if (k > 0) holes.push(flat.length / 2); for (let i = 0; i < r.length; i++) flat.push(r[i]); });
    const tri = earcut(flat, holes.length ? holes : null);
    const v0 = acc.n, n = flat.length / 2;
    for (let i = 0; i < n; i++) { acc.a.position.push(flat[2 * i], y, flat[2 * i + 1]); if (acc.a.normal) acc.a.normal.push(0, 1, 0); if (acc.a.aType) acc.a.aType.push(extra[0], extra[1]); else if (acc.a.aFlow) acc.a.aFlow.push(extra); }
    for (let t = 0; t < tri.length; t += 3) {
      const a = tri[t], b = tri[t + 1], c = tri[t + 2];
      const ex = flat[2 * b] - flat[2 * a], ez = flat[2 * b + 1] - flat[2 * a + 1];
      const fx = flat[2 * c] - flat[2 * a], fz = flat[2 * c + 1] - flat[2 * a + 1];
      if (ez * fx - ex * fz >= 0) acc.idx.push(v0 + a, v0 + b, v0 + c); else acc.idx.push(v0 + a, v0 + c, v0 + b);
    }
    acc.n += n;
  };
  const waterRings = [];
  for (let i = 0; i < A.t.length; i++) {
    const t = A.t[i]; const rings = A.rings[i].map(dec);
    if (t === 23 || t === 26) { add(water, rings, t === 23 && isRiver(rings[0], riverPts) ? 1 : 0); waterRings.push(rings); }
    else add(land, rings, [t, (i * 0.618034) % 1]);
  }
  // swimming pools and the fountain basin: clear water (flow -1), a little above the ground
  for (const p of POOLS) add(water, [p.ring], -1, p.y);
  const landMat = areaMaterial(U);
  const landMesh = new THREE.Mesh(tessellate(land.geometry(), 30), landMat);
  landMesh.renderOrder = ORDER.areas; landMesh.receiveShadow = true;
  const waterMesh = new THREE.Mesh(water.geometry(), waterMaterial(U, flow, false));
  waterMesh.renderOrder = ORDER.water; waterMesh.receiveShadow = false;
  // base ground: rings of cells round the camera that follow the relief (terrain.js)
  const ground = buildGround(landMat);
  return { landMesh, waterMesh, ground, waterRings };
}

function flatGroundMat(mat) {
  mat.depthWrite = false; mat.defines = Object.assign(mat.defines || {}, { GROUND_LAYER: 1 });
  return mat;
}

export function areaMaterial(U) {
  const m = flatGroundMat(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, metalness: 0 }));
  m.name = 'area';
  return patch(m, { uSnow: U.uSnow, uWet: U.uWet, uPal: U.uPal, uLeaf: U.uLeaf, uSeason: U.uSeason, uDetail: U.uDetail, uGreen: U.uGreen, uAutumn: U.uAutumn,
    ...surfU(U) }, {
    vertHead: 'attribute vec2 aType; varying vec2 vType; varying vec3 vWP;',
    beginVertex: 'vType = aType; vWP = (modelMatrix * vec4(position, 1.)).xyz;',
    fragHead: ORTHO_FUNCS + `varying vec2 vType; varying vec3 vWP; float gPaved = 0.;`,
    color: /* glsl */`
      int ti = int(vType.x + 0.5);
      vec3 c = vec3(0.4, 0.5, 0.3);
      for (int k = 0; k < ${AREA_COUNT}; k++) { if (k == ti) c = uPal[k]; }
      float n1 = fbm(vWP.xz * 0.045); float n2 = vnoise(vWP.xz * 0.6); float n3 = fbm(vWP.xz * 0.004);
      float ang = vType.y * 3.14159;
      vec2 dir = vec2(cos(ang), sin(ang));
      float paved = 0.; float vegPatch = 0.;
      if (ti == 1) { // farmland: rows and patchy
        float rows = 0.5 + 0.5 * sin(dot(vWP.xz, dir) * 2.2);
        c *= 0.86 + 0.12 * rows + 0.18 * (n1 - 0.5);
      } else if (ti == 4) { c *= 0.75 + 0.5 * n1; }
      else if (ti == 5 || ti == 6 || ti == 11 || ti == 24) {
        c *= 0.85 + 0.25 * n1 + 0.08 * n2; paved = 0.6;
        // verges, lawns and weedy corners break up commercial / industrial ground
        vegPatch = smoothstep(0.5, 0.64, fbm(vWP.xz * 0.03 + 4.1)) * (ti == 24 ? 0.5 : 1.);
        c = mix(c, uPal[28] * (0.82 + 0.3 * n2), vegPatch * 0.9); paved *= 1. - vegPatch;
      }
      else if (ti == 7) { c *= 0.8 + 0.35 * n2; paved = 0.4; }
      else if (ti == 8) { // cemetery: grave grid
        vec2 g = fract(vec2(dot(vWP.xz, dir), dot(vWP.xz, vec2(-dir.y, dir.x))) / vec2(1.6, 3.0));
        float grave = step(0.2, g.x) * step(g.x, 0.8) * step(0.1, g.y) * step(g.y, 0.75);
        c = mix(c * (0.85 + 0.3 * n1), vec3(0.55, 0.55, 0.56), grave * 0.75);
      } else if (ti == 9) { // allotments patchwork
        vec2 cell = floor(vec2(dot(vWP.xz, dir), dot(vWP.xz, vec2(-dir.y, dir.x))) / vec2(12., 25.));
        float h = hash12(cell);
        c = mix(c, h < 0.33 ? vec3(0.34, 0.27, 0.19) : (h < 0.66 ? c * 1.15 : vec3(0.32, 0.42, 0.2)), 0.6) * (0.9 + 0.2 * n2);
      } else if (ti == 21) { // parking stalls
        float s = fract(dot(vWP.xz, dir) / 2.6);
        float line = 1. - smoothstep(0.0, 0.05 + fwidth(s), abs(s - 0.5) - 0.47);
        c = mix(c * (0.9 + 0.2 * n2), vec3(0.75), line * 0.6 * (1. - smoothstep(0.1, 0.3, fwidth(s))));
        paved = 1.;
      } else if (ti == 22) { c *= 0.9 + 0.15 * n2; paved = 1.; }
      else if (ti == 19 || ti == 25) { float s = 0.5 + 0.5 * sin(dot(vWP.xz, dir) * 0.6); c *= 0.92 + 0.1 * s; }
      else if (ti == 0) { // residential: gardens / lawns / paving mix
        float g = fbm(vWP.xz * 0.09);
        c = mix(c, c * vec3(0.95, 0.92, 0.88) * 1.1, smoothstep(0.55, 0.7, g));
        c *= 0.88 + 0.22 * n2;
      } else { c *= 0.85 + 0.3 * n1 + 0.06 * n2; }
      if (ti == 28) { c *= 0.85 + 0.25 * n3 + 0.12 * n1; }
      float vegL = vegPatch > 0.5 ? 1. : (ti == 0 || ti == 2 || ti == 3 || ti == 4 || ti == 8 || ti == 9 || ti == 10 || ti == 14 || ti == 15 || ti == 17 || ti == 18 || ti == 19 || ti == 27 || ti == 28) ? 1. : 0.;
      {
        // macro variation for mid/far distances: hue drift, dry and lush patches, worn paths
        float h1 = fbm(vWP.xz * 0.011 + 7.3), h2 = fbm(vWP.xz * 0.031 + 1.7);
        vec3 hue = mix(vec3(1.08, 1.03, 0.82), vec3(0.88, 1.02, 1.0), h1);
        c *= mix(vec3(1.), hue, vegL * 0.9);
        c = mix(c, vec3(dot(c, vec3(0.3, 0.59, 0.11))), 0.12 * vegL) * (1. - 0.05 * vegL);
        c = mix(c, c * vec3(1.18, 1.08, 0.78), vegL * smoothstep(0.62, 0.78, h2) * 0.55 * uLeaf);
        c *= mix(1., 0.82 + 0.36 * h2, 0.5);
        if (uTexOn > 0.5) {
          vec2 mu = vec2(vWP.x, -vWP.z);
          vec3 macro = mix(texRatio(ti == 4 ? 9. : 10., mu * 0.041), texRatio(8., mu * 0.053) * 0.6 + texRatio(9., mu * 0.0137) * 0.4, vegL);
          c *= mix(vec3(1.), clamp(macro, vec3(0.65), vec3(1.4)), 0.55);
        }
      }
      // aerial photo replaces the flat land-use colours wherever it is available
      vec4 ph = orthoSample(vWP.xz);
      float camD = length(vWP - cameraPosition);
      float vegF = (ti == 0 || ti == 2 || ti == 3 || ti == 8 || ti == 9 || ti == 10 || ti == 14 || ti == 15 || ti == 17 || ti == 18 || ti == 19 || ti == 27 || ti == 28) ? 1. : 0.; vegF = max(vegF, vegPatch);
      if (ph.a > 0.01) {
        vegF = mix(vegF, photoVeg(ph.rgb), ph.a);
        // the photo's lawns and crowns carry their own shading, which makes them darker than the turf really is
        vec3 p = gradePhoto(ph.rgb, uGreen, uAutumn, uLeaf) * mix(0.98, 1.1, smoothstep(40., 450., length(vWP - cameraPosition))) * (1. + 0.28 * photoVeg(ph.rgb));
        c = mix(c, p, ph.a);
        paved = mix(paved, (1. - vegF) * 0.7, ph.a);
      }
      float nearT = 1. - smoothstep(20., 170., camD); float snowAmtPre = smoothstep(0.3, 0.8, uSnow);
      if (uTexOn > 0.5 && nearT > 0.001) {
        // real surface textures up close: grass vs. a hard surface chosen from the land use
        float hard = 5.;
        if (ti == 22) hard = 6.; else if (ti == 5 || ti == 6 || ti == 7 || ti == 11 || ti == 13) hard = 11.;
        else if (ti == 1 || ti == 12 || ti == 16 || ti == 25) hard = 10.;
        float soft = ti == 4 ? 9. : 8.;
        vec2 tuv = vec2(vWP.x, -vWP.z);
        vec3 rS = texRatio(soft, tuv), rH = texRatio(hard, tuv);
        vec3 nS = texN(soft, tuv), nH = texN(hard, tuv);
        float vf = smoothstep(0.25, 0.75, vegF);
        {
          // seen from the street, the photo's tree tops and their shadows should not read as black ground:
          // close to the camera, vegetation takes the colour of real turf, keeping some of the photo's tone
          float lumP = dot(c, vec3(0.3, 0.59, 0.11));
          vec3 lawn = gradePhoto(texD(soft, tuv), uGreen, uAutumn, uLeaf) * (0.75 + 1.6 * clamp(lumP, 0.03, 0.2));
          float nearG = 1. - smoothstep(12., 90., camD);
          c = mix(c, lawn, nearG * vf * mix(0.35 + 0.5 * (1. - smoothstep(0.03, 0.09, lumP)), 0.6 + 0.3 * (1. - smoothstep(0.03, 0.09, lumP)), 1. - smoothstep(30., 80., cameraPosition.y)) * (1. - snowAmtPre));
        }
        float genW = 0.;
        {
          // hard ground close to the camera is laid fresh from the photographed materials: the aerial photo, averaged over a
          // narrow range of brightness so that its shadows and parked cars fade, only picks the material and its tone
          vec3 lf = max(c, vec3(0.)); float lumL = dot(lf, vec3(0.3, 0.59, 0.11)), tone = clamp(lumL * 0.5 + 0.15, 0.2, 0.4);
          float light = smoothstep(0.2, 0.3, lumL), warm = smoothstep(0.05, 0.12, lf.r - lf.b) * (1. - smoothstep(0.3, 0.45, lumL));
          float hLight = hard == 5. ? 6. : hard;
          vec3 gA = texD(5., tuv), gL = texD(hLight, tuv), gW = texD(10., tuv);
          vec3 gen = mix(gA / max(0.05, dot(texAvg(5.), vec3(0.3, 0.59, 0.11))), gL / max(0.05, dot(texAvg(hLight), vec3(0.3, 0.59, 0.11))), light);
          gen = mix(gen, gW / max(0.05, dot(texAvg(10.), vec3(0.3, 0.59, 0.11))), warm * 0.8) * tone;
          gen = max(mix(gen, gen * clamp(lf / max(lumL, 0.03), 0.8, 1.25), 0.35), vec3(0.));
          genW = (1. - smoothstep(16., 90., camD)) * (1. - vf) * (1. - snowAmtPre) * 0.92 * (1. - smoothstep(30., 80., cameraPosition.y));
          // car parks: the cars of the photo would show under the cars of the model (and where the model has none), so the
          // asphalt is laid fresh there as far as the model's parked cars are drawn
          if (ti == 21) genW = max(genW, (1. - smoothstep(520., 900., camD)) * (1. - vf) * (1. - snowAmtPre) * 0.9);
          c = mix(c, gen, genW);
        }
        c *= mix(vec3(1.), mix(rH, rS, vf), nearT * 0.95 * (1. - 0.6 * vf * (1. - smoothstep(12., 90., camD))) * (1. - genW * (1. - vf)));
        gNW = perturb(vec3(0., 1., 0.), vec3(1., 0., 0.), vec3(0., 0., -1.), normalize(mix(nH, nS, vf)), nearT); gNK = 1.;
      } else if (uTexOn < 0.5) {
        vec4 det = texture2D(uDetail, vWP.xz * 0.25);
        c *= mix(1., mix(0.8 + 0.4 * det.g, 0.72 + 0.56 * det.r, vegF), nearT * 0.75);
      }
      gPaved = paved;
      float snowAmt = clamp(uSnow * (1.25 - 0.55 * paved) - (n1 - 0.5) * 0.5 * (1. - uSnow), 0., 1.) * smoothstep(0., 0.1, uSnow);
      if (ti == 4) snowAmt *= 0.8;
      c = mix(c, vec3(0.90, 0.92, 0.96) * (0.95 + 0.05 * n2), snowAmt);
      c *= 1. - 0.25 * uWet * (0.4 + paved);
      diffuseColor.rgb = c;
    `,
    rough: 'roughnessFactor = mix(0.95, 0.4, uWet * gPaved);',
    normal: NORMAL_HOOK,
  });
}

// The current of rivers and streams as a texture over the map: direction (RG), speed (B), closeness to the
// centre line (A). OpenStreetMap draws waterways in the direction of flow, so the lines give the direction.
let flowCache = null;
export function flowField(W, bounds) {
  if (flowCache) return flowCache;
  const C = 12, b = bounds || [-7000, -5000, 5200, 9000], x0 = b[0] - 240, z0 = b[1] - 240, w = Math.ceil((b[2] - b[0] + 480) / C), h = Math.ceil((b[3] - b[1] + 480) / C);
  const sx = new Float32Array(w * h), sz = new Float32Array(w * h), sw = new Float32Array(w * h), ss = new Float32Array(w * h), mx = new Float32Array(w * h), riverPts = [];
  const n = W ? W.w.length : 0;
  for (let i = 0; i < n; i++) {
    const p = dec(W.pts[i]), wl = W.w[i] / 10, river = wl >= 8, r = river ? 48 : Math.max(6, wl * 2.2), k = river ? 4 : 1, sp = river ? 1 : 0.55; let acc = 0;
    for (let q = 0; q + 3 < p.length; q += 2) {
      const ax = p[q], az = p[q + 1], dx = p[q + 2] - ax, dz = p[q + 3] - az, L = Math.hypot(dx, dz); if (L < 0.01) continue; const tx = dx / L, tz = dz / L;
      for (let d = 0; d < L; d += 6) {
        const px = ax + tx * d, pz = az + tz * d;
        if (river && (acc += 6) >= 18) { acc = 0; riverPts.push(px, pz); }
        const i0 = Math.max(0, Math.floor((px - r - x0) / C)), i1 = Math.min(w - 1, Math.floor((px + r - x0) / C)), j0 = Math.max(0, Math.floor((pz - r - z0) / C)), j1 = Math.min(h - 1, Math.floor((pz + r - z0) / C));
        for (let j = j0; j <= j1; j++) for (let ii = i0; ii <= i1; ii++) {
          const dd = Math.hypot(x0 + (ii + 0.5) * C - px, z0 + (j + 0.5) * C - pz); if (dd >= r) continue;
          const g = (1 - dd / r) ** 2, o = j * w + ii; sx[o] += tx * g * k; sz[o] += tz * g * k; sw[o] += g * k; ss[o] += sp * g * k; if (g > mx[o]) mx[o] = g;
        }
      }
    }
  }
  const data = new Uint8Array(w * h * 4);
  for (let o = 0; o < w * h; o++) {
    const l = Math.hypot(sx[o], sz[o]); data[4 * o] = 128; data[4 * o + 1] = 128;
    if (sw[o] > 0 && l > 1e-4) { data[4 * o] = Math.round(127.5 + 127 * sx[o] / l); data[4 * o + 1] = Math.round(127.5 + 127 * sz[o] / l); data[4 * o + 2] = Math.round(255 * Math.min(1, mx[o] * 3) * ss[o] / sw[o]); data[4 * o + 3] = Math.round(255 * mx[o]); }
  }
  const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.magFilter = tex.minFilter = THREE.LinearFilter; tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping; tex.needsUpdate = true;
  return (flowCache = { tex, box: new THREE.Vector4(x0, z0, 1 / (w * C), 1 / (h * C)), riverPts });
}
// a water polygon is a stretch of river when a river centre line runs through it
function isRiver(ring, pts) {
  let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9; for (let i = 0; i < ring.length; i += 2) { x0 = Math.min(x0, ring[i]); x1 = Math.max(x1, ring[i]); z0 = Math.min(z0, ring[i + 1]); z1 = Math.max(z1, ring[i + 1]); }
  let hits = 0;
  for (let k = 0; k < pts.length; k += 2) {
    const x = pts[k], z = pts[k + 1]; if (x < x0 || x > x1 || z < z0 || z > z1) continue;
    let inside = false; for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) { const zi = ring[i + 1], zj = ring[j + 1]; if ((zi > z) !== (zj > z) && x < (ring[j] - ring[i]) * (z - zi) / (zj - zi) + ring[i]) inside = !inside; }
    if (inside && ++hits >= 3) return true;
  }
  return false;
}
export function waterMaterial(U, flow, all = false) {
  const m = new THREE.ShaderMaterial({
    name: 'water', depthWrite: false, fog: true, defines: all ? { FLOW_ALL: 1, GROUND_LAYER: 1 } : { GROUND_LAYER: 1 },
    uniforms: Object.assign(THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {}]), terrainU),
    vertexShader: /* glsl */`
      #include <common>
      #include <fog_pars_vertex>
      #include <logdepthbuf_pars_vertex>
      #ifndef FLOW_ALL
      attribute float aFlow;
      #endif
      varying vec3 vWP; varying float vFlow;
      void main(){ vec4 wp = modelMatrix * vec4(position, 1.); vWP = wp.xyz; wp.y += terrainH(wp.xz) - terrainLift(); vec4 mvPosition = viewMatrix * wp; gl_Position = projectionMatrix * mvPosition;
      #ifdef FLOW_ALL
        vFlow = 1.;
      #else
        vFlow = aFlow;
      #endif
      #include <logdepthbuf_vertex>
      #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */`
      #include <common>
      #include <fog_pars_fragment>
      #include <logdepthbuf_pars_fragment>
      uniform float uTime, uIce, uRain, uWind, uSunVis, uAmb; uniform vec3 uSunDir, uSunCol, uSkyZen, uSkyHor;
      uniform sampler2D uFlowTex; uniform vec4 uFlowBox;
      varying vec3 vWP; varying float vFlow;
      ${GLSL_NOISE}
      // slope of a field of small waves
      vec2 ripple(vec2 q) {
        const vec2 e = vec2(0.11, 0.);
        float a = vnoise(q + e.xy) - vnoise(q - e.xy), b = vnoise(q + e.yx) - vnoise(q - e.yx);
        vec2 q2 = q * 2.9 + 11.3;
        a += 0.45 * (vnoise(q2 + e.xy) - vnoise(q2 - e.xy)); b += 0.45 * (vnoise(q2 + e.yx) - vnoise(q2 - e.yx));
        return vec2(a, b) / (2. * e.x);
      }
      void main(){
        #include <logdepthbuf_fragment>
        vec2 p = vWP.xz; float t = uTime;
        vec4 ft = texture2D(uFlowTex, (p - uFlowBox.xy) * uFlowBox.zw);
        vec2 fd = ft.rg * 2. - 1.; float fdl = length(fd); fd = fdl > 0.08 ? fd / fdl : vec2(0.);
        float pool = step(vFlow, -0.5), vf = max(vFlow, 0.);       // pool: the clear water of a swimming pool or a fountain
        float fl = ft.b * vf * step(0.08, fdl);                    // 0 still water .. 1 river current
        float mid = mix(0.6, ft.a, vf * step(0.08, fdl));          // 0 at the banks .. 1 mid-stream
        vec2 flow = fd * fl * 1.15;                                // metres per second at the surface
        float dist = length(cameraPosition - vWP), lod = 1. - smoothstep(220., 900., dist);
        // ripples carried by the current: two copies of the pattern, restarted half a cycle apart and cross-faded
        const float CYC = 5.0; float ph0 = fract(t / CYC), ph1 = fract(t / CYC + 0.5), w0 = 1. - abs(1. - 2. * ph0);
        vec2 drift = vec2(0.36, 0.2) * (0.25 + uWind) * t * 0.3;
        vec2 q0 = (p - flow * (ph0 - 0.5) * CYC) * 0.85 + drift, q1 = (p - flow * (ph1 - 0.5) * CYC) * 0.85 + drift + 37.1;
        vec2 g = mix(ripple(q1), ripple(q0), w0) * mix(0.3, 1., lod);
        // long gentle swell on ponds and lakes
        g += vec2(cos(p.x * 0.21 + t * 1.1) * 0.5 + cos(dot(p, vec2(0.35, 0.18)) + t * 1.7) * 0.3, cos(p.y * 0.27 - t * 0.9) * 0.45) * (1. - fl) * 0.6;
        // streamlines: bands stretched along the current that travel downstream
        vec2 pr = vec2(-fd.y, fd.x); float al = dot(p, fd) - t * 1.15 * fl, ac = dot(p, pr);
        float st = vnoise(vec2(al * 0.09, ac * 0.75)) * 0.65 + vnoise(vec2(al * 0.3, ac * 2.1 + 5.)) * 0.35;
        g += pr * (st - 0.5) * 2.2 * fl * lod;
        g += (vec2(vnoise(p * 4. + t * 3.), vnoise(p * 4. - t * 2.7)) - 0.5) * 2.0 * uRain;
        float amp = 0.07 + 0.22 * uWind + 0.07 * fl;
        vec3 n = normalize(vec3(-g.x * amp, 1., -g.y * amp));
        vec3 V = normalize(cameraPosition - vWP);
        float fres = 0.02 + 0.98 * pow(1. - max(dot(n, V), 0.), 5.);
        vec3 R = reflect(-V, n); R.y = abs(R.y);
        vec3 sky = mix(uSkyHor, uSkyZen, pow(max(R.y, 0.), 0.5));
        // the banks and their trees mirrored along the edges of a river
        sky = mix(sky, vec3(0.05, 0.085, 0.04) * uAmb * 1.5, (1. - mid) * 0.6 * (1. - smoothstep(0.0, 0.45, R.y)) * vf);
        // murky green water: shallow and silty by the banks, dark mid-stream
        float sunUp = uSunVis * max(uSunDir.y, 0.);
        vec3 body = mix(vec3(0.15, 0.165, 0.105), vec3(0.03, 0.055, 0.045), smoothstep(0.02, 0.7, mid)) * uAmb * (0.7 + 0.6 * sunUp);
        body *= 1. + 0.3 * (st - 0.5) * fl;
        body = mix(body, vec3(0.035, 0.22, 0.29) * uAmb * (0.8 + 0.6 * sunUp) * (0.9 + 0.2 * vnoise(p * 1.7 + t * 0.4)), pool);
        vec3 col = mix(body, sky, fres);
        float sd = max(dot(R, uSunDir), 0.);
        col += uSunCol * (pow(sd, 220.) * 3.0 + pow(sd, 28.) * 0.12) * uSunVis;
        // foam flecks drifting along the banks of running water
        float fo = smoothstep(0.7, 0.86, vnoise(vec2(al * 1.1, ac * 4.2)) * 0.55 + vnoise(vec2(al * 3.1, ac * 9.)) * 0.45);
        col = mix(col, vec3(0.7, 0.73, 0.7) * uAmb * 1.2, fo * fl * (1. - smoothstep(0.1, 0.45, mid)) * 0.3 * lod * (1. - smoothstep(40., 160., dist)));
        float ice = uIce * (0.85 + 0.15 * vnoise(p * 0.3)) * (1. - 0.75 * fl * smoothstep(0.3, 0.8, mid));
        col = mix(col, vec3(0.62, 0.68, 0.74) * uAmb * (0.9 + 0.2 * vnoise(p*2.)), ice);
        gl_FragColor = vec4(col, 1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  });
  for (const k of ['uTime', 'uIce', 'uRain', 'uWind', 'uSunVis', 'uAmb', 'uSunDir', 'uSunCol', 'uSkyZen', 'uSkyHor']) m.uniforms[k] = U[k];
  m.uniforms.uFlowTex = { value: flow.tex }; m.uniforms.uFlowBox = { value: flow.box };
  return m;
}

// ------------------------------------------------------------------ ROADS
// type codes from process.py ROAD_CODE
const RANK = [7, 7, 6, 5, 4, 3, 3, 3, 2, 0, 1, 0, 0, 0, 0, 3, 4];
function ribbon(acc, pts, ys, w, type, flags, yOff = 0) {
  const n = pts.length / 2; if (n < 2) return;
  const A = acc.a; const hw = w / 2; let u = 0;
  const v0 = acc.n;
  for (let i = 0; i < n; i++) {
    const x = pts[2 * i], z = pts[2 * i + 1];
    let nx, nz, sc = 1;
    const pdx = i > 0 ? x - pts[2 * i - 2] : 0, pdz = i > 0 ? z - pts[2 * i - 1] : 0;
    const ndx = i < n - 1 ? pts[2 * i + 2] - x : 0, ndz = i < n - 1 ? pts[2 * i + 3] - z : 0;
    const pl = Math.hypot(pdx, pdz) || 1, nl = Math.hypot(ndx, ndz) || 1;
    if (i > 0) u += Math.hypot(pdx, pdz);
    if (i === 0) { nx = -ndz / nl; nz = ndx / nl; }
    else if (i === n - 1) { nx = -pdz / pl; nz = pdx / pl; }
    else {
      const ax = -pdz / pl, az = pdx / pl, bx = -ndz / nl, bz = ndx / nl;
      let mx = ax + bx, mz = az + bz; const ml = Math.hypot(mx, mz);
      if (ml < 1e-3) { nx = bx; nz = bz; } else { mx /= ml; mz /= ml; const d = mx * bx + mz * bz; sc = Math.min(2.5, 1 / Math.max(d, 0.4)); nx = mx; nz = mz; }
    }
    const y = (ys ? ys[i] : 0) + yOff;
    A.position.push(x + nx * hw * sc, y, z + nz * hw * sc, x - nx * hw * sc, y, z - nz * hw * sc);
    A.aRoad.push(u, -1, type, flags, u, 1, type, flags);
    A.aW.push(w, w);
    if (A.normal) A.normal.push(0, 1, 0, 0, 1, 0);
    if (i > 0) { const a = v0 + 2 * (i - 1); acc.idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
  }
  acc.n += 2 * n;
}
function disc(acc, x, z, y, r, type, flags) {
  const A = acc.a; const v0 = acc.n; const seg = 10;
  A.position.push(x, y, z); A.aRoad.push(0, 0, type, flags | 64); A.aW.push(r * 2); if (A.normal) A.normal.push(0, 1, 0);
  for (let k = 0; k < seg; k++) {
    const a = k / seg * Math.PI * 2;
    A.position.push(x + Math.cos(a) * r, y, z + Math.sin(a) * r); A.aRoad.push(0, 0.95, type, flags | 64); A.aW.push(r * 2); if (A.normal) A.normal.push(0, 1, 0);
    acc.idx.push(v0, v0 + 1 + ((k + 1) % seg), v0 + 1 + k);
  }
  acc.n += seg + 1;
}

export function buildRoads(R, U) {
  const items = [];
  for (let i = 0; i < R.type.length; i++) items.push(i);
  items.sort((a, b) => RANK[R.type[a]] - RANK[R.type[b]]);
  const flat = new Acc({ position: 3, normal: 3, aRoad: 4, aW: 1 });
  const bridge = new Acc({ position: 3, normal: 3, aRoad: 4, aW: 1 });
  const struct = new Acc({ position: 3, normal: 3 });
  let curRank = -1; let pendingDiscs = [];
  const flushDiscs = () => { for (const d of pendingDiscs) disc(flat, ...d); pendingDiscs = []; };
  const lines = [];
  for (const i of items) {
    const t = R.type[i], rk = RANK[t];
    if (rk !== curRank) { flushDiscs(); curRank = rk; }
    const pts = dec(R.pts[i]); const w = R.w[i] / 10; const fl = R.flags[i];
    const ys = R.y[i] ? R.y[i].map(v => v / 10) : null;
    const n = pts.length / 2;
    if (fl & 2) {
      const ya = Array.from(bridgeProfile(pts, ys)); deckAdd(pts, ya);
      ribbon(bridge, pts, ya, w, t, fl, 0.05);
      bridgeStructure(struct, pts, ya, w);
    } else {
      ribbon(flat, pts, null, w, t, fl);
      if (t <= 8 || t === 15 || t === 16 || t === 10) {
        pendingDiscs.push([pts[0], pts[1], 0, w / 2, t, fl]);
        pendingDiscs.push([pts[2 * n - 2], pts[2 * n - 1], 0, w / 2, t, fl]);
      }
    }
    lines.push({ pts, ys, w, t, fl, name: R.name[i] });
  }
  flushDiscs();
  // kerbs along carriageways, broken where other streets join
  const ends = new Map(); const EC = 30;
  for (const l of lines) {
    if (l.fl & 2 || !(l.t <= 8 || l.t === 15 || l.t === 16)) continue;
    const n = l.pts.length / 2;
    for (const k of [0, n - 1]) {
      const x = l.pts[2 * k], z = l.pts[2 * k + 1], key = Math.floor(x / EC) + ',' + Math.floor(z / EC);
      let a = ends.get(key); if (!a) ends.set(key, a = []); a.push([x, z, l.w]);
    }
  }
  const nearEnd = (x, z, self) => {
    const cx = Math.floor(x / EC), cz = Math.floor(z / EC);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      const a = ends.get((cx + i) + ',' + (cz + j)); if (!a) continue;
      for (const [ex, ez, ew] of a) { const d = Math.hypot(ex - x, ez - z); if (d < ew / 2 + 2.5 && !(self && d < 0.01)) return true; }
    }
    return false;
  };
  const kerb = new Acc({ position: 3, normal: 3 });
  const KH = 0.13, KW = 0.16;
  for (const l of lines) {
    if (l.fl & (2 | 4 | 8) || !(l.t <= 7 || l.t === 15 || l.t === 16) || l.w < 4.5) continue;
    const p = l.pts, n = p.length / 2;
    for (const side of [1, -1]) {
      for (let i = 0; i < n - 1; i++) {
        const x0 = p[2 * i], z0 = p[2 * i + 1], x1 = p[2 * i + 2], z1 = p[2 * i + 3];
        const dx = x1 - x0, dz = z1 - z0, L = Math.hypot(dx, dz); if (L < 0.3) continue;
        const nx = -dz / L * side, nz = dx / L * side;
        const steps = Math.max(1, Math.ceil(L / 4));
        for (let k = 0; k < steps; k++) {
          const t0 = k / steps, t1 = (k + 1) / steps;
          const ax = x0 + dx * t0, az = z0 + dz * t0, bx = x0 + dx * t1, bz = z0 + dz * t1;
          const mx = (ax + bx) / 2 + nx * l.w / 2, mz = (az + bz) / 2 + nz * l.w / 2;
          if (nearEnd(mx, mz, false)) continue;
          const o1 = l.w / 2, o2 = l.w / 2 + KW;
          const P = (x, z, o, y) => [x + nx * o, y, z + nz * o];
          const A = kerb.a, v0 = kerb.n;
          // inner face (towards road), top, outer face
          const quads = [
            [P(ax, az, o1, 0), P(bx, bz, o1, 0), P(bx, bz, o1, KH), P(ax, az, o1, KH), [-nx, 0, -nz]],
            [P(ax, az, o1, KH), P(bx, bz, o1, KH), P(bx, bz, o2, KH), P(ax, az, o2, KH), [0, 1, 0]],
            [P(ax, az, o2, KH), P(bx, bz, o2, KH), P(bx, bz, o2, 0), P(ax, az, o2, 0), [nx, 0, nz]],
          ];
          let v = v0;
          for (const [a, b, c, d, nn] of quads) {
            A.position.push(...a, ...b, ...c, ...d); for (let q = 0; q < 4; q++) A.normal.push(...nn);
            // winding: make the face point along nn
            const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], e2 = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
            const cr = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
            if (cr[0] * nn[0] + cr[1] * nn[1] + cr[2] * nn[2] >= 0) kerb.idx.push(v, v + 1, v + 2, v, v + 2, v + 3);
            else kerb.idx.push(v, v + 2, v + 1, v, v + 3, v + 2);
            v += 4;
          }
          kerb.n = v;
        }
      }
    }
  }
  const kerbMesh = new THREE.Mesh(kerb.geometry(), new THREE.MeshStandardMaterial({ color: 0xb9b6ae, roughness: 0.85 }));
  kerbMesh.receiveShadow = true; kerbMesh.renderOrder = ORDER.world;
  const mat = roadMaterial(U, true);
  const flatMesh = new THREE.Mesh(flat.geometry(), mat);
  flatMesh.renderOrder = ORDER.roads; flatMesh.receiveShadow = true;
  const bmat = noTerrain(roadMaterial(U, false));
  const bridgeMesh = bakedDepth(new THREE.Mesh(bridge.geometry(), bmat));
  bridgeMesh.renderOrder = ORDER.world; bridgeMesh.receiveShadow = true; bridgeMesh.castShadow = true;
  const sMesh = bakedDepth(new THREE.Mesh(struct.geometry(), noTerrain(new THREE.MeshStandardMaterial({ color: 0x9c9890, roughness: 0.9 }))));
  sMesh.castShadow = true; sMesh.receiveShadow = true; sMesh.renderOrder = ORDER.world;
  return { flatMesh, bridgeMesh, structMesh: sMesh, kerbMesh, lines };
}

function bridgeStructure(acc, pts, ys, w) {
  const n = pts.length / 2; const A = acc.a; const hw = w / 2 + 0.25;
  const quad = (p0, p1, p2, p3, nx, ny, nz) => {
    const v0 = acc.n; A.position.push(...p0, ...p1, ...p2, ...p3);
    for (let k = 0; k < 4; k++) A.normal.push(nx, ny, nz);
    acc.idx.push(v0, v0 + 1, v0 + 2, v0, v0 + 2, v0 + 3, v0, v0 + 2, v0 + 1, v0, v0 + 3, v0 + 2); acc.n += 4;
  };
  let acc_len = 0;
  for (let i = 0; i < n - 1; i++) {
    const x0 = pts[2 * i], z0 = pts[2 * i + 1], x1 = pts[2 * i + 2], z1 = pts[2 * i + 3];
    const y0 = ys[i] + 0.05, y1 = ys[i + 1] + 0.05;
    const dx = x1 - x0, dz = z1 - z0, l = Math.hypot(dx, dz) || 1; const nx = -dz / l, nz = dx / l;
    for (const s of [-1, 1]) {
      const ax = x0 + nx * hw * s, az = z0 + nz * hw * s, bx = x1 + nx * hw * s, bz = z1 + nz * hw * s;
      quad([ax, y0 - 0.9, az], [bx, y1 - 0.9, bz], [bx, y1 + 1.0, bz], [ax, y0 + 1.0, az], nx * s, 0, nz * s);
    }
    const l0x = x0 + nx * hw, l0z = z0 + nz * hw, r0x = x0 - nx * hw, r0z = z0 - nz * hw;
    const l1x = x1 + nx * hw, l1z = z1 + nz * hw, r1x = x1 - nx * hw, r1z = z1 - nz * hw;
    quad([l0x, y0 - 0.9, l0z], [r0x, y0 - 0.9, r0z], [r1x, y1 - 0.9, r1z], [l1x, y1 - 0.9, l1z], 0, -1, 0);
    acc_len += l;
    const gm = TH((x0 + x1) / 2, (z0 + z1) / 2);
    if (acc_len > 16 && (y0 + y1) / 2 - gm > 2.8) {
      acc_len = 0;
      const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, yy = (y0 + y1) / 2 - 0.9;
      const px = nx * w * 0.3, pz = nz * w * 0.3, qx = dx / l * 0.6, qz = dz / l * 0.6;
      const c = [[cx + px + qx, cz + pz + qz], [cx - px + qx, cz - pz + qz], [cx - px - qx, cz - pz - qz], [cx + px - qx, cz + pz - qz]];
      for (let k = 0; k < 4; k++) {
        const a = c[k], b = c[(k + 1) % 4];
        const ex = b[0] - a[0], ez = b[1] - a[1], el = Math.hypot(ex, ez) || 1;
        quad([a[0], gm - 1, a[1]], [b[0], gm - 1, b[1]], [b[0], yy, b[1]], [a[0], yy, a[1]], ez / el, 0, -ex / el);
      }
    }
  }
}

export function roadMaterial(U, flat) {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, metalness: 0 });
  if (flat) flatGroundMat(m); else { m.polygonOffset = true; m.polygonOffsetFactor = -1; m.polygonOffsetUnits = -2; }
  m.name = flat ? 'roadFlat' : 'roadBridge';
  return patch(m, { uSnow: U.uSnow, uWet: U.uWet, uDetail: U.uDetail, uGreen: U.uGreen, uAutumn: U.uAutumn, uLeaf: U.uLeaf,
    ...surfU(U) }, {
    vertHead: 'attribute vec4 aRoad; attribute float aW; varying vec4 vRoad; varying float vW; varying vec3 vWP;',
    beginVertex: 'vRoad = aRoad; vW = aW; vWP = position;',
    fragHead: ORTHO_FUNCS + 'varying vec4 vRoad; varying float vW; varying vec3 vWP; float gPlow = 1.;',
    color: /* glsl */`
      float type = floor(vRoad.z + 0.5); float flags = floor(vRoad.w + 0.5);
      bool nomark = mod(floor(flags / 64.), 2.) > 0.5;
      bool unpaved = mod(floor(flags / 8.), 2.) > 0.5;
      bool paving = mod(floor(flags / 16.), 2.) > 0.5;
      bool oneway = mod(flags, 2.) > 0.5;
      float n = fbm(vWP.xz * 0.5); float n2 = vnoise(vWP.xz * 3.1);
      float across = vRoad.y * vW * 0.5; float half_ = vW * 0.5;
      float fa = fwidth(across) + 1e-4; float fu = fwidth(vRoad.x) + 1e-4;
      float far = smoothstep(0.08, 0.3, fa);
      vec3 c; float plow = 0.6;
      bool asphalt = type < 8.5 || type > 14.5;
      if (asphalt) {
        c = mix(vec3(0.165, 0.17, 0.175), vec3(0.24, 0.24, 0.245), n) * (0.94 + 0.12 * n2);
        if (type > 7.5 && type < 8.5) c *= 1.12;
        plow = type < 2.5 ? 0.2 : (type < 4.5 ? 0.35 : (type < 7.5 ? 0.6 : 0.75));
        if (unpaved) { c = mix(vec3(0.40, 0.35, 0.28), vec3(0.50, 0.45, 0.36), n) * (0.9 + 0.2 * n2); plow = 0.9; }
        else if (paving) { vec2 q = fract(vWP.xz * 4.0); c *= 0.85 + 0.25 * step(0.12, q.x) * step(0.12, q.y) * (1. - far) + 0.1 * far; }
        if (!nomark && !unpaved && type < 6.5) {
          float mk = 0.;
          if (type < 4.5) mk += 1. - smoothstep(0.06, 0.06 + fa, abs(half_ - abs(across) - 0.4));
          if (!oneway && vW >= 5.0) {
            float dash = type > 4.5 ? step(fract(vRoad.x / 9.), 0.45) : (type > 3.5 ? step(fract(vRoad.x / 6.), 0.6) : 1.);
            mk += (1. - smoothstep(0.065, 0.065 + fa, abs(across))) * dash;
          }
          if (oneway && vW >= 6.5) {
            float lanes = floor(vW / 3.2); float lw = vW / lanes;
            float q = fract((across + half_) / lw);
            float edge = min(q, 1. - q) * lw;
            mk += (1. - smoothstep(0.06, 0.06 + fa, edge)) * step(fract(vRoad.x / 6.), 0.5) * step(0.8, half_ - abs(across));
          }
          c = mix(c, vec3(0.82, 0.82, 0.80), clamp(mk, 0., 1.) * (1. - far) * 0.9);
        }
        c *= mix(0.85, 1., smoothstep(0.98, 0.88, abs(vRoad.y)));
      } else if (type < 9.5) { // track
        float rut = smoothstep(0.25, 0.5, abs(abs(across) - 0.8));
        c = mix(vec3(0.42, 0.36, 0.27), vec3(0.33, 0.40, 0.22), rut * 0.7) * (0.85 + 0.3 * n); plow = 1.;
      } else if (type < 10.5) { // pedestrian zone
        vec2 q = fract(vWP.xz * vec2(1.6, 3.2));
        c = vec3(0.58, 0.55, 0.50) * (0.92 + 0.1 * n) * (0.9 + 0.12 * step(0.08, q.x) * step(0.08, q.y) * (1. - far)); plow = 0.6;
      } else if (type < 11.5 || (type > 12.5 && type < 13.5)) { // footway / cycleway
        vec2 q = fract(vWP.xz * 3.3);
        c = (type > 12.5 ? vec3(0.42, 0.40, 0.39) : vec3(0.55, 0.53, 0.50)) * (0.9 + 0.15 * n) * (0.92 + 0.1 * step(0.1, q.x) * step(0.1, q.y) * (1. - far));
        if (unpaved) c = vec3(0.52, 0.46, 0.36) * (0.85 + 0.3 * n);
        plow = 0.8;
      } else if (type < 12.5) { // path
        c = mix(vec3(0.47, 0.41, 0.31), vec3(0.55, 0.50, 0.40), n) * (0.85 + 0.25 * n2); plow = 1.;
      } else { // steps
        float st = step(0.5, fract(vRoad.x / 0.32));
        c = vec3(0.6, 0.6, 0.58) * (0.82 + 0.18 * st); plow = 0.9;
      }
      {
        float camD = length(vWP - cameraPosition);
        float nearR = 1. - smoothstep(25., 200., camD);
        if (uTexOn > 0.5) {
          float layer = 5.;
          if (unpaved || (type > 8.5 && type < 9.5) || (type > 11.5 && type < 12.5)) layer = 10.;
          else if (paving || (type > 9.5 && type < 10.5)) layer = 7.;
          else if (type > 10.5 && type < 11.5) layer = 6.;
          else if (type > 13.5 && type < 14.5) layer = 11.;
          vec2 tuv = vec2(vWP.x, -vWP.z);
          c *= mix(vec3(1.), texRatio(layer, tuv), nearR * 0.95);
          gNW = perturb(vec3(0., 1., 0.), vec3(1., 0., 0.), vec3(0., 0., -1.), texN(layer, tuv), nearR); gNK = 1.;
        } else {
          vec4 det = texture2D(uDetail, vWP.xz * 0.25);
          c *= mix(1., (asphalt ? 0.6 + 0.8 * det.g : 0.7 + 0.6 * det.b), nearR * 0.8);
        }
        vec4 ph = orthoSample(vWP.xz);
        float soft = asphalt ? 0.45 * smoothstep(250., 900., camD) : 0.5 + 0.2 * smoothstep(150., 600., camD);
        if (type > 8.5 && type < 9.5 || (type > 11.5 && type < 12.5)) soft = 0.65;
        c = mix(c, gradePhoto(ph.rgb, uGreen, uAutumn, uLeaf) * 1.1, ph.a * soft * (nomark ? 0.8 : 1.));
      }
      float snowAmt = clamp(uSnow * (0.3 + plow) - (n - 0.5) * 0.6, 0., 1.);
      vec3 snowC = mix(vec3(0.55, 0.55, 0.56), vec3(0.90, 0.92, 0.95), plow);
      c = mix(c, snowC, snowAmt * smoothstep(0.0, 0.25, uSnow));
      c *= 1. - 0.38 * uWet;
      gPlow = 1. - snowAmt;
      diffuseColor.rgb = c;
    `,
    rough: 'roughnessFactor = mix(0.9, 0.18, uWet * gPlow);',
    normal: NORMAL_HOOK,
  });
}

// ------------------------------------------------------------------ RAILWAYS and WATERWAYS
export function buildRails(RL, W, U) {
  const acc = new Acc({ position: 3, normal: 3, aRoad: 4, aW: 1 });
  const bridges = new Acc({ position: 3, normal: 3, aRoad: 4, aW: 1 });
  const struct = new Acc({ position: 3, normal: 3 });
  const lines = [];
  for (let i = 0; i < RL.kind.length; i++) {
    const pts = dec(RL.pts[i]); const ys = RL.y[i] ? RL.y[i].map(v => v / 10) : null;
    if (ys) { const ya = Array.from(bridgeProfile(pts, ys)); deckAdd(pts, ya); ribbon(bridges, pts, ya, 3.4, RL.kind[i], 0, 0.1); bridgeStructure(struct, pts, ya, 3.4); }
    else ribbon(acc, pts, null, 3.4, RL.kind[i], 0);
    lines.push({ pts, ys, kind: RL.kind[i] });
  }
  const mat = railMaterial(U, true);
  const mesh = new THREE.Mesh(acc.geometry(), mat); mesh.renderOrder = ORDER.rail; mesh.receiveShadow = true;
  const bmesh = bakedDepth(new THREE.Mesh(bridges.geometry(), noTerrain(railMaterial(U, false)))); bmesh.renderOrder = ORDER.world; bmesh.receiveShadow = true;
  const smesh = bakedDepth(new THREE.Mesh(struct.geometry(), noTerrain(new THREE.MeshStandardMaterial({ color: 0x8e8a84, roughness: 0.9 }))));
  smesh.castShadow = true; smesh.receiveShadow = true;
  // waterways as ribbons in water material
  const wacc = new Acc({ position: 3, aRoad: 4, aW: 1 });
  for (let i = 0; i < W.w.length; i++) ribbon(wacc, dec(W.pts[i]), null, W.w[i] / 10, 0, 0);
  const wmesh = new THREE.Mesh(wacc.geometry(), waterMaterial(U, flowField(W), true)); wmesh.renderOrder = ORDER.water;
  return { mesh, bmesh, smesh, wmesh, lines };
}

function railMaterial(U, flat) {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, metalness: 0 });
  if (flat) flatGroundMat(m); else { m.polygonOffset = true; m.polygonOffsetFactor = -1; m.polygonOffsetUnits = -2; }
  m.name = flat ? 'railFlat' : 'railBridge';
  return patch(m, { uSnow: U.uSnow, uWet: U.uWet, ...surfU(U) }, {
    vertHead: 'attribute vec4 aRoad; attribute float aW; varying vec4 vRoad; varying float vW; varying vec3 vWP;',
    beginVertex: 'vRoad = aRoad; vW = aW; vWP = position;',
    fragHead: ORTHO_FUNCS + 'varying vec4 vRoad; varying float vW; varying vec3 vWP; float gRail = 0.;',
    color: /* glsl */`
      float kind = vRoad.z;
      float across = vRoad.y * vW * 0.5; float fa = fwidth(across) + 1e-4; float fu = fwidth(vRoad.x) + 1e-4;
      float far = smoothstep(0.05, 0.25, fa);
      float n = fbm(vWP.xz * 1.5);
      vec3 c = mix(vec3(0.36, 0.33, 0.30), vec3(0.47, 0.44, 0.40), n);
      if (uTexOn > 0.5) c *= mix(vec3(1.), texRatio(10., vec2(vWP.x, -vWP.z) * 1.2), 1. - far);
      c *= mix(0.8, 1., smoothstep(1.7, 1.2, abs(across)));
      float sleeper = step(abs(across), 1.25) * (1. - smoothstep(0.12, 0.12 + fu, abs(fract(vRoad.x / 0.62) - 0.5) - 0.3));
      c = mix(c, kind > 0.5 ? vec3(0.28, 0.22, 0.17) : vec3(0.42, 0.40, 0.38), sleeper * (1. - far) * 0.85);
      float rail = 1. - smoothstep(0.035, 0.035 + fa, abs(abs(across) - 0.7175));
      vec3 steel = kind > 0.5 ? vec3(0.36, 0.25, 0.18) : vec3(0.62, 0.62, 0.64);
      c = mix(c, steel, rail * (1. - far * 0.6));
      gRail = rail * (1. - far);
      c = mix(c, vec3(0.88, 0.9, 0.93), clamp(uSnow * 1.1 - n * 0.4, 0., 1.) * (1. - rail));
      c *= 1. - 0.3 * uWet;
      diffuseColor.rgb = c;
    `,
    rough: 'roughnessFactor = mix(0.92, 0.3, gRail);',
  });
}

// ------------------------------------------------------------------ TREES
function mergeGeoms(list) {
  // list: [{geo, part, card?}] -> merged non-indexed with aPart / aCard / uv
  const pos = [], nor = [], part = [], card = [], uv = [];
  for (const { geo, part: p, card: cd = 0.5, keepNormals = false, uvFixed = null } of list) {
    const g = geo.index ? geo.toNonIndexed() : geo;
    if (!keepNormals) g.computeVertexNormals();
    const P = g.attributes.position.array, N = g.attributes.normal.array, UV = g.attributes.uv ? g.attributes.uv.array : null;
    for (let i = 0; i < P.length; i++) { pos.push(P[i]); nor.push(N[i]); }
    for (let i = 0; i < P.length / 3; i++) {
      part.push(p); card.push(typeof cd === 'function' ? cd(i) : cd);
      if (uvFixed) uv.push(uvFixed[0], uvFixed[1]); else if (UV) uv.push(UV[2 * i], UV[2 * i + 1]); else uv.push(0.25, 0.5);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('aPart', new THREE.Float32BufferAttribute(part, 1));
  g.setAttribute('aCard', new THREE.Float32BufferAttribute(card, 1));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return g;
}
function lumpy(geo, amt, seed = 1) {
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const f = 1 + amt * (Math.sin(x * 9.1 + seed) * Math.cos(y * 7.3 + seed * 2) * Math.sin(z * 8.7 + seed * 3));
    p.setXYZ(i, x * f, y * f, z * f);
  }
  return geo;
}
// Trees are impostors: photographed-looking tree images on upright cards that cross at the trunk, plus flat crown
// layers that take over when the tree is seen from above. In winter the leaves thin out and a bare-branch image shows.
function impostorGeom(planes, tops) {
  // upright photo cards crossing at the trunk (aPart 1) + crown pieces (aPart 2): quads with a centre, half-size, facing and roll
  const pos = [], uv = [], part = [], tan = [], nor = [];
  for (let k = 0; k < planes; k++) {
    const a = k * Math.PI / planes + 0.3, c = Math.cos(a), s = Math.sin(a), P = [[-0.5, 0], [0.5, 0], [0.5, 1], [-0.5, 1]];
    for (const t of [0, 1, 2, 0, 2, 3]) { const [u, v] = P[t]; pos.push(u * c, v, u * s); uv.push(u + 0.5, v); part.push(1); tan.push(c, s); nor.push(-s, 0, c); }
  }
  const n = new THREE.Vector3(), tU = new THREE.Vector3(), tV = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), xAxis = new THREE.Vector3(1, 0, 0);
  for (const q of tops) {
    n.fromArray(q.n).normalize(); tU.crossVectors(Math.abs(n.y) > 0.98 ? xAxis : up, n).normalize(); tV.crossVectors(n, tU);
    const cr = Math.cos(q.roll || 0), sr = Math.sin(q.roll || 0), P = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    for (const t of [0, 1, 2, 0, 2, 3]) {
      const [u, v] = P[t], a = (u * cr - v * sr) * q.r, b = (u * sr + v * cr) * q.r;
      pos.push(q.c[0] + tU.x * a + tV.x * b, q.c[1] + tU.y * a + tV.y * b, q.c[2] + tU.z * a + tV.z * b);
      uv.push(u * 0.5 + 0.5, v * 0.5 + 0.5); part.push(2); tan.push(1, 0); nor.push(n.x, n.y, n.z);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('aPart', new THREE.Float32BufferAttribute(part, 1)); g.setAttribute('aTan', new THREE.Float32BufferAttribute(tan, 2));
  return g;
}
const tiers = (list) => list.map(([y, r], k) => ({ c: [0, y, 0], r, n: [0, 1, 0], roll: k * 1.3 }));
// leafy masses over the upper half of a broadleaf crown, each facing outwards
function crownClumps(cy, rx, ry, size) {
  const out = [{ c: [0, cy + ry * 0.86, 0], r: size, n: [0, 1, 0], roll: 0.4 }];
  const ring = (cnt, elev, off, k) => { for (let i = 0; i < cnt; i++) {
    const az = (i + off) / cnt * 6.2832, ce = Math.cos(elev), se = Math.sin(elev), d = [Math.cos(az) * ce, se, Math.sin(az) * ce];
    out.push({ c: [d[0] * rx * k, cy + d[1] * ry * k, d[2] * rx * k], r: size * (0.92 + 0.16 * ((i * 7 + cnt) % 3) / 2), n: [d[0], d[1] + 0.3, d[2]], roll: i * 2.1 + cnt });
  } };
  ring(5, 0.95, 0.2, 0.8); ring(7, 0.3, 0.6, 0.78);
  return out;
}
function treeGeoms() {
  const far = impostorGeom(2, tiers([[0.62, 0.4]]));
  return [[impostorGeom(3, crownClumps(0.6, 0.4, 0.34, 0.2)), far], [impostorGeom(3, tiers([[0.17, 0.31], [0.31, 0.27], [0.45, 0.22], [0.6, 0.17], [0.76, 0.1]])), far], [impostorGeom(2, tiers([[0.55, 0.42]])), far]];
}
const TREE_HEAD = /* glsl */`
  uniform vec4 uRect[8]; uniform float uAsp[8]; uniform vec4 uBRect[4];
  attribute float aPart; attribute vec2 aTan; attribute vec2 aTree;
  varying vec2 vUvB; varying vec4 vTr; varying vec3 vTanW; varying vec3 vWP; varying vec2 vDisc; varying vec3 vQn; varying vec3 vCrown;`;
const TREE_VERT = /* glsl */`
  {
    float seed = aTree.x, kind = aTree.y;                       // 0 broadleaf 1 conifer 2 bush 3 fruit 4 birch
    float fam = (kind > 0.5 && kind < 1.5) ? 1. : ((kind > 1.5 && kind < 2.5) ? 2. : 0.);
    float vi = fam > 1.5 ? 5. : (fam > 0.5 ? 4. : (kind > 3.5 ? 2. : (kind > 2.5 ? (seed < 0.5 ? 3. : 0.) : floor(fract(seed * 7.13) * 4.))));
    int ti = int(vi + 0.5); float top = step(1.5, aPart);
    transformed.xz *= uAsp[ti] * 0.87;
    vec4 rc = top > 0.5 ? uRect[fam > 0.5 && fam < 1.5 ? 7 : 6] : uRect[ti];
    #ifdef USE_MAP
    vMapUv = rc.xy + uv * rc.zw;
    #endif
    int bi = kind > 3.5 ? 2 : int(floor(fract(seed * 3.77) * 3.99)); if (bi == 2 && kind < 3.5) bi = 3;
    vec4 rb = uBRect[bi]; vUvB = rb.xy + uv * rb.zw;
    vTr = vec4(seed, kind, top, fam); vDisc = uv - 0.5;
    float sway = transformed.y * transformed.y * (0.012 + 0.045 * uWind);
    transformed.x += sway * sin(uTime * (1.1 + uWind) + seed * 40.); transformed.z += sway * 0.6 * cos(uTime * (0.9 + uWind) + seed * 31.);
    #ifdef USE_INSTANCING
    vTanW = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * vec3(aTan.x, 0., aTan.y)); vWP = (modelMatrix * instanceMatrix * vec4(transformed, 1.)).xyz;
    vQn = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal); vCrown = (modelMatrix * instanceMatrix * vec4(0., 0.58, 0., 1.)).xyz;
    #else
    vTanW = vec3(aTan.x, 0., aTan.y); vWP = (modelMatrix * vec4(transformed, 1.)).xyz; vQn = normal; vCrown = (modelMatrix * vec4(0., 0.58, 0., 1.)).xyz;
    #endif
  }`;
function treeUniforms(sh) {
  sh.uniforms.uRect = { value: TREE_TILES.map((t) => new THREE.Vector4(...t.rect)) }; sh.uniforms.uAsp = { value: TREE_TILES.map((t) => t.aspect) };
  sh.uniforms.uBRect = { value: TREE_BARE.map((t) => new THREE.Vector4(...t.rect)) };
}
let treeTex = null;
function treeTextures() {
  if (treeTex) return treeTex;
  const L = new THREE.TextureLoader(), mk = (url, srgb) => { const t = L.load(url); t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; t.anisotropy = 4; return t; };
  return (treeTex = { d: mk('tex/trees_d.webp', true), n: mk('tex/trees_n.webp', false), bare: mk('tex/trees_bare.webp', true) });
}
export function treeMaterial(U) {
  const tx = treeTextures();
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, map: tx.d, alphaTest: 0.42, side: THREE.DoubleSide, roughness: 0.92, metalness: 0, alphaToCoverage: true });
  m.name = 'tree';
  const uni = { uSnow: U.uSnow, uLeaf: U.uLeaf, uAutumn: U.uAutumn, uLeafCol: U.uLeafCol, uBloom: U.uBloom, uTime: U.uTime, uWind: U.uWind, uSunCol: U.uSunCol, uSkyZen: U.uSkyZen, uTreeN: { value: tx.n }, uTreeBare: { value: tx.bare } };
  patch(m, uni, {
    vertHead: TREE_HEAD,
    beginVertex: TREE_VERT,
    fragHead: 'varying vec2 vUvB; varying vec4 vTr; varying vec3 vTanW; varying vec3 vWP; varying vec2 vDisc; varying vec3 vQn; varying vec3 vCrown; vec3 gTreeN = vec3(0., 1., 0.); float gLeafy = 0.;',
    color: /* glsl */`
      {
        float seed = vTr.x, kind = vTr.y, top = vTr.z, fam = vTr.w; bool conifer = fam > 0.5 && fam < 1.5, bush = fam > 1.5;
        vec4 leaf = diffuseColor;
        // leaves thin out in small clumps as autumn goes on; conifers keep theirs, shrubs keep some
        float keep = conifer ? 1. : clamp(uLeaf * 1.3 + (seed - 0.5) * 0.3, 0., 1.); if (bush) keep = 0.3 + 0.7 * keep;
        float clump = hash12(floor(vMapUv * vec2(680., 340.)) + seed * 17.);
        float la = leaf.a * step(clump, keep * keep * 1.02);
        vec4 bare = (top > 0.5 || conifer || bush) ? vec4(0.) : texture2D(uTreeBare, vUvB);
        vec3 V = normalize(cameraPosition - vWP);
        vec3 Nq = normalize(cross(vTanW, vec3(0., 1., 0.))); if (dot(Nq, V) < 0.) Nq = -Nq;
        vec3 c; float a;
        if (la >= 0.3 && la >= bare.a * 0.8) {
          vec3 lc = leaf.rgb; float lum = dot(lc, vec3(0.3, 0.6, 0.1)), n = hash12(floor(vMapUv * vec2(300., 150.)) + seed * 5.);
          if (conifer) c = lc * (0.72 + 0.3 * seed) * vec3(0.9, 1., 0.95);
          else {
            // the photographed summer green, shifted with the season
            vec3 tint = uLeafCol / max(dot(uLeafCol, vec3(0.3, 0.6, 0.1)), 0.02) * vec3(0.5, 0.52, 0.46);
            c = lc * mix(vec3(1.), tint, 0.55) * (0.66 + 0.3 * seed); c = mix(vec3(dot(c, vec3(0.3, 0.6, 0.1))), c, 0.86);
            if (kind > 3.5) c *= vec3(1.08, 1.12, 0.86);
            vec3 au = seed < 0.4 ? vec3(0.78, 0.56, 0.08) : (seed < 0.7 ? vec3(0.74, 0.33, 0.06) : (seed < 0.85 ? vec3(0.56, 0.14, 0.06) : vec3(0.46, 0.4, 0.12)));
            float myAut = smoothstep(seed * 0.5, seed * 0.5 + 0.5, uAutumn);
            c = mix(c, au * (0.35 + lum * 3.4) * (0.85 + 0.3 * n), myAut * (bush ? 0.6 : 1.));
            if (kind > 2.5 && kind < 3.5) c = mix(c, seed < 0.5 ? vec3(0.95, 0.93, 0.9) : vec3(0.95, 0.78, 0.82), uBloom * step(0.55, n));
          }
          a = la; gLeafy = 1.;
          vec3 nm = texture2D(uTreeN, vMapUv).xyz * 2. - 1.;
          vec3 Qn = normalize(vQn); if (dot(Qn, V) < 0.) Qn = -Qn;
          // crown pieces are shaded as parts of one rounded crown, the upright cards by their photographed relief
          gTreeN = top > 0.5 ? normalize(normalize(vWP - vCrown) * 0.8 + Qn * 0.45 + vec3(0., 0.3, 0.)) : normalize(vTanW * nm.x + vec3(0., 1., 0.) * nm.y + Nq * max(nm.z, 0.25));
          if (top > 0.5) c *= 0.82 + 0.3 * smoothstep(-0.2, 0.5, (vWP.y - vCrown.y) / max(length(vWP - vCrown), 0.5));
        } else {
          c = bare.rgb * (kind > 3.5 ? vec3(1.5, 1.5, 1.45) : vec3(1.)) * (0.85 + 0.3 * seed); a = bare.a; gTreeN = normalize(Nq + vec3(0., 0.35, 0.));
        }
        // snow settles on the crowns
        float sn = uSnow * smoothstep(0.1, 0.7, gTreeN.y) * (conifer ? 0.9 : 0.55) * step(0.35, hash12(floor(vMapUv * vec2(520., 260.))));
        c = mix(c, vec3(0.9, 0.92, 0.96), sn * gLeafy + sn * (1. - gLeafy) * 0.6);
        // cards seen edge-on fade away; the flat crown layers show only from above
        // cards seen edge-on fade away; crown pieces show from above, where the upright cards would read as a cross
        float above = V.y;
        a *= top > 0.5 ? smoothstep(0.14, 0.42, above) * smoothstep(0.1, 0.35, abs(dot(normalize(vQn), V))) : smoothstep(0.05, 0.28, abs(dot(Nq, V))) * (1. - smoothstep(0.72, 0.93, above) * (conifer ? 0.6 : 1.));
        diffuseColor = vec4(c, a);
      }`,
    normal: 'normal = normalize(mat3(viewMatrix) * gTreeN);',
    // light scattered through the leaves: the shaded side of a crown is never pitch black
    emissive: 'totalEmissiveRadiance += diffuseColor.rgb * gLeafy * (uSkyZen * 0.16 + uSunCol * 0.1);',
  });
  const prev = m.onBeforeCompile; m.onBeforeCompile = (sh, r) => { prev(sh, r); treeUniforms(sh); };
  return m;
}
function treeDepthMaterial(U) {
  const m = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: treeTextures().d, alphaTest: 0.5, side: THREE.DoubleSide });
  m.name = 'treeDepth';
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { uTime: U.uTime, uWind: U.uWind }); treeUniforms(sh);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime, uWind;' + TREE_HEAD).replace('#include <begin_vertex>', '#include <begin_vertex>\n' + TREE_VERT);
  };
  m.customProgramCacheKey = () => m.name;
  return m;
}
export function buildTrees(T, U, tex) {
  const geoms = treeGeoms();
  const fam = (typ) => typ === 1 ? 1 : (typ === 2 ? 2 : 0);
  const CH = 1000;
  const cells = new Map();
  for (let i = 0; i < T.length; i += 4) {
    const x = T[i] / 10, z = T[i + 1] / 10, h = T[i + 2] / 10, typ = T[i + 3];
    const f = fam(typ);
    const key = Math.floor(x / CH) + ',' + Math.floor(z / CH) + ',' + f;
    let c = cells.get(key); if (!c) { c = { f, list: [], cx: (Math.floor(x / CH) + 0.5) * CH, cz: (Math.floor(z / CH) + 0.5) * CH }; cells.set(key, c); }
    c.list.push(x, z, h, typ);
  }
  const mat = treeMaterial(U), dmat = treeDepthMaterial(U), mats = [mat, mat, mat], depth = [dmat, dmat, dmat];
  const group = new THREE.Group(); group.name = 'trees';
  const chunks = [];
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), yAxis = new THREE.Vector3(0, 1, 0);
  let seedState = 12345;
  const rnd = () => { seedState = (seedState * 16807) % 2147483647; return seedState / 2147483647; };
  for (const c of cells.values()) {
    const n = c.list.length / 4;
    const order = Array.from({ length: n }, (_, i) => i);
    for (let i = n - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
    const matArr = new Float32Array(n * 16); const attr = new Float32Array(n * 2);
    order.forEach((oi, k) => {
      const x = c.list[oi * 4], z = c.list[oi * 4 + 1], h = c.list[oi * 4 + 2], typ = c.list[oi * 4 + 3];
      const w = typ === 1 ? 0.9 + rnd() * 0.25 : (typ === 4 ? 0.65 : (typ === 3 ? 1.25 : 0.95 + rnd() * 0.3));
      const hh = typ === 2 ? h * 0.9 : h * 1.08;
      p.set(x, 0, z); q.setFromAxisAngle(yAxis, rnd() * 6.283); s.set(hh * w, hh, hh * w);
      if (typ === 2) s.set(h * 1.4, h, h * 1.4);
      m4.compose(p, q, s); m4.toArray(matArr, k * 16);
      attr[k * 2] = rnd(); attr[k * 2 + 1] = typ;
    });
    const imAttr = new THREE.InstancedBufferAttribute(matArr, 16);
    const tAttr = new THREE.InstancedBufferAttribute(attr, 2);
    const lods = geoms[c.f].map((geo, li) => {
      const g = geo.clone(); g.setAttribute('aTree', tAttr);
      const mesh = new THREE.InstancedMesh(g, mats[c.f], n);
      mesh.instanceMatrix = imAttr;
      mesh.castShadow = li === 0; mesh.receiveShadow = li === 0;
      if (li === 0) mesh.customDepthMaterial = depth[c.f];
      mesh.renderOrder = ORDER.world;
      mesh.computeBoundingSphere();
      mesh.visible = false;
      group.add(mesh);
      return mesh;
    });
    chunks.push({ cx: c.cx, cz: c.cz, n, lods, fam: c.f });
  }
  return { group, chunks, mats };
}

// ------------------------------------------------------------------ STREET LAMPS + LIGHT POOLS
export function buildLamps(L, U) {
  const n = L.length / 3;
  const parts = [
    { geo: new THREE.CylinderGeometry(0.07, 0.11, 7.5, 5, 1, true).translate(0, 3.75, 0), part: 0 },
    { geo: new THREE.BoxGeometry(0.08, 0.08, 1.4).translate(0, 7.45, 0.65), part: 0 },
    { geo: new THREE.BoxGeometry(0.34, 0.14, 0.7).translate(0, 7.38, 1.3), part: 1 },
  ];
  const geo = mergeGeoms(parts);
  const mat = new THREE.MeshStandardMaterial({ color: 0x4a4d50, roughness: 0.6, metalness: 0.3 });
  mat.name = 'lamp';
  patch(mat, { uNight: U.uNight, uLampOn: U.uLampOn }, {
    vertHead: 'attribute float aPart; varying float vPart;', beginVertex: 'vPart = aPart;',
    fragHead: 'varying float vPart;',
    color: 'if (vPart > 0.5) diffuseColor.rgb = mix(vec3(0.35, 0.35, 0.33), vec3(1.0, 0.85, 0.6), uLampOn);',
    emissive: 'totalEmissiveRadiance += vPart * uLampOn * vec3(1.0, 0.72, 0.42) * 6.0;',
  });
  const mesh = new THREE.InstancedMesh(geo, mat, n);
  const poolGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const poolMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uLampOn: U.uPool, uWet: U.uWet, uSnow: U.uSnow, ...terrainU }, defines: { GROUND_LAYER: 1 },
    vertexShader: `#include <common>
      #include <logdepthbuf_pars_vertex>
      varying vec2 vUv; void main(){ vUv = uv; vec4 tw = modelMatrix * instanceMatrix * vec4(position, 1.); tw.y += terrainH((modelMatrix * instanceMatrix * vec4(0., 0., 0., 1.)).xz) - terrainLift(); gl_Position = projectionMatrix * viewMatrix * tw;
      #include <logdepthbuf_vertex>
      }`,
    fragmentShader: `#include <logdepthbuf_pars_fragment>
      uniform float uLampOn, uWet, uSnow; varying vec2 vUv; void main(){
      #include <logdepthbuf_fragment>
      float d = length(vUv - 0.5) * 2.; float a = pow(max(1. - d, 0.), 2.2); gl_FragColor = vec4(vec3(1.0, 0.62, 0.3) * a * uLampOn * (0.22 + 0.25 * uWet + 0.2 * uSnow), 1.); }`,
  });
  const pools = new THREE.InstancedMesh(poolGeo, poolMat, n);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s1 = new THREE.Vector3(1, 1, 1), s2 = new THREE.Vector3(22, 1, 22), y = new THREE.Vector3(0, 1, 0);
  const heads = [];
  for (let i = 0; i < n; i++) {
    const x = L[3 * i] / 10, z = L[3 * i + 1] / 10, a = L[3 * i + 2] / 100;
    q.setFromAxisAngle(y, a); p.set(x, 0, z); m4.compose(p, q, s1); mesh.setMatrixAt(i, m4);
    const hx = x + Math.sin(a) * 1.3, hz = z + Math.cos(a) * 1.3;
    p.set(hx, 0.12, hz); m4.compose(p, new THREE.Quaternion(), s2); pools.setMatrixAt(i, m4);
    heads.push(hx, hz);
  }
  mesh.castShadow = false; mesh.receiveShadow = false; mesh.renderOrder = ORDER.world;
  pools.renderOrder = ORDER.pools; pools.frustumCulled = false;
  mesh.computeBoundingSphere();
  return { mesh, pools, heads };
}

// ------------------------------------------------------------------ STRUCTURES (chimneys, masts, pylons) + POWER LINES
export function buildStructures(S, P, U) {
  const acc = [];
  const addGeo = (geo, color) => { const g = geo.index ? geo.toNonIndexed() : geo; g.deleteAttribute('uv'); const c = new THREE.Color(color); const col = []; for (let i = 0; i < g.attributes.position.count; i++) col.push(c.r, c.g, c.b); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); acc.push(g); };
  const pylons = [];
  for (let i = 0; i < S.length; i += 4) {
    const x = S[i] / 10, z = S[i + 1] / 10, h = Math.max(8, S[i + 2] / 10), k = S[i + 3];
    if (k === 0) {
      const r0 = Math.max(1.5, h * 0.045), r1 = Math.max(1.0, h * 0.028);
      addGeo(new THREE.CylinderGeometry(r1, r0, h * 0.86, 12).translate(x, h * 0.43, z), 0x9a5a3c);
      for (let b = 0; b < 3; b++) addGeo(new THREE.CylinderGeometry(r1 * 1.02, r1 * 1.04, h * 0.046, 12).translate(x, h * (0.86 + b * 0.046) + h * 0.023, z), b % 2 ? 0xe8e4de : 0xb8382c);
    } else if (k === 1 || k === 5) {
      addGeo(new THREE.CylinderGeometry(h * 0.04, h * 0.08, h, 4).rotateY(Math.PI / 4).translate(x, h / 2, z), 0x6d6b68);
      if (k === 5) addGeo(new THREE.TorusGeometry(h * 0.09, h * 0.01, 6, 16).translate(x, h * 0.95, z), 0x5a3c30);
    } else if (k === 2) {
      addGeo(new THREE.CylinderGeometry(0.3, 0.5, h, 6).translate(x, h / 2, z), 0xd8d4cc);
    } else if (k === 3) {
      addGeo(new THREE.CylinderGeometry(1.6, 1.9, h * 0.7, 10).translate(x, h * 0.35, z), 0xcfc9bc);
      addGeo(new THREE.CylinderGeometry(5, 3, h * 0.3, 14).translate(x, h * 0.85, z), 0xbdb7aa);
    } else if (k === 4) {
      pylons.push([x, z, h]);
      addGeo(new THREE.CylinderGeometry(0.4, 2.6, h, 4, 1, true).rotateY(Math.PI / 4).translate(x, h / 2, z), 0x6f7378);
      addGeo(new THREE.BoxGeometry(11, 0.4, 0.5).translate(x, h * 0.78, z), 0x6f7378);
      addGeo(new THREE.BoxGeometry(7, 0.4, 0.5).translate(x, h * 0.92, z), 0x6f7378);
    }
  }
  // power lines: catenary wires between consecutive points of each power way
  const wire = [];
  for (const enc of P) {
    const pts = dec(enc); const n = pts.length / 2;
    for (let i = 0; i < n - 1; i++) {
      const x0 = pts[2 * i], z0 = pts[2 * i + 1], x1 = pts[2 * i + 2], z1 = pts[2 * i + 3];
      const dx = x1 - x0, dz = z1 - z0, L = Math.hypot(dx, dz); if (L < 5) continue;
      const nx = -dz / L, nz = dx / L; const H = 26, sag = Math.min(8, L * 0.035);
      for (const [off, hy] of [[-5.2, H * 0.97], [5.2, H * 0.97], [-3.2, H * 1.15], [3.2, H * 1.15]]) {
        const seg = 10;
        for (let k = 0; k < seg; k++) {
          const t0 = k / seg, t1 = (k + 1) / seg;
          const y0 = hy - sag * 4 * t0 * (1 - t0), y1 = hy - sag * 4 * t1 * (1 - t1);
          wire.push(x0 + dx * t0 + nx * off, y0, z0 + dz * t0 + nz * off, x0 + dx * t1 + nx * off, y1, z0 + dz * t1 + nz * off);
        }
      }
    }
  }
  const group = new THREE.Group();
  if (acc.length) {
    let total = 0; for (const g of acc) total += g.attributes.position.count;
    const pos = new Float32Array(total * 3), nor = new Float32Array(total * 3), col = new Float32Array(total * 3);
    let o = 0;
    for (const g of acc) { g.computeVertexNormals(); pos.set(g.attributes.position.array, o * 3); nor.set(g.attributes.normal.array, o * 3); col.set(g.attributes.color.array, o * 3); o += g.attributes.position.count; }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, metalness: 0.1 }));
    mesh.castShadow = true; mesh.receiveShadow = true; mesh.renderOrder = ORDER.world;
    group.add(mesh);
  }
  if (wire.length) {
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(wire, 3));
    const wireMat = new THREE.LineBasicMaterial({ color: 0x2a2c2e, transparent: true, opacity: 0.7 });
    const lines = new THREE.LineSegments(g, wireMat);
    lines.renderOrder = ORDER.world;
    group.add(lines); group.userData.wireMat = wireMat;
  }
  return group;
}
