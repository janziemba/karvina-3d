// Behaviour of traffic and pedestrians (no rendering): routed trips on the street graphs,
// car following, junction priority, pedestrian crossings, traffic lights, bus stops, park walks.
const TAU = Math.PI * 2, clamp = (v, a, b) => Math.max(a, Math.min(b, v)), R = Math.random;

// ---------------------------------------------------------------- daily rhythm
// How busy the town is through the day (share of the daytime peak). Working days have the morning rush and the
// afternoon shift change; weekends start late and stay flatter. Nights are nearly empty.
const CAR_WD = [0.05, 0.03, 0.025, 0.03, 0.07, 0.3, 0.7, 1.0, 0.85, 0.62, 0.55, 0.58, 0.64, 0.72, 0.9, 1.0, 0.97, 0.85, 0.65, 0.46, 0.34, 0.25, 0.18, 0.1];
const CAR_WE = [0.08, 0.05, 0.035, 0.03, 0.035, 0.06, 0.14, 0.26, 0.42, 0.6, 0.7, 0.72, 0.66, 0.62, 0.66, 0.68, 0.66, 0.6, 0.5, 0.4, 0.3, 0.22, 0.16, 0.11];
const PPL_WD = [0.03, 0.015, 0.01, 0.01, 0.03, 0.12, 0.38, 0.7, 0.7, 0.72, 0.8, 0.86, 0.9, 0.9, 0.95, 1.0, 0.98, 0.9, 0.72, 0.5, 0.32, 0.18, 0.1, 0.05];
const PPL_WE = [0.05, 0.03, 0.015, 0.01, 0.01, 0.03, 0.1, 0.22, 0.42, 0.62, 0.8, 0.85, 0.8, 0.78, 0.85, 0.9, 0.88, 0.8, 0.65, 0.48, 0.34, 0.22, 0.14, 0.08];
// share of parking places taken: by homes (full at night) and by shops, offices and factories (full by day)
const HOME_WD = [0.93, 0.94, 0.94, 0.94, 0.93, 0.9, 0.82, 0.7, 0.6, 0.56, 0.55, 0.55, 0.56, 0.57, 0.6, 0.66, 0.74, 0.8, 0.85, 0.88, 0.9, 0.92, 0.93, 0.93];
const HOME_WE = [0.93, 0.94, 0.94, 0.94, 0.94, 0.93, 0.92, 0.9, 0.86, 0.8, 0.76, 0.74, 0.74, 0.75, 0.76, 0.78, 0.8, 0.82, 0.85, 0.88, 0.9, 0.92, 0.93, 0.93];
const WORK_WD = [0.05, 0.04, 0.04, 0.04, 0.05, 0.12, 0.4, 0.7, 0.82, 0.86, 0.86, 0.85, 0.84, 0.84, 0.8, 0.7, 0.6, 0.52, 0.42, 0.3, 0.18, 0.1, 0.07, 0.05];
const WORK_WE = [0.04, 0.03, 0.03, 0.03, 0.03, 0.04, 0.07, 0.14, 0.28, 0.42, 0.5, 0.52, 0.5, 0.46, 0.44, 0.42, 0.38, 0.32, 0.24, 0.16, 0.1, 0.06, 0.05, 0.04];
// shops: busy from the morning, fullest in the afternoon rush and on Saturday mornings, nearly empty at night
const SHOP_WD = [0.03, 0.02, 0.02, 0.02, 0.03, 0.06, 0.18, 0.36, 0.5, 0.6, 0.66, 0.68, 0.66, 0.66, 0.74, 0.86, 0.92, 0.88, 0.7, 0.46, 0.22, 0.08, 0.04, 0.03];
const SHOP_WE = [0.03, 0.02, 0.02, 0.02, 0.02, 0.03, 0.08, 0.3, 0.6, 0.8, 0.86, 0.8, 0.66, 0.56, 0.54, 0.54, 0.5, 0.44, 0.32, 0.2, 0.1, 0.05, 0.04, 0.03];
const at = (arr, h) => { const i = Math.floor(h) % 24, f = h - Math.floor(h); return arr[i] * (1 - f) + arr[(i + 1) % 24] * f; };
// Greens between the blocks of flats where children play (zones of kind 3 for the people simulation): beside every few blocks,
// a round patch well clear of the houses and of anything that drives. B: data/buildings.json, inside(x, z): a house there.
function roadWithin(g, x, z, r) {
  for (const e of g.edgesNear(x, z, r)) { const p = e.pts; for (let i = 2; i < p.length; i += 2) { const ax = p[i - 2], az = p[i - 1], bx = p[i] - ax, bz = p[i + 1] - az, t = clamp(((x - ax) * bx + (z - az) * bz) / (bx * bx + bz * bz || 1), 0, 1); if (Math.hypot(ax + bx * t - x, az + bz * t - z) < r) return true; } }
  return false;
}
export function estateZones(B, inside, gDrive, max = 420) {
  const out = [], taken = new Map(), key = (x, z) => Math.floor(x / 45) + ',' + Math.floor(z / 45);
  for (let i = 0; i < B.kind.length && out.length < max; i++) {
    if (B.kind[i] !== 1 || B.h[i] < 105 || hash(i, 3) > 0.5) continue;
    const o = B.obb[i], cx = o[0] / 10, cz = o[1] / 10, half = Math.max(o[2], o[3]) / 10, r = 8.5;
    for (let t = 0; t < 8; t++) {
      const a = (t + hash(i, 5) * 8) * 0.7854, d = Math.min(o[2], o[3]) / 10 + 11 + hash(i, 7 + t) * 9, x = cx + Math.sin(a) * Math.min(d, half + 14), z = cz + Math.cos(a) * Math.min(d, half + 14);
      let ok = !inside(x, z) && !roadWithin(gDrive, x, z, r + 6); for (let k = 0; k < 8 && ok; k++) ok = !inside(x + Math.sin(k * 0.7854) * r, z + Math.cos(k * 0.7854) * r);
      if (!ok) continue;
      let near = false; const gx = Math.floor(x / 45), gz = Math.floor(z / 45); for (let u = -1; u <= 1 && !near; u++) for (let v = -1; v <= 1 && !near; v++) { const q = taken.get((gx + u) + ',' + (gz + v)); if (q && Math.hypot(q[0] - x, q[1] - z) < 45) near = true; }
      if (near) break;
      const p = []; for (let k = 0; k < 12; k++) p.push(Math.round((x + Math.sin(k * 0.5236) * r) * 10), Math.round((z + Math.cos(k * 0.5236) * r) * 10));
      out.push({ k: 3, x: Math.round(x * 10) / 10, z: Math.round(z * 10) / 10, r, a: Math.round(Math.PI * r * r), p }); taken.set(key(x, z), [x, z]); break;
    }
  }
  return out;
}
// What stands in the street for the car the viewer drives. Trees (trunks) stop it like a wall: treeGrid packs them into 8-m
// cells as x, z pairs. Signs, traffic lights and bins fall over or are shoved: Props holds them as objects
// { x, z, r, m, down, fall(dir, v) } (furniture.js makes them).
export function treeGrid(T) {
  const g = new Map(); for (let i = 0; i < T.length; i += 4) { if (T[i + 2] < 35) continue; const x = T[i] / 10, z = T[i + 1] / 10, k = Math.floor(x / 8) * 8192 + Math.floor(z / 8); let l = g.get(k); if (!l) g.set(k, l = []); l.push(x, z); }
  return g;
}
export class Props {
  constructor() { this.g = new Map(); this.n = 0; this.live = []; }
  key(p) { return Math.floor(p.x / 8) * 8192 + Math.floor(p.z / 8); }
  add(p) { p.vx = 0; p.vz = 0; p.om = 0; p.tilt = 0; p.dir = 0; p.loose = p.kind !== 'pole'; p.cell = this.key(p); let l = this.g.get(p.cell); if (!l) this.g.set(p.cell, l = []); l.push(p); this.n++; }
  wake(p) { if (!p.awake) { p.awake = true; this.live.push(p); } }
  // the ones that were hit: they slide or roll on and come to rest, the knocked ones fall flat on the way
  step(dt, inside) {
    const L = this.live;
    for (let i = L.length - 1; i >= 0; i--) {
      const p = L[i], x = p.x + p.vx * dt, z = p.z + p.vz * dt;
      if (inside && inside(x, z)) { p.vx *= -0.3; p.vz *= -0.3; } else { p.x = x; p.z = z; }
      p.yaw += p.om * dt; const f = Math.exp(-dt * (p.down ? 3.4 : p.kind === 'big' ? 1.7 : 2.4)); p.vx *= f; p.vz *= f; p.om *= f;
      if (p.down && p.tilt < 1) p.tilt = Math.min(1, p.tilt + dt * (2 + 5 * p.tilt));
      p.place();
      const k = this.key(p); if (k !== p.cell) { const o = this.g.get(p.cell), j = o ? o.indexOf(p) : -1; if (j >= 0) o.splice(j, 1); let l = this.g.get(k); if (!l) this.g.set(k, l = []); l.push(p); p.cell = k; }
      if (p.vx * p.vx + p.vz * p.vz < 0.01 && (!p.down || p.tilt >= 1)) { p.vx = 0; p.vz = 0; p.om = 0; p.awake = false; L[i] = L[L.length - 1]; L.pop(); }
    }
  }
}
export function activity(hours, wday) {
  const we = wday === 0 || wday === 6;
  return { cars: at(we ? CAR_WE : CAR_WD, hours), people: at(we ? PPL_WE : PPL_WD, hours), home: at(we ? HOME_WE : HOME_WD, hours), work: at(we ? WORK_WE : WORK_WD, hours), shop: at(we ? SHOP_WE : SHOP_WD, hours) };
}

// ---------------------------------------------------------------- graph helpers
export function nodeOf(e, dir, end) { return (dir > 0) === end ? e.b : e.a; }
function tangents(e) {
  if (e.t0) return; const p = e.pts, n = p.length / 2;
  let x = p[2] - p[0], z = p[3] - p[1], l = Math.hypot(x, z) || 1; e.t0 = [x / l, z / l];
  x = p[2 * n - 2] - p[2 * n - 4]; z = p[2 * n - 1] - p[2 * n - 3]; l = Math.hypot(x, z) || 1; e.t1 = [x / l, z / l];
}
const startT = (e, dir) => (tangents(e), dir > 0 ? e.t0 : [-e.t1[0], -e.t1[1]]);
const endT = (e, dir) => (tangents(e), dir > 0 ? e.t1 : [-e.t0[0], -e.t0[1]]);
// closest point of an edge polyline: {s, d, side} (side > 0: point lies to the right of the + direction)
export function project(e, x, z) {
  const p = e.pts; let best = { s: 0, d: 1e9, side: 1, tx: 1, tz: 0 };
  for (let k = 0; k < p.length / 2 - 1; k++) {
    const ax = p[2 * k], az = p[2 * k + 1], dx = p[2 * k + 2] - ax, dz = p[2 * k + 3] - az, l2 = dx * dx + dz * dz || 1;
    const t = clamp(((x - ax) * dx + (z - az) * dz) / l2, 0, 1), px = ax + dx * t, pz = az + dz * t, d = Math.hypot(x - px, z - pz);
    if (d < best.d) { const l = Math.sqrt(l2); best = { s: e.cum[k] + l * t, d, side: ((x - px) * (-dz) + (z - pz) * dx) > 0 ? 1 : -1, tx: dx / l, tz: dz / l }; }
  }
  return best;
}
function nearestEdge(g, x, z, r, filter) { let best = null; for (const e of g.edgesNear(x, z, r)) { if (filter && !filter(e)) continue; const pr = project(e, x, z); if (pr.d < r && (!best || pr.d < best.pr.d)) best = { e, pr }; } return best; }

// where the emergency services are based: fire engines keep to the main fire station (HS Karviná, Ostravská), ambulances to the
// two hospitals (Karviná-Ráj and the miners' hospital in Nové Město); police cars are everywhere
const SERVICE = { firetruck: { at: [[-616, -8]], near: 0.8, away: 0.3, home: 0.5, call: 0.7 }, ambulance: { at: [[629, 759], [-80, -1702]], near: 0.75, away: 0.35, home: 0.55, call: 0.5 }, police: { at: [], near: 0, away: 1, home: 0, call: 0.3 } };
const baseNear = (sv, x, z) => { let b = null, bd = 1e9; for (const a of sv.at) { const d = Math.hypot(a[0] - x, a[1] - z); if (d < bd) { bd = d; b = a; } } return [b, bd]; };
export class Router {
  constructor(g, cost) {
    this.g = g; this.cost = cost; const N = g.nx.length;
    this.dist = new Float64Array(N); this.stamp = new Uint32Array(N); this.pe = new Array(N); this.pd = new Int8Array(N); this.run = 0;
    this.grid = new Map(); this.cell = 200;
    for (let i = 0; i < N; i++) { if (!g.out[i].length) continue; const k = Math.floor(g.nx[i] / 200) + ',' + Math.floor(g.nz[i] / 200); let l = this.grid.get(k); if (!l) this.grid.set(k, l = []); l.push(i); }
  }
  nodesNear(x, z, r) { const out = [], c = this.cell; for (let i = Math.floor((x - r) / c); i <= Math.floor((x + r) / c); i++) for (let j = Math.floor((z - r) / c); j <= Math.floor((z + r) / c); j++) { const l = this.grid.get(i + ',' + j); if (l) for (const n of l) if ((this.g.nx[n] - x) ** 2 + (this.g.nz[n] - z) ** 2 < r * r) out.push(n); } return out; }
  randomNode(x, z, r0, r1) { for (let t = 0; t < 10; t++) { const a = R() * TAU, d = r0 + (r1 - r0) * Math.sqrt(R()); const l = this.nodesNear(x + Math.cos(a) * d, z + Math.sin(a) * d, 220); if (l.length) return l[Math.floor(R() * l.length)]; } return -1; }
  route(a, b, ban = null) {
    if (a < 0 || b < 0 || a === b) return null;
    const g = this.g, run = ++this.run, dist = this.dist, stamp = this.stamp, hd = [0], hn = [a]; dist[a] = 0; stamp[a] = run; this.pe[a] = null;
    while (hn.length) {
      const d = hd[0], n = hn[0], ld = hd.pop(), ln = hn.pop();
      if (hn.length) { let i = 0; const N = hn.length; for (;;) { let c = 2 * i + 1; if (c >= N) break; if (c + 1 < N && hd[c + 1] < hd[c]) c++; if (hd[c] >= ld) break; hd[i] = hd[c]; hn[i] = hn[c]; i = c; } hd[i] = ld; hn[i] = ln; }
      if (d > dist[n] + 1e-6) continue; if (n === b) break;
      for (const o of g.out[n]) {
        if (n === a && ban && o.e === ban) continue;
        const m = o.dir > 0 ? o.e.b : o.e.a, nd = d + this.cost(o.e);
        if (stamp[m] !== run || nd < dist[m]) {
          dist[m] = nd; stamp[m] = run; this.pe[m] = o.e; this.pd[m] = o.dir;
          let i = hn.length; hd.push(nd); hn.push(m); while (i > 0) { const q = (i - 1) >> 1; if (hd[q] <= nd) break; hd[i] = hd[q]; hn[i] = hn[q]; i = q; } hd[i] = nd; hn[i] = m;
        }
      }
    }
    if (stamp[b] !== run) return null;
    const out = []; let n = b, guard = 0;
    while (n !== a && guard++ < 5000) { const e = this.pe[n], dir = this.pd[n]; out.push({ e, dir }); n = dir > 0 ? e.a : e.b; }
    return out.reverse();
  }
}

// ---------------------------------------------------------------- traffic
const TYPE_W = [8, 8, 7, 5, 3.5, 1.6, 1, 0.3, 0.25, 0.05, 0, 0, 0, 0, 0, 1, 1];
const IDM = { car: [1.9, 2.6, 1.25], van: [1.6, 2.4, 1.35], truck: [0.9, 2.0, 1.7], bus: [1.0, 2.0, 1.6], moto: [2.8, 3.0, 1.0] };
const NONE = [];
const blankCar = () => ({ i: 0, mi: 0, cls: '', len: 0, wb: 0, live: false, x: 0, y: 0, z: 0, yaw: 0, roll: 0, v: 0, dist: 0, brake: 0, route: null, ri: 0, s: 0, off: 0, lane: 0, fx: 0, fz: 0, rx: 0, rz: 0, drv: 1, wait: 0, go: 0, dwell: 0, dwellT: 8, lastStop: -1, followed: false, e: null, dir: 1, dEnd: 0, newColor: true, extra: undefined, pk: undefined,
  why: 0, whyP: 0, blk: null, gv: null, lk: null, jWait: 0, lockWait: 0, lockGo: 0, bodyGo: 0, bodyWait: 0, bcK: undefined, bcD: 0, bcV: 0, bcB: null, crossGo: 0, crossWait: 0, pedGo: 0, pedWait: 0, pedLong: 0, pedPush: 0, tripT: 0, pit: 0, bank: 0,
  yT: undefined, em: undefined, emPass: undefined, work: undefined, siren: undefined, sig: undefined, stuck: undefined, rk: undefined, gT: undefined, home: undefined, held: undefined, ring: undefined,
  man: undefined, manual: undefined, park: undefined, retry: undefined, retryAt: undefined, input: undefined, fresh: undefined, wreck: undefined, rest: undefined, steer: undefined, vx: undefined, vz: undefined, om: undefined, deckT: undefined, yTo: undefined, obs: undefined, hlD: undefined, hwD: undefined,
  tax: undefined, taz: undefined, tkx: undefined, tkz: undefined, tyaw: undefined, paint: undefined, tarp: undefined, sc: undefined,
  plan: undefined, tti: undefined, ttk: undefined, ttPark: undefined, ttWill: undefined, ttSide: undefined, ttEnd: undefined, ttBehind: undefined, ttDwell: undefined, ttLate: undefined, ttTurn: undefined });
