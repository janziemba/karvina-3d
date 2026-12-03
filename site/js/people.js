// People (and dogs): lofted bodies with jointed limbs, animated in the vertex shader.
// One geometry per type; clothing colours, season (sleeves, coats, hats) and umbrellas are per-instance.
import * as THREE from 'three';
import { patch, ORDER } from './city.js';

export const SK = { HIP: 0.94, KNEE: 0.51, ANKLE: 0.085, SH: 1.46, EL: 1.165, WR: 0.89, NECK: 1.53 };
const { HIP, KNEE, ANKLE, SH, EL, WR, NECK } = SK;

// ---------------------------------------------------------------- mesh builder
// parts: 0 skin 1 top 2 bottom 3 hair 4 shoes 5 accessory 6 hat/scarf 7 dark 8 light metal
//        10 sleeve-or-skin 11 trouser-or-skin 12 coat tail (winter) 13 winter hat/scarf 14 umbrella 15 umbrella handle
// bone:  [type * phaseSign, pivotY1, pivotY2]  type 0 body, 1 upper leg, 2 lower leg, 3 upper arm, 4 lower arm, 7 prop
export class MB {
  constructor(q = 1) { this.pos = []; this.idx = []; this.part = []; this.bone = []; this.q = q; }
  _v(x, y, z, part, bone) { this.pos.push(x, y, z); this.part.push(part); this.bone.push(bone[0], bone[1], bone[2]); return this.part.length - 1; }
  // rings: [{c:[x,y,z], u:[..], v:[..]}] ; point = c + u cos a + v sin a
  tube(rings, part, bone = [0, 0, 0], { seg = 12, cap0 = true, cap1 = true, sub = true } = {}) {
    if (this.q > 1) {
      seg = Math.max(5, Math.round(seg * this.q / 2) * 2);
      if (sub && rings.length >= 3) {       // Catmull-Rom between the given rings: rounded limbs instead of cones
        const out = [], n = rings.length, cr = (a, b, c, d, t) => 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);
        for (let i = 0; i < n - 1; i++) {
          const r0 = rings[Math.max(0, i - 1)], r1 = rings[i], r2 = rings[i + 1], r3 = rings[Math.min(n - 1, i + 2)];
          for (let k = 0; k < 3; k++) { const t = k / 3, o = {}; for (const key of ['c', 'u', 'v']) o[key] = [0, 1, 2].map(j => cr(r0[key][j], r1[key][j], r2[key][j], r3[key][j], t)); out.push(o); }
        }
        out.push(rings[n - 1]); rings = out;
      }
    }
    const base = this.part.length;
    for (const r of rings) for (let k = 0; k < seg; k++) {
      const a = k / seg * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
      this._v(r.c[0] + r.u[0] * ca + r.v[0] * sa, r.c[1] + r.u[1] * ca + r.v[1] * sa, r.c[2] + r.u[2] * ca + r.v[2] * sa, part, bone);
    }
    for (let j = 0; j < rings.length - 1; j++) for (let k = 0; k < seg; k++) {
      const a = base + j * seg + k, b = base + j * seg + (k + 1) % seg, c = base + (j + 1) * seg + (k + 1) % seg, d = base + (j + 1) * seg + k;
      this.idx.push(a, b, c, a, c, d);
    }
    const cap = (j, flip) => {
      const r = rings[j]; const ci = this._v(r.c[0], r.c[1], r.c[2], part, bone);
      // duplicate ring so the cap shades flat-ish
      const rb = this.part.length;
      for (let k = 0; k < seg; k++) { const a = k / seg * Math.PI * 2; this._v(r.c[0] + r.u[0] * Math.cos(a) + r.v[0] * Math.sin(a), r.c[1] + r.u[1] * Math.cos(a) + r.v[1] * Math.sin(a), r.c[2] + r.u[2] * Math.cos(a) + r.v[2] * Math.sin(a), part, bone); }
      for (let k = 0; k < seg; k++) { const a = rb + k, b = rb + (k + 1) % seg; if (flip) this.idx.push(ci, b, a); else this.idx.push(ci, a, b); }
    };
    if (cap0) cap(0, true); if (cap1) cap(rings.length - 1, false);
    return this;
  }
  // vertical loft: rings [{y, cx, cz, rx, rz}] listed top to bottom
  tubeY(rings, part, bone, opt) {
    return this.tube(rings.map(r => ({ c: [r.cx || 0, r.y, r.cz || 0], u: [r.rx, 0, 0], v: [0, 0, (r.rz ?? r.rx)] })), part, bone, opt);
  }
  // loft along z: rings [{z, cx, cy, rx, ry}] listed back to front
  tubeZ(rings, part, bone, opt) {
    return this.tube(rings.map(r => ({ c: [r.cx || 0, r.cy, r.z], u: [r.rx, 0, 0], v: [0, r.ry ?? r.rx, 0] })), part, bone, opt);
  }
  cyl(p0, p1, r0, r1, part, bone, seg = 6) {
    const d = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]]; const L = Math.hypot(...d) || 1; const n = d.map(v => v / L);
    const a = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    let u = [n[1] * a[2] - n[2] * a[1], n[2] * a[0] - n[0] * a[2], n[0] * a[1] - n[1] * a[0]]; const ul = Math.hypot(...u); u = u.map(v => v / ul);
    const v = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]];
    return this.tube([{ c: p0, u: u.map(x => x * r0), v: v.map(x => x * r0) }, { c: p1, u: u.map(x => x * r1), v: v.map(x => x * r1) }], part, bone, { seg });
  }
  ellipsoid(c, r, part, bone, { seg = 12, rings = 7, y0 = -1, y1 = 1, fn = null } = {}) {
    if (this.q > 1) rings = Math.round(rings * 1.5);
    const rs = [];
    for (let j = 0; j <= rings; j++) {
      const t = y1 + (y0 - y1) * j / rings; const s = Math.sqrt(Math.max(0, 1 - t * t));
      let rx = r[0] * s, rz = r[2] * s, cz = c[2], cy = c[1] + r[1] * t;
      if (fn) { const o = fn(t); rx *= o.sx ?? 1; rz *= o.sz ?? 1; cz += o.dz ?? 0; }
      rs.push({ c: [c[0], cy, cz], u: [Math.max(rx, 1e-4), 0, 0], v: [0, 0, Math.max(rz, 1e-4)] });
    }
    return this.tube(rs, part, bone, { seg, cap0: y1 < 0.999, cap1: y0 > -0.999, sub: false });
  }
  box(c, s, part, bone, yaw = 0) {
    const [hx, hy, hz] = [s[0] / 2, s[1] / 2, s[2] / 2]; const cs = Math.cos(yaw), sn = Math.sin(yaw);
    const F = [[[1, 0, 0], [0, 1, 0], [0, 0, 1]], [[-1, 0, 0], [0, 1, 0], [0, 0, -1]], [[0, 1, 0], [0, 0, 1], [1, 0, 0]], [[0, -1, 0], [0, 0, 1], [-1, 0, 0]], [[0, 0, 1], [1, 0, 0], [0, 1, 0]], [[0, 0, -1], [-1, 0, 0], [0, 1, 0]]];
    for (const [n, a, b] of F) {
      const q = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => {
        const x = (n[0] + a[0] * i + b[0] * j) * hx, y = (n[1] + a[1] * i + b[1] * j) * hy, z = (n[2] + a[2] * i + b[2] * j) * hz;
        return this._v(c[0] + x * cs + z * sn, c[1] + y, c[2] - x * sn + z * cs, part, bone);
      });
      // orient outward
      const P = (i) => [this.pos[3 * q[i]], this.pos[3 * q[i] + 1], this.pos[3 * q[i] + 2]];
      const p0 = P(0), p1 = P(1), p2 = P(2); const e1 = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]], e2 = [p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]];
      const cr = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
      const out = cr[0] * (p0[0] - c[0]) + cr[1] * (p0[1] - c[1]) + cr[2] * (p0[2] - c[2]);
      if (out >= 0) this.idx.push(q[0], q[1], q[2], q[0], q[2], q[3]); else this.idx.push(q[0], q[2], q[1], q[0], q[3], q[2]);
    }
    return this;
  }
  // rotate vertices added since `from` about the y axis / translate
  xform(from, { yaw = 0, t = [0, 0, 0] }) {
    const cs = Math.cos(yaw), sn = Math.sin(yaw);
    for (let i = from; i < this.part.length; i++) { const x = this.pos[3 * i], z = this.pos[3 * i + 2]; this.pos[3 * i] = x * cs + z * sn + t[0]; this.pos[3 * i + 1] += t[1]; this.pos[3 * i + 2] = -x * sn + z * cs + t[2]; }
  }
  get count() { return this.part.length; }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('aPart', new THREE.Float32BufferAttribute(this.part, 1));
    g.setAttribute('aBone', new THREE.Float32BufferAttribute(this.bone, 3));
    g.setIndex(this.idx);
    g.computeVertexNormals();
    // make faces point outward where a primitive came out inside-out (normal vs. offset from primitive not known): fix by signed volume
    return g;
  }
}
// tubes are wound so that normals point outward for rings listed top->bottom (tubeY) / back->front (tubeZ)

