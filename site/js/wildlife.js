// Animals on land: red squirrels about the trees of parks, cemeteries, gardens and woods, roe deer in the larger forests and
// fields, and now and then a cat out for a walk among the family houses. Like the life on the water, only what is near the camera is moved and drawn. The bodies are built with the same loft
// builder as the people; a small vertex program swings the legs, lowers a grazing neck, flicks a tail and stands a squirrel up
// against a trunk.
//   deer:     graze, wander a little inside their own wood or field, look up when somebody comes near, bound away when too near
//   squirrel: hop about under its tree, sit up, run to a trunk, climb it, stay out of sight in the crown, come down head first
//   cat:      mostly indoors; comes out of its house, strolls round the gardens, sits and watches, goes home again
import * as THREE from 'three';
import { patch, ORDER, dec } from './city.js';
import { MB } from './people.js';

const TAU = Math.PI * 2, clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const pip = (r, x, z) => { let c = false; for (let i = 0, n = r.length / 2, j = n - 1; i < n; j = i++) { const xi = r[2 * i], zi = r[2 * i + 1], xj = r[2 * j], zj = r[2 * j + 1]; if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) c = !c; } return c; };

// ---------------------------------------------------------------- bodies
// parts: 0 coat, 1 pale (rump, belly), 2 dark (nose, eyes, hooves), 3 antler.  bones: [kind * side, pivot y, pivot z] with
// kind 0 body, 1 leg (side: which diagonal pair it steps with), 3 neck, 5 head, 4 tail; aPar: the pivot at the base of the neck,
// or for an animal that sits down (the cat) minus the height of the shoulder and where it is along the body.
function finish(m, neckY, neckZ) {
  const g = m.geometry(), n = g.attributes.position.count, par = new Float32Array(n * 2); for (let i = 0; i < n; i++) { par[2 * i] = neckY; par[2 * i + 1] = neckZ; }
  g.setAttribute('aPar', new THREE.BufferAttribute(par, 2)); return g;
}
function deerGeo(buck) {
  const m = new MB(2), B = [0, 0, 0], NY = 0.74, NZ = 0.4, N = [3, NY, NZ], H = [5, 1.0, 0.57];
  m.tubeZ([{ z: -0.52, cy: 0.67, rx: 0.07, ry: 0.09 }, { z: -0.44, cy: 0.68, rx: 0.125, ry: 0.15 }, { z: -0.2, cy: 0.665, rx: 0.135, ry: 0.155 }, { z: 0.1, cy: 0.655, rx: 0.13, ry: 0.155 }, { z: 0.32, cy: 0.67, rx: 0.12, ry: 0.16 }, { z: 0.44, cy: 0.7, rx: 0.075, ry: 0.11 }], 0, B, { seg: 10 });
  m.ellipsoid([0, 0.7, -0.5], [0.075, 0.085, 0.035], 1, B, { seg: 8, rings: 5 });                                   // the white rump
  m.ellipsoid([0, 0.56, -0.02], [0.1, 0.05, 0.3], 1, B, { seg: 8, rings: 4 });                                      // pale belly
  m.tube([{ c: [0, 0.72, 0.4], u: [0.075, 0, 0], v: [0, 0.07, -0.05] }, { c: [0, 0.88, 0.5], u: [0.055, 0, 0], v: [0, 0.045, -0.04] }, { c: [0, 1.01, 0.57], u: [0.045, 0, 0], v: [0, 0.035, -0.035] }], 0, N, { seg: 8 });
  m.ellipsoid([0, 1.04, 0.62], [0.05, 0.052, 0.08], 0, H, { seg: 8, rings: 5 }); m.ellipsoid([0, 1.015, 0.72], [0.03, 0.03, 0.06], 0, H, { seg: 8, rings: 4 });
  m.ellipsoid([0, 1.012, 0.775], [0.016, 0.015, 0.014], 2, H, { seg: 6, rings: 3 });
  for (const s of [1, -1]) {
    m.ellipsoid([s * 0.065, 1.12, 0.565], [0.022, 0.062, 0.03], 0, H, { seg: 6, rings: 4 }); m.ellipsoid([s * 0.043, 1.055, 0.665], [0.009, 0.01, 0.008], 2, H, { seg: 5, rings: 2 });
    if (buck) { m.cyl([s * 0.028, 1.085, 0.6], [s * 0.05, 1.27, 0.57], 0.013, 0.008, 3, H, 5); m.cyl([s * 0.04, 1.18, 0.585], [s * 0.05, 1.25, 0.65], 0.009, 0.004, 3, H, 4); m.cyl([s * 0.046, 1.23, 0.577], [s * 0.06, 1.3, 0.52], 0.008, 0.004, 3, H, 4); }
  }
  const leg = (x, z, sg, hind) => {
    const P = [sg, hind ? 0.64 : 0.62, z];
    m.tubeY(hind ? [{ y: 0.66, cx: x, cz: z, rx: 0.05, rz: 0.1 }, { y: 0.48, cx: x, cz: z - 0.01, rx: 0.04, rz: 0.07 }, { y: 0.33, cx: x, cz: z - 0.07, rx: 0.022, rz: 0.03 }, { y: 0.08, cx: x, cz: z - 0.02, rx: 0.016, rz: 0.019 }, { y: 0.045, cx: x, cz: z - 0.01, rx: 0.018, rz: 0.022 }]
      : [{ y: 0.64, cx: x, cz: z, rx: 0.045, rz: 0.07 }, { y: 0.46, cx: x, cz: z, rx: 0.03, rz: 0.04 }, { y: 0.34, cx: x, cz: z + 0.01, rx: 0.02, rz: 0.024 }, { y: 0.08, cx: x, cz: z, rx: 0.015, rz: 0.018 }, { y: 0.045, cx: x, cz: z + 0.005, rx: 0.018, rz: 0.022 }], 0, P, { seg: 6, cap1: false });
    m.tubeY([{ y: 0.045, cx: x, cz: z + (hind ? -0.01 : 0.005), rx: 0.019, rz: 0.024 }, { y: 0, cx: x, cz: z + (hind ? 0 : 0.012), rx: 0.021, rz: 0.03 }], 2, P, { seg: 6 });
  };
  leg(0.075, 0.33, 1, false); leg(-0.075, 0.33, -1, false); leg(0.08, -0.36, -1, true); leg(-0.08, -0.36, 1, true);
  return finish(m, NY, NZ);
}
function squirrelGeo() {
  const m = new MB(2), B = [0, 0, 0], T = [4, 0.05, -0.075];
  m.tubeZ([{ z: -0.085, cy: 0.048, rx: 0.022, ry: 0.026 }, { z: -0.05, cy: 0.055, rx: 0.036, ry: 0.042 }, { z: 0.02, cy: 0.054, rx: 0.033, ry: 0.037 }, { z: 0.07, cy: 0.056, rx: 0.026, ry: 0.03 }, { z: 0.095, cy: 0.064, rx: 0.02, ry: 0.022 }], 0, B, { seg: 8 });
  m.ellipsoid([0, 0.03, 0.015], [0.022, 0.014, 0.065], 1, B, { seg: 6, rings: 3 });
  m.ellipsoid([0, 0.078, 0.112], [0.024, 0.024, 0.03], 0, B, { seg: 8, rings: 5 }); m.ellipsoid([0, 0.07, 0.138], [0.012, 0.012, 0.014], 0, B, { seg: 6, rings: 3 }); m.ellipsoid([0, 0.071, 0.151], [0.005, 0.005, 0.004], 2, B, { seg: 5, rings: 2 });
  for (const s of [1, -1]) {
    m.cyl([s * 0.014, 0.094, 0.098], [s * 0.019, 0.132, 0.09], 0.008, 0.002, 0, B, 5);                               // tufted ears
    m.ellipsoid([s * 0.019, 0.083, 0.124], [0.005, 0.006, 0.005], 2, B, { seg: 5, rings: 2 });
    m.cyl([s * 0.02, 0.045, 0.065], [s * 0.022, 0, 0.082], 0.009, 0.006, 0, [s, 0.045, 0.065], 5);                   // fore legs
    m.ellipsoid([s * 0.032, 0.045, -0.04], [0.016, 0.03, 0.03], 0, [-s, 0.05, -0.04], { seg: 6, rings: 3 }); m.cyl([s * 0.034, 0.03, -0.035], [s * 0.036, 0, -0.005], 0.009, 0.007, 0, [-s, 0.05, -0.04], 5);       // haunches and hind feet
  }
  // the tail: a bushy plume carried up over the back
  const C = [[0.05, -0.08, 0.012], [0.09, -0.125, 0.03], [0.15, -0.15, 0.042], [0.205, -0.13, 0.044], [0.24, -0.09, 0.034], [0.255, -0.055, 0.012]];
  m.tube(C.map(([y, z, r], i) => { const a = C[Math.max(0, i - 1)], b = C[Math.min(C.length - 1, i + 1)], dy = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dy, dz) || 1; return { c: [0, y, z], u: [r * 0.8, 0, 0], v: [0, -dz / l * r, dy / l * r] }; }), 0, T, { seg: 8 });
  return finish(m, 0.05, 0);
}