const twoOff = (w) => Math.min(Math.max(w / 4, Math.min(0.95, w / 2 - 0.55)), 1.75);
function ptSeg(px, pz, ax, az, bx, bz) { const vx = bx - ax, vz = bz - az, l2 = vx * vx + vz * vz, t = l2 ? clamp(((px - ax) * vx + (pz - az) * vz) / l2, 0, 1) : 0; return Math.hypot(ax + vx * t - px, az + vz * t - pz); }
function segDist(ax, az, bx, bz, cx, cz, dx, dz) {
  const r1 = bx - ax, r2 = bz - az, s1 = dx - cx, s2 = dz - cz, den = r1 * s2 - r2 * s1;
  if (Math.abs(den) > 1e-9) { const t = ((cx - ax) * s2 - (cz - az) * s1) / den, u = ((cx - ax) * r2 - (cz - az) * r1) / den; if (t >= 0 && t <= 1 && u >= 0 && u <= 1) return 0; }
  return Math.min(ptSeg(ax, az, cx, cz, dx, dz), ptSeg(bx, bz, cx, cz, dx, dz), ptSeg(cx, cz, ax, az, bx, bz), ptSeg(dx, dz, ax, az, bx, bz));
}
// +1 right turn, -1 left turn, 0 straight on
function turnOf(e, dir, next) { const a = endT(e, dir), b = startT(next.e, next.dir), s = a[0] * b[1] - a[1] * b[0]; return s > 0.5 ? 1 : s < -0.5 ? -1 : 0; }
const frac = (v) => ((v % 1) + 1) % 1;
// ---------------------------------------------------------------- traffic lights
// Signal heads from the map are grouped into junctions. Each junction runs a fixed plan: the main axis gets green,
// then the cross axis, with amber and a short all-red in between; a lone crossing gives cars green and then
// stops them for the people waiting. States: 0 red, 1 red + amber, 2 green, 3 amber.
export function signalState(J, grp, time) {
  const t = (time + J.off) % J.C, a = J.g[grp][0], b = J.g[grp][1];
  if (t >= a && t < b) return 2; if (t >= b && t < b + 3) return 3;
  const u = (a - t + J.C) % J.C; return u > 0 && u <= 2 ? 1 : 0;
}
// The way people walk over each zebra crossing (unit vectors jx, jz per crossing): the direction of the footpath that crosses
// the road there, so that the two halves of a crossing over a dual carriageway lie in one line, as painted in the street.
export function crossingAxes(F, gWalk) {
  const C = F.crossings || [], n = C.length / 4, out = new Float32Array(n * 2), dirAt = (e, s) => { const cum = e.cum, p = e.pts; let k = 1; while (k < cum.length - 1 && cum[k] < s) k++; const dx = p[2 * k] - p[2 * k - 2], dz = p[2 * k + 1] - p[2 * k - 1], l = Math.hypot(dx, dz) || 1; return [dx / l, dz / l]; };
  for (let i = 0; i < n; i++) {
    const x = C[i * 4] / 10, z = C[i * 4 + 1] / 10, a = C[i * 4 + 2] / 1000, fx = Math.sin(a), fz = Math.cos(a), rx = fz, rz = -fx; let jx = rx, jz = rz, best = 2.2;
    if (gWalk) for (const e of gWalk.edgesNear(x, z, 8)) {
      const pr = project(e, x, z); if (pr.d >= best) continue;
      // the path on both sides of the road, not only at the middle of it (which may be the corner of a bend)
      const s0 = Math.max(0, pr.s - 5), s1 = Math.min(e.L, pr.s + 5); if (s1 - s0 < 3) continue;
      const q0 = edgeAt(e, s0, 1), q1 = edgeAt(e, s1, 1); let dx = q1.x - q0.x, dz = q1.z - q0.z; const l = Math.hypot(dx, dz); if (l < 2) continue; dx /= l; dz /= l;
      const across = dx * rx + dz * rz; if (Math.abs(across) < 0.72) continue;            // runs along the road, or too skew to be the crossing
      best = pr.d; jx = dx * Math.sign(across); jz = dz * Math.sign(across);
    }
    out[i * 2] = jx; out[i * 2 + 1] = jz;
  }
  // the two halves over a dual carriageway: both along the line that joins them
  const pairs = [];
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    const dx = (C[j * 4] - C[i * 4]) / 10, dz = (C[j * 4 + 1] - C[i * 4 + 1]) / 10, d = Math.hypot(dx, dz); if (d > 24 || d < 5) continue;
    const a = C[i * 4 + 2] / 1000, b = C[j * 4 + 2] / 1000, fx = Math.sin(a), fz = Math.cos(a); if (Math.abs(fx * Math.sin(b) + fz * Math.cos(b)) < 0.92) continue;
    const along = Math.abs(dx * fx + dz * fz), lat = Math.abs(dx * fz - dz * fx); if (along <= lat * 0.5) pairs.push([d, i, j, dx / d, dz / d]);
  }
  pairs.sort((p, q) => p[0] - q[0]); const used = new Set();
  for (const [, i, j, ux, uz] of pairs) {
    if (used.has(i) || used.has(j)) continue; used.add(i); used.add(j);
    for (const k of [i, j]) { const a = C[k * 4 + 2] / 1000, sg = Math.sign(ux * Math.cos(a) - uz * Math.sin(a)) || 1; out[k * 2] = ux * sg; out[k * 2 + 1] = uz * sg; }
  }
  return out;
}
// point and heading of an edge at the distance s from its start in the direction dir
function edgeAt(e, s, dir) {
  const L = e.L, d = clamp(dir > 0 ? s : L - s, 0, L), cum = e.cum, p = e.pts; let k = 1; while (k < cum.length - 1 && cum[k] < d) k++;
  const t = (d - cum[k - 1]) / ((cum[k] - cum[k - 1]) || 1), x0 = p[2 * k - 2], z0 = p[2 * k - 1], x1 = p[2 * k], z1 = p[2 * k + 1], l = Math.hypot(x1 - x0, z1 - z0) || 1;
  return { x: x0 + (x1 - x0) * t, z: z0 + (z1 - z0) * t, tx: (x1 - x0) / l * dir, tz: (z1 - z0) / l * dir };
}
// Junctions with traffic lights: those that have signal heads on the map, and every other larger junction where main roads
// cross on the level (not roundabouts, not the slip roads of an interchange). Every way into such a junction gets a stop line
// with a signal head of its own; the heads are returned for drawing (heads: x, z, yaw like F.signals; head: their phases).
export function signalPlan(g, F) {
  const S = F.signals || [], n = S.length / 3, par = Array.from({ length: n }, (_, i) => i), find = (i) => { while (par[i] !== i) i = par[i] = par[par[i]]; return i; };
  const px = (i) => S[i * 3] / 10, pz = (i) => S[i * 3 + 1] / 10;
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) if (Math.hypot(px(i) - px(j), pz(i) - pz(j)) < 46) par[find(i)] = find(j);
  const inc = new Map(); for (const e of g.edges) for (const nd of [e.a, e.b]) { let l = inc.get(nd); if (!l) inc.set(nd, l = []); l.push(e); }
  const deg = (nd) => (inc.get(nd) || []).length;
  const clusters = new Map(); for (let i = 0; i < n; i++) { const r = find(i); let c = clusters.get(r); if (!c) clusters.set(r, c = []); c.push(i); }
  // roundabouts: short rings of one-way streets
  const out1 = new Map(); for (const e of g.edges) if (e.oneway) { let l = out1.get(e.a); if (!l) out1.set(e.a, l = []); l.push(e); }
  const ring = new Set();
  for (const e0 of g.edges) {
    if (!e0.oneway || e0.L > 80) continue; const path = [e0]; let node = e0.b, tot = e0.L;
    for (let k = 0; k < 8 && node !== e0.a; k++) {
      const h = endT(path[path.length - 1], 1), nx = (out1.get(node) || []).filter((e) => e.L <= 80 && !path.includes(e)); if (!nx.length) break;
      let best = nx[0], bc = -2; for (const e of nx) { const t = startT(e, 1), c = h[0] * t[0] + h[1] * t[1]; if (c > bc) { bc = c; best = e; } }
      path.push(best); tot += best.L; node = best.b;
    }
    if (node === e0.a && path.length >= 3 && tot < 260) for (const e of path) { ring.add(e.a); ring.add(e.b); }
  }
  const seeds = [];
  for (const pts of clusters.values()) {
    let cx = 0, cz = 0; for (const i of pts) { cx += px(i); cz += pz(i); } cx /= pts.length; cz /= pts.length;
    let rad = 14; for (const i of pts) rad = Math.max(rad, Math.hypot(px(i) - cx, pz(i) - cz) + 10);
    seeds.push({ cx, cz, rad, pts });
  }
  // larger junctions without mapped signals: groups of junction nodes where at least three main-road arms meet and cross
  {
    const jn = []; for (const [nd, l] of inc) if (l.length >= 3) jn.push(nd);
    const jp = new Map(jn.map((nd) => [nd, nd])), jf = (i) => { while (jp.get(i) !== i) { jp.set(i, jp.get(jp.get(i))); i = jp.get(i); } return i; };
    const grid = new Map(); for (const nd of jn) { const k = Math.floor(g.nx[nd] / 40) + ',' + Math.floor(g.nz[nd] / 40); let l = grid.get(k); if (!l) grid.set(k, l = []); l.push(nd); }
    for (const nd of jn) { const ci = Math.floor(g.nx[nd] / 40), cj = Math.floor(g.nz[nd] / 40); for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const m of grid.get((ci + a) + ',' + (cj + b)) || []) if (m > nd && Math.hypot(g.nx[nd] - g.nx[m], g.nz[nd] - g.nz[m]) < 38) jp.set(jf(nd), jf(m)); }
    const groups = new Map(); for (const nd of jn) { const r = jf(nd); let l = groups.get(r); if (!l) groups.set(r, l = []); l.push(nd); }
    for (const nodes of groups.values()) {
      if (nodes.some((nd) => ring.has(nd))) continue; const set = new Set(nodes), arms = [];
      for (const nd of nodes) for (const e of inc.get(nd)) { const other = e.a === nd ? e.b : e.a; if (set.has(other) && e.L < 60) continue; const dir = e.b === nd ? 1 : -1; if (dir < 0 && e.oneway) continue; arms.push({ e, h: endT(e, dir) }); }
      const main = arms.filter((a) => a.e.type <= 4), big = main.filter((a) => a.e.type <= 3); if (!((main.length >= 3 && big.length >= 2) || main.length >= 4)) continue;
      let cross = 0; for (let i = 0; i < main.length; i++) for (let j = i + 1; j < main.length; j++) if (Math.abs(main[i].h[0] * main[j].h[0] + main[i].h[1] * main[j].h[1]) < 0.64) cross++;
      if (!cross || main.every((a) => a.e.oneway)) continue;                                   // only merging and parting ways: slip roads
      let cx = 0, cz = 0; for (const nd of nodes) { cx += g.nx[nd]; cz += g.nz[nd]; } cx /= nodes.length; cz /= nodes.length;
      if (seeds.some((q) => Math.hypot(q.cx - cx, q.cz - cz) < q.rad + 55)) continue;
      let rad = 14; for (const nd of nodes) rad = Math.max(rad, Math.hypot(g.nx[nd] - cx, g.nz[nd] - cz) + 6);
      seeds.push({ cx, cz, rad, pts: [], made: true });
    }
  }
  const junctions = [], heads = [], phase = [];
  for (const { cx, cz, rad, pts, made } of seeds) {
    const nodes = new Set(); for (const [nd, l] of inc) if (l.length >= 3 && Math.hypot(g.nx[nd] - cx, g.nz[nd] - cz) < rad) nodes.add(nd);
    // the junction also takes in the nodes a few metres on (the other carriageway, a turning lane)
    for (let it = 0; it < 3; it++) for (const nd of [...nodes]) for (const e of inc.get(nd)) { const o = e.a === nd ? e.b : e.a; if (!nodes.has(o) && e.L < 40 && deg(o) >= 3 && !ring.has(o) && Math.hypot(g.nx[o] - cx, g.nz[o] - cz) < rad + 45) nodes.add(o); }
    const J = { x: cx, z: cz, r: rad, C: 60, off: frac(cx * 0.0137 + cz * 0.0071) * 60, g: [[0, 42], [60, 60]], app: [], ped: nodes.size === 0, made: !!made };
    const add = (e, dir, s) => { if (!J.app.some((a) => a.e === e && a.dir === dir)) J.app.push({ e, dir, h: endT(e, dir), s, grp: 0 }); };
    for (const nd of nodes) for (const e of inc.get(nd)) {
      const other = e.a === nd ? e.b : e.a; if (nodes.has(other) && e.L < 60) continue;       // a link inside the junction
      const dir = e.b === nd ? 1 : -1; if (dir < 0 && e.oneway) continue;
      add(e, dir, Math.max(1, e.L - (e.L > 16 ? 7 : e.L * 0.45)));
    }
    for (const i of pts) {
      const ne = nearestEdge(g, px(i), pz(i), 9); if (!ne) continue; const e = ne.e; let hit = false;
      for (const a of J.app) if (a.e === e) { hit = true; const st = a.dir > 0 ? ne.pr.s : e.L - ne.pr.s; if (e.L - st < 45 && e.L - st > 5) a.s = Math.max(1, st - 1); }
      if (!hit && J.ped) for (const dir of e.oneway ? [1] : [1, -1]) { const st = dir > 0 ? ne.pr.s : e.L - ne.pr.s; if (st > 5) add(e, dir, st - 4); }
    }
    if (!J.app.length) { for (const i of pts) { heads.push(S[i * 3], S[i * 3 + 1], S[i * 3 + 2]); phase.push(0, 60, 0, 60); } continue; }
    let ref = J.app[0]; for (const a of J.app) if (a.e.type < ref.e.type || (a.e.type === ref.e.type && a.e.L > ref.e.L)) ref = a;
    let n1 = 0; for (const a of J.app) { a.grp = Math.abs(a.h[0] * ref.h[0] + a.h[1] * ref.h[1]) > 0.64 ? 0 : 1; n1 += a.grp; }
    J.C = J.app.some((a) => a.e.type <= 3) && !J.ped ? 72 : 60; J.off = frac(cx * 0.0137 + cz * 0.0071) * J.C;
    if (n1 && n1 < J.app.length) { const g0 = Math.round((J.C - 10) * 0.56); J.g = [[0, g0], [g0 + 5, J.C - 5]]; }
    else { for (const a of J.app) a.grp = 0; J.g = [[0, J.C - 18], [J.C, J.C]]; }
    if (J.ped) for (const i of pts) {                         // a lone signalled crossing keeps the heads of the map
      let best = null, bd = 1e9;
      for (const a of J.app) { const pr = project(a.e, px(i), pz(i)), st = a.dir > 0 ? pr.s : a.e.L - pr.s, d = pr.d + Math.abs(st - a.s) * 0.3 + (pr.side === a.dir ? 0 : 3); if (d < bd) { bd = d; best = a; } }
      const gp = J.g[best ? best.grp : 0]; heads.push(S[i * 3], S[i * 3 + 1], S[i * 3 + 2]); phase.push(J.off, J.C, gp[0], gp[1]);
    } else for (const a of J.app) {                           // a head at every stop line, on the right (and on the left of a wide one-way arm)
      const q = edgeAt(a.e, a.s, a.dir), off = (a.e.w || 6) / 2 + 1.1, gp = J.g[a.grp], yaw = Math.atan2(-q.tx, -q.tz);
      for (const side of a.e.oneway && a.e.lanes > 1 ? [1, -1] : [1]) { heads.push(Math.round((q.x - q.tz * off * side) * 10), Math.round((q.z + q.tx * off * side) * 10), Math.round(((yaw % TAU) + TAU) % TAU * 1000)); phase.push(J.off, J.C, gp[0], gp[1]); }
    }
    junctions.push(J);
  }
  return { junctions, heads, head: Float32Array.from(phase) };
}