// ---------------------------------------------------------------- humans
export function buildHuman(o = {}, lod = 1) {
  const hi = lod === 0, m = new MB(hi ? 1.5 : 1);
  const f = o.sex === 'f', kid = !!o.kid, B = o.build ?? 1, hs = o.head ?? (kid ? 1.2 : 1);
  const lw = (kid ? 1.12 : 1) * (0.94 + 0.06 * B);              // limb thickness
  const skirt = o.bottom === 'skirt' || o.bottom === 'dress';
  const hipW = (f ? 0.172 : 0.165) * B, waistW = (f ? 0.128 : 0.15) * B, chestW = (f ? 0.158 : 0.178) * B, shW = (f ? 0.168 : 0.192) * (0.6 + 0.4 * B);
  // legs
  for (const sd of [1, -1]) {
    const x = sd * (f ? 0.083 : 0.09) * (0.8 + 0.2 * B);
    const upPart = skirt ? 11 : 2;
    m.tubeY([{ y: HIP + 0.03, cx: x, rx: 0.086 * lw * B, rz: 0.094 * lw * B }, { y: HIP - 0.1, cx: x, rx: 0.083 * lw * B, rz: 0.092 * lw }, { y: 0.74, cx: x, rx: 0.07 * lw, rz: 0.078 * lw }], upPart, [sd, HIP, KNEE], { cap1: false });
    m.tubeY([{ y: 0.74, cx: x, rx: 0.07 * lw, rz: 0.078 * lw }, { y: KNEE + 0.1, cx: x, rx: 0.06 * lw, rz: 0.066 * lw }, { y: KNEE, cx: x, rx: 0.052 * lw, rz: 0.057 * lw, cz: 0.004 }], 11, [sd, HIP, KNEE], { cap0: false });
    m.tubeY([{ y: KNEE + 0.012, cx: x, rx: 0.052 * lw, rz: 0.057 * lw, cz: 0.004 }, { y: KNEE - 0.13, cx: x, rx: 0.053 * lw, rz: 0.06 * lw, cz: -0.01 }, { y: ANKLE + 0.11, cx: x, rx: 0.038 * lw, rz: 0.043 * lw, cz: -0.006 }, { y: ANKLE - 0.01, cx: x, rx: 0.036 * lw, rz: 0.042 * lw }], 11, [2 * sd, HIP, KNEE]);
    m.tubeZ([{ z: -0.075, cx: x, cy: 0.05, rx: 0.038, ry: 0.05 }, { z: -0.01, cx: x, cy: 0.055, rx: 0.046, ry: 0.055 }, { z: 0.09, cx: x, cy: 0.042, rx: 0.049, ry: 0.042 }, { z: 0.17, cx: x, cy: 0.03, rx: 0.042, ry: 0.03 }, { z: 0.19, cx: x, cy: 0.022, rx: 0.028, ry: 0.02 }], 4, [2 * sd, HIP, KNEE], { seg: 8 });
    if (hi) m.tubeZ([{ z: -0.08, cx: x, cy: 0.009, rx: 0.04, ry: 0.011 }, { z: -0.01, cx: x, cy: 0.009, rx: 0.049, ry: 0.011 }, { z: 0.09, cx: x, cy: 0.009, rx: 0.052, ry: 0.011 }, { z: 0.175, cx: x, cy: 0.009, rx: 0.045, ry: 0.011 }, { z: 0.196, cx: x, cy: 0.009, rx: 0.03, ry: 0.011 }], 7, [2 * sd, HIP, KNEE], { seg: 8, sub: false });
  }
  // hips and torso
  m.tubeY([{ y: 1.03, rx: waistW * 1.02, rz: 0.1 * B }, { y: 0.95, rx: hipW, rz: 0.112 * B, cz: -0.005 }, { y: 0.86, rx: hipW * 0.93, rz: 0.105 * B }, { y: 0.8, rx: hipW * 0.5, rz: 0.07 }], skirt && o.bottom === 'dress' ? 1 : 2, [0, 0, 0], { seg: 12, cap0: false });
  m.tubeY([{ y: NECK, rx: 0.058, rz: 0.06 }, { y: 1.485, rx: shW * 0.72, rz: 0.085, cz: -0.005 }, { y: 1.43, rx: shW, rz: 0.1 * B, cz: -0.004 }, { y: 1.3, rx: chestW, rz: (f ? 0.122 : 0.115) * B, cz: f ? 0.012 : 0.004 }, { y: 1.15, rx: (waistW + chestW) / 2, rz: 0.104 * B + (o.belly || 0), cz: (o.belly || 0) * 0.8 }, { y: 1.01, rx: waistW * 1.04, rz: 0.102 * B + (o.belly || 0) * 0.6, cz: (o.belly || 0) * 0.5 }, { y: 0.945, rx: hipW * 1.1 + 0.01, rz: 0.126 * B + 0.006 + (o.belly || 0) * 0.3, cz: (o.belly || 0) * 0.2 }], 1, [0, 0, 0], { seg: 12, cap1: false });
  if (hi && o.bottom !== 'dress') m.tubeY([{ y: NECK + 0.03, rx: 0.056, rz: 0.06, cz: 0.004 }, { y: NECK - 0.012, rx: 0.074, rz: 0.076, cz: 0.002 }], 1, [0, 0, 0], { seg: 10, cap0: false, cap1: false });
  // neck, head
  m.tubeY([{ y: 1.6, rx: 0.047, rz: 0.052, cz: 0.006 }, { y: NECK - 0.01, rx: 0.052, rz: 0.056 }], 0, [0, 0, 0], { seg: 8, cap0: false, cap1: false });
  const hy = 1.665 + (hs - 1) * 0.1, hc = [0, hy, 0.012];
  m.ellipsoid(hc, [0.077 * hs, 0.108 * hs, 0.093 * hs], 0, [0, 0, 0], { seg: 16, rings: 10, fn: (t) => (t < -0.2 ? { sx: 1 + 0.42 * (t + 0.2), sz: 1 + 0.2 * (t + 0.2), dz: -0.012 * (t + 0.2) } : {}) });
  if (!hi) {
    m.ellipsoid([0, hy - 0.012 * hs, 0.1 * hs], [0.014, 0.024, 0.02], 0, [0, 0, 0], { seg: 6, rings: 3 });           // nose
    for (const sd of [1, -1]) m.ellipsoid([sd * 0.03 * hs, hy + 0.012 * hs, 0.092 * hs], [0.011, 0.007, 0.006], 7, [0, 0, 0], { seg: 6, rings: 2 }); // eyes
  } else {
    // depth of the face surface at (x, y)
    const face = (x, y) => { const t = (y - hy) / (0.108 * hs), k = t < -0.2 ? t + 0.2 : 0, sq = Math.sqrt(Math.max(0, 1 - t * t)), rx = 0.077 * hs * sq * (1 + 0.42 * k), rz = 0.093 * hs * sq * (1 + 0.2 * k); return 0.012 - 0.012 * k + rz * Math.sqrt(Math.max(0, 1 - (x / rx) ** 2)); };
    const B0 = [0, 0, 0], ny = hy - 0.012 * hs;
    m.ellipsoid([0, ny + 0.012 * hs, face(0, ny + 0.012 * hs) + 0.002], [0.0095 * hs, 0.03 * hs, 0.012 * hs], 0, B0, { seg: 6, rings: 4 });            // nose bridge
    m.ellipsoid([0, ny - 0.016 * hs, face(0, ny - 0.016 * hs) + 0.008 * hs], [0.0135 * hs, 0.012 * hs, 0.014 * hs], 0, B0, { seg: 8, rings: 4 });       // nose tip
    for (const sd of [1, -1]) {
      const ex = sd * 0.031 * hs, ey = hy + 0.013 * hs, ez = face(ex, ey);
      m.ellipsoid([ex, ey, ez - 0.0035], [0.0125 * hs, 0.0062 * hs, 0.006], 16, B0, { seg: 8, rings: 3 });                                          // eye white
      m.ellipsoid([ex, ey, ez + 0.0005], [0.0052 * hs, 0.0056 * hs, 0.003], 7, B0, { seg: 6, rings: 3 });                                          // iris
      m.ellipsoid([ex, ey + 0.0185 * hs, face(ex, ey + 0.0185 * hs) - 0.002], [0.0165 * hs, 0.0036 * hs, 0.0055], 18, B0, { seg: 6, rings: 3 });  // eyebrow
      m.ellipsoid([sd * 0.0765 * hs, hy - 0.006 * hs, 0.002], [0.0095 * hs, 0.027 * hs, 0.017 * hs], 0, B0, { seg: 6, rings: 4 });                   // ear
    }
    const my = hy - 0.056 * hs; m.ellipsoid([0, my, face(0, my) - 0.0035], [(f ? 0.019 : 0.021) * hs, (f ? 0.0058 : 0.0042) * hs, 0.006], 17, B0, { seg: 8, rings: 3 });   // mouth
  }
  // hair and headwear
  const hair = o.hair || 'short', HR = [0.082 * hs, 0.108 * hs, 0.099 * hs];
  if (hair !== 'bald' && hair !== 'scarf') m.ellipsoid([0, hy + 0.012, -0.004], HR, 3, [0, 0, 0], { seg: 12, rings: 5, y0: 0.18, fn: (t) => ({ dz: -0.012 * (1 - t) }) });
  if (hair !== 'scarf') m.ellipsoid([0, hy - 0.012, -0.03 * hs], [0.08 * hs, 0.085 * hs, 0.072 * hs], 3, [0, 0, 0], { seg: 10, rings: 5 });
  if (hair === 'long') m.tubeY([{ y: hy + 0.03, rx: 0.086 * hs, rz: 0.06, cz: -0.055 }, { y: 1.52, rx: 0.095, rz: 0.05, cz: -0.07 }, { y: 1.38, rx: 0.085, rz: 0.03, cz: -0.095 }, { y: 1.3, rx: 0.05, rz: 0.015, cz: -0.1 }], 3, [0, 0, 0], { seg: 10 });
  if (hair === 'bob') m.tubeY([{ y: hy + 0.03, rx: 0.088 * hs, rz: 0.075, cz: -0.03 }, { y: 1.57, rx: 0.098, rz: 0.08, cz: -0.035 }, { y: 1.53, rx: 0.09, rz: 0.07, cz: -0.04 }], 3, [0, 0, 0], { seg: 10 });
  if (hair === 'pony') m.cyl([0, hy + 0.04, -0.095 * hs], [0, hy - 0.16, -0.15], 0.034, 0.012, 3, [0, 0, 0]);
  if (hair === 'bun') m.ellipsoid([0, hy + 0.07, -0.085 * hs], [0.044, 0.04, 0.044], 3, [0, 0, 0], { seg: 8, rings: 4 });
  if (hair === 'scarf') { m.ellipsoid([0, hy + 0.004, -0.02], [0.09, 0.118, 0.1], 6, [0, 0, 0], { seg: 12, rings: 7 }); m.ellipsoid([0, hy - 0.115, 0.06], [0.03, 0.022, 0.025], 6, [0, 0, 0], { seg: 6, rings: 3 }); }
  if (o.hat === 'cap') { m.ellipsoid([0, hy + 0.02, 0.0], [0.086 * hs, 0.1 * hs, 0.1 * hs], 6, [0, 0, 0], { seg: 12, rings: 4, y0: 0.42 }); m.box([0, hy + 0.062 * hs, 0.125 * hs], [0.13, 0.012, 0.09], 6, [0, 0, 0]); }
  if (o.hat === 'flat') { m.ellipsoid([0, hy + 0.055, 0.012], [0.095, 0.05, 0.11], 6, [0, 0, 0], { seg: 12, rings: 4, y0: 0 }); m.box([0, hy + 0.058, 0.12], [0.12, 0.012, 0.05], 6, [0, 0, 0]); }
  if (o.hat === 'helmet') m.ellipsoid([0, hy + 0.03, -0.005], [0.095, 0.1, 0.118], 6, [0, 0, 0], { seg: 12, rings: 5, y0: 0.05 });
  m.ellipsoid([0, hy + 0.018, -0.004], [0.087 * hs, 0.112 * hs, 0.103 * hs], 13, [0, 0, 0], { seg: 12, rings: 5, y0: 0.22 });   // winter beanie
  m.tubeY([{ y: 1.585, rx: 0.07, rz: 0.075 }, { y: 1.55, rx: 0.082, rz: 0.086 }, { y: 1.5, rx: 0.08, rz: 0.084 }], 13, [0, 0, 0], { seg: 10, cap0: false, cap1: false }); // winter scarf
  // arms
  for (const sd of [1, -1]) {
    const x = sd * (shW + 0.022);
    m.tubeY([{ y: SH + 0.05, cx: x - sd * 0.04, rx: 0.01, rz: 0.014 }, { y: SH + 0.04, cx: x - sd * 0.034, rx: 0.03 * lw, rz: 0.038 * lw }, { y: SH + 0.012, cx: x - sd * 0.02, rx: 0.045 * lw, rz: 0.052 * lw }, { y: SH - 0.04, cx: x - sd * 0.006, rx: 0.047 * lw * B, rz: 0.054 * lw * B }, { y: SH - 0.11, cx: x, rx: 0.045 * lw * B, rz: 0.05 * lw * B }, { y: 1.3, cx: x, rx: 0.042 * lw, rz: 0.046 * lw }], 1, [3 * sd, SH, EL], { seg: 10, cap1: false, sub: false });
    m.tubeY([{ y: 1.3, cx: x, rx: 0.042 * lw, rz: 0.046 * lw }, { y: EL, cx: x, rx: 0.037 * lw, rz: 0.04 * lw }], 10, [3 * sd, SH, EL], { seg: 10, cap0: false });
    m.tubeY([{ y: EL + 0.01, cx: x, rx: 0.037 * lw, rz: 0.04 * lw }, { y: EL - 0.1, cx: x, rx: 0.036 * lw, rz: 0.04 * lw }, { y: WR, cx: x, rx: 0.027 * lw, rz: 0.03 * lw }], 10, [4 * sd, SH, EL], { seg: 10 });
    if (!hi) m.ellipsoid([x, WR - 0.065, 0.008], [0.028, 0.07, 0.04], 0, [4 * sd, SH, EL], { seg: 6, rings: 4 });
    else {
      const HB = [4 * sd, SH, EL], k = kid ? 1.08 : (f ? 0.92 : 1);
      m.ellipsoid([x, WR - 0.042, 0.008], [0.019 * k, 0.046 * k, 0.037 * k], 0, HB, { seg: 8, rings: 4 });                       // palm
      m.ellipsoid([x - sd * 0.004, WR - 0.105 * k, 0.014], [0.015 * k, 0.04 * k, 0.03 * k], 0, HB, { seg: 8, rings: 4 });        // fingers
      m.cyl([x - sd * 0.006, WR - 0.03, 0.036 * k], [x - sd * 0.012, WR - 0.088 * k, 0.056 * k], 0.0105 * k, 0.0075 * k, 0, HB, 5);  // thumb
    }
  }
  // clothing shapes
  if (skirt) { const hem = o.hem ?? 0.52; m.tubeY([{ y: 1.035, rx: waistW * 1.05, rz: 0.105 * B }, { y: 0.9, rx: hipW * 1.06, rz: 0.125 * B }, { y: hem, rx: hipW * 1.06 + (0.9 - hem) * 0.14, rz: 0.125 + (0.9 - hem) * 0.2 }], o.bottom === 'dress' ? 1 : 2, [0, 0, 0], { seg: 12, cap0: false, cap1: false }); }
  { const hem = o.coat ?? (f ? 0.6 : 0.72); m.tubeY([{ y: 1.04, rx: waistW * 1.07, rz: 0.108 * B + (o.belly || 0) * 0.6, cz: (o.belly || 0) * 0.5 }, { y: 0.92, rx: hipW * 1.08, rz: 0.128 * B }, { y: hem, rx: hipW * 1.1 + 0.015, rz: 0.14 * B }], 12, [0, 0, 0], { seg: 12, cap0: false, cap1: false }); }
  if (o.bag === 'backpack') { m.ellipsoid([0, 1.26, -0.165], [0.125, 0.17, 0.075], 5, [0, 0, 0], { seg: 10, rings: 5 }); for (const sd of [1, -1]) m.cyl([sd * 0.11, 1.44, -0.07], [sd * 0.12, 1.2, -0.11], 0.018, 0.018, 5, [0, 0, 0], 5); }
  if (o.bag === 'handbag') { m.box([-(shW + 0.05), 0.98, 0.02], [0.07, 0.2, 0.26], 5, [0, 0, 0]); m.cyl([-(shW - 0.02), 1.47, 0], [-(shW + 0.05), 1.08, 0.02], 0.009, 0.009, 5, [0, 0, 0], 4); }
  if (o.bag === 'shopping') m.box([shW + 0.03, 0.62, 0.02], [0.09, 0.3, 0.26], 5, [4, SH, EL]);
  if (o.cane) m.cyl([shW + 0.03, WR - 0.07, 0.06], [shW + 0.05, 0.0, 0.16], 0.011, 0.009, 7, [4, SH, EL], 5);
  // umbrella (shown only in the rain) held over the head by the "-" arm
  m.ellipsoid([-0.08, 1.86, 0.1], [0.56, 0.26, 0.56], 14, [0, 0, 0], { seg: 14, rings: 4, y0: 0.3 });
  m.cyl([-0.14, 1.22, 0.2], [-0.08, 2.1, 0.1], 0.008, 0.008, 15, [0, 0, 0], 4);
  // hunched back for the elderly
  if (o.hunch) {
    const a = o.hunch;
    for (let i = 0; i < m.count; i++) {
      const bt = Math.abs(m.bone[3 * i]); if (bt > 0.5 && bt < 2.5) continue;
      const y = m.pos[3 * i + 1], z = m.pos[3 * i + 2]; if (y < 1.05) continue;
      const k = a * Math.min(1, (y - 1.05) / 0.45), c = Math.cos(k), s = Math.sin(k), dy = y - 1.05;
      m.pos[3 * i + 1] = 1.05 + dy * c - z * s * 0.5; m.pos[3 * i + 2] = z * c + dy * s;
    }
  }
  return m;
}