function catGeo() {
  const m = new MB(2), B = [0, 0, 0], T = [4, 0.215, -0.2];
  m.tubeZ([{ z: -0.22, cy: 0.2, rx: 0.035, ry: 0.045 }, { z: -0.16, cy: 0.2, rx: 0.058, ry: 0.07 }, { z: -0.02, cy: 0.195, rx: 0.06, ry: 0.068 }, { z: 0.1, cy: 0.2, rx: 0.055, ry: 0.066 }, { z: 0.18, cy: 0.215, rx: 0.04, ry: 0.05 }], 0, B, { seg: 10 });
  m.ellipsoid([0, 0.165, 0.12], [0.035, 0.03, 0.06], 1, B, { seg: 6, rings: 3 });                                      // pale chest
  m.cyl([0, 0.225, 0.17], [0, 0.265, 0.225], 0.04, 0.036, 0, B, 8);
  m.ellipsoid([0, 0.285, 0.25], [0.047, 0.043, 0.048], 0, B, { seg: 10, rings: 6 }); m.ellipsoid([0, 0.27, 0.292], [0.022, 0.018, 0.02], 1, B, { seg: 6, rings: 3 }); m.ellipsoid([0, 0.275, 0.311], [0.006, 0.005, 0.004], 2, B, { seg: 5, rings: 2 });
  for (const s of [1, -1]) {
    m.cyl([s * 0.028, 0.315, 0.242], [s * 0.036, 0.36, 0.236], 0.017, 0.002, 0, B, 5);                                  // ears
    m.ellipsoid([s * 0.021, 0.295, 0.288], [0.007, 0.008, 0.005], 2, B, { seg: 5, rings: 2 });
    m.tubeY([{ y: 0.2, cx: s * 0.036, cz: 0.13, rx: 0.022, rz: 0.028 }, { y: 0.1, cx: s * 0.036, cz: 0.132, rx: 0.014, rz: 0.016 }, { y: 0.02, cx: s * 0.036, cz: 0.135, rx: 0.013, rz: 0.015 }, { y: 0, cx: s * 0.036, cz: 0.145, rx: 0.015, rz: 0.022 }], 0, [s, 0.19, 0.13], { seg: 6 });
    m.tubeY([{ y: 0.21, cx: s * 0.042, cz: -0.14, rx: 0.026, rz: 0.045 }, { y: 0.11, cx: s * 0.042, cz: -0.165, rx: 0.015, rz: 0.02 }, { y: 0.02, cx: s * 0.042, cz: -0.15, rx: 0.013, rz: 0.015 }, { y: 0, cx: s * 0.042, cz: -0.138, rx: 0.015, rz: 0.022 }], 0, [-s, 0.19, -0.14], { seg: 6 });
  }
  const C = [[0.215, -0.2, 0.017], [0.2, -0.3, 0.015], [0.225, -0.385, 0.014], [0.29, -0.43, 0.012], [0.35, -0.425, 0.008]];
  m.tube(C.map(([y, z, r], i) => { const a = C[Math.max(0, i - 1)], b = C[Math.min(C.length - 1, i + 1)], dy = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dy, dz) || 1; return { c: [0, y, z], u: [r, 0, 0], v: [0, -dz / l * r, dy / l * r] }; }), 0, T, { seg: 6 });
  return finish(m, -0.2, 0.13);
}