export class TrafficSim {
  constructor(g, models, max, F, shared, extraBus = 0, extraPark = 0) {
    this.g = g; this.models = models; this.max = max; this.shared = shared; shared.gDrive = g; this.active = 0; this.o = {}; this.rr = 0; this.time = 0; this.tt = null;
    this.router = new Router(g, (e) => e.L / Math.max(2.5, e.speed * (e.type >= 7 ? 0.6 : 1)));
    this.heavy = new Router(g, (e) => e.L / Math.max(2.5, e.speed) * (e.type >= 6 ? 5 : 1));
    for (const e of g.edges) { e.cross = []; e.sig = []; e.stops = []; }
    // pedestrian crossings, traffic lights and bus stops along the edges
    shared.cross = []; const C = F.crossings || [];
    for (let i = 0; i < C.length; i += 4) {
      const x = C[i] / 10, z = C[i + 1] / 10, id = shared.cross.length, a = C[i + 2] / 1000;
      shared.cross.push({ x, z, tx: Math.sin(a), tz: Math.cos(a), w: Math.max(4, C[i + 3] / 10) });
      for (const e of g.edgesNear(x, z, 6)) { const pr = project(e, x, z); if (pr.d < 4) e.cross.push({ s: pr.s, id }); }
    }
    shared.crossOcc = new Float32Array(shared.cross.length); shared.pedGrid = new Map();
    const plan = shared.plan || (shared.plan = signalPlan(g, F));
    for (const J of plan.junctions) for (const a of J.app) a.e.sig.push({ s: a.dir > 0 ? a.s : a.e.L - a.s, dir: a.dir, J, grp: a.grp });
    // people at a signalled crossing wait for the cars' red
    for (const e of g.edges) if (e.sig.length) for (const x of e.cross) { const q = shared.cross[x.id], sg = e.sig[0]; if (Math.hypot(q.x - sg.J.x, q.z - sg.J.z) < sg.J.r + 18) q.sig = sg; }
    const T = F.stops || []; shared.stops = [];
    for (let i = 0; i < T.length; i += 4) { const x = T[i] / 10, z = T[i + 1] / 10, id = i / 4, ne = nearestEdge(g, x, z, 14, (e) => e.type <= 7); shared.stops.push({ x, z, face: T[i + 2] / 1000, ok: !!ne }); if (ne) ne.e.stops.push({ s: ne.pr.s, dir: ne.pr.side, id }); }
    // pool with a fixed model per car, shuffled so that any prefix keeps the mix
    let tw = 0; for (const m of models) tw += m.w;
    this.cars = [];
    for (let i = 0; i < max; i++) {
      let x = (i + R()) / max * tw, mi = 0; for (; mi < models.length - 1; mi++) { x -= models[mi].w; if (x <= 0) break; }
      const m = models[mi];
      this.cars.push({ i, mi, cls: m.cls, len: m.len, wb: m.wb, live: false, x: 0, y: 0, z: 0, yaw: 0, roll: 0, v: 0, dist: 0, brake: 0, route: null, ri: 0, s: 0, off: 0, lane: 0, fx: 0, fz: 0, rx: 0, rz: 0, drv: 0.86 + R() * 0.26, wait: 0, go: 0, dwell: 0, dwellT: 8, lastStop: -1, followed: false, e: null, dir: 1, dEnd: 0, newColor: true });
    }
    // the emergency services always have a few vehicles of their own, whatever the size of the pool
    // ... and two articulated lorries pass along the main roads now and then (place() keeps them to those)
    for (const [id, need] of [['firetruck', 3], ['ambulance', 3], ['police', 3], ['garbage', 2], ['semi', 2]]) {
      const mi = models.findIndex(m => m.id === id); if (mi < 0) continue; let have = this.cars.filter(c => c.mi === mi).length;
      for (const c of this.cars) { if (have >= need) break; const m0 = models[c.mi]; if (m0.cls !== 'car' || SERVICE[m0.id] || m0.w < 3) continue; const m = models[mi]; c.mi = mi; c.cls = m.cls; c.len = m.len; c.wb = m.wb; have++; }
    }
    for (let i = max - 1; i > 0; i--) { const j = Math.floor(R() * (i + 1)); [this.cars[i], this.cars[j]] = [this.cars[j], this.cars[i]]; }
    // cars that set out from a parking place (setParking): a few of the commonest models, on the road only while they drive away
    { const pm = models.map((m, mi) => [m, mi]).filter(([m]) => m.cls === 'car' && !m.noPark && m.len <= 5.0 && !SERVICE[m.id] && m.id !== 'taxi').sort((a, b) => b[0].w - a[0].w).slice(0, 8);
      for (let k = 0; k < extraPark && pm.length; k++) { const [m, mi] = pm[k % pm.length];
        this.cars.push({ i: max + 1000 + k, mi, cls: m.cls, len: m.len, wb: m.wb, live: false, x: 0, y: 0, z: 0, yaw: 0, roll: 0, v: 0, dist: 0, brake: 0, route: null, ri: 0, s: 0, off: 0, lane: 0, fx: 0, fz: 0, rx: 0, rz: 0, drv: 0.86 + R() * 0.26, wait: 0, go: 0, dwell: 0, dwellT: 8, lastStop: -1, followed: false, e: null, dir: 1, dEnd: 0, newColor: true, extra: true, pk: true }); } }
    // buses of the timetable (transit.js): these, and the buses of the pool, then come and go by the timetable
    const bm = models.findIndex(m => m.id === 'bus'), mm = models.findIndex(m => m.id === 'midibus');
    for (let k = 0; k < extraBus && bm >= 0; k++) {
      const mi = k % 6 === 5 && mm >= 0 ? mm : bm, m = models[mi];
      this.cars.push({ i: max + k, mi, cls: 'bus', len: m.len, wb: m.wb, live: false, x: 0, y: 0, z: 0, yaw: 0, roll: 0, v: 0, dist: 0, brake: 0, route: null, ri: 0, s: 0, off: 0, lane: 0, fx: 0, fz: 0, rx: 0, rz: 0, drv: 1, wait: 0, go: 0, dwell: 0, dwellT: 8, lastStop: -1, followed: false, e: null, dir: 1, dEnd: 0, newColor: true, extra: true });
    }
    // Every vehicle gets all the fields it will ever carry now, in one order: the engine then keeps them all in one layout
    // and reads them fast (fields added along the way, in whatever order things happen, cost about half the speed).
    this.cars = this.cars.map((c) => Object.assign(blankCar(), c));
    this.occ = new Map(); this.app = new Map(); this.occP = new Map(); this.emN = new Map(); this.locks = new Map();
    // roundabouts: one-way streets that run round in a short circle (e.ring). Whoever drives on the ring has priority over
    // whoever enters, and closes up on the ring instead of keeping its junctions clear (or a full ring would never move).
    { const path = [], walk = (e0, n, len, depth) => { if (depth > 9 || len > 230) return false;
        for (const q of g.out[n]) { const e = q.e; if (!e.oneway || path.includes(e)) { if (e === e0 && depth >= 2 && e.oneway) return true; continue; } path.push(e); if (walk(e0, nodeOf(e, q.dir, true), len + e.L, depth + 1)) return true; path.pop(); }
        return false; };
      let n = 0; for (const e of g.edges) { if (!e.oneway || e.ring !== undefined) continue; path.length = 0; path.push(e); if (walk(e, e.b, e.L, 0)) for (const q of path) { if (!q.ring) n++; q.ring = true; } else e.ring = false; }
      this.rings = n; }
  }
  // How far before the end of a street a vehicle waits: clear of the widest street that crosses there (4 to 13 m).
  setback(e, dir) {
    const key = dir > 0 ? 'sbB' : 'sbA'; if (e[key] !== undefined) return e[key];
    const n = nodeOf(e, dir, true), a = endT(e, dir); let hw = 0;
    let ac = 0;
    for (const q of this.incident(n)) { if (q === e) continue; const t = q.a === n ? startT(q, 1) : endT(q, 1), cs = t[0] * a[0] + t[1] * a[1];
      // a street that runs in at a narrow angle beside this one: wait where the two are still a lane apart
      const into = q.b === n ? cs : (q.oneway ? -2 : -cs); if (into > 0.8 && into < 0.9995) ac = Math.max(ac, Math.min(16, 1.3 / Math.sqrt((1 - into) / 2) + 1.5));
      if (Math.abs(cs) > 0.8) continue; hw = Math.max(hw, (q.w || 6) / 2); }
    return (e[key] = Math.max(ac, hw ? clamp(hw + 2.2, 4, 13) : 4));
  }
  // How the ground lies under a vehicle: pit (nose up +) and bank (right side up +), from the heights under its axles and
  // its two sides; on a bridge deck it stands level. (shared.ground: main.js; none when run without a terrain.)
  tilt(c, dt, near) {
    const G = this.shared.ground; if (!G) return; let p = 0, b = 0;
    if (near && !(c.y > 0.4)) { const hx = Math.sin(c.yaw), hz = Math.cos(c.yaw), w = c.cls === 'moto' ? 0.3 : 0.8;
      p = Math.atan2(G(c.fx, c.fz) - G(c.rx, c.rz), c.wb); b = Math.atan2(G(c.x - hz * w, c.z + hx * w) - G(c.x + hz * w, c.z - hx * w), 2 * w); p = clamp(p, -0.45, 0.45); b = clamp(b, -0.4, 0.4); }
    const k = 1 - Math.exp(-dt * 7); c.pit = (c.pit || 0) + (p - (c.pit || 0)) * k; c.bank = (c.bank || 0) + (b - (c.bank || 0)) * k;
  }
  incident(n) {
    if (!this.inc) { this.inc = new Map(); for (const q of this.g.edges) for (const nd of [q.a, q.b]) { let l = this.inc.get(nd); if (!l) this.inc.set(nd, l = []); l.push(q); } }
    return this.inc.get(n) || NONE;
  }
  // ---- Junctions: where ways cross, one at a time.
  // A movement is the way through the junction at the end of street e into street ne: four points from the stop line to
  // where the vehicle is clear of the junction, in the lanes it uses (the route of the front axle: to the end of e, across
  // to the line of ne, along it).
  movement(e, dir, ne, ndir) {
    const mm = dir > 0 ? (e.mvB || (e.mvB = new Map())) : (e.mvA || (e.mvA = new Map())), k = ne.i * 2 + (ndir > 0 ? 1 : 0); let m = mm.get(k); if (m) return m;
    const g = this.g, n = nodeOf(e, dir, true), x = g.nx[n], z = g.nz[n], a = endT(e, dir), b = startT(ne, ndir), oi = e.oneway ? 0 : twoOff(e.w), oo = ne.oneway ? 0 : twoOff(ne.w), si = this.setback(e, dir), so = this.setback(ne, -ndir);
    m = { n, e, dir, ne, ndir, si, so, ang: Math.atan2(a[0] * b[1] - a[1] * b[0], a[0] * b[0] + a[1] * b[1]), cl: Math.min(2.2, 1.9 * (oi || 9), 1.9 * (oo || 9)), cf: new Map(),
      p: [x - a[0] * si - a[1] * oi, z - a[1] * si + a[0] * oi, x - a[1] * oi, z + a[0] * oi, x - b[1] * oo, z + b[0] * oo, x + b[0] * so - b[1] * oo, z + b[1] * so + b[0] * oo] };
    mm.set(k, m); return m;
  }
  // do two movements of one junction get in each other's way?
  conflict(m1, m2) {
    let c = m1.cf.get(m2); if (c !== undefined) return c;
    c = false;
    if (m1.e === m2.e && m1.dir === m2.dir) c = false;                                   // out of one street: one follows the other
    else if (m1.e === m2.ne && m1.ne === m2.e) c = false;                              // each other's way backwards: they pass as anywhere along the street
    else { const p = m1.p, q = m2.p, cl = Math.min(m1.cl, m2.cl);
      for (let i = 0; i < 3 && !c; i++) for (let j = 0; j < 3 && !c; j++) {
        if ((i === 0 && j === 2 && m1.e === m2.ne) || (i === 2 && j === 0 && m1.ne === m2.e)) continue;      // the two directions of one street
        if (segDist(p[2 * i], p[2 * i + 1], p[2 * i + 2], p[2 * i + 3], q[2 * j], q[2 * j + 1], q[2 * j + 2], q[2 * j + 3]) < cl) c = true; } }
    m1.cf.set(m2, c); m2.cf.set(m1, c); return c;
  }
  // does the holder h get in the way of a vehicle that wants the movement m from lane ln into lane lo?
  clash(m, ln, lo, h) {
    if (h.m.e === m.e && h.m.dir === m.dir) return ln !== h.ln && (h.m === m ? lo === h.lo : (ln - h.ln) * (m.ang - h.m.ang) < 0);      // side by side out of one street: into one lane, or across each other
    return this.conflict(m, h.m);
  }
  // May c go through the junction at the end of route[k]? Null when nothing that is committed to it gets in its way, else
  // the vehicle that does. Where the street beyond is too short to stand in before the next junction, that one must be
  // free as well (nobody waits inside one junction for the next).
  lockFree(c, k, depth) {
    const r = c.route, a = r[k], b = r[k + 1]; if (!b) return null;
    const n = nodeOf(a.e, a.dir, true); if (this.incident(n).length < 3) return null;
    const m = this.movement(a.e, a.dir, b.e, b.dir), L = this.locks.get(n), ln = a.e.oneway && a.e.lanes > 1 ? Math.min(c.lane, a.e.lanes - 1) : 0, lo = b.e.oneway && b.e.lanes > 1 ? (c.plan ? b.e.lanes - 1 : Math.min(c.lane, b.e.lanes - 1)) : 0;
    if (L) for (const h of L) if (h.c !== c && this.clash(m, ln, lo, h)) return h.c;
    if (depth < 2 && r[k + 2] && b.e.L < m.so + this.setback(b.e, b.dir) + c.len + 4) return this.lockFree(c, k + 1, depth + 1);
    return null;
  }
  lockTake(c, k, depth, time) {
    const r = c.route, a = r[k], b = r[k + 1]; if (!b) return;
    const n = nodeOf(a.e, a.dir, true); if (this.incident(n).length < 3) return;
    const m = this.movement(a.e, a.dir, b.e, b.dir), ln = a.e.oneway && a.e.lanes > 1 ? Math.min(c.lane, a.e.lanes - 1) : 0, lo = b.e.oneway && b.e.lanes > 1 ? (c.plan ? b.e.lanes - 1 : Math.min(c.lane, b.e.lanes - 1)) : 0;
    const h = { c, m, ph: depth ? 0 : 1, past: 0, t: time, ln, lo }; let L = this.locks.get(n); if (!L) this.locks.set(n, L = []);
    L.push(h); (c.lk || (c.lk = [])).push(h);
    if (depth < 2 && r[k + 2] && b.e.L < m.so + this.setback(b.e, b.dir) + c.len + 4) this.lockTake(c, k + 1, depth + 1, time);
  }
  // After a long wait at a junction with no gap: those on their way to it who can still stop let it go first.
  preempt(c, k) {
    const r = c.route, a = r[k], b = r[k + 1], n = nodeOf(a.e, a.dir, true), m = this.movement(a.e, a.dir, b.e, b.dir), L = this.locks.get(n); if (!L) return true;
    const ln = a.e.oneway && a.e.lanes > 1 ? Math.min(c.lane, a.e.lanes - 1) : 0, lo = b.e.oneway && b.e.lanes > 1 ? (c.plan ? b.e.lanes - 1 : Math.min(c.lane, b.e.lanes - 1)) : 0;
    if (r[k + 2] && b.e.L < m.so + this.setback(b.e, b.dir) + c.len + 4 && this.lockFree(c, k + 1, 1)) return false;
    for (const h of L) { if (h.c === c || !this.clash(m, ln, lo, h)) continue; const q = h.c; if (h.ph !== 1 || (q.e.L - q.s) - h.m.si < q.v * q.v / 9 + 3) return false; }
    for (let j = L.length - 1; j >= 0; j--) { const h = L[j]; if (h.c === c || !this.clash(m, ln, lo, h)) continue; const q = h.c; for (let i = q.lk.length - 1; i >= 0; i--) if (q.lk[i].ph < 2) this.lockDrop(q, i); if (j > L.length) j = L.length; }
    return true;
  }
  lockDrop(c, i) { const h = c.lk[i], L = this.locks.get(h.m.n), j = L ? L.indexOf(h) : -1; if (j >= 0) { L[j] = L[L.length - 1]; L.pop(); } c.lk.splice(i, 1); }
  // the same in the lane the vehicle uses there (px, pz)
  pathAt(c, ahead, o) {
    let ri = c.ri, s = c.s + ahead; const r = c.route;
    while (s > r[ri].e.L && ri < r.length - 1) { s -= r[ri].e.L; ri++; }
    const q = r[ri]; this.g.sample(q.e, Math.min(s, q.e.L), q.dir, o); const off = ri === c.ri ? c.off : this.laneOff(c, q.e, Math.min(s, q.e.L)); o.px = o.x - o.tz * off; o.pz = o.z + o.tx * off; return o;
  }
  sampleAt(c, ahead, o) {
    let ri = c.ri, s = c.s + ahead; const r = c.route;
    while (s > r[ri].e.L && ri < r.length - 1) { s -= r[ri].e.L; ri++; }
    this.g.sample(r[ri].e, Math.min(s, r[ri].e.L), r[ri].dir, o); return o;
  }
  trip(c, fromNode, ban) {
    c.park = -1;
    if (this.P && !c.pk && !c.plan && (c.cls === 'car' || c.cls === 'van') && !SERVICE[this.models[c.mi].id] && R() < (this.parkNeed > 2 ? 0.5 : this.parkNeed < -2 ? 0.04 : 0.16)) { const r = this.tripToBay(c, fromNode, ban); if (r && r.length) return r; }
    const far = c.cls === 'bus' || c.cls === 'truck', router = far ? this.heavy : this.router, semi = this.models[c.mi].id === 'semi';
    const sv = SERVICE[this.models[c.mi].id]; c.home = false;
    if (sv && sv.at.length && R() < sv.home) {                      // back to base (or to the hospital)
      const [b, bd] = baseNear(sv, this.g.nx[fromNode], this.g.nz[fromNode]), l = bd > 350 ? router.nodesNear(b[0], b[1], 240) : [];
      if (l.length) { const r = router.route(fromNode, l[Math.floor(R() * l.length)], ban); if (r && r.length) { c.home = true; return r; } }
    }
    for (let t = 0; t < 2; t++) {
      const local = sv && sv.at.length; let d = -1;
      if (semi) {                                                   // an articulated lorry is bound for a place on a main road a good way off
        if (!this.mainNodes) { const set = new Set(); for (const e of this.g.edges) if (e.type <= 2) { set.add(e.a); set.add(e.b); } this.mainNodes = [...set]; }
        const M = this.mainNodes, x0 = this.g.nx[fromNode], z0 = this.g.nz[fromNode];
        for (let q = 0; q < 14 && M.length; q++) { const n = M[Math.floor(R() * M.length)], dd = Math.hypot(this.g.nx[n] - x0, this.g.nz[n] - z0); if (dd > (q < 10 ? 3000 : 1200)) { d = n; break; } }
      }
      if (d < 0) d = router.randomNode(this.g.nx[fromNode], this.g.nz[fromNode], local ? 500 : semi ? 3500 : far ? 1500 : 900, local ? 2400 : semi ? 9000 : far ? 6000 : 4500);
      const r = router.route(fromNode, d, ban); if (r && r.length) return r;
    }
    return null;
  }
  place(c, focus, Rr, minDist, cam) {
    const g = this.g, sv = SERVICE[this.models[c.mi].id], semi = this.models[c.mi].id === 'semi'; let base = null;
    if (sv && sv.at.length) {
      // mostly they set out from their base; far from it one turns up only now and then
      const [b, bd] = baseNear(sv, focus.x, focus.z);
      if (bd < Rr * 0.9) { if (R() < sv.near) base = b; }
      else { if (c.retryAt && performance.now() < c.retryAt) return; if (R() > sv.away) { c.retryAt = performance.now() + 60000 + R() * 90000; return; } }
    }
    for (let t = 0; t < 5; t++) {
      const a = R() * TAU, d = base ? 40 + R() * 320 : Rr * (0.2 + 0.75 * Math.sqrt(R())), px = (base ? base[0] : focus.x) + Math.cos(a) * d, pz = (base ? base[1] : focus.z) + Math.sin(a) * d;
      if (Math.hypot(px - cam.x, pz - cam.z) < minDist) continue;
      const es = g.edgesNear(px, pz, 160); if (!es.length) continue;
      const heavy = c.cls === 'bus' || c.cls === 'truck';
      const no = (q) => (semi ? q.type > 2 : heavy && q.type > 5);            // an articulated lorry sets out on a trunk or primary road only
      let tw = 0; for (const e of es) tw += (no(e) ? 0 : TYPE_W[e.type] || 0) * e.L; if (tw <= 0) continue;
      let x = R() * tw, e = null; for (const q of es) { x -= (no(q) ? 0 : TYPE_W[q.type] || 0) * q.L; if (x <= 0) { e = q; break; } } if (!e) continue;
      const dir = e.oneway ? 1 : (R() < 0.5 ? 1 : -1), s = R() * e.L * 0.8;
      let clash = false; for (const b of this.cars) if (b.live && b !== c && b.e === e && b.dir === dir && Math.abs(b.s - s) < 16) { clash = true; break; } if (clash) continue;
      const rest = this.trip(c, nodeOf(e, dir, true), e); if (!rest) continue;
      c.route = [{ e, dir }, ...rest]; c.ri = 0; c.s = s; c.e = e; c.dir = dir;
      c.lane = e.oneway && e.lanes > 1 ? Math.floor(R() * e.lanes) : 0; c.off = this.laneOff(c, e);
      g.sample(e, c.s, dir, this.o); const o = this.o;
      c.fx = o.x - o.tz * c.off; c.fz = o.z + o.tx * c.off; c.rx = c.fx - o.tx * c.wb; c.rz = c.fz - o.tz * c.wb; c.y = o.y || 0;
      c.v = Math.min(e.speed, 12) * 0.7; c.live = true; c.wait = 0; c.dwell = 0; c.lastStop = -1; c.newColor = true; c.brake = 0; c.roll = 0; c.tyaw = undefined;
      // services: some police cars, ambulances and fire engines are on a call; most refuse lorries are on their round
      { const id = this.models[c.mi].id, s2 = SERVICE[id]; c.em = !!s2 && R() < (id === 'firetruck' && c.home ? 0.1 : s2.call); c.siren = c.em && R() < 0.8; c.work = id === 'garbage' && R() < 0.75; c.gT = 4 + R() * 8; }
      c.x = (c.fx + c.rx) / 2; c.z = (c.fz + c.rz) / 2; c.yaw = Math.atan2(o.tx, o.tz);
      return true;
    }
    c.live = false; return false;
  }
  // ---------------------------------------------------------------- driving a car oneself
  // main.js ("Jízda autem"): W A S D set c.input {t: throttle -1..1, s: steering -1 (left)..1 (right), hb: handbrake}; the car then
  // leaves its route and goes where it is steered, over streets, squares and fields alike; buildings stop it.
  takeOver(c) { c.manual = true; c.fresh = true; c.wreck = 0; c.steer = 0; c.man = null; c.park = -1; c.em = false; c.siren = false; c.work = false; c.yT = 0; c.deckT = 0; c.yTo = c.y || 0; if (!c.input) c.input = { t: 0, s: 0, hb: 0 }; }
  // back to the nearest street, and on by itself from there
  release(c) {
    c.manual = false; c.wreck = 0; c.roll = 0; if (this.shared.driver === c) this.shared.driver = null; const ne = nearestEdge(this.g, c.x, c.z, 80, (e) => e.type <= 8); if (!ne) { c.live = false; c.followed = false; return; }
    const e = ne.e, hx = Math.sin(c.yaw), hz = Math.cos(c.yaw), sp = clamp(ne.pr.s, 0.5, e.L - 0.5); this.g.sample(e, sp, 1, this.o);
    const dir = e.oneway || this.o.tx * hx + this.o.tz * hz >= 0 ? 1 : -1, rest = this.trip(c, nodeOf(e, dir, true), e) || this.trip(c, nodeOf(e, dir, true), null) || [];
    c.route = [{ e, dir }, ...rest]; c.ri = 0; c.e = e; c.dir = dir; c.s = dir > 0 ? sp : e.L - sp; c.lane = 0; c.off = this.laneOff(c, e); c.v = clamp(c.v, 0, 8); c.wait = 0; c.go = 0;
  }
  // A car for the 'Jízda autem' view near a place: one that drives there already, or one set down on a street close by.
  carNear(x, z, skip = null) {
    for (const c of this.cars) c.followed = false;
    const ok = (c) => c !== skip && c.cls === 'car' && !c.plan && !c.pk && !c.held && !c.manual && !c.man && !(c.park >= 0) && !SERVICE[this.models[c.mi].id] && this.models[c.mi].id !== 'taxi';
    let best = null, bd = 240; for (const c of this.cars) { if (!c.live || !ok(c)) continue; const d = Math.hypot(c.x - x, c.z - z); if (d < bd) { bd = d; best = c; } }
    if (!best) {
      const pool = this.cars.filter(ok).sort((p, q) => (p.live ? 1 : 0) - (q.live ? 1 : 0));          // the ones not on the road first
      for (const c of pool.slice(0, 14)) { const was = c.live; c.live = false; for (let t = 0; t < 4 && !c.live; t++) this.place(c, { x, z }, 170, 0, { x: 1e7, z: 1e7 }); if (c.live) { best = c; break; } c.live = was; }
    }
    if (!best) return this.randomCar();
    best.followed = true; return best;
  }
  // Where two cars standing as boxes overlap (separating axes): the way to push the first one out (nx, nz), how far (d)
  // and the point where they touch (px, pz) - or null when they do not.
  boxHit(ax, az, ayaw, al, aw, bx, bz, byaw, bl, bw) {
    const sa = Math.sin(ayaw), ca = Math.cos(ayaw), sb = Math.sin(byaw), cb = Math.cos(byaw), dx = ax - bx, dz = az - bz; let d = 1e9, nx = 0, nz = 0;
    for (let k = 0; k < 4; k++) {
      const ux = k === 0 ? sa : k === 1 ? ca : k === 2 ? sb : cb, uz = k === 0 ? ca : k === 1 ? -sa : k === 2 ? cb : -sb;
      const ra = al * Math.abs(ux * sa + uz * ca) + aw * Math.abs(ux * ca - uz * sa), rb = bl * Math.abs(ux * sb + uz * cb) + bw * Math.abs(ux * cb - uz * sb), dist = dx * ux + dz * uz, ov = ra + rb - Math.abs(dist);
      if (ov <= 0) return null; if (ov < d) { d = ov; const sg = dist >= 0 ? 1 : -1; nx = ux * sg; nz = uz * sg; }
    }
    // the touching point: half-way between the parts of the two boxes that reach furthest into each other
    const sup = (x, z, s, c, l, w, sg) => { let best = -1e9, px = 0, pz = 0, n = 0; for (let k = 0; k < 4; k++) { const f = k < 2 ? 1 : -1, sd = k % 2 ? 1 : -1, qx = x + s * f * l + c * sd * w, qz = z + c * f * l - s * sd * w, pr = (qx * nx + qz * nz) * sg; if (pr > best + 0.06) { best = pr; px = qx; pz = qz; n = 1; } else if (pr > best - 0.06) { px += qx; pz += qz; n++; } } return [px / n, pz / n]; };
    const pa = sup(ax, az, sa, ca, al, aw, -1), pb = sup(bx, bz, sb, cb, bl, bw, 1);
    return { d, nx, nz, px: (pa[0] + pb[0]) / 2, pz: (pa[1] + pb[1]) / 2 };
  }
  // a car of the traffic knocked off its route: from now on it is a loose body like the viewer's own, with nobody driving
  knock(b, time) { this.takeOver(b); b.fresh = false; b.wreck = time || 1; b.rest = 0; b.vx = Math.sin(b.yaw) * b.v; b.vz = Math.cos(b.yaw) * b.v; b.om = 0; b.input.t = 0; b.input.s = 0; b.input.hb = 0; b.followed = false; }
  // The viewer's car (and every car it has knocked loose) is a body with a speed and a spin of its own: the tyres drive and
  // brake it along its length and hold it sideways as far as their grip goes (little of it with the handbrake on), the
  // steering turns it as far as the grip allows. Walls, moving cars and parked cars stop it with a jolt and a spin.
  driveStep(c, dt, time = 0) {
    const I = c.input, inside = this.shared.inside, M = this.models[c.mi], hl = (M.glen || c.len) / 2, hw = (M.wid || 1.8) / 2, wreck = !!c.wreck, G0 = 13;
    let hx = Math.sin(c.yaw), hz = Math.cos(c.yaw);
    if (c.vx === undefined || c.fresh) { c.vx = hx * c.v; c.vz = hz * c.v; c.om = 0; c.fresh = false; }
    let vf = c.vx * hx + c.vz * hz, vl = c.vx * hz - c.vz * hx; const v = vf;
    // the slope it stands on: uphill it loses speed, downhill it gains, and left alone it rolls away (the handbrake holds it)
    const grav = wreck || I.hb ? 0 : -9.81 * Math.sin(c.pit || 0), rolls = Math.abs(grav) > 0.33;
    let a; if (wreck) a = -Math.sign(v) * 5.5; else if (I.hb) a = -Math.sign(v) * 9; else if (I.t > 0) a = v >= -0.2 ? 4.0 * I.t * Math.max(0, 1 - v / 46) : 8; else if (I.t < 0) a = v > 0.3 ? -8.5 : -2.6 * Math.max(0, 1 + v / 8); else a = -Math.sign(v) * (0.3 + 0.006 * v * v);
    vf = v + (a + grav) * dt; if (!rolls && (a * v < 0 || !I.t) && Math.abs(vf) < 0.12 && (!I.t || I.hb || wreck)) vf = 0; if ((I.hb || wreck) && vf * v < 0) vf = 0;
    { const grip = wreck ? 7 : I.hb ? 3.2 : G0, d = clamp(-vl, -grip * dt, grip * dt); vl += d; }
    c.steer += ((wreck ? 0 : I.s) * 0.62 / (1 + (vf / 12) ** 2) - c.steer) * (1 - Math.exp(-dt * 7));
    { const want = -vf / c.wb * Math.tan(c.steer), lim = (I.hb && !wreck ? 1.7 : 1) * G0 / Math.max(Math.abs(vf), 5); c.om += (clamp(want, -lim, lim) - c.om) * (1 - Math.exp(-dt * (wreck ? 2.2 : Math.abs(vl) > 1.5 ? 3 : 9))); }
    c.vx = vf * hx + vl * hz; c.vz = vf * hz - vl * hx;
    const x0 = c.x, z0 = c.z, yaw0 = c.yaw; c.yaw += c.om * dt; hx = Math.sin(c.yaw); hz = Math.cos(c.yaw);
    let nx = c.x + c.vx * dt, nz = c.z + c.vz * dt, bang = 0;
    const iI = 3 / (hl * hl + hw * hw), mass = (q) => q.len * 300 * (q.cls === 'truck' || q.cls === 'bus' ? 2.6 : q.cls === 'moto' ? 0.25 : 1), mA = mass(c);
    // one blow on this car at the point (px, pz) from the side n, against something that moves at (wx, wz) and weighs mB
    // (mB = 0: it does not give way). Returns the push (per kilogram of this car) so that the other can take its share.
    const blow = (px, pz, ax, az, wx, wz, mB, rest, iB = 0, rnB = 0) => {
      const rx = px - nx, rz = pz - nz, vn = (c.vx + c.om * rz - wx) * ax + (c.vz - c.om * rx - wz) * az; if (vn >= 0) return 0;
      const rn = rz * ax - rx * az, j = -(1 + rest) * vn / (1 + rn * rn * iI + (mB ? mA / mB * (1 + rnB * rnB * iB) : 0));
      c.vx += j * ax; c.vz += j * az; c.om += j * rn * iI; bang = Math.max(bang, -vn); return j;
    };
    if (inside) {                                                        // walls: the four corners and the middle of both ends
      let sx = 0, sz = 0, any = false, clear = false;
      for (let it = 0; it < 6 && !clear; it++) {
        let ix = 0, iz = 0, ins = false;
        for (let k = 0; k < 6; k++) {
          const f = k < 3 ? 1 : -1, sd = (k % 3) - 1, px = nx + hx * f * hl + hz * sd * hw, pz = nz + hz * f * hl - hx * sd * hw; if (!inside(px, pz)) continue;
          let ax = 0, az = 0; for (let q = 0; q < 8; q++) { const dx = Math.cos(q * 0.7854), dz = Math.sin(q * 0.7854); if (inside(px + dx * 0.9, pz + dz * 0.9)) { ax -= dx; az -= dz; } }
          let l = Math.hypot(ax, az); if (l < 0.3) { ax = nx - px; az = nz - pz; l = Math.hypot(ax, az) || 1; } ax /= l; az /= l;
          if (it === 0) blow(px, pz, ax, az, 0, 0, 0, 0.18);
          ix += ax; iz += az; ins = true;
        }
        if (!ins) { clear = true; break; }
        any = true; const l = Math.hypot(ix, iz) || 1; nx += ix / l * 0.12; nz += iz / l * 0.12; sx += ix / l; sz += iz / l;      // pushed out of the wall, a hand's breadth at a time
      }
      if (any) {                                                         // it scrapes along the wall
        const l = Math.hypot(sx, sz) || 1, ux = sx / l, uz = sz / l, tx = -uz, tz = ux, vt = (c.vx * tx + c.vz * tz) * Math.exp(-dt * 1.6), vn = Math.max(0, c.vx * ux + c.vz * uz); c.vx = tx * vt + ux * vn; c.vz = tz * vt + uz * vn;
        if (!clear) { nx = x0; nz = z0; c.yaw = yaw0; hx = Math.sin(c.yaw); hz = Math.cos(c.yaw); c.om *= 0.5; }
      }
    }
    // trees stop it like a wall. Signs and traffic lights hold against a slow push and break off at speed; bins and
    // containers are loose: they take their share of the blow and roll away, the small ones fall over when hit hard
    { const TG = this.shared.trees, PG = this.shared.props;
      if (TG || PG) {
        const round = (px, pz, r, p) => {
          if (p && p.down) return;                                              // lying flat: the car goes over it
          const dx = px - nx, dz = pz - nz, lf = dx * hx + dz * hz, ls = dx * hz - dz * hx, cf = clamp(lf, -hl, hl), cs = clamp(ls, -hw, hw), ef = lf - cf, es = ls - cs, d2 = ef * ef + es * es; if (d2 >= r * r) return;
          let a, b, dep; if (d2 > 1e-6) { const d = Math.sqrt(d2); a = -ef / d; b = -es / d; dep = r - d; } else { const pf = hl - Math.abs(lf), ps = hw - Math.abs(ls); if (pf < ps) { a = lf >= 0 ? -1 : 1; b = 0; dep = pf + r; } else { a = 0; b = ls >= 0 ? -1 : 1; dep = ps + r; } }
          const ax = a * hx + b * hz, az = a * hz - b * hx;
          if (!p) { blow(px, pz, ax, az, 0, 0, 0, 0.12); nx += ax * dep; nz += az * dep; return; }
          const b0 = bang, vn = -((c.vx - p.vx) * ax + (c.vz - p.vz) * az), soft = clamp(p.m / 260, 0.15, 0.6);
          if (!p.loose) {
            if (vn < 2.4) { blow(px, pz, ax, az, 0, 0, 0, 0.12); nx += ax * dep; nz += az * dep; return; }
            p.loose = true; p.down = true; p.dir = Math.atan2(-ax, -az); const loss = Math.min(vn * 0.5, p.m * 0.05); c.vx += ax * loss; c.vz += az * loss;      // it breaks off; that costs some speed
          }
          const j = blow(px, pz, ax, az, p.vx, p.vz, p.m, 0.25), k = j * mA / p.m; bang = Math.max(b0, (p.down && p.kind === 'pole' ? vn : bang) * soft);
          if (j > 0) { p.vx -= ax * k; p.vz -= az * k; p.om += (Math.random() - 0.5) * Math.min(3, k * 0.5);
            if (p.kind === 'small' && k > 4 && !p.down) { p.down = true; p.dir = Math.atan2(p.vx, p.vz); }
            if (p.kind === 'pole') { const sp = Math.hypot(p.vx, p.vz), cap = 4.5; if (sp > cap) { p.vx *= cap / sp; p.vz *= cap / sp; } } }
          if (p.kind === 'big') { p.x -= ax * dep; p.z -= az * dep; }
          PG.wake(p);
        };
        const gx0 = Math.floor((nx - hl - 1) / 8), gx1 = Math.floor((nx + hl + 1) / 8), gz0 = Math.floor((nz - hl - 1) / 8), gz1 = Math.floor((nz + hl + 1) / 8);
        for (let gx = gx0; gx <= gx1; gx++) for (let gz = gz0; gz <= gz1; gz++) { const key = gx * 8192 + gz;
          const lt = TG && TG.get(key); if (lt) for (let q = 0; q < lt.length; q += 2) round(lt[q], lt[q + 1], 0.32, null);
          const lp = PG && PG.g.get(key); if (lp) for (let q = lp.length - 1; q >= 0; q--) round(lp[q].x, lp[q].z, lp[q].r, lp[q]); }
      } }
    // other cars on the road
    for (const b of this.cars) {
      if (b === c || !b.live || Math.abs(b.x - nx) + Math.abs(b.z - nz) > hl + b.len / 2 + 3 || Math.abs((b.y || 0) - (c.y || 0)) > 2.5) continue;
      const Mb = this.models[b.mi], bl = (Mb.glen || b.len) / 2, bw = (Mb.wid || 1.8) / 2, h = this.boxHit(nx, nz, c.yaw, hl, hw, b.x, b.z, b.yaw, bl, bw); if (!h) continue;
      const loose = b.manual || (!b.plan && !b.man && !b.held && !b.pk && !(b.park >= 0) && b.cls !== 'bus' && b.sc === undefined);
      if (loose && !b.manual && !b.wreck) this.knock(b, time);
      if (loose && b.vx === undefined) { b.vx = Math.sin(b.yaw) * b.v; b.vz = Math.cos(b.yaw) * b.v; b.om = 0; }
      const bx = loose ? b.vx : Math.sin(b.yaw) * b.v, bz = loose ? b.vz : Math.cos(b.yaw) * b.v, rbx = h.px - b.x, rbz = h.pz - b.z, mB = loose ? mass(b) : 0, iB = 3 / (bl * bl + bw * bw), rnB = rbz * h.nx - rbx * h.nz;
      const j = blow(h.px, h.pz, h.nx, h.nz, bx + (loose ? b.om * rbz : 0), bz - (loose ? b.om * rbx : 0), mB, 0.2, iB, rnB);
      if (loose) { const k = mA / mB; b.vx -= j * k * h.nx; b.vz -= j * k * h.nz; b.om -= j * k * rnB * iB; b.rest = 0; const sh = mA / (mA + mB); nx += h.nx * h.d * (1 - sh); nz += h.nz * h.d * (1 - sh); b.x -= h.nx * h.d * sh; b.z -= h.nz * h.d * sh; }
      else { nx += h.nx * h.d; nz += h.nz * h.d; }
    }
    // parked cars: they are shoved aside
    const P = this.P;
    if (P && P.cells && P.C) {
      const C = P.C, gx0 = Math.floor((nx - 8) / C), gx1 = Math.floor((nx + 8) / C), gz0 = Math.floor((nz - 8) / C), gz1 = Math.floor((nz + 8) / C);
      for (let gx = gx0; gx <= gx1; gx++) for (let gz = gz0; gz <= gz1; gz++) { const cell = P.cells.get(gx + ',' + gz); if (!cell) continue;
        for (const i of cell.ids) {
          if (!P.on[i] || Math.abs(P.px[i] - nx) + Math.abs(P.pz[i] - nz) > hl + 6) continue;
          const pm = P.pm[P.mi[i]], bl = pm.len / 2, bw = pm.wid / 2, h = this.boxHit(nx, nz, c.yaw, hl, hw, P.px[i], P.pz[i], P.yaw[i], bl, bw); if (!h) continue;
          const mB = pm.len * 300, rbx = h.px - P.px[i], rbz = h.pz - P.pz[i], iB = 3 / (bl * bl + bw * bw), rnB = rbz * h.nx - rbx * h.nz, j = blow(h.px, h.pz, h.nx, h.nz, 0, 0, mB * 1.6, 0.15, iB, rnB), k = mA / (mB * 1.6);
          // it slides a little the way it was pushed and turns; a wall behind it holds it
          const mx = -(h.nx * (h.d * 0.5 + j * k * 0.3)), mz = -(h.nz * (h.d * 0.5 + j * k * 0.3));
          if (!inside || !inside(P.px[i] + mx * 1.5, P.pz[i] + mz * 1.5)) { P.px[i] += mx; P.pz[i] += mz; P.yaw[i] += clamp(-j * k * rnB * iB * 0.3, -0.25, 0.25); P.dirty = true; nx += h.nx * h.d * 0.5; nz += h.nz * h.d * 0.5; }
          else { nx += h.nx * h.d; nz += h.nz * h.d; }
        } }
    }
    if (bang > 1.2 && !wreck) this.shared.crash = { k: bang, t: time, x: nx, z: nz };
    c.v = c.vx * hx + c.vz * hz;
    c.dist = (c.dist + c.v * dt + 4096) % 4096; c.x = nx; c.z = nz; c.fx = nx + hx * c.wb / 2; c.fz = nz + hz * c.wb / 2; c.rx = nx - hx * c.wb / 2; c.rz = nz - hz * c.wb / 2;
    c.brake = wreck || I.hb || (I.t < 0 && v > 0.3) ? 1 : 0; c.why = 0; c.dEnd = 1e9;
    // the body leans out of the bend
    c.roll = (c.roll || 0) + (clamp(c.v * c.om * 0.006, -0.06, 0.06) - (c.roll || 0)) * (1 - Math.exp(-dt * 5));
    this.tilt(c, dt, true);
    // on a bridge it rides the deck
    c.deckT -= dt; if (c.deckT <= 0) { c.deckT = 0.25; const ne = nearestEdge(this.g, nx, nz, 7); if (ne && ne.e.ys) { this.g.sample(ne.e, clamp(ne.pr.s, 0, ne.e.L), 1, this.o); c.yTo = this.o.y || 0; } else c.yTo = 0; }
    c.y += (c.yTo - c.y) * (1 - Math.exp(-dt * 5));
    // the others see it as something on the road
    const G = this.shared.pedGrid, ob = c.obs || (c.obs = [{ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }]);
    for (let k = 0; k < 2; k++) { const o = ob[k], d = (k ? -1 : 1) * c.len * 0.3; o.x = nx + hx * d; o.z = nz + hz * d; o.y = c.y; const key = Math.floor(o.x / 12) * 4096 + Math.floor(o.z / 12); let l = G.get(key); if (!l) G.set(key, l = []); if (!l.includes(o)) l.push(o); (this.shared.obs || (this.shared.obs = [])).push(o); }
    if (wreck) {                                                         // after a while at rest its driver takes it back to the street
      if (Math.hypot(c.vx, c.vz) < 0.3) c.rest += dt; else c.rest = 0;
      if (c.rest > 9) { c.wreck = 0; c.roll = 0; c.vx = undefined; this.release(c); }
    } else { this.shared.driver = c; c.hlD = hl; c.hwD = hw; }
  }
  // ---------------------------------------------------------------- car parks
  // Parked (actors.js) holds the places: px, pz, yaw, on, kind, rank, mi, pm (its models), paint, tgt (share taken, per kind),
  // turn (departures per taken place and second, per kind), flip(i, on, model, paint, yaw).
  setParking(P) {
    this.P = P; const g = this.g, n = P.N; P.be = new Int32Array(n).fill(-1); P.bs = new Float32Array(n); P.resBy = new Int32Array(n).fill(-1); P.resT = new Float32Array(n);
    P.leaving = new Uint8Array(n); this.deps = []; if (!this.shared.carEv) this.shared.carEv = [];
    this.bayGrid = new Map(); this.parkT = 0; this.parkNeed = 0; this.pmOf = this.models.map((m) => P.pm.findIndex((q) => q.id === m.id));
    for (let i = 0; i < n; i++) {
      let best = null, bd = 9.5; for (const e of g.edgesNear(P.px[i], P.pz[i], 12)) { if (e.type < 5 || e.L < 9) continue; const pr = project(e, P.px[i], P.pz[i]); if (pr.d < bd && pr.d > 2.2 && pr.s > 4.5 && pr.s < e.L - 4.5) { bd = pr.d; best = e; P.bs[i] = pr.s; } }
      if (!best) continue; P.be[i] = best.i;
      const k = Math.floor(P.px[i] / 80) * 4096 + Math.floor(P.pz[i] / 80); let l = this.bayGrid.get(k); if (!l) this.bayGrid.set(k, l = []); l.push(i);
    }
  }
  baysNear(x, z, r, out) { out.length = 0; const a = Math.floor((x - r) / 80), b = Math.floor((x + r) / 80), c = Math.floor((z - r) / 80), d = Math.floor((z + r) / 80); for (let i = a; i <= b; i++) for (let j = c; j <= d; j++) { const l = this.bayGrid.get(i * 4096 + j); if (l) for (const q of l) out.push(q); } return out; }
  // the point on the lane beside a place (ds metres further along the lane), with the heading there
  lanePoint(c, e, dir, sPlus, ds, o) { const L = e.L, s = clamp((dir > 0 ? sPlus : L - sPlus) + ds, 0.5, L - 0.5); this.g.sample(e, s, dir, o); const off = this.laneOff(c, e); o.px = o.x - o.tz * off; o.pz = o.z + o.tx * off; o.s = s; return o; }
  aisleBusy(e, sPlus, r, but) { for (const key of [e.i * 2, e.i * 2 + 1]) { const l = this.occ.get(key); if (l) for (const b of l) { if (b === but) continue; const sb = key & 1 ? b.s : e.L - b.s; if (Math.abs(sb - sPlus) < r + b.len * 0.5) return true; } } return false; }
  // ---- people and parked cars. CrowdSim.carPeople walks them; this side says where (shared.carEv) and makes the car wait.
  // The way on foot from the lane beside a parking place to the nearest street: along the lanes of the car park, on the side
  // the place is on. [x, z, x, z, ...], the first point beside the place.
  footWay(e, sPlus, bx, bz) {
    const g = this.g, o = this.o, W = [], add = (x, z) => { const k = W.length; if (k && Math.hypot(x - W[k - 2], z - W[k - 1]) < 1.5) return; W.push(x, z); };
    if (!this.adj) { this.adj = Array.from({ length: g.nx.length }, () => []); for (const q of g.edges) { this.adj[q.a].push(q); this.adj[q.b].push(q); } }
    g.sample(e, sPlus, 1, o); add(o.x, o.z); const ax = o.x, az = o.z;
    if (e.type > 6) {
      const dist = new Map([[e.a, sPlus], [e.b, e.L - sPlus]]), via = new Map(), done = new Set(); let goal = -1;
      for (let it = 0; it < 80; it++) {
        let n = -1, bd = 1e9; for (const [k, d] of dist) if (!done.has(k) && d < bd) { bd = d; n = k; }
        if (n < 0 || bd > 260) break; done.add(n); if (this.adj[n].some((q) => q.type <= 6)) { goal = n; break; }
        for (const q of this.adj[n]) { if (q === e) continue; const m = q.a === n ? q.b : q.a, d = bd + q.L; if (d < (dist.get(m) ?? 1e9)) { dist.set(m, d); via.set(m, q); } }
      }
      if (goal >= 0) {
        const chain = []; let n = goal; for (let it = 0; it < 80 && via.has(n); it++) { const q = via.get(n); chain.unshift([q, n]); n = q.a === n ? q.b : q.a; }
        const pe = e.pts, np = pe.length / 2;
        if (n === e.b) { for (let k = 0; k < np; k++) if (e.cum[k] > sPlus) add(pe[2 * k], pe[2 * k + 1]); } else for (let k = np - 1; k >= 0; k--) if (e.cum[k] < sPlus) add(pe[2 * k], pe[2 * k + 1]);
        for (const [q, to] of chain) { const pq = q.pts, nq = pq.length / 2; if (to === q.b) for (let k = 0; k < nq; k++) add(pq[2 * k], pq[2 * k + 1]); else for (let k = nq - 1; k >= 0; k--) add(pq[2 * k], pq[2 * k + 1]); }
      }
    }
    const n = W.length / 2; if (n < 2) { const d = Math.hypot(bx - ax, bz - az) || 1, k = Math.min(1.4, d * 0.4); return [ax + (bx - ax) / d * k, az + (bz - az) / d * k]; }
    // keep to the side of the lane the place is on
    const out = new Array(W.length), sd = -(W[3] - az) * (bx - ax) + (W[2] - ax) * (bz - az) >= 0 ? 1 : -1;
    for (let k = 0; k < n; k++) { const a = Math.max(0, k - 1), b = Math.min(n - 1, k + 1); let dx = W[2 * b] - W[2 * a], dz = W[2 * b + 1] - W[2 * a + 1]; const l = Math.hypot(dx, dz) || 1; out[2 * k] = W[2 * k] - dz / l * 1.35 * sd; out[2 * k + 1] = W[2 * k + 1] + dx / l * 1.35 * sd; }
    return out;
  }
  // kind 0: a car has just parked in place j and its people get out; 1: the car in place j is about to leave and its people come
  carEvent(kind, j, yaw, len, wid) {
    const P = this.P, r = R(), ev = { kind, x: P.px[j], z: P.pz[j], yaw, hl: (len || 4.3) / 2, hw: (wid || 1.8) / 2, way: this.footWay(this.g.edges[P.be[j]], P.bs[j], P.px[j], P.pz[j]),
      n: r < 0.45 ? 1 : r < 0.77 ? 2 : r < 0.91 ? 3 : 4, t: this.time, taken: false, in: 0, tIn: 0, done: false, gone: false };
    (this.shared.carEv || (this.shared.carEv = [])).push(ev); if (this.shared.carEv.length > 40) this.shared.carEv.shift(); return ev;
  }
  parking(dt, focus, cam, time) {
    this.parkT -= dt; if (this.parkT > 0) return; this.parkT = 0.6;
    const P = this.P, near = this.baysNear(focus.x, focus.z, 250, this.bl || (this.bl = [])), cars = this.cars; let need = 0, wOut = 0;
    // cars about to leave wait until their people have got in, then back out (nobody walking here: they go after a moment)
    for (let k = this.deps.length - 1; k >= 0; k--) {
      const d = this.deps[k], ev = d.ev, wait = time - ev.t, ready = ev.taken ? ev.in >= ev.n && time > ev.tIn + 1.3 : wait > 2.5;
      if (!ready && wait >= 0 && wait < 150) continue;
      if (this.pullOut(d.c, d.bay, time) || wait > 200 || wait < 0) { P.leaving[d.bay] = 0; d.c.held = false; ev.gone = true; this.deps.splice(k, 1); }
    }
    const free = []; for (const c of cars) if (c.pk && !c.live && !c.held) free.push(c);
    const cand = [];
    for (const i of near) {
      if (P.resBy[i] >= 0 && time > P.resT[i]) P.resBy[i] = -1;                                   // a car that never came
      const want = P.rank[i] <= P.tgt[P.kind[i]]; if (want && !P.on[i]) need++; else if (!want && P.on[i]) need--;
      if (!P.on[i] || P.be[i] < 0 || P.resBy[i] >= 0 || P.leaving[i] || !free.length) continue;
      const d2 = (P.px[i] - focus.x) ** 2 + (P.pz[i] - focus.z) ** 2; if (d2 > 240 * 240) continue;
      const w = want ? P.turn[P.kind[i]] : 0.03; wOut += w; cand.push(i, w);
    }
    this.parkNeed = need; if (need > 3) wOut *= 0.35; else if (need < -3) wOut *= 1.5;       // filling up: few leave; emptying: more do
    // one car is about to leave: its people come first
    if (free.length && this.deps.length < 6 && R() < 1 - Math.exp(-wOut * 0.6)) {
      let x = R() * wOut, i = -1; for (let k = 0; k < cand.length; k += 2) { x -= cand[k + 1]; if (x <= 0) { i = cand[k]; break; } }
      if (i >= 0) { const pm = P.pm[P.mi[i]], c = free.find((q) => this.models[q.mi].id === pm.id); if (c) { c.held = true; P.leaving[i] = 1; this.deps.push({ c, bay: i, ev: this.carEvent(1, i, P.yaw[i], pm.len, pm.wid) }); } }
    }
  }
  pullOut(c, i, time) {
    const P = this.P, g = this.g, e = g.edges[P.be[i]], o = this.o; if (this.aisleBusy(e, P.bs[i], 11, null)) return false;
    const hbx = Math.sin(P.yaw[i]), hbz = Math.cos(P.yaw[i]), bx = P.px[i], bz = P.pz[i];
    for (const dir of (e.oneway ? [1] : R() < 0.5 ? [1, -1] : [-1, 1])) {
      this.lanePoint(c, e, dir, P.bs[i], 0, o); const fwd = hbx * (o.px - bx) + hbz * (o.pz - bz) > 0;
      this.lanePoint(c, e, dir, P.bs[i], fwd ? 4 : -3.4, o); const rest = this.trip(c, nodeOf(e, dir, true), e); if (!rest) continue;
      const m = fwd ? 1 : -1, k = 3.1;
      c.man = { t: 0, T: fwd ? 3.6 : 5.2, rev: !fwd, bay: -1, x: [bx, bx + hbx * m * k, o.px - o.tx * m * 2.6, o.px], z: [bz, bz + hbz * m * k, o.pz - o.tz * m * 2.6, o.pz], y1: o.y || 0, wait: fwd ? 0.6 : 1.2 };
      c.route = [{ e, dir }, ...rest]; c.ri = 0; c.e = e; c.dir = dir; c.s = o.s; c.lane = 0; c.off = this.laneOff(c, e); c.v = 0; c.live = true; c.park = -1;
      c.x = bx; c.z = bz; c.yaw = P.yaw[i]; c.y = 0; c.fx = bx + hbx * c.wb / 2; c.fz = bz + hbz * c.wb / 2; c.rx = bx - hbx * c.wb / 2; c.rz = bz - hbz * c.wb / 2;
      c.paint = [P.paint[i * 3], P.paint[i * 3 + 1], P.paint[i * 3 + 2]]; c.newColor = false; c.em = false; c.siren = false; c.work = false; c.wait = 0; c.dwell = 0; c.brake = 0; c.roll = 0; c.yT = 0;
      P.flip(i, false); return true;
    }
    return false;
  }
  turnIn(c, j) {
    const P = this.P, o = this.o, e = c.e; this.lanePoint(c, e, c.dir, P.bs[j], 0, o);
    let hx = P.px[j] - o.px, hz = P.pz[j] - o.pz; const l = Math.hypot(hx, hz) || 1; hx /= l; hz /= l; this.g.sample(e, c.s, c.dir, o); const off = c.off;
    const ax = o.x - o.tz * off, az = o.z + o.tx * off;
    c.man = { t: 0, T: 3.8, rev: false, bay: j, x: [c.x, ax + o.tx * 2.6, P.px[j] - hx * 3.1, P.px[j]], z: [c.z, az + o.tz * 2.6, P.pz[j] - hz * 3.1, P.pz[j]], y1: 0, wait: 0.5, yaw: Math.atan2(hx, hz) }; c.v = 0;
  }
  manoeuvre(c, dt) {
    const m = c.man; if (m.wait > 0) { m.wait -= dt; c.brake = 1; return; }
    m.t += dt; const u = Math.min(1, m.t / m.T), q = u * u * (3 - 2 * u), a = 1 - q, X = m.x, Z = m.z;
    const x = a * a * a * X[0] + 3 * a * a * q * X[1] + 3 * a * q * q * X[2] + q * q * q * X[3], z = a * a * a * Z[0] + 3 * a * a * q * Z[1] + 3 * a * q * q * Z[2] + q * q * q * Z[3];
    let tx = 3 * a * a * (X[1] - X[0]) + 6 * a * q * (X[2] - X[1]) + 3 * q * q * (X[3] - X[2]), tz = 3 * a * a * (Z[1] - Z[0]) + 6 * a * q * (Z[2] - Z[1]) + 3 * q * q * (Z[3] - Z[2]); const l = Math.hypot(tx, tz) || 1; tx /= l; tz /= l; if (m.rev) { tx = -tx; tz = -tz; }
    const sp = Math.hypot(x - c.x, z - c.z) / Math.max(dt, 1e-3); c.dist = (c.dist + sp * dt * (m.rev ? -1 : 1) + 4096) % 4096; c.v = Math.min(sp, 4); c.brake = u > 0.8 || m.rev ? 1 : 0;
    c.x = x; c.z = z; c.yaw = Math.atan2(tx, tz); c.y += (m.y1 - c.y) * Math.min(1, dt * 3); c.fx = x + tx * c.wb / 2; c.fz = z + tz * c.wb / 2; c.rx = x - tx * c.wb / 2; c.rz = z - tz * c.wb / 2;
    if (u < 1) return;
    c.man = null; c.v = 0; c.brake = 0;
    if (m.bay >= 0) { const P = this.P, j = m.bay; P.flip(j, true, this.pmOf[c.mi], c.paint, m.yaw); P.resBy[j] = -1; c.park = -1; c.live = false; c.followed = false; this.carEvent(0, j, m.yaw, c.len, this.models[c.mi].wid); }
  }
  // a trip that ends in a free parking place near the viewer, if one is wanted
  tripToBay(c, fromNode, ban) {
    const P = this.P, f = this.focusNow; if (!f || this.pmOf[c.mi] < 0) return null;
    const near = this.baysNear(f.x, f.z, 300, this.bl2 || (this.bl2 = [])); if (!near.length) return null;
    for (let t = 0; t < 14; t++) {
      const j = near[Math.floor(R() * near.length)]; if (P.on[j] || P.be[j] < 0 || P.resBy[j] >= 0) continue;
      const want = P.rank[j] <= P.tgt[P.kind[j]]; if (!want && (t < 8 || R() > P.turn[P.kind[j]] * 600)) continue;
      const e = this.g.edges[P.be[j]];
      for (const dir of (e.oneway ? [1] : R() < 0.5 ? [1, -1] : [-1, 1])) {
        const n0 = nodeOf(e, dir, false); let r = n0 === fromNode ? [] : this.router.route(fromNode, n0, ban); if (!r) continue;
        if (r.length && r[r.length - 1].e === e) continue;                      // would have to turn round at the end of the lane
        P.resBy[j] = c.i; P.resT[j] = this.time + 240; c.park = j; return [...r, { e, dir }];
      }
    }
    return null;
  }
  // (s: how far along the street; without it, where the vehicle is)
  laneOff(c, e, s) {
    if (!e.oneway) return twoOff(e.w) * (c.cls === 'moto' ? 0.85 : 1);
    let o = e.lanes > 1 ? (Math.min(c.lane, e.lanes - 1) - (e.lanes - 1) / 2) * 3.1 : 0;
    if (e.shA === undefined) { e.shA = this.endShift(e, false); e.shB = this.endShift(e, true); }
    if (e.shA || e.shB) { if (s === undefined) s = e === c.e ? c.s : 0; const B = Math.min(30, e.L / 2); if (e.shA && s < B) o += e.shA * (1 - s / B); if (e.shB && s > e.L - B) o += e.shB * (1 - (e.L - s) / B); }
    return o;
  }
  // Where the two carriageways of a divided road run together into one two-way road, their lines meet in its middle. So
  // towards that end each carriageway moves over to its own half of the road (by a quarter of its width).
  endShift(e, atB) {
    const n = atB ? e.b : e.a, t = atB ? endT(e, 1) : startT(e, 1), I = this.incident(n); let pair = false, sh = 0;
    for (const q of I) { if (q === e) continue;
      if (q.oneway) { if ((q.a === n) === atB) pair = true; continue; }                      // the other carriageway: it starts where this one ends (or the reverse)
      const tq = q.a === n ? startT(q, 1) : endT(q, 1); if (Math.abs(t[0] * tq[0] + t[1] * tq[1]) > 0.8) sh = Math.max(sh, q.w / 4, ((e.lanes || 1) - 1) * 1.55 + 1.2); }
    return pair ? sh : 0;
  }
  // where across the road the vehicle wants to be: in its lane, at the kerb of its stop, out of the way of a vehicle with beacons
  sideOff(c, e, time) {
    const lo = this.laneOff(c, e) + (c.plan && c.ttSide ? 2.9 : 0), multi = e.oneway && e.lanes > 1;
    if (c.em && !c.work) return c.emPass > time ? (multi ? (0.5 - (e.lanes - 1) / 2) * 3.1 : e.oneway ? -1 : e.w < 6 ? 0 : 0.3) : lo;      // between the lanes, along the middle
    if (!(c.yT > time)) return lo;
    return multi ? lo + (Math.min(c.lane, e.lanes - 1) === 0 ? -1.2 : 1.2) : e.oneway ? lo + 1.2 : Math.max(lo + 0.9, Math.min(e.w / 2 - 0.7, lo + 1.4));
  }
  randomCar() { const l = this.cars.filter(c => c.live && c.cls === 'car' && c.v > 2); for (const c of this.cars) c.followed = false; const c = l[Math.floor(R() * l.length)] || this.cars.find(c => c.live); if (c) c.followed = true; return c; }