// ---------------------------------------------------------------- props
function stroller(m) {
  const P = [7, 0, 0];
  m.box([0, 0.72, 0.9], [0.42, 0.26, 0.74], 5, P); m.ellipsoid([0, 0.84, 0.68], [0.21, 0.22, 0.3], 5, P, { seg: 10, rings: 4, y0: 0 });
  m.box([0, 0.86, 1.0], [0.38, 0.03, 0.5], 8, P);
  for (const sx of [-0.25, 0.25]) {
    for (const z of [0.6, 1.2]) m.cyl([sx - 0.02, 0.13, z], [sx + 0.02, 0.13, z], 0.13, 0.13, 7, P, 10);
    m.cyl([sx * 0.8, 1.06, 0.47], [sx * 0.8, 0.6, 0.72], 0.012, 0.012, 8, P, 4); m.cyl([sx * 0.8, 0.6, 0.72], [sx, 0.13, 1.2], 0.012, 0.012, 8, P, 4); m.cyl([sx * 0.8, 0.6, 0.72], [sx, 0.13, 0.6], 0.012, 0.012, 8, P, 4);
  }
  m.cyl([-0.2, 1.06, 0.47], [0.2, 1.06, 0.47], 0.014, 0.014, 7, P, 5);
}
function bicycle(m, part = 5) {
  const P = [7, 0, 0]; const wheel = (z) => { m.tube(Array.from({ length: 2 }, (_, k) => ({ c: [k ? 0.018 : -0.018, 0.34, z], u: [0, 0.34, 0], v: [0, 0, 0.34] })), 7, P, { seg: 16, cap0: false, cap1: false }); m.tube([{ c: [-0.018, 0.34, z], u: [0, 0.34, 0], v: [0, 0, 0.34] }, { c: [-0.018, 0.34, z], u: [0, 0.3, 0], v: [0, 0, 0.3] }], 7, P, { seg: 16, cap0: false, cap1: false }); m.tube([{ c: [0.018, 0.34, z], u: [0, 0.3, 0], v: [0, 0, 0.3] }, { c: [0.018, 0.34, z], u: [0, 0.34, 0], v: [0, 0, 0.34] }], 7, P, { seg: 16, cap0: false, cap1: false }); for (let k = 0; k < 6; k++) { const a = k * Math.PI / 3; m.cyl([0, 0.34 + 0.31 * Math.cos(a), z + 0.31 * Math.sin(a)], [0, 0.34 - 0.31 * Math.cos(a), z - 0.31 * Math.sin(a)], 0.004, 0.004, 8, P, 3); } };
  wheel(-0.47); wheel(0.6);
  const bb = [0, 0.29, 0.1], seat = [0, 0.86, -0.1], head = [0, 0.88, 0.46], rear = [0, 0.34, -0.47], front = [0, 0.34, 0.6];
  const T = (a, b, r = 0.016) => m.cyl(a, b, r, r, part, P, 5);
  T(bb, seat); T(bb, head, 0.019); T(seat, head); T(bb, rear, 0.012); T(seat, rear, 0.011); T(head, front, 0.014);
  T(seat, [0, 0.93, -0.12], 0.012); m.box([0, 0.945, -0.13], [0.13, 0.035, 0.24], 7, P);
  T(head, [0, 1.0, 0.44], 0.012); m.cyl([-0.26, 1.0, 0.43], [0.26, 1.0, 0.43], 0.012, 0.012, 7, P, 5);
  m.cyl([-0.09, 0.29, 0.1], [0.09, 0.29, 0.1], 0.02, 0.02, 7, P, 6);
}
function skateboard(m) {
  const from = m.count, P = [7, 0, 0];
  m.box([0, -0.035, 0], [0.2, 0.016, 0.8], 5, P); m.box([0, -0.03, 0.42], [0.18, 0.016, 0.08], 5, P); m.box([0, -0.03, -0.42], [0.18, 0.016, 0.08], 5, P);
  for (const z of [-0.26, 0.26]) for (const x of [-0.08, 0.08]) m.cyl([x - 0.015, -0.082, z], [x + 0.015, -0.082, z], 0.028, 0.028, 8, P, 8);
  m.xform(from, { yaw: 1.25 });
}
export function buildDog(size = 1) {
  const m = new MB(), s = size, B0 = [0, 0, 0];
  m.tubeZ([{ z: -0.31 * s, cy: 0.37 * s, rx: 0.07 * s, ry: 0.08 * s }, { z: -0.22 * s, cy: 0.38 * s, rx: 0.1 * s, ry: 0.11 * s }, { z: 0.05 * s, cy: 0.37 * s, rx: 0.1 * s, ry: 0.115 * s }, { z: 0.24 * s, cy: 0.39 * s, rx: 0.105 * s, ry: 0.125 * s }, { z: 0.33 * s, cy: 0.42 * s, rx: 0.075 * s, ry: 0.09 * s }], 1, B0, { seg: 10 });
  m.cyl([0, 0.44 * s, 0.3 * s], [0, 0.58 * s, 0.42 * s], 0.07 * s, 0.055 * s, 1, B0, 8);
  m.ellipsoid([0, 0.61 * s, 0.45 * s], [0.068 * s, 0.07 * s, 0.085 * s], 1, B0, { seg: 8, rings: 5 });
  m.ellipsoid([0, 0.585 * s, 0.55 * s], [0.036 * s, 0.035 * s, 0.065 * s], 1, B0, { seg: 8, rings: 4 }); m.ellipsoid([0, 0.595 * s, 0.61 * s], [0.016 * s, 0.014 * s, 0.014 * s], 7, B0, { seg: 6, rings: 3 });
  for (const sd of [1, -1]) { m.ellipsoid([sd * 0.06 * s, 0.63 * s, 0.42 * s], [0.02 * s, 0.05 * s, 0.035 * s], 1, B0, { seg: 6, rings: 3 }); m.ellipsoid([sd * 0.03 * s, 0.63 * s, 0.52 * s], [0.009 * s, 0.009 * s, 0.006 * s], 7, B0, { seg: 5, rings: 2 }); }
  m.cyl([0, 0.44 * s, -0.31 * s], [0, 0.6 * s, -0.44 * s], 0.022 * s, 0.01 * s, 1, B0, 5);
  m.tubeY([{ y: 0.52 * s, rx: 0.062 * s, rz: 0.062 * s, cz: 0.36 * s }, { y: 0.5 * s, rx: 0.064 * s, rz: 0.064 * s, cz: 0.345 * s }], 5, B0, { seg: 8, cap0: false, cap1: false });
  const leg = (x, z, sg) => m.tubeY([{ y: 0.38 * s, cx: x, cz: z, rx: 0.04 * s, rz: 0.045 * s }, { y: 0.2 * s, cx: x, cz: z, rx: 0.026 * s, rz: 0.03 * s }, { y: 0.03 * s, cx: x, cz: z + 0.01 * s, rx: 0.022 * s, rz: 0.03 * s }, { y: 0, cx: x, cz: z + 0.015 * s, rx: 0.024 * s, rz: 0.034 * s }], 1, [sg, 0.36 * s, 0], { seg: 6 });
  leg(0.07 * s, 0.24 * s, 1); leg(-0.07 * s, 0.24 * s, -1); leg(0.07 * s, -0.24 * s, -1); leg(-0.07 * s, -0.24 * s, 1);
  return m;
}

