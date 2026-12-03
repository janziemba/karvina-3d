// The street graphs, birds and trains (cars and people live in sim.js / actors.js).
import { T, deckAt } from './terrain.js';
import * as THREE from 'three';
import { dec, patch, ORDER } from './city.js';

// ---------------------------------------------------------------- graph
export class Graph {
  constructor(G, kind) {
    this.kind = kind;
    const N = G.nodes.length / 2;
    this.nx = new Float32Array(N); this.nz = new Float32Array(N);
    for (let i = 0; i < N; i++) { this.nx[i] = G.nodes[2 * i] / 10; this.nz[i] = G.nodes[2 * i + 1] / 10; }
    this.out = Array.from({ length: N }, () => []);
    this.edges = G.edges.map((e, i) => {
      const pts = dec(e[2]); const n = pts.length / 2;
      const ys = e[3] ? Float32Array.from(e[3], v => v / 10) : null;
      const cum = new Float32Array(n); let L = 0;
      for (let k = 1; k < n; k++) { L += Math.hypot(pts[2 * k] - pts[2 * k - 2], pts[2 * k + 1] - pts[2 * k - 1]); cum[k] = L; }
      const ed = { i, a: e[0], b: e[1], pts, ys, cum, L, type: e[4] };
      if (kind === 'drive') { ed.oneway = !!e[5]; ed.w = e[6] / 10; ed.speed = e[7] / 3.6; ed.lanes = e[8]; }
      else { ed.oneway = false; ed.w = e[5] / 10; }
      return ed;
    });
    for (const e of this.edges) {
      this.out[e.a].push({ e, dir: 1 });
      if (!e.oneway) this.out[e.b].push({ e, dir: -1 });
    }
    // spatial grid of edges for spawning near the camera
    this.cell = 200; this.grid = new Map();
    for (const e of this.edges) {
      const seen = new Set();
      for (let k = 0; k < e.pts.length; k += 2) {
        const key = Math.floor(e.pts[k] / this.cell) + ',' + Math.floor(e.pts[k + 1] / this.cell);
        if (seen.has(key)) continue; seen.add(key);
        let l = this.grid.get(key); if (!l) this.grid.set(key, l = []); l.push(e);
      }
    }
    this.totalLen = this.edges.reduce((a, e) => a + e.L, 0);
  }
  edgesNear(x, z, r) {
    const out = []; const c = this.cell;
    const x0 = Math.floor((x - r) / c), x1 = Math.floor((x + r) / c), z0 = Math.floor((z - r) / c), z1 = Math.floor((z + r) / c);
    for (let i = x0; i <= x1; i++) for (let j = z0; j <= z1; j++) { const l = this.grid.get(i + ',' + j); if (l) for (const e of l) out.push(e); }
    return out;
  }
  // position at distance s from the traversal start; returns into o {x,y,z,tx,tz}
  sample(e, s, dir, o) {
    const L = e.L; let d = dir > 0 ? s : L - s;
    d = Math.max(0, Math.min(L, d));
    const cum = e.cum; let lo = 0, hi = cum.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cum[m] <= d) lo = m; else hi = m; }
    const seg = cum[hi] - cum[lo] || 1; const t = (d - cum[lo]) / seg;
    const p = e.pts;
    const x0 = p[2 * lo], z0 = p[2 * lo + 1], x1 = p[2 * hi], z1 = p[2 * hi + 1];
    o.x = x0 + (x1 - x0) * t; o.z = z0 + (z1 - z0) * t;
    if (e.ys) { const yo = e.ys[lo] + (e.ys[hi] - e.ys[lo]) * t, g = T(o.x, o.z), d = yo > 0.2 ? deckAt(o.x, o.z, g + yo) : undefined; o.y = d !== undefined ? Math.max(0, d - g) + 0.05 : yo; } else o.y = 0;
    let tx = x1 - x0, tz = z1 - z0; const l = Math.hypot(tx, tz) || 1; tx /= l; tz /= l;
    if (dir < 0) { tx = -tx; tz = -tz; }
    o.tx = tx; o.tz = tz;
    return o;
  }
  endTangent(e, dir) { const o = {}; this.sample(e, e.L - 0.01, dir, o); return o; }
  startTangent(e, dir) { const o = {}; this.sample(e, 0.01, dir, o); return o; }
}