const HEAD = /* glsl */`
attribute vec3 aBone; attribute float aPart; attribute vec2 aPar; attribute vec4 iA; attribute vec3 iC; varying vec3 vACol;
void aRot(inout vec3 p, float py, float pz, float a) { float c = cos(a), s = sin(a), dy = p.y - py, dz = p.z - pz; p.y = py + dy * c + dz * s; p.z = pz + dz * c - dy * s; }
`;
const BODY = /* glsl */`
{
  // iA: stride phase, gait (0 standing, 1 walking, 2 bounding), neck angle (negative: head down) or how far a cat has sat down,
  // pitch of the whole body
  float bt = abs(aBone.x), sd = aBone.x < 0. ? -1. : 1., ph = iA.x, w = min(iA.y, 1.), run = clamp(iA.y - 1., 0., 1.);
  vec3 p = transformed;
  bool sitter = aPar.x < 0.; float sit = sitter ? iA.z : 0., neck = sitter ? 0. : iA.z;
  if (bt > 0.5 && bt < 1.5) {
    float walk = 0.42 * sin(ph + (sd < 0. ? 3.14159 : 0.)), bound = 0.85 * sin(ph + (aBone.z > 0. ? 0. : 2.4));
    aRot(p, aBone.y, aBone.z, mix(walk, bound, run) * w + (aBone.z < 0. ? 1.3 * sit : 0.));       // sitting: the hind legs fold under
  } else if (bt > 2.5 && bt < 3.5) aRot(p, aPar.x, aPar.y, neck);
  else if (bt > 4.5) { aRot(p, aBone.y, aBone.z, -0.42 * neck); aRot(p, aPar.x, aPar.y, neck); }
  else if (bt > 3.5) aRot(p, aBone.y, aBone.z, 0.22 * sin(uTime * 2.3 + ph * 0.13) * (1. - w) + 0.5 * w + 0.2 * run * sin(ph));
  p.y += run * (0.05 * sin(ph + 1.) + 0.04) * (aPar.x > 0.3 ? 2.2 : 0.5);                      // off the ground in every bound
  if (sit > 0. && !(bt > 0.5 && bt < 1.5 && aBone.z > 0.)) aRot(p, -aPar.x, aPar.y, 0.5 * sit);     // ... and the rump goes down, the fore legs stay put
  if (iA.w != 0.) aRot(p, 0., -0.04, iA.w);
  transformed = p;
  vACol = aPart < 0.5 ? iC : aPart < 1.5 ? mix(iC, vec3(0.86, 0.83, 0.76), 0.82) : aPart < 2.5 ? vec3(0.03, 0.027, 0.025) : vec3(0.42, 0.36, 0.27);
}
`;
function animalMaterial(U) {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, metalness: 0 }); m.name = 'animal';
  return patch(m, { uTime: U.uTime }, { vertHead: HEAD, beginVertex: BODY, fragHead: 'varying vec3 vACol;', color: 'diffuseColor.rgb = vACol;' });
}

