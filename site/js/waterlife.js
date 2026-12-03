// Life on the water: swans and mallards paddling about the ponds and the river, rowing boats on the bigger ponds.
// Everything swims on the water surface as it is actually drawn (the water mesh hangs between the heights of its banks),
// and only what is near the camera is moved and drawn.
import * as THREE from 'three';
import { ORDER } from './city.js';
import { T } from './terrain.js';

const col = new THREE.Color();
// several primitive shapes -> one geometry with a colour per part
function merge(parts) {
  const pos = [], nor = [], cols = [];
  for (const [g, c, m] of parts) {
    const n = g.index ? g.toNonIndexed() : g; if (m) n.applyMatrix4(m); n.computeVertexNormals(); col.set(c);
    pos.push(...n.attributes.position.array); nor.push(...n.attributes.normal.array); for (let i = 0; i < n.attributes.position.count; i++) cols.push(col.r, col.g, col.b);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  return g;
}
const M = (px, py, pz, sx = 1, sy = 1, sz = 1, rx = 0, ry = 0, rz = 0) => new THREE.Matrix4().compose(new THREE.Vector3(px, py, pz), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(sx, sy, sz));
const ball = (seg = 10) => new THREE.SphereGeometry(1, seg, Math.max(6, seg - 2));

function swanGeo() {
  const W = '#f4f3ee', parts = [
    [ball(14), W, M(0, 0.1, -0.05, 0.2, 0.15, 0.4)],                               // body, low in the water
    [ball(8), W, M(0, 0.2, -0.22, 0.15, 0.1, 0.24, 0.35)],                          // raised wings and tail
    [new THREE.ConeGeometry(0.09, 0.26, 8), W, M(0, 0.2, -0.5, 1, 1, 1, -1.15)],
  ];
  // the neck: an S from the breast up to the head
  const N = [[0.3, 0.16], [0.4, 0.27], [0.42, 0.4], [0.37, 0.52], [0.36, 0.62], [0.41, 0.69]];
  for (let i = 0; i + 1 < N.length; i++) {
    const a = N[i], b = N[i + 1], dz = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dz, dy);
    parts.push([new THREE.CylinderGeometry(0.036 - i * 0.002, 0.042 - i * 0.002, L * 1.25, 8), W, M(0, (a[1] + b[1]) / 2, (a[0] + b[0]) / 2, 1, 1, 1, Math.atan2(dz, dy))]);
  }
  parts.push([ball(8), W, M(0, 0.7, 0.45, 0.045, 0.045, 0.07)], [new THREE.ConeGeometry(0.026, 0.11, 6), '#e0701c', M(0, 0.685, 0.55, 1, 1, 1, 1.75)], [ball(6), '#1a1a1a', M(0, 0.712, 0.49, 0.022, 0.02, 0.028)]);
  return merge(parts);
}
function duckGeo() {
  return merge([
    [ball(10), '#8d8478', M(0, 0.05, 0, 0.085, 0.07, 0.17)], [ball(6), '#5a4a3c', M(0, 0.075, 0.1, 0.07, 0.05, 0.07)],          // body, brown breast
    [new THREE.ConeGeometry(0.045, 0.1, 6), '#2a2826', M(0, 0.1, -0.19, 1, 1, 1, -0.9)],
    [new THREE.CylinderGeometry(0.026, 0.032, 0.09, 6), '#1f5a3a', M(0, 0.14, 0.13, 1, 1, 1, 0.25)], [ball(8), '#1f5a3a', M(0, 0.2, 0.15, 0.042, 0.04, 0.05)],
    [new THREE.BoxGeometry(0.034, 0.012, 0.06), '#d8b02a', M(0, 0.19, 0.215)],
  ]);
}
function boatGeo(crew) {
  const hull = new THREE.SphereGeometry(1, 16, 8, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), wood = '#7a5232', paint = '#f1efe9';
  const parts = [
    [hull, paint, M(0, 0.3, 0, 0.62, 0.42, 1.65)], [hull.clone(), wood, M(0, 0.31, 0, 0.56, 0.36, 1.56)],
    [new THREE.TorusGeometry(1, 0.035, 5, 28), '#2d5a8a', M(0, 0.3, 0, 0.62, 1.65, 1, Math.PI / 2)],                      // gunwale
    [new THREE.BoxGeometry(1.06, 0.035, 0.24), wood, M(0, 0.22, 0.25)], [new THREE.BoxGeometry(0.9, 0.035, 0.24), wood, M(0, 0.22, -0.75)], [new THREE.BoxGeometry(0.8, 0.035, 0.2), wood, M(0, 0.22, 1.0)],
  ];
  if (crew) {
    // somebody at the oars, back to the bow
    parts.push([new THREE.BoxGeometry(0.4, 0.5, 0.24), '#b3423a', M(0, 0.52, 0.22, 1, 1, 1, -0.15)], [ball(8), '#d9a886', M(0, 0.9, 0.2, 0.1, 0.12, 0.11)], [ball(8), '#3a2c22', M(0, 0.94, 0.23, 0.105, 0.1, 0.11)],
      [new THREE.BoxGeometry(0.3, 0.14, 0.5), '#34435c', M(0, 0.3, 0, 1, 1, 1)]);
    for (const s of [-1, 1]) parts.push([new THREE.CylinderGeometry(0.018, 0.018, 2.3, 5), '#c9b48a', M(s * 1.05, 0.33, 0.0, 1, 1, 1, 0.1, 0, s * 1.35)], [new THREE.BoxGeometry(0.12, 0.02, 0.5), '#c9b48a', M(s * 2.1, 0.08, 0.1, 1, 1, 1, 0, 0, s * 0.2)],
      [new THREE.BoxGeometry(0.09, 0.09, 0.42), '#b3423a', M(s * 0.3, 0.55, 0.02, 1, 1, 1, 0.5)]);
  }
  return merge(parts);
}