  update(dt, focus, cam, { density = 1, speedFactor = 1, time = 0, moto = true, noBus = false, walker = null } = {}) {
    { const O = this.shared.obs || (this.shared.obs = []); O.length = 0; if (walker) O.push(walker); }          // what stands in the road this frame
    this.time = time; this.focusNow = focus; const cars = this.cars, g = this.g, o = this.o, tt = this.tt && this.tt.on ? this.tt : null;
    { const PR = this.shared.props; if (PR && PR.live.length) PR.step(Math.min(dt, 0.05), this.shared.inside); }      // bins and signs that were hit
    const want = Math.min(cars.length, Math.floor(this.max * density)), Rr = clamp(cam.y * 4 + 900, 1000, 4500), minD = cam.y < 60 ? 130 : 0;
    // occupancy per edge direction and approaches per node
    const occ = this.occ, app = this.app, occP = this.occP; occ.clear(); app.clear(); occP.clear(); let placed = 0, live = 0;
    for (let i = 0; i < cars.length; i++) {
      const c = cars[i];
      if (c.cls === 'bus' && (tt || c.extra)) { if (c.live && (noBus || !tt || !c.plan)) c.live = false; if (!c.live) continue; }      // timetable buses: put on the road by transit.js
      else if (c.pk) { if (c.live && !c.man && !c.followed && (c.x - focus.x) ** 2 + (c.z - focus.z) ** 2 > Rr * Rr) c.live = false; if (!c.live) continue; }
      else if (i >= want || (c.cls === 'moto' && !moto) || (noBus && c.cls === 'bus')) { if (c.live && !c.followed) c.live = false; if (!c.live) continue; }
      else if (!c.live) { if (placed < 3 && time > (c.retry || 0)) { placed++; if (!this.place(c, focus, Rr * 0.85, minD, cam)) c.retry = time + (c.len > 14 ? 20 + R() * 40 : 1.5 + R() * 3); } if (!c.live) continue; }
      else if (!c.followed && (c.x - focus.x) ** 2 + (c.z - focus.z) ** 2 > Rr * Rr) {
        c.live = false;
        if (c.len > 14) c.retry = time + 50 + R() * 200;                       // a lorry that has gone by: the next one is a while off
        else if (placed < 3) { placed++; if (!this.place(c, focus, Rr * 0.85, Math.max(minD, 150), cam)) c.retry = time + 1.5 + R() * 3; }
        if (!c.live) continue;
      }
      live++; if (c.manual) continue;                     // driven by the viewer: off the routes
      const key = c.e.i * 2 + (c.dir > 0 ? 1 : 0);
      // a bus waiting at the kerb is not in the way of the traffic, only of the next bus that wants to pull in there
      if (c.plan && c.ttPark) { let l = occP.get(key); if (!l) occP.set(key, l = []); l.push(c); continue; }
      let l = occ.get(key); if (!l) occ.set(key, l = []); l.push(c);
      c.dEnd = c.e.L - c.s; const n = nodeOf(c.e, c.dir, true); let a = app.get(n); if (!a) app.set(n, a = []); a.push(c);
    }
    this.active = live;
    if (this.P) this.parking(dt, focus, cam, time);
    const crossOcc = this.shared.crossOcc, pedGrid = this.shared.pedGrid, crossHot = this.shared.crossHot || (this.shared.crossHot = new Float32Array(crossOcc.length));
    // Where every vehicle is (points along its body): nobody drives into a body, and people walk round them.
    // (a cell's list is this frame's only if its stamp f is; old cells are thrown away now and then)
    const BG = this.bodyGrid || (this.bodyGrid = new Map()), FR = this.bgN = (this.bgN || 0) + 1; this.shared.bodyGrid = BG; this.shared.bodyF = FR; this.shared.models = this.models;
    if (FR % 1800 === 0) BG.clear();
    for (const c of cars) {
      if (!c.live) { if (c.lk && c.lk.length) for (let i = c.lk.length - 1; i >= 0; i--) this.lockDrop(c, i); continue; }
      const hx = Math.sin(c.yaw), hz = Math.cos(c.yaw), L = this.models[c.mi].glen || c.len, nb = Math.max(2, Math.ceil(L / 1.6));
      for (let k = 0; k <= nb; k++) { const t = L * (0.5 - k / nb), x = c.x + hx * t, z = c.z + hz * t, key = Math.floor(x / 6) * 8192 + Math.floor(z / 6); let l = BG.get(key); if (!l) BG.set(key, l = []); if (l.f !== FR) { l.length = 0; l.f = FR; } l.push(c, x, z); }
      if (c.len > 14 && c.tyaw !== undefined) { const sx = Math.sin(c.tyaw), sz = Math.cos(c.tyaw); for (let t = -1.2; t < 12.4; t += 1.7) { const x = c.tkx - sx * t, z = c.tkz - sz * t, key = Math.floor(x / 6) * 8192 + Math.floor(z / 6); let l = BG.get(key); if (!l) BG.set(key, l = []); if (l.f !== FR) { l.length = 0; l.f = FR; } l.push(c, x, z); } }
      // the junctions it holds: let go of each once its tail is clear of it (or it has left the road)
      const K = c.lk; if (K && K.length) { const off = c.manual || c.man || !c.e;
        for (let i = K.length - 1; i >= 0; i--) { const h = K[i], m = h.m; let drop = off;
          if (!drop) { const on = c.e === m.e && c.dir === m.dir;
            if (h.ph === 0) { if (on) h.ph = 1; else if (time - h.t > 25) drop = true; }
            else if (h.ph === 1 && !on) { h.ph = 2; h.past = c.e === m.ne ? c.s : 0; }
            if (h.ph === 2) { h.past += c.v * dt; if (h.past > Math.max(m.so - 1.9, 2.5) + c.len) drop = true; } }
          if (drop) this.lockDrop(c, i); } }
    }
    // vehicles with their beacons on: the traffic on their way pulls over to the side, the junctions ahead of them are kept clear
    const emN = this.emN; emN.clear();
    for (const E of cars) {
      if (!E.live || !E.em || E.work) continue;
      E.stuck = E.v < 0.5 ? (E.stuck || 0) + dt : 0;
      const r = E.route, rk = E.rk || (E.rk = new Set()), reach = Math.min(75, E.v * 5 + 22); rk.clear(); let any = false;
      for (let k = E.ri, base = -E.s; k < r.length && k < E.ri + 6 && base < 110; k++) {
        const q = r[k], key = q.e.i * 2 + (q.dir > 0 ? 1 : 0); rk.add(key);
        const l = occ.get(key); if (l) for (const b of l) { if (b === E || (b.em && !b.work)) continue; const d = base + b.s; if (d > 0 && d < 110) { b.yT = time + 1.5; any = true; } }
        if (!q.e.oneway) { const lo = occ.get(key ^ 1); if (lo) for (const b of lo) { if (b.em && !b.work) continue; const d = base + q.e.L - b.s; if (d > 0 && d < 90) { b.yT = time + 1.2; any = true; } } }
        base += q.e.L;
        if (base < reach && E.stuck < 3) emN.set(nodeOf(q.e, q.dir, true), E);
      }
      if (any) E.emPass = time + 1.2;
    }
    for (const c of cars) {
      if (!c.live) continue;
      if (c.manual) { this.driveStep(c, dt, time); continue; }
      if (c.man) { this.manoeuvre(c, dt); continue; }
      const emB = c.em && !c.work, yld = !emB && c.yT > time;
      // a bus of the timetable: the speed that keeps its timetable and the way to its next stop (it may turn round there, so this comes first)
      const q = c.plan && tt ? tt.control(c, dt, Math.min(c.e.speed, 16.5) * speedFactor) : null, qd = q ? q.d : 1e9;
      // (the way on from the end of its trip is chosen before it gets there: it must know where it goes through the junction)
      if (c.ri >= c.route.length - 1 && !c.plan && c.park < 0 && c.e.L - c.s < 80 && time > (c.tripT || 0)) { const n = nodeOf(c.e, c.dir, true), nr = this.incident(n).length >= 3 ? this.trip(c, n, c.e) || this.trip(c, n, null) : null; if (nr && nr.length) { c.route = [c.route[c.ri], ...nr]; c.ri = 0; } else c.tripT = time + 5; }
      const e = c.e, dir = c.dir, r = c.route, [amax, bcomf, T] = IDM[c.cls] || IDM.car, dEnd = e.L - c.s;
      const jn = nodeOf(e, dir, true), isJ = this.incident(jn).length >= 3, sbJ = isJ ? this.setback(e, dir) : 0, dl = dEnd - sbJ;
      let hN = null; if (isJ && c.lk) for (const h of c.lk) if (h.ph === 1 && h.m.e === e && h.m.dir === dir) { hN = h; break; }
      const inJ = !!hN && dl <= 0.5;                                      // committed and over its stop line: it goes through
      let v0 = q ? q.v : Math.min(e.speed, c.cls === 'truck' ? (c.len > 14 ? 20 : 14) : c.cls === 'bus' ? 13 : 40) * c.drv * speedFactor;
      if (e.type >= 7) v0 = Math.min(v0, e.type === 7 ? 4.5 : 6);
      if (emB) v0 *= 1.3;
      if (yld) v0 = Math.min(v0, Math.abs(c.off - this.sideOff(c, e, time)) > 0.35 ? 4.5 : 1.6);       // out of the way, then crawling along the kerb
      if (c.work) { c.em = e.type >= 4; if (c.em) { c.gT -= dt; if (c.gT < 0) { v0 = 0; if (c.gT < -6) c.gT = 7 + R() * 11; } else v0 = Math.min(v0, 3.2); } }
      // bends ahead
      const la = Math.max(8, c.v * 1.6); this.sampleAt(c, 2, o); const t0x = o.tx, t0z = o.tz; this.sampleAt(c, 2 + la, o);
      const dth = Math.acos(clamp(t0x * o.tx + t0z * o.tz, -1, 1)); if (dth > 0.05) v0 = Math.min(v0, Math.max(2.6, Math.sqrt(1.9 * la / dth)));
      let stop = 1e9, gap = 1e9, vl = 0, why = 0; const S = (d, w) => { if (d < stop) { stop = d; why = w; } };
      c.blk = null;
      const next = r[c.ri + 1];
      // slow down for the turn at the next junction
      if (next) { const a = endT(e, dir), b = startT(next.e, next.dir), ang = Math.acos(clamp(a[0] * b[0] + a[1] * b[1], -1, 1)); const vt = 13 - 8.8 * Math.min(1, ang / 1.5); v0 = Math.min(v0, Math.sqrt(vt * vt + 2 * 1.5 * Math.max(0, dEnd - 3))); }
      // vehicle ahead along the route
      const side = c.plan && c.ttWill; let behind = false;
      for (let k = c.ri, base = -c.s; k < r.length && k < c.ri + 4; k++) {
        const q = r[k], key = q.e.i * 2 + (q.dir > 0 ? 1 : 0), l = occ.get(key), ml = q.e.oneway && q.e.lanes > 1, ln = ml ? Math.min(c.lane, q.e.lanes - 1) : 0;
        if (l) for (const b of l) { if (b === c) continue; const d = base + b.s; if (d <= 0.01 && !(d === 0 && b.i < c.i)) continue; if (emB ? b.yT > time && Math.abs(b.off - this.laneOff(b, b.e)) > 0.7 : ml && b.lane !== ln) continue; const gp = d - b.len; if (gp < gap) { gap = gp; vl = b.v; c.blk = b; }
          // (not into the junction ahead unless there is room to stand clear of it on the far side: behind somebody who stands there, or brakes)
          if (k > c.ri && !emB && !inJ && !(e.ring && next.e.ring) && (b.v < 1.2 || (b.brake > 0.5 && b.v < 7)) && dEnd > 2.5 && isJ && gp - dEnd < this.movement(e, dir, next.e, next.dir).so + c.len + 2) S(dl + 0.5, 6); }
        // a bus pulling in at its stop lines up behind the buses already standing there
        if (side) { const lp = occP.get(key); if (lp) for (const b of lp) { if (b === c) continue; const d = base + b.s; if (d <= 0.01 && !(d === 0 && b.i < c.i)) continue; const gp = d - b.len; if (gp < gap) { gap = gp; vl = 0; behind = true; } } }
        base += q.e.L; if (gap < 1e8 || base > 90) break;
      }
      if (c.plan) c.ttBehind = behind;
      // stop lines: pedestrians on a crossing, red lights, bus stops
      const sT = (s) => (dir > 0 ? s : e.L - s) - c.s;
      const zebra = time > (c.crossGo || 0);
      for (const x of e.cross) { const d = sT(x.s); if (d > -1 && d < c.v * c.v / 7 + 3 && c.v > 1.5) crossHot[x.id] = time + 0.5; }             // too close to stop: whoever stands at the kerb waits
      if (zebra) for (const x of e.cross) { const d = sT(x.s); if (d > 1 && d < 45 && crossOcc[x.id] > time) S(d - 3.5, 1); }
      if (zebra && next && dEnd < 30) for (const x of next.e.cross) { const d = dEnd + (next.dir > 0 ? x.s : next.e.L - x.s); if (d < 45 && crossOcc[x.id] > time) S(d - 3.5, 1); }
      let mySig = null;
      // a red light: stop at the line (with beacons on: slow down and go through)
      const light = (x, d) => { if (inJ && d < dEnd + 4) return; const st = signalState(x.J, x.grp, time); if (st < 2 ? d > c.v * 0.6 : (st === 3 && d > c.v * c.v / 5 + 1)) { if (emB) v0 = Math.min(v0, Math.sqrt(30 + 3 * Math.max(0, d - 6))); else S(d - 2.5, 2); } };
      for (const x of e.sig) if (x.dir === dir) { mySig = x; const d = sT(x.s); if (d > 0.5 && d < 70) light(x, d); }
      if (qd < 90) S(Math.max(0.2, qd), 3);
      if (c.park >= 0) {                       // on the way to a parking place: stop a little before it and turn in
        const P = this.P, j = c.park;
        if (P.on[j] || P.resBy[j] !== c.i) c.park = -1;
        else if (e.i === P.be[j]) { const d = sT(P.bs[j]) - 1.8; if (d > -1.5 && d < 80) { S(Math.max(0.2, d), 3); if (c.v < 0.4 && d < 3.4) { this.turnIn(c, j); continue; } } else if (d <= -1.5) c.park = -1; }
      }
      if (next && dEnd < 70) for (const x of next.e.sig) if (x.dir === next.dir) { const d = dEnd + (next.dir > 0 ? x.s : next.e.L - x.s); if (d > 0.5 && d < 70) { if (!mySig) mySig = x; light(x, d); } }
      if (c.cls === 'bus' && !c.plan) for (const x of e.stops) if (x.dir === dir && x.id !== c.lastStop) {
        const d = sT(x.s) + 4; if (d > -3 && d < 70) { S(Math.max(0.2, d), 3); if (c.v < 0.3 && d < 4) { c.dwell += dt; if (c.dwell > c.dwellT) { c.lastStop = x.id; c.dwell = 0; c.dwellT = 6 + R() * 8; } } }
      }
      // anyone on the road ahead
      const hx = Math.sin(c.yaw), hz = Math.cos(c.yaw), reach = 5 + c.v * 1.8, gx = Math.floor((c.fx + hx * reach * 0.5) / 12), gz = Math.floor((c.fz + hz * reach * 0.5) / 12);
      { const patient = time > (c.pedGo || 0);
        if (patient || time > (c.pedPush || 0)) for (let i = gx - 1; i <= gx + 1; i++) for (let j = gz - 1; j <= gz + 1; j++) { const l = pedGrid.get(i * 4096 + j); if (l) for (const p of l) {
          const dx = p.x - c.fx, dz = p.z - c.fz, al = dx * hx + dz * hz; if (al < 0.4 || al > reach || Math.abs(p.y - c.y) > 2.2) continue; const lat = Math.abs(dx * hz - dz * hx);
          if (p.t && p.t.bike && Math.abs(Math.sin(p.yaw) * hx + Math.cos(p.yaw) * hz) > 0.75 && lat > 0.8) continue;      // a bicycle riding along the road: passed with room
          // (out of patience it goes on past people who stand beside its lane - they step aside - but never into anybody walking across)
          if (patient ? lat < 1.5 : (lat < 0.85 && al < 7 && (p.mvd === undefined || p.mvd > 1e-4))) S(al - 2.2, 4); } } }
      // a vehicle with beacons is coming to the junction ahead: wait before it
      if (!emB && !inJ && next && dEnd < 45 && dEnd > 3 && emN.size) { const E = emN.get(nodeOf(e, dir, true)); if (E && !E.rk.has(e.i * 2 + (dir > 0 ? 1 : 0))) { S(dEnd - 4, 5); c.gv = E; } }
      // junction priority
      if (next && dEnd < 35 && time > c.go && !emB && !hN) {
        const n = jn, al = app.get(n); let give = false;
        if (al && al.length > 1) {
          const tA = dEnd / Math.max(c.v, 3), myTurn = turnOf(e, dir, next), a = endT(e, dir);
          for (const b of al) {
            if (b === c || b.e === e || b.dEnd > 45) continue;
            const bn = b.route[b.ri + 1]; if (!bn) continue;
            const bTurn = turnOf(b.e, b.dir, bn), merge = bn.e === next.e;
            if (!merge) { if (myTurn > 0 || bTurn > 0) continue; if (bn.e === e && next.e === b.e) continue; }
            const tB = b.dEnd / Math.max(b.v, 3), bt = endT(b.e, b.dir), opp = a[0] * bt[0] + a[1] * bt[1] < -0.6;
let g2, lit = false;
            if (mySig && b.e.sig.length) { const bs = b.e.sig.find((x) => x.dir === b.dir); if (bs && bs.J === mySig.J) { if (signalState(bs.J, bs.grp, time) < 2) continue; lit = true; } }
            const fromRight = bt[0] * -a[1] + bt[1] * a[0];                 // < 0: it comes from my right-hand side
            if (!lit && !!b.e.ring !== !!e.ring) g2 = !!b.e.ring;          // a roundabout: whoever is on it goes first
            else if (!lit && b.e.type !== e.type) g2 = b.e.type < e.type;  // the bigger road has priority (signed junction)
            else if (opp && myTurn < 0 && bTurn >= 0) g2 = true;           // turning left across oncoming traffic
            else if (opp) g2 = false;
            else if (lit) g2 = merge && (tB < tA - 0.3 || (Math.abs(tB - tA) <= 0.3 && b.i < c.i));
            else if (fromRight < -0.3) g2 = true;                          // equal roads, no signs: priority from the right
            else if (fromRight > 0.3) g2 = false;
            else g2 = tB < tA - 0.3 || (Math.abs(tB - tA) <= 0.3 && b.i < c.i);
            if (g2 && tB < tA + 4 && time > b.go - 5) { give = true; c.gv = b; break; }
          }
        }
        if (give && dEnd > 3) { S(dEnd - this.setback(e, dir), 5); if (c.v < 0.4) { c.wait += dt; if (c.wait > 6) { c.go = time + 6; c.wait = 0; } } } else c.wait = 0;
      }
      // What is in the way (see the grid above). A vehicle ahead that moves the same way is followed; anything else that
      // stands or crosses on the way is stopped for.
      // (looked up every other frame; in between the last answer holds, moved up by what it has driven)
      if (!(time < (c.bodyGo || 0))) {
        if (((FR + c.i) & 1) === 0 || c.bcK === undefined) {
          const reach2 = Math.min(34, 5 + c.v * 1.7), R2 = emB ? 1.2 : 2.9, rr = emB ? 1.1 : 1.71; let done = false; c.bcK = 0;
          for (let d = 1.6; d <= reach2 && d < stop + 3 && !done; d += 2.3) {
            this.pathAt(c, d, o); const px = o.px, pz = o.pz, ptx = o.tx, ptz = o.tz, i0 = Math.floor((px - rr) / 6), i1 = Math.floor((px + rr) / 6), j0 = Math.floor((pz - rr) / 6), j1 = Math.floor((pz + rr) / 6);
            for (let i = i0; i <= i1 && !done; i++) for (let j = j0; j <= j1 && !done; j++) {
              const lb = BG.get(i * 8192 + j);
              if (lb && lb.f === FR) for (let q = 0; q < lb.length; q += 3) {
                const b = lb[q]; if (b === c) continue; const dx = lb[q + 1] - px, dz = lb[q + 2] - pz; if (dx * dx + dz * dz > R2 || Math.abs((b.y || 0) - (c.y || 0)) > 2.5) continue;
                const bh = Math.sin(b.yaw) * ptx + Math.cos(b.yaw) * ptz; if (bh < -0.75 && !b.manual) continue;       // oncoming: it keeps to its own side (where two carriageways run into one junction point their lines touch)
                if (emB && b.yT > time && Math.abs(b.off - this.laneOff(b, b.e)) > 0.7) continue;                 // it has pulled over for the beacons
                if (bh > 0.2) { const al = (b.fx - c.fx) * hx + (b.fz - c.fz) * hz; if (al < -0.6 || (al < 0.6 && c.i < b.i)) continue; }      // going my way but behind me or level with me: it follows me, not I it
                c.bcK = bh > 0.5 ? 1 : 2; c.bcD = d; c.bcV = b.v * bh; c.bcB = b; done = true; break;
              }
            }
          }
        } else if (c.bcK) c.bcD = Math.max(0, c.bcD - c.v * dt);
        if (c.bcK === 1) { const gp = c.bcD - 1.0; if (gp < gap) { gap = gp; vl = c.bcV; c.blk = c.bcB; } }
        else if (c.bcK === 2) { if (c.bcD - 2.4 < stop) c.blk = c.bcB; S(c.bcD - 2.4, 7); }
      }
      // Not into a junction it cannot clear: where it would have to stop inside the mouth of the junction ahead (for a light,
      // for somebody crossing, behind a queue), it waits before it, clear of the street that crosses there.
      const whyP = why;                                                    // (what it really waits for: its patience below goes by that)
      if (next && !emB && !inJ && isJ) { if (dEnd > sbJ - 0.5 && stop > dl && stop < dEnd + sbJ + 1) { stop = Math.max(0.2, dl); why = 6; } }
      // The junction itself: one movement at a time where ways cross (lockFree). Whoever is committed goes through; the
      // others wait at their stop lines, whatever the lights and the signs have said - so two never meet in the middle.
      if (next && isJ) {
        if (hN) { if (dl > 0.5 && stop < dl + 1) { for (let i = c.lk.length - 1; i >= 0; i--) if (c.lk[i].ph < 2) this.lockDrop(c, i); } }      // it will stop before the line after all: the junction is free again
        else if (dl < c.v * c.v / 7 + 5) {
          if (stop > dl + 1 && (gap > dl + 0.5 || vl > 2)) {                                 // (not while it still queues behind somebody short of the line)
            const b = time < (c.lockGo || 0) || dl < -sbJ * 0.6 ? null : this.lockFree(c, c.ri, 0);      // (deep inside without having been let in - set down there, or pushed: the others see it)
            if (!b || ((c.jWait || 0) > 25 && this.preempt(c, c.ri))) this.lockTake(c, c.ri, 0, time); else { stop = Math.max(0.2, dl); why = 8; c.blk = b; } }
        }
      }
      const byStop = stop < gap; if (byStop) { gap = stop; vl = 0; } else why = gap < 1e8 ? 6 : 0;
      const wp = byStop ? (why === 6 ? whyP : why) : 0; c.why = why; c.whyP = wp;
      if ((wp === 5 || wp === 8) && c.v < 0.3) c.jWait = (c.jWait || 0) + dt; else if (c.v > 2) c.jWait = 0;
      // (a junction held by a vehicle that does not move for a long time: it goes round it - rare, and counted)
      if (wp === 8 && c.v < 0.2) { c.lockWait = (c.lockWait || 0) + dt; if (c.lockWait > 40 && c.blk && c.blk.v < 0.2) { c.lockGo = time + 4; c.lockWait = 0; this.forced = (this.forced || 0) + 1; } } else if (c.v > 1) c.lockWait = 0;
      // (a jam nobody can leave: after a long wait behind a standing vehicle it squeezes past - rare, and counted)
      if (wp === 7 && c.v < 0.2) { c.bodyWait = (c.bodyWait || 0) + dt; if (c.bodyWait > 16) { c.bodyGo = time + 3; c.bodyWait = 0; this.forced = (this.forced || 0) + 1; } } else if (c.v > 1) c.bodyWait = 0;
      if (wp === 1 && c.v < 0.3) { c.crossWait = (c.crossWait || 0) + dt; if (c.crossWait > 7) { c.crossGo = time + 6; c.pedGo = Math.max(c.pedGo || 0, time + 6); c.crossWait = 0; } } else c.crossWait = 0;
      if (wp === 4 && c.v < 0.3) { c.pedWait = (c.pedWait || 0) + dt; if (c.pedWait > 5) { c.pedGo = time + 4; c.pedWait = 0; } } else c.pedWait = 0;
      // (held up for half a minute by people who mill about in its way: it edges through, and they step aside)
      if ((wp === 4 || wp === 1) && c.v < 0.3) { c.pedLong = (c.pedLong || 0) + dt; if (c.pedLong > 30) { c.pedPush = time + 5; c.pedGo = time + 5; c.crossGo = time + 5; c.pedLong = 0; } } else if (c.v > 2) c.pedLong = 0;
      gap = Math.max(0.25, gap);
      const sStar = 2.0 + Math.max(0, c.v * T + c.v * (c.v - vl) / (2 * Math.sqrt(amax * bcomf)));
      let acc = amax * (1 - Math.pow(c.v / Math.max(0.5, v0), 4) - (gap < 200 ? (sStar / gap) ** 2 : 0));
      acc = clamp(acc, -7.5, amax);
      c.brake += ((acc < -0.8 || (c.v < 0.3 && gap < 8) ? 1 : 0) - c.brake) * (1 - Math.exp(-dt * 12));
      c.v = Math.max(0, c.v + acc * dt); if (c.v < 0.05 && acc <= 0) c.v = 0;
      const ds = c.v * dt; c.s += ds; c.dist = (c.dist + ds) % 4096;
      while (c.s > c.e.L) {
        if (c.ri >= r.length - 1) {
          if (c.plan) { c.s = c.e.L; c.v = 0; c.ttEnd = true; break; }       // end of its way: transit.js takes it from here
          const n = nodeOf(c.e, c.dir, true), nr = this.trip(c, n, c.e) || this.trip(c, n, null);
          if (!nr) { c.s = c.e.L; c.v = 0; if (!c.followed) c.live = false; break; }
          c.s -= c.e.L; c.route = nr; c.ri = 0;
        } else { c.s -= c.e.L; c.ri++; }
        const ne = c.route[c.ri]; c.e = ne.e; c.dir = ne.dir;
        c.lane = ne.e.oneway && ne.e.lanes > 1 ? (c.plan ? ne.e.lanes - 1 : Math.min(c.lane, ne.e.lanes - 1)) : 0;
        c.off = this.sideOff(c, c.e, time);                    // into its lane of the new street at once (the front axle is steered across, see below): never out on the wrong side
      }
      if (!c.live) continue;
      g.sample(c.e, c.s, c.dir, o);
      // sideways only while rolling: a standing vehicle does not slide (or swing round) on the spot
      const to = this.sideOff(c, c.e, time); c.off += (to - c.off) * (1 - Math.exp(-dt * (c.plan ? 1.0 : 1.8))) * Math.min(1, Math.max(c.v / 1.5, yld ? 0.35 : 0));
      // where one street's line ends and the next begins the target steps sideways by a metre or two: the front axle is steered
      // across at a little more than the driving speed instead of jumping there
      { const gx = o.x - o.tz * c.off, gz = o.z + o.tx * c.off, jd = Math.hypot(gx - c.fx, gz - c.fz), lim = c.v * dt * 1.7 + 0.3 * dt;
        if (jd > lim && jd < 7) { c.fx += (gx - c.fx) / jd * lim; c.fz += (gz - c.fz) / jd * lim; } else { c.fx = gx; c.fz = gz; } }
      // the rear axle is dragged behind the front one, which gives natural turning arcs
      let dx = c.fx - c.rx, dz = c.fz - c.rz, d = Math.hypot(dx, dz) || 1;
      if (d > c.wb * 3) { dx = o.tx; dz = o.tz; d = 1; }
      dx /= d; dz /= d; c.rx = c.fx - dx * c.wb; c.rz = c.fz - dz * c.wb;
      const yaw = Math.atan2(dx, dz); let dy = yaw - c.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      if (c.cls === 'moto') { const tr = clamp(Math.atan(c.v * (dy / Math.max(dt, 1e-3)) / 9.81), -0.6, 0.6); c.roll += (tr - c.roll) * (1 - Math.exp(-dt * 4)); }
      c.yaw = yaw; c.x = (c.fx + c.rx) / 2; c.z = (c.fz + c.rz) / 2; c.y += ((o.y || 0) - c.y) * (1 - Math.exp(-dt * 6));
      this.tilt(c, dt, Math.abs(c.x - cam.x) + Math.abs(c.z - cam.z) < 420);
      // an articulated lorry: the semi-trailer hangs on the fifth wheel just ahead of the tractor's rear axle and its own
      // axles are dragged after it, 7.7 m behind (the renderer draws it from tkx, tkz, tyaw)
      if (c.len > 14) {
        const kx = c.rx + dx * 0.35, kz = c.rz + dz * 0.35; if (c.tyaw === undefined) { c.tax = kx - dx * 7.7; c.taz = kz - dz * 7.7; }
        let ux = kx - c.tax, uz = kz - c.taz; const ud = Math.hypot(ux, uz) || 1; ux /= ud; uz /= ud;
        // it never folds further than 68 degrees against the tractor (on a corner tighter than that the trailer's wheels scrub sideways)
        { const cs = ux * dx + uz * dz, MAXA = 1.187; if (cs < Math.cos(MAXA)) { const sg = (ux * dz - uz * dx) >= 0 ? 1 : -1, ca = Math.cos(MAXA), sa = Math.sin(MAXA) * sg; ux = dx * ca + dz * sa; uz = dz * ca - dx * sa; } }
        c.tax = kx - ux * 7.7; c.taz = kz - uz * 7.7; c.tkx = kx; c.tkz = kz; c.tyaw = Math.atan2(ux, uz);
      }
    }
  }
}