// coats: roe deer are foxy red in summer and grey-brown in winter; most squirrels here are red, some dark brown
const lin = (hex) => { const c = new THREE.Color(hex); return [c.r, c.g, c.b]; };
const DEER_S = ['#8e5c3d', '#855538', '#986647'].map(lin), DEER_W = ['#6f6558', '#786c5c', '#665d52'].map(lin), SQ = ['#a64c28', '#9c4420', '#b0562c', '#a64c28', '#4a2c20', '#3a2a24'].map(lin);
const CAT = ['#1c1b1a', '#8a8378', '#b5773a', '#d9d4c8', '#5d5a56', '#74604a', '#2b2a29', '#a79f92'].map(lin);      // black, tabby grey, ginger, white, grey, brown tabby

export class Wildlife {
  // A: the areas of the map (rings, t), trees: [x, z, height, kind] * n in decimetres, gDrive: the streets (deer keep away),
  // blocked(x, z): water or a building there
  // opts.houses: [x, z, half size] * n of the family houses, opts.shared: the simulations' shared state (drivers mind a cat on the road)
  constructor(A, trees, gDrive, U, blocked = null, drawn = null, opts = {}) {
    let s = opts.seed || 11; this.shared = opts.shared || null; const R = this.R = () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296;
    this.group = new THREE.Group(); this.group.name = 'wildlife'; this.blocked = blocked || (() => false); this.t = 0; this.drawn = drawn;
    const nearStreet = (x, z, r, any = 0) => { for (const e of gDrive.edgesNear(x, z, r)) if (e.type <= 6) return true; if (any) for (const e of gDrive.edgesNear(x, z, any)) return true; return false; };
    const houses = (x, z, r) => { for (let k = 0; k < 12; k++) { const a = k * 0.5236; if (this.blocked(x + Math.sin(a) * r, z + Math.cos(a) * r) || this.blocked(x + Math.sin(a) * r * 0.5, z + Math.cos(a) * r * 0.5)) return true; } return false; };
    // ---- deer: herds in forests of 5 ha and more and in fields and meadows of 8 ha and more, well away from streets and houses
    const D = this.deer = [], herds = [];
    const polys = [];
    for (let i = 0; i < A.t.length; i++) {
      const t = A.t[i]; if (t !== 4 && t !== 1 && t !== 2 && t !== 17 && t !== 8 && t !== 3 && t !== 18 && t !== 9) continue;
      const r = dec(A.rings[i][0]), n = r.length / 2; if (n < 3) continue; let area = 0, mnx = 1e9, mxx = -1e9, mnz = 1e9, mxz = -1e9;
      for (let k = 0; k < n; k++) { const j = (k + 1) % n; area += r[2 * k] * r[2 * j + 1] - r[2 * j] * r[2 * k + 1]; mnx = Math.min(mnx, r[2 * k]); mxx = Math.max(mxx, r[2 * k]); mnz = Math.min(mnz, r[2 * k + 1]); mxz = Math.max(mxz, r[2 * k + 1]); }
      polys.push({ t, r, area: Math.abs(area) / 2, mnx, mxx, mnz, mxz });
    }
    for (const P of polys.slice().sort((a, b) => b.area - a.area)) {
      const forest = P.t === 4, field = P.t === 1 || P.t === 2; if (!(forest && P.area >= 50000) && !(field && P.area >= 80000)) continue;
      const nh = forest ? clamp(Math.round(P.area / 110000), 1, 5) : (R() < 0.55 ? clamp(Math.round(P.area / 220000), 1, 2) : 0);
      for (let h = 0; h < nh && herds.length < 110; h++) {
        let ok = null; for (let k = 0; k < 24 && !ok; k++) { const x = P.mnx + R() * (P.mxx - P.mnx), z = P.mnz + R() * (P.mxz - P.mnz); if (pip(P.r, x, z) && !nearStreet(x, z, 130, 60) && !this.blocked(x, z) && !houses(x, z, 90)) ok = [x, z]; }
        if (!ok) continue;
        const r = R(), size = r < 0.25 ? 1 : r < 0.6 ? 2 : r < 0.85 ? 3 : 4, herd = { P, hx: ok[0], hz: ok[1], lead: D.length, alarm: 0 }; herds.push(herd);
        for (let m = 0; m < size; m++) {
          const buck = m === 1 && R() < 0.45 || (size === 1 && R() < 0.5), fawn = m >= 2 && R() < 0.5;
          D.push({ herd, lead: m === 0, x: ok[0] + (R() - 0.5) * 8 * m, z: ok[1] + (R() - 0.5) * 8 * m, yaw: R() * TAU, v: 0, ph: R() * TAU, st: 0, t: R() * 20, tx: ok[0], tz: ok[1], neck: -1.9, gait: 0, buck, scale: fawn ? 0.62 : buck ? 1.04 : 0.94 + R() * 0.08, tint: Math.floor(R() * 3) });
        }
      }
    }
    // ---- squirrels: at every so-manyth tall tree that stands in a park, a cemetery, a garden or a wood
    const Q = this.squirrels = [], cell = 16, tg = new Map(), tk = (x, z) => Math.floor(x / cell) * 100003 + Math.floor(z / cell), cand = [];
    for (let i = 0; i < trees.length; i += 4) {
      const x = trees[i] / 10, z = trees[i + 1] / 10, h = trees[i + 2] / 10; if (h < 6 || trees[i + 3] === 2) continue;
      const k = tk(x, z); let l = tg.get(k); if (!l) tg.set(k, l = []); l.push(x, z, h);
      if (h >= 8 && (i / 4) % 37 === 5) cand.push(x, z, h);
    }
    const green = polys.filter((P) => P.t === 17 || P.t === 8 || P.t === 4 || P.t === 3 || P.t === 18 || P.t === 9);
    for (let i = 0; i < cand.length && Q.length < 1400; i += 3) {
      const x = cand[i], z = cand[i + 1]; let inG = false; for (const P of green) if (x > P.mnx && x < P.mxx && z > P.mnz && z < P.mxz && pip(P.r, x, z)) { inG = true; break; }
      if (!inG || nearStreet(x, z, 9)) continue;
      const near = []; for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) { const l = tg.get(tk(x + a * cell, z + b * cell)); if (l) for (let k = 0; k < l.length && near.length < 15; k += 3) { const d = Math.hypot(l[k] - x, l[k + 1] - z); if (d > 1 && d < 15) near.push(l[k], l[k + 1], l[k + 2]); } }
      Q.push({ hx: x, hz: z, hh: cand[i + 2], near, tx: x, tz: z, th: cand[i + 2], x: x + 1 + R() * 3, z: z + 1 + R() * 3, y: 0, yaw: R() * TAU, st: 3, t: R() * 30, ph: R() * TAU, gait: 0, pitch: 0, gx: x, gz: z, ang: R() * TAU, tint: Math.floor(R() * SQ.length), scale: 1.2 + R() * 0.25, pause: 0 });
    }
    // ---- cats: one to every few family houses, most of the time indoors
    const C = this.cats = [], H = opts.houses || [];
    for (let i = 0; i < H.length; i += 3) {
      if ((i / 3) % 5 !== 2) continue;
      C.push({ hx: H[i], hz: H[i + 1], hr: H[i + 2], x: H[i], z: H[i + 1], yaw: R() * TAU, st: 3, t: R() * 900, ph: R() * TAU, v: 0, gait: 0, sit: 0, tx: 0, tz: 0, left: 0, tint: Math.floor(R() * CAT.length), scale: 0.92 + R() * 0.2 });
      if (C.length >= 900) break;
    }
    const mat = this.mat = animalMaterial(U);
    const mk = (geo, n) => { const g = geo.clone(); for (const [name, size] of [['iA', 4], ['iC', 3]]) { const a = new THREE.InstancedBufferAttribute(new Float32Array(n * size), size); a.setUsage(THREE.DynamicDrawUsage); g.setAttribute(name, a); }
      const m = new THREE.InstancedMesh(g, mat, n); m.count = 0; m.visible = false; m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false; m.renderOrder = ORDER.world; m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); this.group.add(m); return m; };
    this.geos = [deerGeo(false), deerGeo(true), squirrelGeo(), catGeo()];
    this.meshes = [mk(this.geos[0], 96), mk(this.geos[1], 32), mk(this.geos[2], 64), mk(this.geos[3], 48)];
    this.info = { herds: herds.length, deer: D.length, squirrels: Q.length, cats: C.length }; this.shown = [0, 0, 0, 0];
  }
  // The trees are drawn as upright pictures that cross at the trunk (city.js, impostorGeom), each tree turned its own way. A
  // squirrel on a trunk has to be on one of those pictures: find how the tree at (x, z) is turned and take the face of a
  // picture that looks towards the camera. Sets on the squirrel the direction across the picture (cx, cz) and out of it (nx, nz).
  card(a, cam) {
    a.card = false; const T = this.drawn; if (!T || !T.chunks) return;
    for (const ch of T.chunks) {
      if (ch.fam === 2 || Math.abs(a.tx - ch.cx) > 500.5 || Math.abs(a.tz - ch.cz) > 500.5) continue; const M = ch.lods[0].instanceMatrix.array;
      for (let k = 0; k < ch.n; k++) {
        const o = k * 16; if (Math.abs(M[o + 12] - a.tx) > 0.06 || Math.abs(M[o + 14] - a.tz) > 0.06) continue;
        const yaw = Math.atan2(-M[o + 2], M[o]), ph = 0.3 + Math.floor(this.R() * 3) * Math.PI / 3 - yaw, cx = Math.cos(ph), cz = Math.sin(ph); let nx = -cz, nz = cx;
        if (cam && nx * (cam.x - a.tx) + nz * (cam.z - a.tz) < 0) { nx = -nx; nz = -nz; }
        a.cx = cx; a.cz = cz; a.nx = nx; a.nz = nz; a.card = true; return;
      }
    }
  }
  // can a cat walk straight from a to b without going through a house or into water?
  clear(ax, az, bx, bz) { const d = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.ceil(d / 1.2)); for (let k = 1; k <= n; k++) if (this.blocked(ax + (bx - ax) * k / n, az + (bz - az) * k / n)) return false; return true; }
  // a place for a deer to go: inside its wood or field, not in water or a house
  spot(h, x, z, r0, r1, dir = null, spread = TAU) {
    for (let k = 0; k < 10; k++) { const a = dir === null ? this.R() * TAU : dir + (this.R() - 0.5) * spread, d = r0 + this.R() * (r1 - r0), px = x + Math.sin(a) * d, pz = z + Math.cos(a) * d; if (pip(h.P.r, px, pz) && !this.blocked(px, pz)) return [px, pz]; }
    return null;
  }
  update(dt, cam, o = {}) {
    this.t += dt; const R = this.R, night = o.nightF || 0, rain = o.rain || 0, winter = o.month !== undefined && (o.month >= 9 || o.month <= 3), n = [0, 0, 0, 0];
    const m4 = Wildlife.m4, q = Wildlife.q, v = Wildlife.v, sc = Wildlife.s, low = cam.y < 45;
    const put = (k, x, y, z, yaw, s, ph, gait, neck, pitch, c) => {
      const mesh = this.meshes[k]; if (n[k] >= mesh.instanceMatrix.count) return; const i = n[k]++, A = mesh.geometry.attributes;
      m4.compose(v.set(x, y, z), q.setFromAxisAngle(Wildlife.Y, yaw), sc.set(s, s, s)); mesh.setMatrixAt(i, m4); A.iA.array.set([ph, gait, neck, pitch], i * 4); A.iC.array.set(c, i * 3);
    };
    // ---------------- deer
    if (cam.y < 800) for (const a of this.deer) {
      const dx = a.x - cam.x, dz = a.z - cam.z, d2 = dx * dx + dz * dz; if (d2 > 650 * 650) continue;
      const h = a.herd, L = this.deer[h.lead], d = Math.sqrt(d2);
      if (d2 < 480 * 480) {
        if (low && d < 34 && h.alarm < this.t) { h.alarm = this.t + 9 + R() * 5; h.dir = Math.atan2(dx, dz); }             // somebody is too near: away
        const flee = h.alarm > this.t, wary = !flee && low && d < 85;
        if (flee) {
          if (a.st !== 2) { const p = this.spot(h, a.x, a.z, 70, 130, h.dir, 1.6) || this.spot(h, a.x, a.z, 40, 110); a.st = 2; if (p) { a.tx = p[0] + (R() - 0.5) * 10; a.tz = p[1] + (R() - 0.5) * 10; } else { a.tx = a.x + Math.sin(h.dir) * 60; a.tz = a.z + Math.cos(h.dir) * 60; } }
        } else if (a.st === 2) { a.st = 0; a.t = 3 + R() * 6; h.hx = L.x; h.hz = L.z; }
        else { a.t -= dt; if (a.t <= 0) {
          if (a.st === 0) { const c = a.lead ? this.spot(h, h.hx, h.hz, 5, 60) : this.spot(h, L.x, L.z, 3, 16); if (c) { a.tx = c[0]; a.tz = c[1]; a.st = 1; a.t = 40; } else a.t = 5; }       // has grazed here: a few steps on
          else { a.st = 0; a.t = 8 + R() * 30; } } }
        const ex = a.tx - a.x, ez = a.tz - a.z, dist = Math.hypot(ex, ez), want = a.st === 2 ? (dist > 3 ? 8.5 : 0) : a.st === 1 && !wary ? (dist > 0.7 ? 0.95 : 0) : 0;
        if (a.st === 1 && dist <= 0.7) { a.st = 0; a.t = 8 + R() * 30; }
        if (a.st === 2 && dist <= 3) { h.alarm = Math.min(h.alarm, this.t + 1.5); }
        if (want > 0) { let dy = Math.atan2(ex, ez) - a.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy)); a.yaw += clamp(dy, -1, 1) * Math.min(1, dt * (a.st === 2 ? 5 : 2)); }
        else if (wary) { let dy = Math.atan2(-dx, -dz) - a.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy)); if (Math.abs(dy) > 1.2) a.yaw += clamp(dy, -1, 1) * dt * 0.8; }
        a.v += (want - a.v) * Math.min(1, dt * (a.st === 2 ? 2.5 : 1.5)); const mv = a.v * dt; a.x += Math.sin(a.yaw) * mv; a.z += Math.cos(a.yaw) * mv;
        a.ph += mv * (a.v > 3 ? TAU / 2.6 : TAU / 0.85) / a.scale; a.gait += ((a.v > 3 ? 2 : a.v > 0.15 ? 1 : 0) - a.gait) * Math.min(1, dt * 6);
        // the head: down in the grass when grazing (with a look round now and then), level when walking, high when wary or running
        const look = Math.sin(this.t * 0.23 + a.ph * 0.01 + a.tint) > 0.86, nk = a.st === 2 ? 0.12 : wary || a.v > 0.15 ? (wary ? 0.1 : -0.35) : look || night > 0.9 ? 0 : -2.0 + 0.06 * Math.sin(this.t * 2.1 + a.tint * 2);
        a.neck += (nk - a.neck) * Math.min(1, dt * 2.2);
      }
      put(a.buck ? 1 : 0, a.x, 0, a.z, a.yaw, a.scale, a.ph, a.gait, a.neck, 0, (winter ? DEER_W : DEER_S)[a.tint]);
    }
    // ---------------- squirrels (asleep at night and out of the rain)
    const awake = night < 0.55 && rain < 0.5;
    if (cam.y < 130) for (const a of this.squirrels) {
      const dx = a.x - cam.x, dz = a.z - cam.z, d2 = dx * dx + dz * dz; if (d2 > 170 * 170) continue;
      const scare = low && d2 < 49 && cam.y < 12;
      a.t -= dt;
      const tree = (stay) => { if (!stay) { let k = -1; if (a.near.length && R() < 0.6) k = Math.floor(R() * a.near.length / 3) * 3; if (k >= 0) { a.tx = a.near[k]; a.tz = a.near[k + 1]; a.th = a.near[k + 2]; } else { a.tx = a.hx; a.tz = a.hz; a.th = a.hh; } } a.ang = Math.atan2(a.x - a.tx, a.z - a.tz); this.card(a, cam); };
      const rad = 0.16 + Math.min(0.14, a.th * 0.008);
      if (a.st === 3) {                                               // up in the crown, out of sight
        if (a.t <= 0 && awake && !scare) { a.st = 4; a.y = Math.min(a.th * 0.42, 5.5); a.ang = R() * TAU; this.card(a, cam); } else continue;
      }
      let gait = 0, pitch = 0, moved = 0;
      if (a.st === 0) {                                               // on the ground: short runs, stops, sitting up
        if (scare) { tree(true); a.st = 1; }                                 // up the trunk it is at
        else if (!awake || a.t <= 0) { tree(false); a.st = 1; }
        else if (a.pause > 0) { a.pause -= dt; if (a.sit) pitch = 0.95; }
        else {
          const ex = a.gx - a.x, ez = a.gz - a.z, dist = Math.hypot(ex, ez);
          if (dist < 0.15) { a.pause = 0.4 + R() * 2.5; a.sit = R() < 0.35; const an = R() * TAU, r = 0.6 + R() * 3.2; a.gx = a.tx + Math.sin(an) * (rad + 0.4 + r); a.gz = a.tz + Math.cos(an) * (rad + 0.4 + r); }
          else { let dy = Math.atan2(ex, ez) - a.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy)); a.yaw += dy * Math.min(1, dt * 10); moved = Math.min(dist, 1.7 * dt); gait = 2; }
        }
      } else if (a.st === 1) {                                        // to the trunk
        const px = a.card ? a.tx + a.nx * 0.05 : a.tx + Math.sin(a.ang) * rad, pz = a.card ? a.tz + a.nz * 0.05 : a.tz + Math.cos(a.ang) * rad, ex = px - a.x, ez = pz - a.z, dist = Math.hypot(ex, ez);
        if (dist < 0.12) { a.st = 2; a.x = px; a.z = pz; a.y = 0; } else { let dy = Math.atan2(ex, ez) - a.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy)); a.yaw += dy * Math.min(1, dt * 12); moved = Math.min(dist, (scare ? 4.2 : 3) * dt); gait = 2; }
      } else if (a.st === 2 || a.st === 4) {                          // on the trunk: up nose first, down head first, round it as it goes
        const up = a.st === 2, top = Math.min(a.th * 0.42, 5.5), stop = Math.sin(this.t * 1.3 + a.ph) > 0.75 && !scare ? 0 : 1;
        a.y += (up ? 1.9 : -1.5) * dt * stop; if (!a.card) a.ang += dt * 0.5 * stop * (a.tint % 2 ? 1 : -1); a.ph += dt * 26 * stop; gait = 2 * stop;
        if (a.card) { const u = 0.07 * Math.sin(a.y * 2.1 + a.tint); a.x = a.tx + a.cx * u + a.nx * 0.045; a.z = a.tz + a.cz * u + a.nz * 0.045; a.ang = Math.atan2(a.nx, a.nz); }
        else { a.x = a.tx + Math.sin(a.ang) * rad; a.z = a.tz + Math.cos(a.ang) * rad; }
        a.yaw = up ? a.ang + Math.PI : a.ang; pitch = up ? 1.5708 : -1.5708;
        if (up && a.y >= top) { a.st = 3; a.t = 6 + R() * 45; continue; }
        if (!up && a.y <= 0.02) { a.st = 0; a.y = 0; a.t = 12 + R() * 40; a.yaw = a.ang; a.gx = a.x + Math.sin(a.ang) * 1.5; a.gz = a.z + Math.cos(a.ang) * 1.5; a.pause = 0; }
      }
      if (moved > 0) { a.x += Math.sin(a.yaw) * moved; a.z += Math.cos(a.yaw) * moved; a.ph += moved * TAU / 0.3; }
      put(2, a.x, a.y, a.z, a.yaw, a.scale, a.ph, gait, 0, pitch, SQ[a.tint]);
    }
    // ---------------- cats: out of the house, a stroll with stops to sit and watch, home again; fewer in the rain, more at dusk
    const G = this.shared && this.shared.pedGrid;
    if (cam.y < 160) for (const a of this.cats) {
      const dx = a.x - cam.x, dz = a.z - cam.z, d2 = dx * dx + dz * dz; if (d2 > 220 * 220) continue;
      a.t -= dt * (a.st === 3 ? (rain > 0.4 ? 0.25 : night > 0.3 && night < 0.9 ? 1.6 : 1) : 1);
      if (a.st === 3) {                                               // indoors
        if (a.t > 0) continue;
        let ok = false; for (let k = 0; k < 8 && !ok; k++) { const an = R() * TAU, r = a.hr + 1.2 + R() * 1.5, x = a.hx + Math.sin(an) * r, z = a.hz + Math.cos(an) * r; if (!this.blocked(x, z)) { a.x = x; a.z = z; a.yaw = an; ok = true; } }
        if (!ok || (low && d2 < 400)) { a.t = 20 + R() * 60; continue; }                    // no way out, or somebody would see it appear
        a.st = 1; a.t = 2 + R() * 6; a.left = 2 + Math.floor(R() * 4); a.v = 0; a.sit = 0;
      }
      const scare = low && cam.y < 12 && d2 < 30 && a.st !== 4;
      if (scare) { const an = Math.atan2(dx, dz) + (R() - 0.5), x = a.x + Math.sin(an) * 12, z = a.z + Math.cos(an) * 12; if (this.clear(a.x, a.z, x, z)) { a.tx = x; a.tz = z; a.st = 4; a.t = 6; } }
      if ((a.st === 1 || a.st === 2) && a.t <= 0) {                     // has sat or stood long enough: on, or home
        const home = --a.left <= 0; let got = false;
        for (let k = 0; k < 8 && !got; k++) { const an = R() * TAU, r = home ? a.hr + 0.8 : 6 + R() * 34, x = (home ? a.hx : a.x) + Math.sin(an) * r, z = (home ? a.hz : a.z) + Math.cos(an) * r; if (!this.blocked(x, z) && (home || Math.hypot(x - a.hx, z - a.hz) < 70) && this.clear(a.x, a.z, x, z)) { a.tx = x; a.tz = z; got = true; } }
        if (got) { a.st = home ? 5 : 0; a.t = 90; a.trot = R() < 0.18; } else if (home) { a.st = 3; a.t = 400 + R() * 800; continue; } else a.t = 3;
      }
      let want = 0;
      if (a.st === 0 || a.st === 4 || a.st === 5) {
        const ex = a.tx - a.x, ez = a.tz - a.z, dist = Math.hypot(ex, ez);
        if (dist < 0.3 || a.t <= 0) { if (a.st === 5) { a.st = 3; a.t = 400 + R() * 800; continue; } a.st = R() < 0.6 ? 2 : 1; a.t = a.st === 2 ? 8 + R() * 40 : 2 + R() * 6; }
        else { want = a.st === 4 ? 4.2 : a.trot ? 2.1 : 0.85; let dy = Math.atan2(ex, ez) - a.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy)); a.yaw += clamp(dy, -1, 1) * Math.min(1, dt * 5); }
      }
      a.v += (want - a.v) * Math.min(1, dt * 3); const mv = a.v * dt; a.x += Math.sin(a.yaw) * mv; a.z += Math.cos(a.yaw) * mv; a.ph += mv * TAU / (a.v > 3 ? 0.7 : 0.34) / a.scale;
      a.gait += ((a.v > 3 ? 2 : a.v > 0.1 ? 1 : 0) - a.gait) * Math.min(1, dt * 6); a.sit += ((a.st === 2 ? 1 : 0) - a.sit) * Math.min(1, dt * 3);
      if (G && a.v > 0.1) { const gk = Math.floor(a.x / 12) * 4096 + Math.floor(a.z / 12); let gl = G.get(gk); if (!gl) G.set(gk, gl = []); gl.push({ x: a.x, y: 0, z: a.z }); }
      put(3, a.x, 0, a.z, a.yaw, a.scale, a.ph, a.gait, a.sit, 0, CAT[a.tint]);
    }
    this.meshes.forEach((m, k) => { m.count = n[k]; m.visible = n[k] > 0; if (n[k]) { m.instanceMatrix.needsUpdate = true; m.geometry.attributes.iA.needsUpdate = true; m.geometry.attributes.iC.needsUpdate = true; } });
    this.shown = n;
  }
  // for the model viewer
  galleryItems() {
    const names = ['srna', 'srnec', 'veverka', 'kočka'], sizes = [1.3, 1.4, 0.36, 0.6];
    return this.geos.map((g, k) => ({ cat: 'Zvířata', name: names[k], size: sizes[k], width: k < 2 ? 1.3 : k === 3 ? 0.7 : 0.4, paints: [0], make: () => {
      const gg = g.clone(); gg.setAttribute('iA', new THREE.InstancedBufferAttribute(new Float32Array([0, 0, 0, 0]), 4)); gg.setAttribute('iC', new THREE.InstancedBufferAttribute(new Float32Array(k < 2 ? DEER_S[0] : k === 3 ? CAT[1] : SQ[0]), 3));
      const m = new THREE.InstancedMesh(gg, this.mat, 1); m.setMatrixAt(0, new THREE.Matrix4()); m.castShadow = true; m.frustumCulled = false; return m; }, paint() {}, tick() {} }));
  }
}
Wildlife.m4 = new THREE.Matrix4(); Wildlife.q = new THREE.Quaternion(); Wildlife.v = new THREE.Vector3(); Wildlife.s = new THREE.Vector3(); Wildlife.Y = new THREE.Vector3(0, 1, 0);