// ---------------------------------------------------------------- catalogue
// mode: 0 walk 1 idle 2 run 3 cycle 4 sit 5 skate 6 push 7 leash 8 ride (motorbike) 9 quadruped
export const PEOPLE = [
  { id: 'man', w: 16, speed: 1.35, scale: 1.0, opt: { sex: 'm', hair: 'short' } },
  { id: 'man2', w: 9, speed: 1.3, scale: 1.03, opt: { sex: 'm', hair: 'short', build: 1.14, belly: 0.035, bag: 'backpack' } },
  { id: 'man3', w: 6, speed: 1.4, scale: 0.98, opt: { sex: 'm', hair: 'bald', hat: 'cap', bag: 'shopping' } },
  { id: 'woman', w: 14, speed: 1.3, scale: 0.94, opt: { sex: 'f', hair: 'bob', bag: 'handbag' } },
  { id: 'woman2', w: 8, speed: 1.25, scale: 0.93, opt: { sex: 'f', hair: 'long', bottom: 'skirt', hem: 0.5, bag: 'handbag' } },
  { id: 'woman3', w: 6, speed: 1.2, scale: 0.95, opt: { sex: 'f', hair: 'bun', build: 1.12, bag: 'shopping' } },
  { id: 'youngwoman', w: 9, speed: 1.4, scale: 0.93, opt: { sex: 'f', hair: 'pony', build: 0.93, bag: 'backpack' } },
  { id: 'youngwoman2', w: 5, speed: 1.4, scale: 0.92, opt: { sex: 'f', hair: 'long', build: 0.93, bottom: 'dress', hem: 0.58 } },
  { id: 'oldwoman', w: 8, speed: 0.8, scale: 0.88, old: 1, opt: { sex: 'f', hair: 'scarf', build: 1.1, bottom: 'skirt', hem: 0.38, hunch: 0.2, bag: 'shopping', coat: 0.5 } },
  { id: 'oldman', w: 6, speed: 0.85, scale: 0.95, old: 1, opt: { sex: 'm', hair: 'bald', hat: 'flat', build: 1.08, belly: 0.03, hunch: 0.14, cane: 1 } },
  { id: 'teen', w: 6, speed: 1.4, scale: 0.9, opt: { sex: 'm', hair: 'short', build: 0.9, hat: 'cap', bag: 'backpack' } },
  { id: 'child', w: 5, speed: 1.15, scale: 0.68, kid: 1, opt: { sex: 'm', hair: 'short', kid: 1, bag: 'backpack' } },
  { id: 'girl', w: 4, speed: 1.15, scale: 0.66, kid: 1, opt: { sex: 'f', hair: 'pony', kid: 1, bottom: 'skirt', hem: 0.56, bag: 'backpack' } },
  { id: 'boy2', w: 3, speed: 1.3, scale: 0.8, kid: 1, opt: { sex: 'm', hair: 'short', kid: 1, hat: 'cap', bag: 'backpack', head: 1.1 } },
  { id: 'girl2', w: 3, speed: 1.25, scale: 0.78, kid: 1, opt: { sex: 'f', hair: 'long', kid: 1, bag: 'backpack', head: 1.1 } },
  { id: 'toddler', w: 1, speed: 0.75, scale: 0.5, kid: 1, opt: { sex: 'm', hair: 'short', kid: 1, head: 1.32 } },
  { id: 'man4', w: 7, speed: 1.35, scale: 1.02, opt: { sex: 'm', hair: 'short', build: 1.06, coat: 0.6 } },
  { id: 'woman4', w: 6, speed: 1.3, scale: 0.95, opt: { sex: 'f', hair: 'long', bottom: 'dress', hem: 0.46, bag: 'handbag' } },
  { id: 'teen2', w: 5, speed: 1.45, scale: 0.88, opt: { sex: 'f', hair: 'pony', build: 0.9, bag: 'backpack' } },
  { id: 'oldman2', w: 4, speed: 0.9, scale: 0.96, old: 1, opt: { sex: 'm', hair: 'short', hat: 'flat', build: 1.15, belly: 0.05, hunch: 0.1, bag: 'shopping' } },
  { id: 'dogwalker', w: 6, speed: 1.05, scale: 1.0, mode: 7, dog: 1, opt: { sex: 'm', hair: 'short', hat: 'cap' } },
  { id: 'dogwalker2', w: 4, speed: 1.0, scale: 0.94, mode: 7, dog: 1, opt: { sex: 'f', hair: 'pony' } },
  { id: 'stroller', w: 4, speed: 1.1, scale: 0.94, mode: 6, opt: { sex: 'f', hair: 'long' }, prop: stroller },
  { id: 'stroller2', w: 2, speed: 1.1, scale: 1.0, mode: 6, opt: { sex: 'm', hair: 'short' }, prop: stroller },
  { id: 'jogger', w: 3, speed: 2.9, scale: 0.98, mode: 2, sport: 1, opt: { sex: 'm', hair: 'short', build: 0.94 } },
  { id: 'jogger2', w: 2, speed: 2.6, scale: 0.93, mode: 2, sport: 1, opt: { sex: 'f', hair: 'pony', build: 0.92 } },
  { id: 'cyclist', w: 5, speed: 5.2, scale: 1.0, mode: 3, bike: 1, opt: { sex: 'm', hair: 'short', hat: 'helmet', bag: 'backpack' }, prop: bicycle },
  { id: 'cyclist2', w: 3, speed: 4.4, scale: 0.94, mode: 3, bike: 1, opt: { sex: 'f', hair: 'pony' }, prop: bicycle },
  { id: 'skater', w: 1.5, speed: 3.0, scale: 0.74, mode: 5, kid: 1, yawOff: -1.25, yOff: 0.11, opt: { sex: 'm', hair: 'short', kid: 1, hat: 'cap', head: 1.14 }, prop: skateboard },
];
export function personGeometry(t, lod = 1) { const m = buildHuman(t.opt, lod); if (t.prop) t.prop(m); return m.geometry(); }