// ---------------------------------------------------------------- people
const WALK_COST = [9, 9, 2.2, 1.9, 1.6, 1.35, 1.2, 1.05, 1.3, 1.25, 0.95, 1, 1.05, 1.1, 1.5, 1.3, 3];
const BIKE_COST = [9, 9, 1.6, 1.3, 1.1, 1.0, 1.0, 1.0, 1.2, 1.6, 1.3, 1.5, 1.7, 0.7, 40, 1.1, 3];
const hash = (i, k) => frac(Math.sin(i * 127.1 + k * 311.7) * 43758.5453);
function pip(p, x, z) { let ins = false; for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) { if ((p[i + 1] > z) !== (p[j + 1] > z) && x < (p[j] - p[i]) * (z - p[i + 1]) / (p[j + 1] - p[i + 1]) + p[i]) ins = !ins; } return ins; }
const GROUP = [[0.72, 0.12], [-0.72, 0.16], [0.38, 1.05], [-0.4, 1.1]];
export class CrowdSim {
  constructor(g, types, max, F, shared) {
    this.g = g; this.types = types; this.max = max; this.shared = shared; this.active = 0; this.o = {}; this.time = 0; this.warm = 0;
    this.walk = new Router(g, (e) => e.L * (WALK_COST[e.type] ?? 1.3) * (e.jay || 1)); this.bike = new Router(g, (e) => e.L * (BIKE_COST[e.type] ?? 1.3) * (e.jay || 1));
    this.jay = this.markJaywalks(F);
    let tw = 0; for (const t of types) tw += t.w;
    this.people = [];
    const mk = (i, ti, zoneOnly) => { const t = types[ti]; return { i, ti, t, zoneOnly, live: false, x: 0, y: 0, z: 0, yaw: 0, ph: R() * TAU, mode: 0, amp: 1, scale: t.scale, route: null, ri: 0, s: 0, off: 0, side: 1, speed: t.speed, wait: 0, lastCross: -1, home: -1, ret: false, spot: null, zone: null, buddy: null, bside: 1, phone: 0, tx: 0, tz: 0, run: false, life: 0, flags: 0, col: null, dirty: false, after: undefined, dox: undefined, doz: undefined, gside: undefined, hold: undefined, keep: undefined, lx: undefined, lz: undefined, mvd: undefined, res: undefined, retry: undefined, walkTo: undefined, skin: undefined, hair: undefined, hairC: undefined, top: undefined, topC: undefined, bot: undefined, botC: undefined, shoe: undefined, accC: undefined, dogC: undefined,
      dog: t.dog ? { x: 0, z: 0, yaw: 0, ph: 0, amp: 0, size: 0.75 + R() * 0.5, sniff: 20 + R() * 40 } : null }; };
    for (let i = 0; i < max; i++) {
      let x = (i + R()) / max * tw, ti = 0; for (; ti < types.length - 1; ti++) { x -= types[ti].w; if (x <= 0) break; }
      this.people.push(mk(i, ti, false));
    }
    for (let i = max - 1; i > 0; i--) { const j = Math.floor(R() * (i + 1)); [this.people[i], this.people[j]] = [this.people[j], this.people[i]]; }
    // children and the grown-ups minding them, who appear only at playgrounds, in school yards or walking with someone
    for (const [id, cnt] of [['child', 14], ['girl', 14], ['boy2', 10], ['girl2', 10], ['toddler', 8], ['woman', 5], ['man', 3], ['woman2', 3], ['oldwoman', 2]]) {
      const ti = types.findIndex((t) => t.id === id); if (ti >= 0) for (let k = 0; k < cnt; k++) this.people.push(mk(this.people.length, ti, true));
    }
    // where people go, and the grounds children play on
    const PL = shared.places || { poi: [], zones: [] }; this.poi = PL.poi || []; this.field = null; this.fieldT = -1e9; this.locMax = 1; this.zoneT = 0;
    this.zones = (PL.zones || []).map((z, zi) => { const p = Float32Array.from(z.p, (v) => v / 10); let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9; for (let i = 0; i < p.length; i += 2) { x0 = Math.min(x0, p[i]); x1 = Math.max(x1, p[i]); z0 = Math.min(z0, p[i + 1]); z1 = Math.max(z1, p[i + 1]); } return { i: zi, k: z.k, x: z.x, z: z.z, r: z.r, a: z.a, p, x0, x1, z0, z1, m: [], kids: 0, adults: 0, wantK: 0, wantA: 0 }; });
    // spatial hash of crossings; waiting places at bus stops and seats on benches
    this.cgrid = new Map(); (shared.cross || []).forEach((c, id) => { const k = Math.floor(c.x / 20) + ',' + Math.floor(c.z / 20); let l = this.cgrid.get(k); if (!l) this.cgrid.set(k, l = []); l.push(id); });
    this.spots = [];
    const T = F.stops || []; for (let i = 0; i < T.length; i += 4) { const x = T[i] / 10, z = T[i + 1] / 10, a = T[i + 2] / 1000; for (let k = 0; k < 6; k++) this.spots.push({ stop: true, x: x + Math.cos(a) * ((k % 3) - 1) * 1.1 + Math.sin(a) * (0.5 + (k > 2 ? 0.9 : 0)) + (R() - 0.5) * 0.5, z: z - Math.sin(a) * (k - 1) * 1.1 + Math.cos(a) * 0.5 + (R() - 0.5) * 0.5, yaw: a + (R() - 0.5) * 0.9, sit: false, used: false }); }
    const Bn = F.benches || []; for (let i = 0; i < Bn.length; i += 3) { const x = Bn[i] / 10, z = Bn[i + 1] / 10, a = Bn[i + 2] / 1000; for (const k of [-0.45, 0.45]) this.spots.push({ x: x + Math.cos(a) * k + Math.sin(a) * 0.02, z: z - Math.sin(a) * k + Math.cos(a) * 0.02, yaw: a, sit: true, used: false }); }
  }
  // How busy each part of town is at this hour: shops, the station, the hospital, offices, schools around the bell.
  attraction(c) {
    const H = c.hours ?? 12, hk = Math.floor(H * 4);
    if (this.field && this.fieldH === hk && Math.abs(c.time - this.fieldT) < 600) return this.field;
    const b = this.shared.bounds || [-7000, -5000, 5200, 9000], C = 80, w = Math.ceil((b[2] - b[0]) / C), h = Math.ceil((b[3] - b[1]) / C);
    const f = this.field ? this.field.d.fill(0) : new Float32Array(w * h), wd = c.wday ?? 2, we = wd === 0 || wd === 6, P = this.poi, open = (a, z) => (H >= a && H < z ? 1 : 0);
    const K = [0, open(7, 21) * (we ? 1.1 : 1), open(8, 18) * (we ? (wd === 0 ? 0.25 : 0.7) : 1), open(10, 23) * (H > 17 ? 1.3 : 1), open(6, 19) * (we ? 0.4 : 1) + 0.15, open(4.5, 23) * (we ? 0.7 : 1) + 0.1,
      we ? 0.15 : open(7.5, 17), open(9, 21) * (we || H > 15 ? 1.2 : 0.6), wd === 0 ? open(8, 12) * 2.5 : open(8, 18) * 0.3, we ? 0.1 : open(7.5, 18)];
    const blob = (x, z, wgt, Rk) => { const ci = (x - b[0]) / C, cj = (z - b[1]) / C, rr = Rk / C;
      for (let j = Math.max(0, Math.floor(cj - rr)); j <= Math.min(h - 1, Math.ceil(cj + rr)); j++) for (let i = Math.max(0, Math.floor(ci - rr)); i <= Math.min(w - 1, Math.ceil(ci + rr)); i++) { const d = Math.hypot(i + 0.5 - ci, j + 0.5 - cj) / rr; if (d < 1) f[j * w + i] += wgt * (1 - d) * (1 - d); } };
    for (let i = 0; i < P.length; i += 4) { const wgt = P[i + 3] * K[P[i + 2]]; if (wgt > 0) blob(P[i], P[i + 1], wgt, P[i + 3] > 6 ? 230 : 130); }
    if (this.term(c)) for (const z of this.zones) { if (z.k === 1) { const k = (H >= 7.2 && H < 8.1) || (H >= 11.6 && H < 15.8) ? 5 : (H >= 8.1 && H < 16 ? 1 : 0); if (k) blob(z.x, z.z, k, 170); } else if (z.k === 2) { if ((H >= 6.8 && H < 8.4) || (H >= 14.5 && H < 16.6)) blob(z.x, z.z, 3, 130); } }
    this.field = { d: f, w, h, x0: b[0], z0: b[1], C }; this.fieldT = c.time; this.fieldH = hk; return this.field;
  }
  att(x, z) { const F = this.field; if (!F) return 1; const i = Math.floor((x - F.x0) / F.C), j = Math.floor((z - F.z0) / F.C); return i < 0 || j < 0 || i >= F.w || j >= F.h ? 0 : F.d[j * F.w + i]; }
  term(c) { const wd = c.wday ?? 2; return wd !== 0 && wd !== 6 && c.month !== 6 && c.month !== 7; }      // a school day
  // how many children (and minders) a playground, school yard or kindergarten garden should hold right now
  zoneWant(z, c) {
    const H = c.hours ?? 12, wd = c.wday ?? 2, we = wd === 0 || wd === 6, ok = c.rain < 0.3 && c.night < 0.4;
    if (z.k === 0) {
      if (!ok || H < 8 || H > 19.5) return [0, 0];
      let f = we || !this.term(c) ? 0.9 : (H < 12 ? 0.3 : H < 15 ? 0.5 : 1); if (c.temp < 3) f *= 0.35; if (c.snow > 0.3) f *= 0.6;
      const k = Math.round(clamp(2 + z.a / 160, 2, 9) * f); return [k, k ? Math.max(1, Math.round(k / 3)) : 0];
    }
    if (z.k === 3) {
      // a green between the blocks of flats (estateZones): children are out on it after school and nursery, at weekends and
      // in the holidays, in daylight and fair weather - and only on some of the greens at any one time
      const off = we || !this.term(c); if (!ok || c.temp < 2 || H < (off ? 9.3 : 15.2) || H > 19.6) return [0, 0];
      const slot = Math.floor(H * 1.5) + wd * 40; if (hash(z.i, slot) > 0.2) return [0, 0];
      return [2 + Math.floor(hash(z.i, slot + 0.5) * 4), hash(z.i, slot + 0.7) < 0.25 ? 1 : 0];
    }
    if (!this.term(c)) return [0, 0];
    if (z.k === 1) {
      let k = 0; if (H >= 7.3 && H < 8.05) k = 9; else if ((H >= 9.6 && H < 10) || (H >= 11.6 && H < 12.4)) k = 10; else if (H >= 12.4 && H < 16) k = 5; else if (H >= 8.05 && H < 12.4) k = 1;
      if (c.rain > 0.5) k = Math.round(k * 0.4); k = Math.min(k, Math.round(3 + z.a / 600)); return [k, k > 6 ? 1 : 0];
    }
    const k = ok && c.temp > 2 && ((H >= 9.5 && H < 11.5) || (H >= 15 && H < 16.3)) ? 6 : 0; return [k, k ? 1 : 0];
  }
  zonePoint(z, x, zz, reach) {
    const ins = this.shared.inside;
    for (let k = 0; k < 12; k++) { const loc = k < 6 && reach < 50, qx = loc ? x + (R() - 0.5) * 2 * reach : z.x0 + R() * (z.x1 - z.x0), qz = loc ? zz + (R() - 0.5) * 2 * reach : z.z0 + R() * (z.z1 - z.z0); if (pip(z.p, qx, qz) && !(ins && ins(qx, qz))) return [qx, qz]; }
    return null;
  }
  allowedZone(p, z) { const small = p.t.scale < 0.6; return z.k === 1 ? !small : true; }
  joinZone(p, z, c) {
    const q = this.zonePoint(z, z.x, z.z, 1e9); if (!q) return false;
    p.zone = z; z.m.push(p); if (p.t.kid) z.kids++; else z.adults++;
    p.x = p.tx = q[0]; p.z = p.tz = q[1]; p.y = 0; p.yaw = R() * TAU; p.wait = R() * 3; p.route = null; p.spot = null; p.buddy = null; p.mode = 1; p.amp = 0; p.live = true; this.dress(p, c); return true;
  }
  // children at play dart about, stop, chase each other; in a school yard they mostly stand in knots; minders watch
  zoneStep(p, dt) {
    const z = p.zone, kid = !!p.t.kid;
    if (p.wait > 0) { p.wait -= dt; p.mode = 1; p.amp = 0; return; }
    const dx = p.tx - p.x, dz = p.tz - p.z, d = Math.hypot(dx, dz);
    if (d < 0.35) {
      p.wait = kid ? (z.k === 1 ? 1 + R() * 10 : R() * R() * 5) : 8 + R() * 30;
      let q = null;
      if (kid && z.m.length > 2 && R() < (z.k === 1 ? 0.65 : 0.35)) { const o = z.m[Math.floor(R() * z.m.length)]; if (o !== p) { const qx = o.x + (R() - 0.5) * 2.2, qz = o.z + (R() - 0.5) * 2.2; if (pip(z.p, qx, qz)) q = [qx, qz]; } }
      q = q || this.zonePoint(z, p.x, p.z, kid ? 14 : 4) || [p.x, p.z];
      p.tx = q[0]; p.tz = q[1]; p.run = kid && p.t.scale > 0.6 && R() < (z.k === 1 ? 0.3 : 0.65); return;
    }
    const v = p.run ? 2.4 + hash(p.i, 9) * 1.1 : p.t.speed * 0.9, mv = Math.min(d, v * dt); p.x += dx / d * mv; p.z += dz / d * mv;
    let dy = Math.atan2(dx, dz) - p.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy)); p.yaw += dy * (1 - Math.exp(-dt * 9));
    p.mode = p.run ? 2 : 0; p.amp = p.run ? 1 : clamp(v / 1.3, 0.6, 1.15); p.ph += mv * (p.run ? 3.1 : 4.5) / p.scale;
  }
  // People get on and off the buses and trains standing at their stops (shared.board, written by transit.js): those waiting
  // at the stop walk to the doors and are gone, others step out and walk away; more of them by day and in the rush hour.
  boarding(c, focus, Rp, dt) {
    const B = this.shared.board, st = this.bd || (this.bd = new Map()), P = this.people, g = this.g; if (!B) return;
    for (const v of st.values()) v.seen = false;
    for (const b of B) {
      if ((b.x - focus.x) ** 2 + (b.z - focus.z) ** 2 > (Rp * 1.15) ** 2) continue;
      let v = st.get(b.id);
      if (!v) {
        const busy = clamp((c.busy === undefined ? 0.6 : c.busy) * (c.night > 0.8 ? 0.5 : 1), 0.03, 1), mean = (b.bus ? 2.6 : 9) * busy * (b.first ? 0 : 1), out = Math.floor(mean * (0.3 + R() * 1.4) + R());
        v = { out: Math.min(out, b.bus ? 7 : 16), t: 0.8 + R(), side: 1, ok: true }; st.set(b.id, v);
        // the side the platform is on: where the nearest path runs
        const a = this.walk.nodesNear(b.x, b.z, b.bus ? 70 : 110)[0]; if (a === undefined) v.ok = false;
        else { v.node = a; if (!b.bus) v.side = (g.nx[a] - b.x) * -b.tz + (g.nz[a] - b.z) * b.tx >= 0 ? 1 : -1; }
        // those waiting here get on
        if (v.ok && !b.last) for (const p of P) {
          if (!p.live || !p.spot || p.spot.sit || p.spot.chat || p.walkTo) continue; const d2 = (p.x - b.x) ** 2 + (p.z - b.z) ** 2;
          if (b.bus ? (d2 > 18 * 18 || p.spot.plat) : p.spot.plat !== b.id) continue;
          const u = b.bus ? (R() - 0.5) * 1.2 : clamp((p.x - b.x) * b.tx + (p.z - b.z) * b.tz, -b.len / 2, b.len / 2), k = b.bus ? 0 : 1.75 * v.side;
          p.spot.used = false; p.spot = null; p.route = null; p.walkTo = { x: b.x + b.tx * u - b.tz * k, z: b.z + b.tz * u + b.tx * k, free: true, delay: 0.4 + R() * 2.5, id: b.id };
        }
      }
      v.seen = true; v.t -= dt;
      // one by one the others step out
      if (v.ok && v.out > 0 && v.t <= 0 && b.left > 1.5) {
        v.t = (b.bus ? 0.9 : 0.35) + R() * 0.8; v.out--;
        const s0 = Math.floor(R() * P.length); let q = null;
        for (let k = 0; k < 120; k++) { const p = P[(s0 + k) % P.length]; if (p.live || p.res || p.zoneOnly || p.t.mode || p.t.bike || p.t.dog || (p.t.kid && R() < 0.8) || !this.allowed(p, c)) continue; q = p; break; }
        if (q && this.newRoute(q, v.node)) {
          const r = q.route, u = b.bus ? (R() - 0.5) * 0.8 : (R() - 0.5) * b.len, k = b.bus ? 0.3 : 2.0 * v.side;
          q.s = 0; q.side = R() < 0.5 ? 1 : -1; this.setOff(q, true); q.speed = q.t.speed * (0.9 + R() * 0.25); q.mode = 0; q.wait = 0; q.lastCross = -1; q.spot = null; q.buddy = null; q.zone = null; q.phone = 0;
          g.sample(r[0].e, 0, r[0].dir, this.o); q.x = b.x + b.tx * u - b.tz * k; q.z = b.z + b.tz * u + b.tx * k; q.y = 0; q.yaw = Math.atan2(-b.tz * (b.bus ? 1 : v.side), b.tx * (b.bus ? 1 : v.side));
          q.walkTo = { x: this.o.x - this.o.tz * q.off, z: this.o.z + this.o.tx * q.off, free: false, delay: 0, id: null }; q.keep = true; q.live = true; this.dress(q, c);
        }
      }
    }
    for (const [id, v] of st) if (!v.seen) st.delete(id);
    // people gather on the platform a few minutes before their train
    const D = this.shared.due, pl = this.pl || (this.pl = new Map());
    if (D) for (const b of D) {
      if (pl.has(b.id) || (b.x - focus.x) ** 2 + (b.z - focus.z) ** 2 > (Rp * 1.1) ** 2) continue; pl.set(b.id, c.time + b.eta + 200);
      const a = this.walk.nodesNear(b.x, b.z, 110)[0]; if (a === undefined) continue; const side = (g.nx[a] - b.x) * -b.tz + (g.nz[a] - b.z) * b.tx >= 0 ? 1 : -1;
      const busy = clamp((c.busy === undefined ? 0.6 : c.busy) * (c.night > 0.8 ? 0.5 : 1), 0.03, 1), nw = Math.min(12, Math.floor(7 * busy * (0.4 + R() * 1.2) + R())), s0 = Math.floor(R() * P.length); let got = 0;
      for (let k = 0; k < 300 && got < nw; k++) {
        const p = P[(s0 + k) % P.length]; if (p.live || p.res || p.zoneOnly || p.t.mode || p.t.bike || p.t.dog || p.t.kid || !this.allowed(p, c)) continue;
        const u = (R() - 0.5) * b.len, w = (3.1 + R() * 1.6) * side, x = b.x + b.tx * u - b.tz * w, z = b.z + b.tz * u + b.tx * w;
        p.spot = { x, z, yaw: Math.atan2(b.tz * side, -b.tx * side), used: true, plat: b.id }; p.x = p.tx = x; p.z = p.tz = z; p.y = 0; p.yaw = p.spot.yaw + (R() - 0.5) * 0.8; p.mode = 1; p.amp = 1; p.life = b.eta + 150; p.route = null; p.buddy = null; p.zone = null; p.phone = R() < 0.3 ? 1 : 0; p.wait = 0; p.walkTo = null; p.keep = true; p.live = true; this.dress(p, c); got++;
      }
    }
    for (const [id, t1] of pl) if (c.time > t1 || c.time < t1 - 2000) pl.delete(id);
  }
  // People and parked cars (TrafficSim says where, in shared.carEv). One to four get out of a car that has just parked, meet
  // behind it and walk off together along the lanes of the car park to the street. Before a parked car leaves, its people come
  // the same way, go round to their doors and get in; only then does the car back out.
  carPeople(c, focus, cam, Rp, dt) {
    const Q = this.shared.carEv; if (!Q || !Q.length) return;
    for (let k = Q.length - 1; k >= 0; k--) {
      const ev = Q[k]; if (!ev.taken) this.carStart(ev, c, focus, cam, Rp);
      if (!ev.done) { if (ev.kind) this.carIn(ev, c); else this.carOut(ev, c); }
      if (ev.done) Q.splice(k, 1);
    }
  }
  // a door (0 driver, 1 beside, 2 and 3 behind them), or with corner the end of the car on that side that is nearer the lane
  carSpot(ev, i, corner) {
    const fx = Math.sin(ev.yaw), fz = Math.cos(ev.yaw), sd = i % 2 ? -1 : 1, w = ev.hw + 0.42, sA = fx * (ev.way[0] - ev.x) + fz * (ev.way[1] - ev.z) >= 0 ? 1 : -1;
    const al = corner ? sA * (ev.hl + 0.5) : (i < 2 ? 0.3 : -0.6); return [ev.x + fx * al + fz * w * sd, ev.z + fz * al - fx * w * sd];
  }
  nearNode(x, z, r, cam, clear) {
    let b = -1, bd = 1e9; const g = this.g;
    for (const n of this.walk.nodesNear(x, z, r)) { if (clear && cam && Math.hypot(g.nx[n] - cam.x, g.nz[n] - cam.z) < clear) continue; const d = (g.nx[n] - x) ** 2 + (g.nz[n] - z) ** 2; if (d < bd) { bd = d; b = n; } }
    return b;
  }
  carStart(ev, c, focus, cam, Rp) {
    ev.taken = true; ev.m = []; const P = this.people, g = this.g, W = ev.way, wx = W[W.length - 2], wz = W[W.length - 1];
    const none = () => { for (const m of ev.m) m.p.res = false; ev.n = 0; ev.tIn = c.time - 9; ev.done = true; ev.m = []; };
    if (!(c.density > 0.02) || (ev.x - focus.x) ** 2 + (ev.z - focus.z) ** 2 > (Rp * 1.05) ** 2) return none();      // people switched off, or too far to see
    const N = this.nearNode(wx, wz, 90); if (N < 0) return none();
    const s0 = Math.floor(R() * P.length);
    for (let k = 0; k < 400 && ev.m.length < ev.n; k++) {
      const p = P[(s0 + k) % P.length]; if (p.live || p.res || p.zoneOnly || p.t.mode || p.t.bike || p.t.dog) continue;
      if (p.t.kid ? (!ev.m.length || R() > 0.4) : (p.scale < 0.6)) continue;                     // somebody grown-up drives
      p.res = true; ev.m.push({ p, st: 0, t0: 0.9 + ev.m.length * (0.7 + R() * 0.7) + R() * 0.5 });
    }
    if (!ev.m.length) return none(); ev.n = ev.m.length; const L = ev.m[0].p;
    const init = (q, x, z, yaw) => { q.x = x; q.z = z; q.y = 0; q.yaw = yaw; q.mode = 1; q.amp = 0; q.wait = 0; q.lastCross = -1; q.spot = null; q.zone = null; q.buddy = null; q.phone = 0; q.walkTo = null; q.after = null; q.hold = false; q.res = false; q.keep = true; q.live = true; q.speed = q.t.speed * (0.9 + R() * 0.2); this.dress(q, c); };
    if (ev.kind === 0) {
      // getting out: the first has the way on from the street; they appear at their doors one after another (carOut)
      if (!this.newRoute(L, N)) return none(); L.s = 0; L.side = R() < 0.5 ? 1 : -1; this.setOff(L, true); ev.init = init; return;
    }
    // coming to the car: from the street if nobody is looking, otherwise from further off along the pavements
    let S = N, route = null; const lowCam = cam && cam.y < 70;
    if (lowCam && Math.hypot(g.nx[N] - cam.x, g.nz[N] - cam.z) < 55) { const F = this.nearNode(wx, wz, 190, cam, 70), r = F >= 0 && F !== N ? this.walk.route(F, N) : null; if (r && r.length) { S = F; route = r; } }
    const via = []; for (let k = W.length - 2; k >= 0; k -= 2) via.push(W[k], W[k + 1]);
    const first = { x: via[0], z: via[1], delay: 0, free: false, stay: true, next: via.slice(2) };
    init(L, g.nx[S], g.nz[S], Math.atan2(via[0] - g.nx[S], via[1] - g.nz[S]));
    if (route) { L.route = route; L.ri = 0; L.s = 0; L.side = R() < 0.5 ? 1 : -1; this.setOff(L, true); L.after = first; L.ret = false; L.home = -1; this.g.sample(route[0].e, 0, route[0].dir, this.o); L.x = this.o.x - this.o.tz * L.off; L.z = this.o.z + this.o.tx * L.off; L.yaw = Math.atan2(this.o.tx, this.o.tz); }
    else { L.route = null; L.walkTo = first; }
    L.gside = R() < 0.5 ? 1 : -1;
    for (let k = 1; k < ev.m.length; k++) { const q = ev.m[k].p; init(q, L.x, L.z, L.yaw); q.route = null; q.buddy = L; q.slot = k - 1; q.bside = L.gside; L.speed = Math.min(L.speed, q.t.speed * 1.08); }
    ev.st = 0;
  }
  carOut(ev, c) {
    const te = c.time - ev.t, L = ev.m[0].p; let all = true, last = 0;
    for (let i = 0; i < ev.m.length; i++) {
      const m = ev.m[i], p = m.p; last = Math.max(last, m.t0);
      if (m.st === 0) {
        if (te < m.t0) { all = false; continue; }
        const d = this.carSpot(ev, i, false), k = this.carSpot(ev, i, true), a = i * 2.4, gx = ev.way[0] + Math.cos(a) * (i ? 0.6 : 0), gz = ev.way[1] + Math.sin(a) * (i ? 0.6 : 0);
        ev.init(p, d[0], d[1], Math.atan2(k[0] - d[0], k[1] - d[1])); if (i) p.route = null;
        p.walkTo = { x: k[0], z: k[1], delay: 0.6 + R() * 0.6, free: false, stay: true, next: [gx, gz] }; m.st = 1;
      }
      if (m.st === 1) { if (!p.live) m.st = 3; else if (p.hold) m.st = 2; else all = false; }
    }
    if (te < 0 || te > 600) { for (const m of ev.m) { m.p.res = false; if (m.st === 1 || m.st === 2) this.free(m.p); } ev.done = true; return; }
    if (!all && te < last + 14) return;
    // all out: off they go together
    if (ev.m[0].st !== 1 && ev.m[0].st !== 2 || !L.route) { for (const m of ev.m) { m.p.res = false; if (m.st === 1 || m.st === 2) this.free(m.p); } ev.done = true; return; }
    const W = ev.way, r = L.route; this.g.sample(r[0].e, 0, r[0].dir, this.o);
    L.hold = false; L.walkTo = { x: W[0], z: W[1], delay: 0, free: false, next: [...W.slice(2), this.o.x - this.o.tz * L.off, this.o.z + this.o.tx * L.off] }; L.gside = R() < 0.5 ? 1 : -1;
    let k = 0; for (let i = 1; i < ev.m.length; i++) { const m = ev.m[i], q = m.p; q.res = false; if (m.st !== 1 && m.st !== 2) continue; q.hold = false; q.walkTo = null; q.route = null; q.buddy = L; q.slot = k++; q.bside = L.gside; L.speed = Math.min(L.speed, q.t.speed * 1.08); }
    ev.done = true;
  }
  carIn(ev, c) {
    const L = ev.m[0].p, quit = () => { for (const m of ev.m) if (m.p.live && (m.p.buddy === L || m.p === L || (m.p.walkTo && m.p.walkTo.ev === ev))) this.free(m.p); ev.n = ev.in; ev.tIn = c.time - 9; ev.done = true; };
    if (ev.gone || c.time < ev.t) return quit();                   // the car has left without them, or the clock was turned back
    if (ev.st === 0) {
      if (!L.live) return quit();
      if (!L.hold) return;
      // at the car: everybody to a door
      let n = 0;
      ev.m.forEach((m, i) => { const p = m.p; if (!p.live || (i && p.buddy !== L)) return; const d = this.carSpot(ev, i, false), k = this.carSpot(ev, i, true); p.hold = false; p.buddy = null; p.route = null; p.after = null; p.walkTo = { x: k[0], z: k[1], delay: i * 0.3, free: true, ev, next: [d[0], d[1]] }; n++; });
      ev.n = n; ev.st = 1; return;
    }
    if (ev.in >= ev.n) ev.done = true;
    else if (!ev.m.some((m) => m.p.live && m.p.walkTo && m.p.walkTo.ev === ev)) { ev.n = ev.in; ev.done = true; }
  }
  // somebody to walk with: a partner or friend, or a child with its parent
  addBuddy(p, c, slot = 0, kidOk = true) {
    const P = this.people, wantKid = kidOk && !p.t.kid && R() < ((c.hours >= 7 && c.hours < 8.2) || (c.hours >= 12 && c.hours < 17) ? 0.45 : 0.2), st = Math.floor(R() * P.length);
    for (let k = 0; k < 90; k++) {
      const q = P[(st + k) % P.length]; if (q.live || q.res || q === p || q.t.mode || q.t.bike || q.t.dog || q.t.old !== p.t.old && !wantKid && !p.t.kid) continue;
      if (p.t.kid ? q.t.kid : (wantKid ? !q.t.kid : q.t.kid)) continue;
      q.buddy = p; q.slot = slot; q.bside = slot ? p.gside : (p.gside = R() < 0.5 ? 1 : -1); q.x = p.x; q.z = p.z; q.y = p.y; q.yaw = p.yaw; q.route = null; q.spot = null; q.zone = null; q.mode = 0; q.live = true; this.dress(q, c);
      p.speed = Math.min(p.speed, q.t.speed * 1.08); return q;
    }
    return null;
  }
  // People seldom walk alone: couples, friends, families, a bunch of schoolmates. The first walks the route, the others keep
  // their places beside and behind (GROUP: sideways and back, in metres, for each place).
  addGroup(p, c) {
    const school = (c.hours >= 7 && c.hours < 8.3) || (c.hours >= 12.5 && c.hours < 15.5), eve = c.hours >= 16 && c.hours < 22, r = R();
    const pg = p.t.kid ? 0.8 : p.t.old ? 0.32 : 0.36 + (eve ? 0.1 : 0) + (school && /teen/.test(p.t.id || '') ? 0.25 : 0); if (R() > pg) return 0;
    const n = p.t.kid ? (r < 0.6 ? 1 : 2) : r < 0.56 ? 1 : r < 0.8 ? 2 : r < 0.93 ? 3 : 4; let got = 0;
    for (let k = 0; k < n; k++) if (this.addBuddy(p, c, k, k === 0 || R() < 0.3)) got++; else break;
    return got;
  }
  // a few people standing together and talking: on a square, in front of a shop, at a corner
  chat(p, x, z, c) {
    const r = R(), n = r < 0.45 ? 1 : r < 0.72 ? 2 : r < 0.9 ? 3 : 4, rad = 0.5 + 0.11 * n, a0 = R() * TAU;
    p.spot = { x: x + Math.cos(a0) * rad, z: z + Math.sin(a0) * rad, yaw: Math.atan2(-Math.cos(a0), -Math.sin(a0)), used: true, chat: true, cx: x, cz: z, rad, a0, n: n + 1 };
    p.x = p.tx = p.spot.x; p.z = p.tz = p.spot.z; p.y = 0; p.yaw = p.spot.yaw; p.mode = 1; p.amp = 1; p.life = 35 + R() * 170; p.route = null; p.buddy = null; p.zone = null; p.phone = 0; p.wait = 0; p.live = true; this.dress(p, c);
    let got = 0; for (let k = 1; k <= n; k++) { const q = this.addBuddy(p, c, k, false); if (!q) break; got++; const a = a0 + TAU * k / (n + 1); q.x = x + Math.cos(a) * rad; q.z = z + Math.sin(a) * rad; }
    if (!got) { p.spot = null; p.live = false; return false; }
    p.spot.n = got + 1; return true;
  }
  // who is out depends on the weather and the hour; the answer is stable for each person
  allowed(p, c) {
    const t = p.t, h = hash(p.i, Math.floor(c.time / 240));
    if (t.mode === 5) return c.rain < 0.2 && c.temp > 8 && c.night < 0.5 && c.snow < 0.1;
    if (t.bike) return c.snow < 0.3 && h < (c.rain > 0.3 ? 0.3 : 1) * (c.temp < 3 ? 0.25 : 1) * (c.night > 0.8 ? 0.5 : 1);
    if (t.sport) return c.snow < 0.5 && h < (c.rain > 0.3 ? 0.5 : 1) * (c.night > 0.8 ? 0.3 : 1);
    if (t.kid || t.old || t.mode === 6) return h < (c.night > 0.7 ? 0.08 : 1) * (c.rain > 0.5 ? 0.5 : 1);
    return true;
  }
  // Where a path crosses a main street away from a marked crossing: people may do it now and then (the way costs four times
  // its length), but not at the big junctions with traffic lights - there everybody goes round by the crossings. Walking in
  // the carriageway through such a junction is put off as well. Small streets among houses and on the estates stay free.
  markJaywalks(F) {
    const gD = this.shared.gDrive, plan = this.shared.plan, C = F.crossings || [], g = this.g; if (!gD) return 0;
    const big = (plan && plan.junctions ? plan.junctions : []).filter((J) => !J.ped && J.app && J.app.length >= 3), inBig = (x, z, m) => big.some((J) => Math.hypot(J.x - x, J.z - z) < J.r + m);
    const marked = (x, z) => { for (let i = 0; i < C.length; i += 4) if (Math.abs(C[i] / 10 - x) < 4 && Math.abs(C[i + 1] / 10 - z) < 4) return true; return false; };
    let n = 0;
    for (const e of g.edges) {
      const p = e.pts, mx = (p[0] + p[p.length - 2]) / 2, mz = (p[1] + p[p.length - 1]) / 2;
      if (e.type < 9) { if (e.type <= 4 && inBig(mx, mz, 4)) { e.jay = 6; n++; } continue; }
      let hit = null;
      for (const q of gD.edgesNear(mx, mz, e.L / 2 + 12)) { if (q.type > 4 || hit) continue; const r = q.pts;
        for (let i = 2; i < p.length && !hit; i += 2) for (let j = 2; j < r.length && !hit; j += 2) {
          const ax = p[i - 2], az = p[i - 1], bx = p[i] - ax, bz = p[i + 1] - az, cx = r[j - 2], cz = r[j - 1], dx = r[j] - cx, dz = r[j + 1] - cz, den = bx * dz - bz * dx; if (Math.abs(den) < 1e-9) continue;
          const t = ((cx - ax) * dz - (cz - az) * dx) / den, u = ((cx - ax) * bz - (cz - az) * bx) / den; if (t >= 0 && t <= 1 && u >= 0 && u <= 1) hit = [ax + bx * t, az + bz * t]; } }
      if (hit && !marked(hit[0], hit[1])) { e.jay = inBig(hit[0], hit[1], 12) ? 80 : 4; n++; }
    }
    return n;
  }
  dress(p, c) {
    const pick = (a) => a[Math.floor(R() * a.length)], P = this.shared.PAL, t = p.t, temp = c.temp;
    let fl = 0; if (temp < 19 || R() < 0.2) fl |= 1; if (temp < 22 || R() < (t.opt.sex === 'f' ? 0.25 : 0.6)) fl |= 2; if (temp < 9 || (t.old && temp < 14)) fl |= 4; if (temp < 3 && R() < 0.75) fl |= 8;
    if (!t.mode && R() < 0.75) fl |= 16;
    if (t.sport) fl = temp < 8 ? 3 : (temp < 15 ? 1 : 0);
    // garment pattern: plain mostly, sometimes hoops, stripes, check, chest band or contrast sleeves
    const pr = R(), pat = pr < (fl & 4 ? 0.8 : 0.5) ? 0 : 1 + Math.floor(R() * 5); if (!(t.old && pat === 1)) fl |= pat * 32;
    p.flags = fl;
    const top = t.sport ? pick(P.sport) : (temp < 12 ? pick(P.winterTop) : pick(P.summerTop));
    p.col = { top, bot: pick(P.bottom), hair: t.old ? pick(P.grey) : pick(P.hair), acc: t.bike || t.mode === 5 ? pick(P.frame) : pick(P.acc), dog: pick(P.dog), skin: R() < 0.92 ? R() * 0.3 : 0.5 + R() * 0.5, shoe: R(), tights: temp < 12 ? 1 : 0, umbDark: R() < 0.5 ? 1 : 0 };
    p.scale = t.scale * (0.96 + R() * 0.08); p.dirty = true;
  }
  newRoute(p, from) {
    const t = p.t, g = this.g, router = t.bike ? this.bike : this.walk;
    const far = t.bike ? [500, 2500] : t.sport ? [350, 900] : t.dog ? [150, 450] : t.old ? [100, 350] : [150, 750];
    for (let k = 0; k < 3; k++) {
      // of a few possible destinations take a busy one more often: people are on their way to somewhere
      let b = -1, bw = -1; for (let q = 0; q < (t.dog || t.sport ? 1 : 3); q++) { const cand = router.randomNode(g.nx[from], g.nz[from], far[0], far[1]); if (cand < 0) continue; const w = (0.4 + this.att(g.nx[cand], g.nz[cand])) * R(); if (w > bw) { bw = w; b = cand; } }
      const r = b >= 0 ? router.route(from, b) : null; if (r && r.length) { p.route = r; p.ri = 0; p.s = 0; p.home = from; p.ret = !!(t.dog || t.sport) && R() < 0.8; return true; }
    }
    return false;
  }
  spawn(p, focus, cam, c, Rp) {
    const t = p.t, g = this.g;
    if (!this.allowed(p, c)) return false;
    // some people wait at a stop or sit on a bench
    if (!c.noSpots && !t.mode && !t.kid && c.night < 0.7 && R() < 0.09 + 0.1 * (c.busy || 0)) {
      for (let k = 0; k < 9; k++) {
        const sp = this.spots[Math.floor(R() * this.spots.length)]; if (!sp || sp.used || (!sp.stop && !sp.sit) || (sp.sit && (c.rain > 0.2 || c.temp < 12 || c.snow > 0.1 || R() < 0.5))) continue;
        if ((sp.x - focus.x) ** 2 + (sp.z - focus.z) ** 2 > Rp * Rp) continue;
        sp.used = true; p.spot = sp; p.x = sp.x; p.z = sp.z; p.y = 0; p.yaw = sp.yaw; p.mode = sp.sit ? 4 : 1; p.amp = 1; p.life = 40 + R() * 200; p.route = null; p.live = true; this.dress(p, c); return true;
      }
    }
    const router = t.bike ? this.bike : this.walk, r0 = this.warm > 4 ? Rp * 0.55 : 0;
    if (!t.mode && !t.kid && !t.bike && !t.dog && c.night < 0.85 && c.rain < 0.3 && c.temp > -4 && R() < 0.14) {
      for (let k = 0; k < 5; k++) {
        const a = router.randomNode(focus.x, focus.z, this.warm > 4 ? Rp * 0.3 : 0, Rp); if (a < 0) continue; const x = g.nx[a], z = g.nz[a];
        if ((cam.y < 60 && Math.hypot(x - cam.x, z - cam.z) < 30) || (k < 3 && R() * (0.3 + this.locMax) > 0.3 + this.att(x, z))) continue;          // where people are about
        const out = g.out[a]; if (!out || !out.length) continue; const e = out[0].e; if (e.type < 9) continue;                         // on a pavement or a square, not in the road
        return this.chat(p, x + (R() - 0.5) * 2.4, z + (R() - 0.5) * 2.4, c);
      }
    }
    for (let k = 0; k < 4; k++) {
      const a = router.randomNode(focus.x, focus.z, r0, Rp); if (a < 0) continue;
      if (cam.y < 60 && Math.hypot(g.nx[a] - cam.x, g.nz[a] - cam.z) < 45) continue;
      if (k < 3 && R() * (0.5 + this.locMax) > 0.5 + this.att(g.nx[a], g.nz[a])) continue;        // busy places get more of the people
      if (!this.newRoute(p, a)) continue;
      const r = p.route; p.s = R() * Math.min(20, r[0].e.L * 0.5);
      p.side = R() < 0.5 ? 1 : -1; this.setOff(p, true); p.speed = t.speed * (0.88 + R() * 0.24); p.mode = t.mode || 0; p.wait = 0; p.lastCross = -1; p.spot = null;
      g.sample(r[0].e, p.s, r[0].dir, this.o); p.x = this.o.x - this.o.tz * p.off; p.z = this.o.z + this.o.tx * p.off; p.y = this.o.y || 0; p.yaw = Math.atan2(this.o.tx, this.o.tz);
      if (p.dog) { p.dog.x = p.x + 0.6; p.dog.z = p.z + 0.6; p.dog.yaw = p.yaw; }
      p.live = true; p.buddy = null; p.zone = null; p.phone = 0; this.dress(p, c);
      if (!t.mode && !t.bike && !t.dog) this.addGroup(p, c);
      return true;
    }
    return false;
  }
  setOff(p, first) {
    const rr = p.route[p.ri], e = rr.e, road = e.type <= 8 || e.type >= 15;
    if (p.t.bike) p.off = road ? Math.max(0.5, e.w / 2 - 0.8) : 0.4;
    else if (road) { if (!first && R() < 0.06) p.side = -p.side; p.off = p.side * (e.w / 2 + 0.9 + hash(p.i, 3) * 0.8); }
    else p.off = (hash(p.i, 5) - 0.5) * Math.min(e.w * 0.6, 2.4);
  }
  free(p) { p.walkTo = null; p.after = null; p.hold = false; p.res = false; p.keep = false; if (p.spot) p.spot.used = false; p.spot = null; if (p.zone) { const z = p.zone, k = z.m.indexOf(p); if (k >= 0) z.m.splice(k, 1); if (p.t.kid) z.kids--; else z.adults--; p.zone = null; } p.buddy = null; p.phone = 0; p.live = false; }
  update(dt, focus, cam, c) {
    this.time = c.time; this.warm += dt; const g = this.g, o = this.o, P = this.people, occ = this.shared.crossOcc, cross = this.shared.cross, grid = this.shared.pedGrid;
    for (const p of P) if (p.dox || p.doz) { p.x -= p.dox; p.z -= p.doz; }             // (the side-step of the last frame, see the end)
    const Rp = clamp(cam.y * 2.2 + 150, 170, 520);
    // the centre, shopping streets, the station or the hospital hold several times the people of a quiet edge of town
    this.attraction(c); let am = this.att(focus.x, focus.z), amax = am;
    for (let k = 0; k < 8; k++) { const v = this.att(focus.x + Math.cos(k * 0.785) * Rp * 0.55, focus.z + Math.sin(k * 0.785) * Rp * 0.55); am += v; amax = Math.max(amax, v); }
    this.locMax = Math.max(0.5, amax); const busy = clamp(0.3 + am / 9 / 4.2, 0.3, 1.8);
    const want = Math.min(this.max, Math.round(c.density * busy * Math.min(this.max, Math.PI * Rp * Rp / 1800))); let n = 0, spawned = 0, tried = 0;
    // playgrounds, school yards and kindergarten gardens within sight
    if (c.time - this.zoneT > 2 || c.time < this.zoneT) { this.zoneT = c.time; this.need = []; for (const z of this.zones) { const near = Math.hypot(z.x - focus.x, z.z - focus.z) < Rp + z.r; const [wk, wa] = near ? this.zoneWant(z, c) : [0, 0]; z.wantK = wk; z.wantA = wa; if (z.kids < wk || z.adults < wa) this.need.push(z); } }
    grid.clear(); let joined = 0;
    for (const ob of this.shared.obs || []) { const gk = Math.floor(ob.x / 12) * 4096 + Math.floor(ob.z / 12); let gl = grid.get(gk); if (!gl) grid.set(gk, gl = []); gl.push(ob); }     // a driven or wrecked car, the viewer on foot
    this.boarding(c, focus, Rp, dt); this.carPeople(c, focus, cam, Rp, dt);
    for (let i = 0; i < P.length; i++) {
      const p = P[i];
      if (p.walkTo && p.live) {                 // straight to the door of the bus or train, or from it to the pavement
        const w = p.walkTo, dx = w.x - p.x, dz = w.z - p.z, d = Math.hypot(dx, dz); n++;
        if (w.delay > 0) { w.delay -= dt; p.mode = 1; p.amp = 0; continue; }
        if (w.free && w.id && !(this.bd && this.bd.has(w.id))) { p.walkTo = null; this.free(p); n--; continue; }       // it has left: the rest are gone with it
        if (d > 0.4 && d < 140) {
          const mv = Math.min(d, (p.speed || 1.3) * 1.15 * dt); p.x += dx / d * mv; p.z += dz / d * mv; let dy = Math.atan2(dx, dz) - p.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy)); p.yaw += dy * (1 - Math.exp(-dt * 8)); p.mode = 0; p.amp = 1; p.ph += mv * 4.5 / p.scale;
          if (w.next || w.ev) { const gk = Math.floor(p.x / 12) * 4096 + Math.floor(p.z / 12); let gl = grid.get(gk); if (!gl) grid.set(gk, gl = []); gl.push(p); }       // in a car park: drivers mind them
          continue;
        }
        if (w.next && w.next.length >= 2) { w.x = w.next.shift(); w.z = w.next.shift(); continue; }        // the next point of the way
        p.walkTo = null; if (w.ev) { w.ev.in++; w.ev.tIn = c.time; }
        if (w.stay) { p.hold = true; p.mode = 1; p.amp = 0; continue; }
        if (w.free || !p.route) { this.free(p); n--; continue; }
      }
      if (p.hold && p.live) { n++; p.mode = 1; p.amp = 0; continue; }          // waits where it stands (by a car, for the others)
      if (p.zone) {
        const z = p.zone, kid = !!p.t.kid;
        if ((p.x - focus.x) ** 2 + (p.z - focus.z) ** 2 > (Rp * 1.3 + z.r) ** 2 || (kid ? z.kids > z.wantK + 1 : z.adults > z.wantA) && R() < dt / 6) { this.free(p); continue; }
        n++; this.zoneStep(p, dt); continue;
      }
      if (p.buddy) {
        const L = p.buddy, ch = L.spot && L.spot.chat ? L.spot : null; if (!L.live || (L.spot && !ch) || L.zone || (!L.route && !ch && !L.walkTo && !L.hold)) { this.free(p); continue; }
        if (ch) {                                  // stands in the circle, turned to the others
          n++; const a = ch.a0 + TAU * (p.slot || 1) / ch.n, tx = ch.cx + Math.cos(a) * ch.rad, tz = ch.cz + Math.sin(a) * ch.rad, dx = tx - p.x, dz = tz - p.z, d = Math.hypot(dx, dz);
          if (d > 0.05) { const mv = Math.min(d, 1.2 * dt); p.x += dx / d * mv; p.z += dz / d * mv; p.mode = 0; p.amp = 0.6; p.ph += mv * 4.5 / p.scale; } else { p.mode = 1; p.amp = 0; }
          let dy = Math.atan2(ch.cx - p.x, ch.cz - p.z) - p.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy)); p.yaw += dy * (1 - Math.exp(-dt * 5)); p.y = L.y;
          continue;
        }
        const G = GROUP[(p.slot || 0) % GROUP.length];
        n++; const fx = Math.sin(L.yaw), fz = Math.cos(L.yaw), tx = L.x - fz * G[0] * p.bside - fx * G[1], tz = L.z + fx * G[0] * p.bside - fz * G[1], dx = tx - p.x, dz = tz - p.z, d = Math.hypot(dx, dz); let moved = 0;
        if (d > 6) { p.x = tx; p.z = tz; } else if (d > 0.06) { moved = Math.min(d, L.speed * 1.6 * dt); p.x += dx / d * moved; p.z += dz / d * moved; }
        p.y = L.y; let dy = L.yaw - p.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy)); p.yaw += dy * (1 - Math.exp(-dt * 6));
        p.mode = moved > 1e-4 ? 0 : 1; p.amp = moved > 1e-4 ? clamp(L.speed / 1.3, 0.6, 1.15) : 0; p.ph += moved * 4.5 / p.scale;
        const gk = Math.floor(p.x / 12) * 4096 + Math.floor(p.z / 12); let gl = grid.get(gk); if (!gl) grid.set(gk, gl = []); gl.push(p);
        continue;
      }
      if (p.zoneOnly) {
        if (p.live) { this.free(p); continue; }
        if (joined < 3 && this.need && this.need.length) { const z = this.need[Math.floor(R() * this.need.length)], kid = !!p.t.kid; if ((kid ? z.kids < z.wantK : z.adults < z.wantA) && this.allowedZone(p, z) && this.joinZone(p, z, c)) { joined++; n++; } }
        continue;
      }
      if (i >= want && !(p.keep && p.live)) { if (p.live) this.free(p); continue; }
      if (!p.live) { if (p.res) continue; if (spawned < 4 && tried < 8 && c.time > (p.retry || 0)) { tried++; if (this.spawn(p, focus, cam, c, Rp)) spawned++; else p.retry = c.time + 2 + R() * 4; } if (!p.live) continue; }
      if ((p.x - focus.x) ** 2 + (p.z - focus.z) ** 2 > (Rp * 1.3) ** 2) { this.free(p); continue; }
      n++;
      if (p.spot) {
        p.life -= dt; if (p.life > 0) continue;
        // gets up and walks away
        const a = this.walk.nodesNear(p.x, p.z, 90)[0]; p.spot.used = false; p.spot = null;
        if (a === undefined || !this.newRoute(p, a)) { p.live = false; n--; continue; }
        p.mode = 0; p.ret = false; this.setOff(p, true);
      }
      const t = p.t; let moving = p.wait <= 0;
      if (!moving) { p.wait -= dt; if (p.wait <= 0) p.phone = 0; }
      else if (!t.mode && !t.kid && !t.old && R() < dt / 140) { p.wait = 7 + R() * 16; p.phone = 1; moving = false; }      // stops to take a call
      if (p.dog && moving) { p.dog.sniff -= dt; if (p.dog.sniff < 0) { p.wait = 3 + R() * 6; p.dog.sniff = 25 + R() * 60; moving = false; } }
      if (moving) {
        p.s += p.speed * dt;
        let e = p.route[p.ri].e;
        while (p.s > e.L) {
          p.s -= e.L; p.ri++;
          if (p.ri >= p.route.length) {
            if (p.after) { p.walkTo = p.after; p.after = null; p.ri = p.route.length - 1; p.s = e.L; break; }        // from the pavement into the car park
            const end = nodeOf(e, p.route[p.ri - 1].dir, true), router = t.bike ? this.bike : this.walk;
            const back = p.ret && p.home >= 0 ? router.route(end, p.home) : null;
            if (back && back.length) { p.route = back; p.ri = 0; p.ret = false; }
            else if ((!t.mode && !t.bike && this.att(g.nx[end], g.nz[end]) > 1.2 && R() < 0.55) || !this.newRoute(p, end)) { this.free(p); break; }      // has arrived and goes in
            p.s = 0;
          }
          e = p.route[p.ri].e; this.setOff(p, false);
        }
        if (!p.live) { n--; continue; }
      }
      const rr = p.route[p.ri]; g.sample(rr.e, p.s, rr.dir, o);
      const tx = o.x - o.tz * p.off, tz = o.z + o.tx * p.off, dx = tx - p.x, dz = tz - p.z, d = Math.hypot(dx, dz), lag = t.bike ? 1.2 : 0.55;
      let moved = 0;
      if (d > lag && moving) {
        moved = Math.min(d - lag, p.speed * 1.6 * dt); p.x += dx / d * moved; p.z += dz / d * moved;
        let dy = Math.atan2(dx, dz) - p.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy)); p.yaw += dy * (1 - Math.exp(-dt * (t.bike ? 4 : 7)));
      }
      p.y = o.y || 0;
      const sc = p.scale;
      if (t.mode === 3) { p.mode = 3; p.ph += moved * 1.7; }
      else if (t.mode === 5) { p.mode = 5; p.ph += dt * 2.4; }
      else if (t.mode === 2) { p.mode = moved > 1e-4 ? 2 : 1; p.ph += moved * 3.1 / sc; }
      else { p.mode = moved > 1e-4 ? (t.mode || 0) : (t.mode === 6 ? 6 : (p.phone ? 11 : 1)); p.amp = moved > 1e-4 ? clamp(p.speed / 1.3, 0.6, 1.15) : 0; p.ph += moved * 4.5 / sc; }
      {
        const k = Math.floor(p.x / 12) * 4096 + Math.floor(p.z / 12); let l = grid.get(k); if (!l) grid.set(k, l = []); l.push(p);
        // pedestrian crossings: a short look at the kerb, then cars give way
        const cl = this.cgrid.get(Math.floor(p.x / 20) + ',' + Math.floor(p.z / 20));
        if (cl) for (const id of cl) {
          const q = cross[id], rx = p.x - q.x, rz = p.z - q.z, along = Math.abs(rx * q.tx + rz * q.tz), lat = Math.abs(rz * q.tx - rx * q.tz); if (along > 3 || lat > q.w / 2 + 2.6) continue;
          if (Math.abs(Math.sin(p.yaw) * q.tx + Math.cos(p.yaw) * q.tz) > 0.6) continue;
          if (p.lastCross !== id) {
            if (q.sig && lat > q.w / 2 - 0.3 && signalState(q.sig.J, q.sig.grp, c.time) !== 0) { p.wait = 0.5; continue; }     // red man: stand at the kerb
            if (!q.sig && lat > q.w / 2 - 0.3 && this.shared.crossHot && this.shared.crossHot[id] > c.time) { p.wait = 0.4; continue; }     // a car too close to stop: let it pass
            p.lastCross = id; p.wait = q.sig ? 0.15 : 0.4 + R() * 1.4;
          }
          if (lat < q.w / 2 + 1.2 && (p.mvd > 1e-4 || p.wait > 0)) occ[id] = c.time + 1.0;          // (somebody standing about by a crossing does not hold the traffic)
        }
      }
      if (p.dog) {
        const dg = p.dog, fx = Math.sin(p.yaw), fz = Math.cos(p.yaw), sw = 0.55 + 0.3 * Math.sin(c.time * 0.4 + p.i), sdx = c.leashSide || 1;
        const gx = p.x + fx * 0.95 - fz * sw * sdx, gz = p.z + fz * 0.95 + fx * sw * sdx, ex = gx - dg.x, ez = gz - dg.z, ed = Math.hypot(ex, ez);
        if (ed > 6) { dg.x = gx; dg.z = gz; }
        else if (ed > 0.25) { const mv = Math.min(ed - 0.2, 3.4 * dt); dg.x += ex / ed * mv; dg.z += ez / ed * mv; dg.ph += mv * 9 / dg.size; let dy = Math.atan2(ex, ez) - dg.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy)); dg.yaw += dy * (1 - Math.exp(-dt * 8)); dg.amp = 1; }
        else dg.amp = 0;
      }
    }
    this.active = n;
    // Out of the way of vehicles. Whoever stands in the path of the car the viewer drives within the next second or so steps
    // (runs) aside; and nobody is ever inside a vehicle of the traffic: a person a vehicle would touch steps round it. The
    // step is an offset on top of where the walk put them, and it is given back when the vehicle has gone.
    const D = this.shared.driver, on = D && D.live && D.manual && !D.wreck && D.vx !== undefined, sp = on ? Math.hypot(D.vx, D.vz) : 0, inside = this.shared.inside, BG = this.shared.bodyGrid, BF = this.shared.bodyF, MD = this.shared.models;
    for (const p of P) {
      if (!p.live) { p.dox = p.doz = 0; continue; }
      let tx = 0, tz = 0;
      if (on && sp > 0.8 && !p.spot && Math.abs(p.x - D.x) < 40 && Math.abs(p.z - D.z) < 40) {
        const ux = D.vx / sp, uz = D.vz / sp, dx = p.x - D.x, dz = p.z - D.z, al = dx * ux + dz * uz, ac = dx * uz - dz * ux, half = D.hwD + 0.9;
        if (al > -D.hlD - 0.6 && al < D.hlD + 1.5 + sp * 1.25 && Math.abs(ac) < half) {
          let sd = Math.abs(ac) < 0.2 ? (p.i % 2 ? 1 : -1) : Math.sign(ac); const need = half + 0.5 - Math.abs(ac) * (sd === Math.sign(ac) || Math.abs(ac) < 0.2 ? 1 : -1);
          tx = uz * sd * need; tz = -ux * sd * need;
          if (inside && inside(p.x + tx, p.z + tz)) { sd = -sd; const n2 = half + 0.5 + Math.abs(ac); tx = uz * sd * n2; tz = -ux * sd * n2; if (inside(p.x + tx, p.z + tz)) { tx = 0; tz = 0; } }
        }
      }
      let inBox = false;
      if (!tx && !tz && BG && MD && !p.spot) {
        const gx = Math.floor(p.x / 6), gz = Math.floor(p.z / 6); let seen = null;
        for (let i = gx - 1; i <= gx + 1 && !tx && !tz; i++) for (let j = gz - 1; j <= gz + 1 && !tx && !tz; j++) { const l = BG.get(i * 8192 + j); if (!l || l.f !== BF) continue;
          for (let q = 0; q < l.length; q += 3) { const b = l[q]; if (b === seen || b === D || Math.abs(b.x - p.x) + Math.abs(b.z - p.z) > 12 || Math.abs((b.y || 0) - (p.y || 0)) > 2.2) continue; seen = b;
            const M = MD[b.mi], hl = (M.glen || b.len) / 2 + 0.3, hw = (M.wid || 1.8) / 2 + 0.3, hx = Math.sin(b.yaw), hz = Math.cos(b.yaw), dx = p.x - b.x, dz = p.z - b.z, lf = dx * hx + dz * hz, ls = dx * hz - dz * hx; if (Math.abs(lf) >= hl || Math.abs(ls) >= hw) continue;
            const ns = hw + 0.15 - Math.abs(ls), nf = hl + 0.15 - Math.abs(lf), sd = ls >= 0 ? 1 : -1, sf = lf >= 0 ? 1 : -1;
            if (b.v > 0.8 || ns <= nf) { tx = hz * sd * ns; tz = -hx * sd * ns; } else { tx = hx * sf * nf; tz = hz * sf * nf; }
            inBox = true; break; } }
      }
      const ox = p.dox || 0, oz = p.doz || 0, ex = tx - ox, ez = tz - oz, el = Math.hypot(ex, ez);
      if (el > 1e-3) { const out = tx !== 0 || tz !== 0, st = Math.min(el, (out ? (inBox ? 14 : 5.5) : 1.2) * dt); p.dox = ox + ex / el * st; p.doz = oz + ez / el * st; if (out && el > 0.15) { p.mode = 2; p.amp = 1; p.ph += st * 3.1 / (p.scale || 1); p.yaw = Math.atan2(ex, ez); } }
      else { p.dox = tx; p.doz = tz; }
      if (p.dox || p.doz) { p.x += p.dox; p.z += p.doz; }
      p.mvd = p.lx === undefined ? 0 : Math.hypot(p.x - p.lx, p.z - p.lz); p.lx = p.x; p.lz = p.z;          // how far it really moved this frame (drivers tell walkers from people standing about)
    }
  }
}