const pip = (r, x, z) => { let c = false; for (let i = 0, n = r.length / 2, j = n - 1; i < n; j = i++) { const xi = r[2 * i], zi = r[2 * i + 1], xj = r[2 * j], zj = r[2 * j + 1]; if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) c = !c; } return c; };

export class WaterLife {
  constructor(waterMesh, waterRings, seed = 7) {
    let s = seed; const R = this.R = () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296;
    this.group = new THREE.Group(); this.group.name = 'waterlife';
    // ---- height of the drawn water surface
    const P = waterMesh.geometry.attributes.position.array, I = waterMesh.geometry.index ? waterMesh.geometry.index.array : Uint32Array.from({ length: P.length / 3 }, (_, i) => i), grid = new Map(), C = 16;
    for (let t = 0; t < I.length; t += 3) {
      const a = 3 * I[t], b = 3 * I[t + 1], c = 3 * I[t + 2], x0 = Math.floor(Math.min(P[a], P[b], P[c]) / C), x1 = Math.floor(Math.max(P[a], P[b], P[c]) / C), z0 = Math.floor(Math.min(P[a + 2], P[b + 2], P[c + 2]) / C), z1 = Math.floor(Math.max(P[a + 2], P[b + 2], P[c + 2]) / C);
      if ((x1 - x0 + 1) * (z1 - z0 + 1) > 4000) continue;
      for (let gx = x0; gx <= x1; gx++) for (let gz = z0; gz <= z1; gz++) { const k = gx * 100003 + gz; let l = grid.get(k); if (!l) grid.set(k, l = []); l.push(t); }
    }
    const vh = new Map(), H = (o) => { let h = vh.get(o); if (h === undefined) vh.set(o, h = P[o + 1] + T(P[o], P[o + 2])); return h; };
    this.waterAt = (x, z) => {
      const l = grid.get(Math.floor(x / C) * 100003 + Math.floor(z / C)); if (!l) return undefined;
      for (const t of l) {
        const a = 3 * I[t], b = 3 * I[t + 1], c = 3 * I[t + 2], d = (P[b + 2] - P[c + 2]) * (P[a] - P[c]) + (P[c] - P[b]) * (P[a + 2] - P[c + 2]); if (Math.abs(d) < 1e-9) continue;
        const u = ((P[b + 2] - P[c + 2]) * (x - P[c]) + (P[c] - P[b]) * (z - P[c + 2])) / d, v = ((P[c + 2] - P[a + 2]) * (x - P[c]) + (P[a] - P[c]) * (z - P[c + 2])) / d, w = 1 - u - v;
        if (u >= -0.001 && v >= -0.001 && w >= -0.001) return u * H(a) + v * H(b) + w * H(c);
      }
      return undefined;
    };
    // ---- who lives where
    const A = this.agents = [];
    for (const rings of waterRings) {
      const r = rings[0]; if (!r || r.length < 8) continue; const n = r.length / 2;
      let area = 0, per = 0, mnx = 1e9, mxx = -1e9, mnz = 1e9, mxz = -1e9;
      for (let i = 0; i < n; i++) { const j = (i + 1) % n; area += r[2 * i] * r[2 * j + 1] - r[2 * j] * r[2 * i + 1]; per += Math.hypot(r[2 * j] - r[2 * i], r[2 * j + 1] - r[2 * i + 1]); mnx = Math.min(mnx, r[2 * i]); mxx = Math.max(mxx, r[2 * i]); mnz = Math.min(mnz, r[2 * i + 1]); mxz = Math.max(mxz, r[2 * i + 1]); }
      area = Math.abs(area) / 2; if (area < 350) continue;
      const still = 4 * Math.PI * area / (per * per) > 0.1, body = { r, holes: rings.slice(1), mnx, mxx, mnz, mxz, area, still };
      body.inside = (x, z) => { if (!pip(r, x, z)) return false; for (const h of body.holes) if (pip(h, x, z)) return false; return this.waterAt(x, z) !== undefined; };
      body.point = () => { for (let k = 0; k < 30; k++) { const x = mnx + R() * (mxx - mnx), z = mnz + R() * (mxz - mnz); if (body.inside(x, z)) return [x, z]; } return null; };
      const spawn = (kind, count, speed) => { for (let i = 0; i < count; i++) { const p = body.point(); if (!p) continue; const flock = kind === 2 ? null : A.length; for (let m = 0, mm = kind === 1 ? 2 + Math.floor(R() * 4) : kind === 0 && R() < 0.6 ? 2 : 1; m < mm; m++) A.push({ kind, body, x: p[0] + (R() - 0.5) * 3 * m, z: p[1] + (R() - 0.5) * 3 * m, yaw: R() * 6.28, v: 0, sp: speed * (0.8 + R() * 0.4), tx: p[0], tz: p[1], wait: R() * 20, ph: R() * 6.28, lead: m ? flock : -1, moored: false, tint: R() }); } };
      if (still) {
        const central = Math.hypot((mnx + mxx) / 2, (mnz + mxz) / 2 - 500) < 2700;
        if (area > 2500 && R() < (central ? 0.9 : 0.4)) spawn(0, Math.min(3, 1 + Math.round(area / 40000)), 0.35);                                 // swans, often in pairs
        spawn(1, Math.min(4, 1 + Math.round(area / 5000)), 0.45);                              // mallards in small groups
        if (area > 6000 && central) { spawn(2, Math.min(2, Math.round(area / 25000) + (R() < 0.5 ? 1 : 0)), 0.8); const k0 = A.length; spawn(2, Math.min(3, 1 + Math.round(area / 30000)), 0); for (let k = k0; k < A.length; k++) A[k].moored = true; }
      } else spawn(1, Math.min(10, Math.round(area / 8000)), 0.45);
    }
    // moored boats lie by the bank: move each towards the nearest edge of its pond
    for (const a of A) if (a.moored) { const r = a.body.r; let best = 1e9, bx = a.x, bz = a.z; for (let i = 0; i < r.length; i += 2) { const d = Math.hypot(r[i] - a.x, r[i + 1] - a.z); if (d < best) { best = d; bx = r[i]; bz = r[i + 1]; } } for (let f = 0.92; f > 0.3; f -= 0.08) { const x = a.x + (bx - a.x) * f, z = a.z + (bz - a.z) * f; if (a.body.inside(x, z)) { a.x = x; a.z = z; a.yaw = Math.atan2(bz - a.z, -(bx - a.x)); break; } } }
    const mat = this.mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7 }); mat.name = 'waterlife';
    const count = [0, 0, 0, 0]; for (const a of A) count[a.kind === 2 ? (a.moored ? 3 : 2) : a.kind]++;
    this.geos = [swanGeo(), duckGeo(), boatGeo(true), boatGeo(false)];
    this.meshes = this.geos.map((g, k) => { const m = new THREE.InstancedMesh(g, mat, Math.max(1, Math.min(count[k], 160))); m.count = 0; m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false; m.renderOrder = ORDER.world; m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); this.group.add(m); return m; });
    this.counts = count; this.t = 0;
  }
  update(dt, cam, o = {}) {
    this.t += dt; const A = this.agents, n = [0, 0, 0, 0], m4 = WaterLife.m4, q = WaterLife.q, v = WaterLife.v, s = WaterLife.s, night = o.nightF || 0;
    for (const a of A) {
      const dx = a.x - cam.x, dz = a.z - cam.z, d2 = dx * dx + dz * dz; if (d2 > 700 * 700 || cam.y > 900) continue;
      if (!a.moored && d2 < 450 * 450) {
        // paddle to a point somewhere on the water, rest there a while, choose another; the followers trail the leader
        const lead = a.lead >= 0 ? A[a.lead] : null;
        if (lead) { a.tx = lead.x - Math.sin(lead.yaw) * 1.6 + Math.cos(a.ph) * 0.9; a.tz = lead.z - Math.cos(lead.yaw) * 1.6 + Math.sin(a.ph) * 0.9; }
        else if (a.wait > 0) a.wait -= dt * (night > 0.6 ? 0.15 : 1);
        else if (Math.hypot(a.tx - a.x, a.tz - a.z) < 1.2) { const p = a.body.point(); if (p) { a.tx = p[0]; a.tz = p[1]; } a.wait = a.kind === 2 ? 2 + this.R() * 8 : 4 + this.R() * 30; }
        const ex = a.tx - a.x, ez = a.tz - a.z, dist = Math.hypot(ex, ez), go = (lead || a.wait <= 0) && dist > 0.6 ? 1 : 0;
        if (go) { let dy = Math.atan2(ex, ez) - a.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy)); a.yaw += Math.max(-1, Math.min(1, dy)) * Math.min(1, dt * (a.kind === 2 ? 0.7 : 1.6)); }
        a.v += ((go ? a.sp * Math.min(1, dist / 2) : 0) - a.v) * Math.min(1, dt * 1.2);
        const nx = a.x + Math.sin(a.yaw) * a.v * dt, nz = a.z + Math.cos(a.yaw) * a.v * dt;
        if (a.v < 0.01 || a.body.inside(nx + Math.sin(a.yaw) * 1.5, nz + Math.cos(a.yaw) * 1.5)) { a.x = nx; a.z = nz; } else { a.v = 0; const p = a.body.point(); if (p) { a.tx = p[0]; a.tz = p[1]; } }
      }
      const k = a.kind === 2 ? (a.moored ? 3 : 2) : a.kind, mesh = this.meshes[k]; if (n[k] >= mesh.instanceMatrix.count) continue;
      const w = this.waterAt(a.x, a.z); if (w === undefined) continue;
      const bob = Math.sin(this.t * 1.4 + a.ph) * (a.kind === 2 ? 0.012 : 0.006), sc = a.kind === 0 ? 0.95 + a.tint * 0.15 : a.kind === 1 ? 0.9 + a.tint * 0.25 : 1;
      v.set(a.x, w - T(a.x, a.z) + (a.kind === 2 ? -0.1 : -0.02) + bob, a.z); q.setFromAxisAngle(WaterLife.Y, a.yaw); if (a.kind === 2) q.multiply(WaterLife.q2.setFromAxisAngle(WaterLife.Z, Math.sin(this.t * 0.9 + a.ph) * 0.025));
      m4.compose(v, q, s.set(sc, sc, sc)); mesh.setMatrixAt(n[k], m4);
      mesh.setColorAt(n[k], a.kind === 1 && a.tint < 0.45 ? col.setRGB(0.78, 0.62, 0.46) : a.kind === 2 ? col.setHSL(a.tint, 0.08, 0.92) : col.setRGB(1, 1, 1)); n[k]++;
    }
    this.meshes.forEach((m, k) => { m.count = n[k]; m.visible = n[k] > 0; if (n[k]) { m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; } });
    this.shown = n;
  }
  // for the model viewer
  galleryItems() {
    const names = ['labuť', 'kachna divoká', 'loďka s veslařem', 'loďka u břehu'];
    return this.geos.map((g, k) => ({ cat: k < 2 ? 'Zvířata' : 'Lodě', name: names[k], size: k < 2 ? 1.1 : 3.6, width: k < 2 ? 1 : 2.2, paints: [0], make: () => { const m = new THREE.InstancedMesh(g, this.mat, 1); m.setColorAt(0, col.setRGB(1, 1, 1)); m.castShadow = true; m.frustumCulled = false; return m; }, paint() {}, tick() {} }));
  }
}
WaterLife.m4 = new THREE.Matrix4(); WaterLife.q = new THREE.Quaternion(); WaterLife.q2 = new THREE.Quaternion(); WaterLife.v = new THREE.Vector3(); WaterLife.s = new THREE.Vector3(); WaterLife.Y = new THREE.Vector3(0, 1, 0); WaterLife.Z = new THREE.Vector3(0, 0, 1);