// ---------------------------------------------------------------- pose (kept in step with the shader below)
export function poseAngles(mode, ph, amp = 1, time = 0, sd = 1) {
  let hip = 0, knee = 0, sh = 0, el = 0.12, lean = 0, bob = 0;
  const walk = () => { hip = 0.5 * amp * Math.sin(ph); knee = -1.0 * amp * Math.pow(Math.max(0, Math.cos(ph + 0.35)), 1.4) - 0.05; sh = -0.4 * amp * Math.sin(ph); el = 0.2 + 0.25 * amp * Math.max(0, -Math.sin(ph)); lean = 0.03; bob = 0.02 * amp * Math.cos(2 * ph); };
  if (mode === 0) walk();
  else if (mode === 1) { sh = 0.03 * Math.sin(time * 0.7 + ph); }
  else if (mode === 2) { hip = 0.85 * Math.sin(ph) + 0.12; knee = -1.7 * Math.pow(Math.max(0, Math.cos(ph + 0.5)), 1.2) - 0.25; sh = -0.9 * Math.sin(ph); el = 1.45; lean = 0.16; bob = 0.05 * Math.cos(2 * ph); }
  else if (mode === 3) { hip = 1.02 + 0.4 * Math.sin(ph); knee = -1.22 - 0.52 * Math.sin(ph - 0.9); sh = 0.98; el = 0.22; lean = 0.42; }
  else if (mode === 4) { hip = 1.5; knee = -1.5; sh = 0.3; el = 0.85; lean = -0.06; }
  else if (mode === 5) { const push = Math.pow(Math.max(0, Math.sin(ph)), 3); if (sd > 0) { hip = 0.28; knee = -0.5; sh = 0.4; } else { hip = -0.1 - 0.55 * push; knee = -0.3 - 0.25 * push; sh = -0.35; } el = 0.5; lean = 0.12; }
  else if (mode === 6) { walk(); sh = 0.52; el = 0.78; lean = 0.06; }
  else if (mode === 7) { walk(); if (sd < 0) { sh = 0.32; el = 0.55; } }
  else if (mode === 8) { hip = 1.25; knee = -1.45; sh = 1.25; el = 0.35; lean = 0.5; }
  else if (mode === 10) { hip = 1.4; knee = -1.35; sh = 0.85; el = 0.6; lean = 0.12; }
  else if (mode === 9) { hip = 0.55 * amp * Math.sin(ph); bob = 0.008 * Math.cos(2 * ph); }
  else if (mode === 11) { if (sd > 0) { sh = 0.5; el = 2.3; } else sh = 0.03 * Math.sin(time * 0.7 + ph); }
  return { hip, knee, sh, el, lean, bob };
}
// CPU version of the animation, for static exports and riders merged into vehicles
export function bakePose(geo, mode, phase, { amp = 1, umbrellaArm = false } = {}) {
  const g = geo.clone(); const P = g.attributes.position, Bn = g.attributes.aBone;
  const rot = (p, py, a) => { const dy = p[1] - py, dz = p[2], c = Math.cos(a), s = Math.sin(a); p[1] = py + dy * c + dz * s; p[2] = dz * c - dy * s; };
  for (let i = 0; i < P.count; i++) {
    const b = Bn.getX(i), bt = Math.abs(b), sd = b < 0 ? -1 : 1; const ph = phase + (sd < 0 ? Math.PI : 0);
    const A = poseAngles(mode, ph, amp, 0, sd); const p = [P.getX(i), P.getY(i), P.getZ(i)];
    if (umbrellaArm && sd < 0) { A.sh = 0.25; A.el = 1.9; }
    if (bt > 0.5 && bt < 2.5) { if (bt > 1.5) rot(p, Bn.getZ(i), A.knee); rot(p, Bn.getY(i), A.hip); if (mode === 5) p[0] += Math.sign(p[0]) * 0.14 * Math.max(0, 1 - p[1] / HIP); }
    else if (bt > 2.5 && bt < 4.5) { if (bt > 3.5) rot(p, Bn.getZ(i), A.el); rot(p, Bn.getY(i), A.sh); }
    if ((bt < 0.5 || bt > 2.5) && bt < 6.5 && mode !== 9) rot(p, HIP, -A.lean);
    if (bt < 6.5) p[1] += A.bob;
    P.setXYZ(i, p[0], p[1], p[2]);
  }
  g.computeVertexNormals();
  return g;
}