const TYPE_W = [6, 6, 5, 4, 3, 2, 1, 0.5, 0.4, 0.2, 1, 1, 0.6, 0.6, 0.3, 1, 1];
export function chooseNext(g, e, dir, rnd = Math.random, walkPref = null) {
  const node = dir > 0 ? e.b : e.a;
  const opts = g.out[node];
  if (!opts.length) return null;
  const et = g.endTangent(e, dir);
  let total = 0; const ws = [];
  for (const o of opts) {
    let w;
    if (o.e === e && o.dir === -dir) w = opts.length === 1 ? 1 : 0.001;
    else {
      const st = g.startTangent(o.e, o.dir);
      const cos = et.tx * st.tx + et.tz * st.tz;
      w = (walkPref ? walkPref[o.e.type] ?? 1 : TYPE_W[o.e.type] ?? 1) * (0.25 + Math.max(0, cos) * 1.5);
    }
    ws.push(w); total += w;
  }
  let r = rnd() * total;
  for (let k = 0; k < opts.length; k++) { r -= ws[k]; if (r <= 0) return opts[k]; }
  return opts[opts.length - 1];
}

// ---------------------------------------------------------------- geometry helpers
function box(w, h, d, x, y, z, part, extra = {}) {
  const g = new THREE.BoxGeometry(w, h, d).translate(x, y, z);
  return { g, part, ...extra };
}
function merge(parts, attrs = ['aPart']) {
  const pos = [], nor = [], ap = [], al = [];
  for (const p of parts) {
    const g = p.g.index ? p.g.toNonIndexed() : p.g;
    const P = g.attributes.position.array, N = g.attributes.normal.array;
    for (let i = 0; i < P.length; i++) { pos.push(P[i]); nor.push(N[i]); }
    for (let i = 0; i < P.length / 3; i++) { ap.push(p.partsArr ? p.partsArr[i] : p.part); al.push(p.limb || 0); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('aPart', new THREE.Float32BufferAttribute(ap, 1));
  g.setAttribute('aLimb', new THREE.Float32BufferAttribute(al, 1));
  return g;
}
// parts: 0 body (instance colour), 1 glass, 2 tyres, 3 headlight, 4 taillight, 5 trim/grey, 6 white, 7 blue stripe
// side profile (x forward, y up) extruded across the width, with bevelled edges
// České dráhy: the light and the dark blue of the corporate scheme (Studio Najbrt), as they read in daylight
const CD_LIGHT = '#2f8fd6', CD_DARK = '#123c7c';
export function vehicleMaterial(U, name) {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.35, metalness: 0.25 });
  m.name = name;
  return patch(m, { uNight: U.uNight, uLampOn: U.uLampOn, uSnow: U.uSnow }, {
    vertHead: 'attribute float aPart; varying float vPart; varying vec3 vN0; varying vec3 vObjT;', beginVertex: 'vPart = aPart; vN0 = normal; vObjT = position;',
    fragHead: 'varying float vPart; varying vec3 vN0; varying vec3 vObjT;',
    color: /* glsl */`
      if (vPart > 0.5 && vPart < 1.5) diffuseColor.rgb = vec3(0.05, 0.07, 0.09);
      else if (vPart > 1.5 && vPart < 2.5) diffuseColor.rgb = vec3(0.04);
      else if (vPart > 2.5 && vPart < 3.5) diffuseColor.rgb = vec3(0.9, 0.9, 0.85);
      else if (vPart > 3.5 && vPart < 4.5) diffuseColor.rgb = vec3(0.5, 0.05, 0.04);
      else if (vPart > 4.5 && vPart < 5.5) diffuseColor.rgb = vec3(0.12);
      else if (vPart > 5.5 && vPart < 6.5) diffuseColor.rgb = vec3(0.86, 0.86, 0.84);
      else if (vPart > 6.5 && vPart < 7.5) diffuseColor.rgb = vec3(0.1, 0.32, 0.62);
      else if (vPart > 7.5 && vPart < 8.5) diffuseColor.rgb = vec3(0.022, 0.07, 0.2);        // the dark blue of České dráhy
      else if (vPart > 8.5) diffuseColor.rgb = vec3(0.07, 0.36, 0.72);                         // and the light blue
      if (vPart < 0.5 || vPart > 5.5) diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.92), uSnow * 0.8 * step(0.7, vN0.y));
    `,
    rough: 'if (vPart > 0.5 && vPart < 1.5) roughnessFactor = 0.08; if (vPart > 1.5 && vPart < 2.5) roughnessFactor = 0.9;',
    emissive: /* glsl */`
      float on = clamp(uLampOn * 1.5, 0., 1.);
      if (vPart > 2.5 && vPart < 3.5) totalEmissiveRadiance += vec3(1.0, 0.95, 0.8) * 9.0 * on;
      if (vPart > 0.5 && vPart < 1.5) totalEmissiveRadiance += vec3(1.0, 0.86, 0.62) * 0.3 * on * (abs(vN0.x) > 0.5 ? step(0.24, fract(vObjT.z / 1.55 + 0.12)) : 0.5);       // lit windows after dark
      if (vPart > 3.5 && vPart < 4.5) totalEmissiveRadiance += vec3(1.0, 0.05, 0.02) * 4.0 * on;
    `,
  });
}
// ---------------------------------------------------------------- birds
function birdGeo() {
  const pos = [
    // body (two triangles, a thin diamond)
    0, 0, 0.22, -0.05, 0, -0.05, 0.05, 0, -0.05,
    0, 0, -0.05, -0.05, 0, -0.05, 0, 0, -0.28,
    0, 0, -0.05, 0, 0, -0.28, 0.05, 0, -0.05,
    // left wing
    -0.04, 0, 0.08, -0.36, 0, -0.04, -0.04, 0, -0.1,
    // right wing
    0.04, 0, 0.08, 0.04, 0, -0.1, 0.36, 0, -0.04,
    // tail
    0, 0, -0.22, -0.07, 0, -0.34, 0.07, 0, -0.34,
  ];
  const wing = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0];
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aWing', new THREE.Float32BufferAttribute(wing, 1));
  g.computeVertexNormals();
  return g;
}
export class Birds {
  constructor(U, maxBirds = 600) {
    this.U = U; this.max = maxBirds;
    const geo = birdGeo();
    this.ph = new THREE.InstancedBufferAttribute(new Float32Array(maxBirds * 2), 2); this.ph.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aFlap', this.ph);
    const mat = new THREE.MeshLambertMaterial({ color: 0xffffff, side: THREE.DoubleSide }); mat.name = 'bird';
    patch(mat, { uTime: U.uTime }, {
      vertHead: 'attribute float aWing; attribute vec2 aFlap;',
      beginVertex: 'float fl = sin(uTime * aFlap.y + aFlap.x); transformed.y += aWing * abs(transformed.x) * fl * 1.6 * step(0.5, aFlap.y);',
    });
    this.mesh = new THREE.InstancedMesh(geo, mat, maxBirds);
    this.mesh.frustumCulled = false; this.mesh.renderOrder = ORDER.world; this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < maxBirds; i++) this.mesh.setColorAt(i, new THREE.Color(0x555555));
    this.flocks = [];
    this.m4 = new THREE.Matrix4(); this.q = new THREE.Quaternion(); this.e = new THREE.Euler(0, 0, 0, 'YXZ'); this.p = new THREE.Vector3(); this.s = new THREE.Vector3();
    this.zero = new THREE.Matrix4().makeScale(0, 0, 0); this.t = 0;
  }
  spawnFlock(focus, species) {
    const sp = {
      pigeon: { n: [8, 25], col: ['#6a6e78', '#7d818a', '#5c5f66', '#8a8d94'], speed: 13, alt: [25, 70], size: 1.6, flap: 11, spread: 9 },
      crow: { n: [20, 60], col: ['#1a1a1c', '#222226', '#151517'], speed: 11, alt: [30, 110], size: 2.0, flap: 7, spread: 26 },
      swallow: { n: [4, 14], col: ['#1c2238', '#20263a'], speed: 17, alt: [12, 45], size: 1.2, flap: 16, spread: 14 },
      gull: { n: [3, 10], col: ['#e8eaec', '#d8dadc'], speed: 11, alt: [30, 90], size: 2.6, flap: 5, spread: 20 },
    }[species];
    const n = sp.n[0] + Math.floor(Math.random() * (sp.n[1] - sp.n[0]));
    const a = Math.random() * 6.28, r = 200 + Math.random() * 700;
    const f = {
      sp, n, x: focus.x + Math.cos(a) * r, z: focus.z + Math.sin(a) * r, y: sp.alt[0] + Math.random() * (sp.alt[1] - sp.alt[0]),
      head: Math.random() * 6.28, turn: 0, members: [], baseAlt: sp.alt[0] + Math.random() * (sp.alt[1] - sp.alt[0]),
    };
    for (let i = 0; i < n; i++) f.members.push({ ox: (Math.random() - 0.5) * 2, oy: (Math.random() - 0.5) * 0.6, oz: (Math.random() - 0.5) * 2, ph: Math.random() * 6.28, col: sp.col[i % sp.col.length], sz: 0.85 + Math.random() * 0.3 });
    return f;
  }
  update(dt, focus, opts) {
    this.t += dt;
    // decide desired species mix
    const { month, hour, nightF, rain, count } = opts;
    let want = Math.round(count * (1 - nightF) * (1 - 0.7 * rain));
    const total = () => this.flocks.reduce((a, f) => a + f.n, 0);
    // remove flocks that strayed far
    this.flocks = this.flocks.filter(f => Math.hypot(f.x - focus.x, f.z - focus.z) < 2200);
    while (this.flocks.length > 0 && total() > want + 20) this.flocks.pop();
    let guard = 0;
    while (total() < want - 5 && guard++ < 10) {
      const winter = month <= 1 || month >= 10;
      const r = Math.random();
      let s = 'pigeon';
      if (winter) s = r < 0.55 ? 'crow' : (r < 0.9 ? 'pigeon' : 'gull');
      else if (month >= 4 && month <= 8) s = r < 0.35 ? 'swallow' : (r < 0.85 ? 'pigeon' : 'crow');
      else s = r < 0.25 ? 'crow' : 'pigeon';
      const f = this.spawnFlock(focus, s);
      if (total() + f.n > this.max) break;
      this.flocks.push(f);
    }
    let idx = 0;
    const col = new THREE.Color();
    for (const f of this.flocks) {
      // wander
      f.turn += (Math.random() - 0.5) * dt * 0.8; f.turn *= Math.exp(-dt * 0.5);
      const dx = focus.x - f.x, dz = focus.z - f.z, d = Math.hypot(dx, dz);
      if (d > 900) { const want = Math.atan2(dz, dx); let dd = want - f.head; dd = Math.atan2(Math.sin(dd), Math.cos(dd)); f.turn += dd * dt * 0.3; }
      f.head += f.turn * dt;
      f.x += Math.cos(f.head) * f.sp.speed * dt; f.z += Math.sin(f.head) * f.sp.speed * dt;
      f.y += (f.baseAlt + Math.sin(this.t * 0.2 + f.n) * 8 - f.y) * dt * 0.5;
      const ch = Math.cos(f.head), sh = Math.sin(f.head);
      for (const m of f.members) {
        if (idx >= this.max) break;
        const sp = f.sp.spread;
        const ox = (m.ox + 0.25 * Math.sin(this.t * 0.5 + m.ph)) * sp, oz = (m.oz + 0.25 * Math.cos(this.t * 0.43 + m.ph)) * sp, oy = (m.oy + 0.2 * Math.sin(this.t * 0.7 + m.ph * 2)) * sp * 0.5;
        this.p.set(f.x + ox * ch - oz * sh, f.y + oy, f.z + ox * sh + oz * ch);
        // local +z forward; heading angle measured from +x towards +z
        this.e.set(-0.05, Math.PI / 2 - f.head, -f.turn * 0.8);
        this.q.setFromEuler(this.e);
        const s = f.sp.size * m.sz; this.s.set(s, s, s);
        this.m4.compose(this.p, this.q, this.s);
        this.mesh.setMatrixAt(idx, this.m4);
        const glide = Math.sin(this.t * 0.6 + m.ph) > 0.55 ? 0 : 1;
        this.ph.setXY(idx, m.ph, f.sp.flap * glide);
        this.mesh.setColorAt(idx, col.set(m.col));
        idx++;
      }
    }
    for (let i = idx; i < this.max; i++) this.mesh.setMatrixAt(i, this.zero);
    this.mesh.instanceMatrix.needsUpdate = true; this.ph.needsUpdate = true; this.mesh.instanceColor.needsUpdate = true;
    this.count = idx;
  }
  randomFlock() { return this.flocks[Math.floor(Math.random() * this.flocks.length)]; }
}