// ---------------------------------------------------------------- material
const ANIM_HEAD = /* glsl */`
attribute vec3 aBone; attribute float aPart; attribute vec4 iA;
void pRot(inout vec3 p, inout vec3 n, float py, float a){ float c = cos(a), s = sin(a); float dy = p.y - py, dz = p.z; p.y = py + dy * c + dz * s; p.z = dz * c - dy * s; n = vec3(n.x, n.y * c + n.z * s, n.z * c - n.y * s); }
void pYaw(inout vec3 p, inout vec3 n, float a){ float c = cos(a), s = sin(a); p = vec3(p.x * c + p.z * s, p.y, p.z * c - p.x * s); n = vec3(n.x * c + n.z * s, n.y, n.z * c - n.x * s); }
// One leg through a walking stride, t = 0 at heel strike: 60 % of the stride on the ground, 40 % swinging. On the ground the foot
// moves back under the hip at the speed of the walk (so it does not slide): the hip angle is solved for that. Returns the hip and
// knee angles, the pitch of the foot against the ground (toes down positive) and how far below the hip the leg reaches.
vec4 gait(float ph) {
  float t = fract(ph / 6.2831853), hip, knee, pa; const float L1 = 0.43, L2 = 0.51, XF = 0.50, XB = -0.338;
  if (t < 0.6) {
    float s = t / 0.6, x = mix(XF, XB, s), off = smoothstep(0.72, 1.0, s);
    knee = -(0.05 + 0.2 * sin(3.14159 * clamp(s * 2.6, 0., 1.)) + 0.5 * off);           // gives as the weight comes on, unlocks at heel-off
    float A = L1 + L2 * cos(knee), B = L2 * sin(knee), R = sqrt(A * A + B * B); hip = asin(clamp(x / R, -1., 1.)) - atan(B, A);
    pa = -0.26 * (1. - smoothstep(0., 0.13, s)) + 0.62 * off;                             // lands on the heel, leaves over the toes
  } else {
    float u = (t - 0.6) / 0.4, e = u * u * (3. - 2. * u);
    float k1 = -0.55, A1 = L1 + L2 * cos(k1), B1 = L2 * sin(k1), h1 = asin(clamp(XB / sqrt(A1 * A1 + B1 * B1), -1., 1.)) - atan(B1, A1);
    float k0 = -0.05, A0 = L1 + L2 * cos(k0), B0 = L2 * sin(k0), h0 = asin(clamp(XF / sqrt(A0 * A0 + B0 * B0), -1., 1.)) - atan(B0, A0);
    hip = mix(h1, h0 + 0.05 * sin(3.14159 * u), e);
    knee = -(0.05 + 0.5 * (1. - u) * (1. - u) + 0.86 * pow(sin(3.14159 * pow(u, 0.8)), 1.15));
    pa = mix(0.62, -0.26, smoothstep(0., 0.85, u));
  }
  float reach = L1 * cos(hip) + L2 * cos(hip + knee) + 0.15 * max(0., sin(pa)) - 0.07 * max(0., sin(-pa));
  return vec4(hip, knee, pa, reach);
}
`;
const ANIM_BODY = /* glsl */`
  vec3 pp = transformed; vec3 pn = normal;
  {
    float bt = abs(aBone.x); float sd = aBone.x < 0. ? -1. : 1.;
    float ph = iA.x + (sd < 0. ? 3.14159265 : 0.); float mode = iA.y; float amp = iA.w;
    float fl = iA.z;
    float hip = 0., knee = 0., sh = 0., el = 0.12, lean = 0., bob = 0.;
    bool walking = mode < 0.5 || (mode > 5.5 && mode < 7.5);
    float foot = 0., rise = 0., sway = 0., yawP = 0., yawS = 0., headYaw = 0., breath = 0.; bool idle = false;
    if (walking) {
      vec4 gA = gait(iA.x), gB = gait(iA.x + 3.14159265), g = sd > 0. ? gA : gB;
      hip = g.x; knee = g.y; foot = -g.z - (g.x + g.y); rise = max(gA.w, gB.w) - 0.94;
      float c = cos(ph), w = 0.75 + 0.25 * amp;
      sh = -0.33 * w * c - 0.04; el = 0.2 + 0.34 * w * max(0., -c); lean = 0.035;
      sway = 0.022 * sin(iA.x - 0.35); yawP = 0.085 * cos(iA.x); yawS = -0.1 * w * cos(iA.x);
    }
    if (mode > 0.5 && mode < 1.5 || mode > 10.5) {
      // standing: the weight shifts from leg to leg, the chest breathes, the head looks about, now and then a hand talks
      idle = true; float q = uTime * 0.31 + iA.x * 1.7, sft = sin(q); sway = 0.02 * sft; sh = 0.03 * sin(uTime * 0.7 + ph);
      knee = -0.16 * max(0., -sd * sft); hip = 0.07 * max(0., -sd * sft);
      headYaw = 0.34 * sin(uTime * 0.21 + iA.x * 3.1) * smoothstep(0.2, 0.8, abs(sin(uTime * 0.07 + iA.x)));
      breath = 0.012 * sin(uTime * 1.5 + iA.x);
      float talk = smoothstep(0.72, 0.95, sin(uTime * 0.43 + iA.x * 5.3)) * step(0.5, fract(iA.x * 7.31));
      if (sd > 0. && mode < 1.5) { sh += 0.34 * talk; el = 0.12 + 1.25 * talk * (0.8 + 0.2 * sin(uTime * 5.)); }
    }
    else if (mode > 1.5 && mode < 2.5) { hip = 0.85 * sin(ph) + 0.12; knee = -1.7 * pow(max(0., cos(ph + 0.5)), 1.2) - 0.25; sh = -0.9 * sin(ph); el = 1.45; lean = 0.16; bob = 0.05 * cos(2. * ph); }
    else if (mode > 2.5 && mode < 3.5) { hip = 1.02 + 0.4 * sin(ph); knee = -1.22 - 0.52 * sin(ph - 0.9); sh = 0.98; el = 0.22; lean = 0.42; }
    else if (mode > 3.5 && mode < 4.5) { hip = 1.5; knee = -1.5; sh = 0.3; el = 0.85; lean = -0.06; }
    else if (mode > 4.5 && mode < 5.5) { float push = pow(max(0., sin(ph)), 3.); if (sd > 0.) { hip = 0.28; knee = -0.5; sh = 0.4; } else { hip = -0.1 - 0.55 * push; knee = -0.3 - 0.25 * push; sh = -0.35; } el = 0.5; lean = 0.12; }
    else if (mode > 5.5 && mode < 6.5) { sh = 0.52; el = 0.78; lean = 0.06; }
    else if (mode > 6.5 && mode < 7.5) { if (sd < 0.) { sh = 0.32; el = 0.55; } }
    else if (mode > 10.5) { if (sd > 0.) { sh = 0.5; el = 2.3; } else sh = 0.03 * sin(uTime * 0.7 + ph); }     // on the phone
    else if (mode > 8.5) { hip = 0.55 * amp * sin(ph); knee = 0.; lean = 0.; bob = 0.008 * cos(2. * ph); }
    bool umb = mod(floor(fl / 16.), 2.) > 0.5 && uRain > 0.25;
    if (umb && sd < 0. && mode < 1.5) { sh = 0.25; el = 1.9; }
    if (bt > 0.5 && bt < 2.5) { if (bt > 1.5) { if (transformed.y < 0.115 && (walking || idle)) { pp.z -= 0.0; pRot(pp, pn, 0.085, foot); } pRot(pp, pn, aBone.z, knee); } pRot(pp, pn, aBone.y, hip); if (mode > 4.5 && mode < 5.5) pp.x += sign(pp.x) * 0.14 * max(0., 1. - pp.y / 0.94); }
    else if (bt > 2.5 && bt < 4.5) { if (bt > 3.5) pRot(pp, pn, aBone.z, el); pRot(pp, pn, aBone.y, sh); }
    if ((bt < 0.5 || bt > 2.5) && bt < 6.5 && mode < 8.5) pRot(pp, pn, 0.94, -lean);
    if (bt < 6.5) pp.y += bob + rise;
    if (walking || idle) {
      float hgt = transformed.y;
      // the pelvis turns with the leg that swings forward, the shoulders against it; the head keeps looking ahead
      float yw = mix(yawP * smoothstep(0.45, 0.94, hgt), yawS, smoothstep(0.98, 1.44, hgt)) * (1. - smoothstep(1.5, 1.6, hgt)); if (bt > 4.5) yw = 0.;
      if (yw != 0.) pYaw(pp, pn, yw);
      if (bt < 0.5 && hgt > 1.535) pYaw(pp, pn, headYaw);
      if (bt < 4.5) pp.x += sway * smoothstep(0.08, 0.9, hgt);
      if (bt < 0.5 && hgt > 1.05 && hgt < 1.5) pp.z += breath * (pp.z > 0. ? 1. : 0.3) * smoothstep(1.05, 1.3, hgt);
    }
    float pt = aPart;
    bool hidden = (pt > 11.5 && pt < 12.5 && mod(floor(fl / 4.), 2.) < 0.5) || (pt > 12.5 && pt < 13.5 && mod(floor(fl / 8.), 2.) < 0.5) || (pt > 13.5 && pt < 15.5 && !umb);
    if (hidden) pp = vec3(0.);
  }
  transformed = pp;
`;
export function peopleMaterial(U) {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, metalness: 0 });
  m.name = 'people';
  patch(m, { uTime: U.uTime, uRain: U.uRain, uSnow: U.uSnow }, {
    vertHead: ANIM_HEAD + 'attribute vec3 iC1; attribute vec3 iC2; attribute vec3 iC3; attribute vec3 iC4; attribute vec4 iM; varying vec3 vCol; varying vec3 vC2; varying vec3 vOP; varying vec4 vK;',
    beginVertex: ANIM_BODY + /* glsl */`
      {
        float pt = aPart; float fl = iA.z; vec3 c;
        bool longSl = mod(fl, 2.) > 0.5, longLeg = mod(floor(fl / 2.), 2.) > 0.5;
        vec3 skin = mix(vec3(0.72, 0.45, 0.32), vec3(0.3, 0.16, 0.1), iM.x);
        vec3 acc2 = clamp(iC4.gbr * 0.75 + 0.12, 0., 1.);
        float kind = 0.;      // 0 other, 1 top fabric, 2 bottom fabric, 3 skin, 4 hair, 5 knit
        if (pt < 0.5) { c = skin; kind = 3.; } else if (pt < 1.5) { c = iC1; kind = 1.; } else if (pt < 2.5) { c = iC2; kind = 2.; } else if (pt < 3.5) { c = iC3; kind = 4.; }
        else if (pt < 4.5) c = vec3(0.06 + 0.3 * iM.y, 0.05 + 0.27 * iM.y, 0.05 + 0.24 * iM.y); else if (pt < 5.5) c = iC4; else if (pt < 6.5) { c = acc2; kind = 5.; }
        else if (pt < 7.5) c = vec3(0.03); else if (pt < 8.5) c = vec3(0.62);
        else if (pt < 10.5) { c = longSl ? iC1 : skin; kind = longSl ? 1. : 3.; }
        else if (pt < 11.5) { if (longLeg) { c = iC2; kind = 2.; } else if (iM.z > 0.5) c = vec3(0.09, 0.08, 0.09); else { c = skin; kind = 3.; } }
        else if (pt < 12.5) { c = iC1; kind = 1.; } else if (pt < 13.5) { c = acc2; kind = 5.; } else if (pt < 14.5) c = mix(iC4, vec3(0.06), step(0.5, iM.w));
        else if (pt < 15.5) c = vec3(0.05); else if (pt < 16.5) c = vec3(0.82, 0.8, 0.76); else if (pt < 17.5) c = mix(skin * vec3(0.78, 0.5, 0.5), skin * 0.8, 0.3); else c = iC3 * 0.7;
        vCol = c; vC2 = acc2; vOP = position; vK = vec4(kind, mod(floor(fl / 32.), 8.), pt, iA.x);
        vec3 tn = pn; mat3 im = mat3(instanceMatrix); tn /= vec3(dot(im[0], im[0]), dot(im[1], im[1]), dot(im[2], im[2])); tn = im * tn;
        vNormal = normalize(normalMatrix * tn);
      }`,
    fragHead: 'varying vec3 vCol; varying vec3 vC2; varying vec3 vOP; varying vec4 vK; float gRgh = 0.85;',
    color: /* glsl */`
      {
        vec3 c = vCol; float kind = floor(vK.x + 0.5), pat = floor(vK.y + 0.5);
        float lum = dot(c, vec3(0.3, 0.6, 0.1));
        if (kind > 0.5 && kind < 1.5) {
          // garment patterns: 1 hoops, 2 fine stripes, 3 check, 4 chest band, 5 two-tone sleeves
          float body = step(abs(vOP.x), 0.2);
          if (pat > 0.5 && pat < 1.5) c = mix(c, mix(vec3(0.92), vec3(0.08), step(0.5, lum)), 0.75 * step(0.55, fract(vOP.y * 11.)));
          else if (pat < 2.5 && pat > 1.5) c *= 0.82 + 0.18 * step(0.5, fract(vOP.x * 70.));
          else if (pat < 3.5 && pat > 2.5) { float a = step(0.5, fract(vOP.y * 16.)), b = step(0.5, fract(atan(vOP.x, vOP.z) * 5.1)); c = mix(c, vC2, 0.45 * abs(a - b)) * (0.86 + 0.14 * a * b); }
          else if (pat < 4.5 && pat > 3.5) c = mix(c, vC2, body * step(1.24, vOP.y) * step(vOP.y, 1.34));
          else if (pat < 5.5 && pat > 4.5) c = mix(c, vC2, 1. - body);
          c *= 0.93 + 0.14 * vnoise(vOP.xy * 420. + vOP.z * 300.); gRgh = 0.92;
          // the cut of the garment: a collar, a placket with buttons or a zip down the front, cuffs and a hem
          float ptc = vK.z, arm = step(8.5, ptc) * step(ptc, 10.5), front = step(0.02, vOP.z) * (1. - arm), open = step(0.5, fract(vK.w * 3.17));
          float collar = smoothstep(1.455, 1.47, vOP.y) * (1. - arm); c = mix(c, c * 0.72 + 0.1 * lum, collar * 0.8);
          float plk = front * (1. - smoothstep(0.004, 0.009, abs(vOP.x))) * step(1.0, vOP.y) * step(vOP.y, 1.46) * open;
          c = mix(c, c * 0.55, plk * 0.8); float btn = plk * step(0.82, fract(vOP.y * 11.5)); c = mix(c, vec3(0.86, 0.84, 0.8) * (lum > 0.5 ? 0.25 : 1.), btn);
          float hem = (1. - arm) * (1. - smoothstep(1.0, 1.035, vOP.y)); c *= 1. - 0.22 * hem;
          float cuff = arm * (smoothstep(0.905, 0.9, vOP.y) * step(0.5, mod(vK.w * 0. + 1., 2.)) * step(vOP.y, 0.945) + (1. - smoothstep(0.0, 0.012, abs(vOP.y - 1.2))) * 0.6); c *= 1. - 0.25 * cuff;
          float pocket = front * step(0.045, abs(vOP.x)) * step(abs(vOP.x), 0.125) * (1. - smoothstep(0.0, 0.006, abs(vOP.y - 1.09))) * step(0.5, fract(vK.w * 5.9)); c *= 1. - 0.3 * pocket;
        } else if (kind < 2.5 && kind > 1.5) {
          // woven cloth and jeans: diagonal twill, lighter wear on the thighs and knees, seams
          float tw = vnoise(vec2((vOP.x + vOP.y) * 520., (vOP.y - vOP.z) * 260.));
          float blue = step(c.r + 0.04, c.b);
          c *= 0.9 + 0.2 * tw; c = mix(c, c * 1.35 + 0.03, blue * 0.5 * smoothstep(0.02, 0.09, vOP.z) * smoothstep(0.3, 0.6, vOP.y) * (1. - smoothstep(0.82, 0.93, vOP.y)));
          gRgh = 0.9;
          // a belt with its buckle, the fly, side seams, back pockets, turned-up hems
          float belt = step(0.975, vOP.y) * step(vOP.y, 1.022); c = mix(c, vec3(0.1, 0.075, 0.055), belt * 0.9);
          c = mix(c, vec3(0.7, 0.66, 0.55), belt * step(0.03, vOP.z) * step(abs(vOP.x), 0.022) * step(0.984, vOP.y) * step(vOP.y, 1.014)); if (belt > 0.5) gRgh = 0.5;
          float leg = step(vOP.y, 0.93), seam = leg * (1. - smoothstep(0.0025, 0.006, abs(vOP.z + 0.004))) * step(0.05, abs(vOP.x)); c *= 1. - 0.2 * seam;
          float fly = step(0.86, vOP.y) * step(vOP.y, 0.975) * step(0.03, vOP.z) * (1. - smoothstep(0.003, 0.007, abs(vOP.x - 0.012))); c *= 1. - 0.22 * fly;
          float bp = step(vOP.z, -0.05) * step(0.84, vOP.y) * step(vOP.y, 0.95) * step(0.03, abs(vOP.x)) * step(abs(vOP.x), 0.12);
          c *= 1. - 0.18 * bp * (1. - smoothstep(0.0, 0.006, min(min(abs(vOP.y - 0.84), abs(vOP.y - 0.95)), min(abs(abs(vOP.x) - 0.03), abs(abs(vOP.x) - 0.12)))));
          c *= 1. - 0.2 * step(vOP.y, 0.135) * step(0.095, vOP.y) * leg;
        } else if (kind < 3.5 && kind > 2.5) {
          c *= 0.96 + 0.08 * vnoise(vOP.xy * 90. + vOP.z * 70.); gRgh = 0.62;
          // the face: lips, a flush on the cheeks, a shadow in the eye sockets and under the chin; knuckles and nails on the hands
          vec3 hd = vOP - vec3(0., 1.665, 0.012);
          if (vOP.y > 1.56 && hd.z > 0.03) {
            float lips = (1. - smoothstep(0.004, 0.0075, abs(hd.y + 0.052 + 0.25 * hd.x * hd.x * 40.))) * step(abs(hd.x), 0.024); c = mix(c, c * vec3(0.78, 0.42, 0.42), lips * 0.85);
            float cheek = exp(-(pow((abs(hd.x) - 0.045) / 0.022, 2.) + pow((hd.y + 0.022) / 0.02, 2.))); c = mix(c, c * vec3(1.08, 0.86, 0.84), cheek * 0.5);
            float socket = exp(-(pow((abs(hd.x) - 0.031) / 0.02, 2.) + pow((hd.y - 0.016) / 0.011, 2.))); c *= 1. - 0.2 * socket;
          }
          c *= 1. - 0.3 * smoothstep(1.585, 1.55, vOP.y) * step(1.5, vOP.y) * step(0., vOP.z);
        } else if (kind < 4.5 && kind > 3.5) {
          float st = vnoise(vec2(atan(vOP.x, vOP.z) * 40., vOP.y * 9.)); c *= 0.75 + 0.5 * st; gRgh = 0.5;
        } else if (kind > 4.5) {
          c *= 0.82 + 0.3 * step(0.5, fract(vOP.y * 90.)) * vnoise(vOP.xz * 300.) + 0.1; gRgh = 0.95;
        } else {
          float pt = vK.z; gRgh = pt > 6.5 && pt < 7.5 ? 0.55 : pt > 7.5 && pt < 8.5 ? 0.35 : pt > 15.5 && pt < 16.5 ? 0.25 : 0.7;
        }
        float ptz = vK.z, limb = step(8.5, ptz) * step(ptz, 11.5);
        float ao = 1. - 0.3 * (1. - smoothstep(0.0, 0.06, abs(vOP.x))) * step(vOP.y, 0.9) * step(0.2, vOP.y)                        // between the legs
          - 0.22 * (1. - limb) * smoothstep(0.13, 0.19, abs(vOP.x)) * step(1.1, vOP.y) * step(vOP.y, 1.42)                           // the flanks behind the arms
          - 0.12 * step(ptz, 0.5) * 0.;
        ao *= 0.9 + 0.1 * smoothstep(-0.06, 0.06, vOP.z);                                                                             // the back a touch darker
        diffuseColor.rgb = c * ao;
      }`,
    rough: 'roughnessFactor = gRgh;',
  });
  return m;
}
export function peopleDepthMaterial(U) {
  const m = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  m.name = 'peopleDepth';
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { uTime: U.uTime, uRain: U.uRain });
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime; uniform float uRain;\n' + ANIM_HEAD)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n' + ANIM_BODY);
  };
  m.customProgramCacheKey = () => 'peopleDepth';
  return m;
}

// clothing palettes
export const PAL = {
  summerTop: ['#e8e6e0', '#d84a3a', '#3a7ac0', '#f0c84a', '#5aa05a', '#ffffff', '#2a2a2e', '#e090a0', '#8ac0e0', '#c86a2a', '#6a4a8a', '#f2f2f2', '#9ab8a0', '#d8d0c0', '#2e4a6e', '#b03a50'],
  winterTop: ['#1e1e22', '#2a3448', '#4a4a50', '#5a3a2a', '#6a1e24', '#24442e', '#7a7470', '#3a3a3e', '#a03a2a', '#c8c0b0', '#2a2a2a', '#4a5a78', '#6a6050', '#8a2a3a'],
  bottom: ['#2a3a5a', '#1e2a44', '#2a2a2e', '#4a4a50', '#6a5a44', '#c8b898', '#3a4a6a', '#1a1a1a', '#5a6a7a', '#3a3028'],
  hair: ['#2a1e14', '#4a3420', '#1a1410', '#8a6a40', '#c8b080', '#6a4a2a', '#3a2a1e', '#a04a2a'],
  grey: ['#9a9a98', '#c8c6c0', '#7a7876', '#e0deda'],
  acc: ['#1a1a1e', '#2a3a6a', '#8a1e24', '#2a5a3a', '#d8b030', '#5a3a6a', '#c8c0b0', '#3a7a8a', '#b05a2a', '#e04a6a'],
  sport: ['#e8f02a', '#f0582a', '#2ad0e8', '#f02a8a', '#ffffff', '#2a2a2e'],
  dog: ['#e8e0d0', '#6a4a2a', '#1e1a18', '#b08a58', '#8a8480', '#f4f0ea', '#4a3020', '#c8a070'],
  frame: ['#c82a2a', '#2a5ac8', '#1e1e22', '#e8e8e8', '#2aa05a', '#e8a02a'],
};