// ---------------------------------------------------------------- trains
export class Trains {
  constructor(graph, U) {
    this.g = graph; this.U = U;
    this.routes = this.buildRoutes();
    // a coach in the colours of České dráhy: light blue below (the colour of the instance), a dark blue band with the windows,
    // a pale line between them, pale doors at both ends, a grey roof
    const passenger = merge([box(2.9, 1.5, 25.4, 0, 1.35, 0, 0), box(2.91, 0.1, 25.4, 0, 2.13, 0, 6), box(2.9, 1.22, 25.4, 0, 2.79, 0, 8), box(2.9, 0.6, 25.4, 0, 3.7, 0, 5), box(2.93, 0.86, 20.6, 0, 2.78, 0, 1),
      box(2.94, 2.2, 1.25, 0, 2.0, 10.9, 6), box(2.94, 2.2, 1.25, 0, 2.0, -10.9, 6), box(2.95, 0.8, 0.7, 0, 2.6, 10.9, 1), box(2.95, 0.8, 0.7, 0, 2.6, -10.9, 1),
      box(2.6, 0.3, 24, 0, 4.1, 0, 5), box(2.4, 0.6, 22, 0, 0.55, 0, 2), box(2.4, 1.0, 0.05, 0, 2.8, 12.71, 1), box(2.4, 1.0, 0.05, 0, 2.8, -12.71, 1)]);
    const wagon = merge([box(3.0, 2.2, 13.5, 0, 2.0, 0, 0), box(2.8, 0.25, 12.8, 0, 3.12, 0, 2), box(2.4, 0.7, 12, 0, 0.6, 0, 2)]);
    const loco = merge([box(3.0, 3.2, 17, 0, 2.3, 0, 0), box(3.04, 0.42, 17.1, 0, 1.75, 0, 9), box(3.03, 0.3, 17.05, 0, 0.92, 0, 2), box(3.02, 0.9, 1.4, 0, 3.0, 7.9, 1), box(3.02, 0.9, 1.4, 0, 3.0, -7.9, 1), box(2.4, 0.6, 15, 0, 0.55, 0, 2), box(0.5, 0.2, 0.05, -0.8, 1.4, 8.52, 3), box(0.5, 0.2, 0.05, 0.8, 1.4, 8.52, 3)]);
    const mat = vehicleMaterial(U, 'train');
    this.cap = { passenger: 48, wagon: 40, loco: 8 };
    this.meshes = { passenger: new THREE.InstancedMesh(passenger, mat, this.cap.passenger), wagon: new THREE.InstancedMesh(wagon, mat, this.cap.wagon), loco: new THREE.InstancedMesh(loco, mat, this.cap.loco) };
    for (const m of Object.values(this.meshes)) { m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false; m.renderOrder = ORDER.world; m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); }
    const c = new THREE.Color();
    for (let i = 0; i < this.cap.passenger; i++) this.meshes.passenger.setColorAt(i, c.set(CD_LIGHT));
    for (let i = 0; i < 40; i++) this.meshes.wagon.setColorAt(i, c.set(i % 3 ? '#4a3a2e' : '#3a3430'));
    for (let i = 0; i < this.cap.loco; i++) this.meshes.loco.setColorAt(i, c.set(CD_DARK));
    this.col = new THREE.Color();
    this.trains = [];
    if (this.routes.length) {
      this.trains.push({ route: this.routes[0], s: this.routes[0].L * 0.3, dir: 1, v: 12, vmax: 19, cars: 3, len: 26, kind: 'passenger', wait: 0 });
      const r2 = this.routes[1] || this.routes[0];
      this.trains.push({ route: r2, s: r2.L * 0.6, dir: -1, v: 8, vmax: 14, cars: 18, len: 14.2, kind: 'freight', wait: 0 });
      if (this.routes[2]) this.trains.push({ route: this.routes[2], s: this.routes[2].L * 0.5, dir: 1, v: 10, vmax: 17, cars: 2, len: 26, kind: 'passenger', wait: 0 });
      for (const t of this.trains) { const total = t.cars * (t.len + 0.8) + 20; t.s = Math.max(total, Math.min(t.route.L - total, t.s)); }
    }
    this.m4 = new THREE.Matrix4(); this.q = new THREE.Quaternion(); this.p = new THREE.Vector3(); this.one = new THREE.Vector3(1, 1, 1); this.zero = new THREE.Matrix4().makeScale(0, 0, 0);
  }
  buildRoutes() {
    const g = this.g; if (!g.edges.length) return [];
    const deg = g.out.map(l => l.length);
    const starts = []; for (let i = 0; i < deg.length; i++) if (deg[i] === 1) starts.push(i);
    const routes = [];
    const tryFrom = (node) => {
      const used = new Set(), dirs = new Map(); let cur = g.out[node][0]; if (!cur) return null;
      const pts = []; let guard = 0;
      while (cur && guard++ < 400) {
        if (used.has(cur.e.i)) break; used.add(cur.e.i); dirs.set(cur.e.i, cur.dir);
        const n = cur.e.pts.length / 2;
        for (let k = 0; k < n; k++) { const kk = cur.dir > 0 ? k : n - 1 - k; let y = cur.e.ys ? cur.e.ys[kk] : 0; if (y > 0.2) { const g = T(cur.e.pts[2 * kk], cur.e.pts[2 * kk + 1]), d = deckAt(cur.e.pts[2 * kk], cur.e.pts[2 * kk + 1], g + y); if (d !== undefined) y = Math.max(0, d - g) + 0.1; } pts.push(cur.e.pts[2 * kk], y, cur.e.pts[2 * kk + 1]); }
        const nodeEnd = cur.dir > 0 ? cur.e.b : cur.e.a;
        const et = g.endTangent(cur.e, cur.dir);
        let best = null, bc = 0.6;
        for (const o of g.out[nodeEnd]) { if (o.e === cur.e || used.has(o.e.i)) continue; const st = g.startTangent(o.e, o.dir); const c = et.tx * st.tx + et.tz * st.tz; if (c > bc) { bc = c; best = o; } }
        cur = best;
      }
      if (pts.length < 6) return null;
      const n = pts.length / 3; const cum = new Float32Array(n); let L = 0;
      for (let k = 1; k < n; k++) { L += Math.hypot(pts[3 * k] - pts[3 * k - 3], pts[3 * k + 2] - pts[3 * k - 1]); cum[k] = L; }
      return { pts: Float32Array.from(pts), cum, L, dirs };
    };
    for (const s of starts) { const r = tryFrom(s); if (r && r.L > 1500) routes.push(r); }
    routes.sort((a, b) => b.L - a.L);
    // drop near-duplicates (same line both directions)
    const uniq = [];
    for (const r of routes) if (!uniq.some(u => Math.abs(u.L - r.L) < 50)) uniq.push(r);
    return uniq.slice(0, 4);
  }
  at(route, s, o) {
    s = Math.max(0, Math.min(route.L, s));
    const cum = route.cum; let lo = 0, hi = cum.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cum[m] <= s) lo = m; else hi = m; }
    const t = (s - cum[lo]) / ((cum[hi] - cum[lo]) || 1); const p = route.pts;
    o.set(p[3 * lo] + (p[3 * hi] - p[3 * lo]) * t, p[3 * lo + 1] + (p[3 * hi + 1] - p[3 * lo + 1]) * t, p[3 * lo + 2] + (p[3 * hi + 2] - p[3 * lo + 2]) * t);
    return o;
  }
  // the passenger trains of the timetable (transit.js): every coach is put on the track by its two ends
  timetable(tt, counts, a, b) {
    for (const tr of tt.trains) {
      let f = tr.len / 2;
      const car = (mesh, len, col) => {
        const ok = tt.trainAt(tr, tr.s + f, a) && tt.trainAt(tr, tr.s + f - len, b); f -= len + 0.8;
        if (!ok || counts[mesh] >= this.cap[mesh] || Math.hypot(a.x - b.x, a.z - b.z) < 1) return;
        this.p.set((a.x + b.x) / 2, (a.y + b.y) / 2 + 0.05, (a.z + b.z) / 2);
        this.q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, Math.atan2(a.x - b.x, a.z - b.z)); this.m4.compose(this.p, this.q, this.one);
        this.meshes[mesh].setColorAt(counts[mesh], this.col.set(col)); this.meshes[mesh].setMatrixAt(counts[mesh]++, this.m4);
      };
      if (tr.loco) car('loco', 17, CD_DARK);
      for (let k = 0; k < tr.n; k++) car('passenger', 25.4, tr.col);
    }
  }
  // the goods train between the trains of the timetable: it sets off from the edge of the model when its track stays free of
  // passenger trains for the whole run, and runs through in the direction the passenger trains use that track
  freight(tr, tt, dt, total) {
    const F = tr.fr || (tr.fr = { on: false, t: 0, next: 15 + Math.random() * 60 }), r = this.routes[0]; F.t += dt; tr.route = r;       // on the main line through the town
    if (tt.jumped) F.on = false;
    if (!F.on) {
      if (F.t < F.next) return false; F.next = F.t + 20;
      if (!r.edges) { let f = 0; for (const [ei, d] of r.dirs) f += d * tt.railFlow(ei); r.flow = f < 0 ? -1 : 1; r.edges = new Set(r.dirs.keys()); }
      if (tt.railBusy(r.edges, tt.clock - 90, tt.clock + (r.L + total) / 17 + 90)) return false;
      F.on = true; tr.dir = r.flow; tr.s = tr.dir > 0 ? 0 : r.L; return true;
    }
    tr.v = 17; tr.s += tr.v * dt * tr.dir;
    if (tr.dir > 0 ? tr.s > r.L + total + 5 : tr.s < -total - 5) { F.on = false; F.next = F.t + 150 + Math.random() * 500; return false; }
    return true;
  }
  // live: the live-transport module when real passenger trains are shown instead of the simulated ones;
  // tt: the timetable, when the passenger trains run by it
  update(dt, live = null, tt = null) {
    const counts = { passenger: 0, wagon: 0, loco: 0 };
    const a = new THREE.Vector3(), b = new THREE.Vector3();
    if (!live && tt) this.timetable(tt, counts, a, b);
    if ((live || !tt) && this.ttCol) { const c = this.col; for (let i = 0; i < this.cap.passenger; i++) this.meshes.passenger.setColorAt(i, c.set(CD_LIGHT)); for (let i = 0; i < this.cap.loco; i++) this.meshes.loco.setColorAt(i, c.set(CD_DARK)); }
    this.ttCol = !live && !!tt;
    if (live) for (const v of live.list) {
      if (v.kind !== 'train') continue;
      for (let k = 0; k < 3 && counts.passenger < this.cap.passenger; k++) {
        live.trailAt(v, k * 26.2, a); const yaw0 = a.yaw; live.trailAt(v, k * 26.2 + 25.4, b);
        this.p.set((a.x + b.x) / 2, (a.y + b.y) / 2 + 0.05, (a.z + b.z) / 2);
        const yaw = Math.hypot(a.x - b.x, a.z - b.z) > 1 ? Math.atan2(a.x - b.x, a.z - b.z) : yaw0;
        this.q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, yaw); this.m4.compose(this.p, this.q, this.one);
        this.meshes.passenger.setMatrixAt(counts.passenger++, this.m4);
      }
    }
    for (const tr of this.trains) {
      if ((live || tt) && tr.kind !== 'freight') continue;
      const total = tr.cars * (tr.len + 0.8) + (tr.kind === 'freight' ? 18 : 0), sched = !live && tt;
      if (sched) { tr.shown = this.freight(tr, tt, dt, total); if (!tr.shown) continue; }
      else if (tr.wait > 0) { tr.wait -= dt; tr.v = 0; }
      else {
        const toEnd = tr.dir > 0 ? tr.route.L - tr.s : tr.s - total;
        const target = toEnd < 250 ? Math.max(1.5, tr.vmax * toEnd / 250) : tr.vmax;
        tr.v += THREE.MathUtils.clamp(target - tr.v, -1.2 * dt, 0.5 * dt);
        tr.s += tr.v * dt * tr.dir;
        if (tr.dir > 0 && tr.s >= tr.route.L - 2) { tr.dir = -1; tr.s = tr.route.L - total; tr.wait = 25; }
        if (tr.dir < 0 && tr.s <= total + 2) { tr.dir = 1; tr.s = total; tr.wait = 25; }
      }
      // head at s; cars trail behind (opposite to travel direction)
      let off = 0;
      const place = (mesh, len) => {
        const sh = tr.s - tr.dir * off, st = tr.s - tr.dir * (off + len);
        this.at(tr.route, sh, a); this.at(tr.route, st, b);
        this.p.copy(a).add(b).multiplyScalar(0.5); this.p.y += 0.05;
        if (Math.hypot(a.x - b.x, a.z - b.z) < 1) { off += len + 0.8; return; }
        const yaw = Math.atan2(a.x - b.x, a.z - b.z);
        this.q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, yaw);
        this.m4.compose(this.p, this.q, this.one);
        this.meshes[mesh].setMatrixAt(counts[mesh]++, this.m4);
        off += len + 0.8;
      };
      if (tr.kind === 'freight') { if (counts.loco < this.cap.loco) place('loco', 17); for (let k = 0; k < tr.cars && counts.wagon < this.cap.wagon; k++) place('wagon', 13.5); }
      else for (let k = 0; k < tr.cars && counts.passenger < this.cap.passenger; k++) place('passenger', 25.4);
    }
    for (const [k, m] of Object.entries(this.meshes)) { for (let i = counts[k]; i < m.count; i++) m.setMatrixAt(i, this.zero); m.instanceMatrix.needsUpdate = true; m.instanceColor && (m.instanceColor.needsUpdate = true); }
  }
}

// shared with the Google 3D view (glTF export of the same models)
export { merge, box, birdGeo };
