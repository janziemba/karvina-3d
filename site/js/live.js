// Live public transport: buses and passenger trains at their real positions.
// The positions come from the public ODIS vehicle map (the region's transport coordinator KODIS, mpvnet.cz/odis/map).
// A browser page may not read that site directly, so the small local server of this folder (serve.py) relays it at
// live/odis. The feed is not an official open-data service: it can change or stop at any time.
import { Router, project } from './sim.js';

const LAT0 = 49.85415, LON0 = 18.54140, RE = 6378137;
const KX = RE * Math.cos(LAT0 * Math.PI / 180) * Math.PI / 180, KZ = RE * Math.PI / 180;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
// "$z2~min.~37~s" = 2 min 37 s late, "$p0~min.~19~s" = 19 s early
function delayOf(ds) { const m = /\$([zp])(-?\d+)~min\.~(\d+)~s/.exec(ds || ''); if (!m) return null; const s = Math.abs(+m[2]) * 60 + +m[3]; return m[1] === 'p' ? -s : s; }

export class LiveTransit {
  constructor({ drive, rail, bounds, url = 'live/odis' }) {
    this.url = url; this.g = { bus: drive, train: rail }; this.bounds = bounds || [-7000, -5000, 5200, 9000];
    this.router = { bus: new Router(drive, (e) => e.L), train: new Router(rail, (e) => e.L) };
    this.v = new Map(); this.list = []; this.ok = false; this.err = null; this.stamp = ''; this.interval = 12; this.timer = null; this.enabled = false; this.o = {};
  }
  now() { return performance.now() / 1000; }
  // is the relay there, and does the feed answer?
  async probe() { try { const r = await fetch(this.url, { cache: 'no-store' }); if (!r.ok) { this.err = 'relay answered ' + r.status; return false; } this.ingest(await r.json()); this.ok = true; return true; } catch (e) { this.err = String(e.message || e); return false; } }
  start() {
    if (this.enabled) return; this.enabled = true;
    const tick = async () => { if (!this.enabled) return; if (!document.hidden) await this.poll(); this.timer = setTimeout(tick, this.interval * 1000); };
    this.timer = setTimeout(tick, this.interval * 1000);
  }
  stop() { this.enabled = false; clearTimeout(this.timer); this.timer = null; }
  async poll() {
    try { const r = await fetch(this.url, { cache: 'no-store' }); if (!r.ok) throw new Error('relay answered ' + r.status); this.ingest(await r.json()); this.ok = true; this.err = null; }
    catch (e) { this.ok = false; this.err = String(e.message || e); }
  }
  ingest(d) {
    const now = this.now(), B = this.bounds; this.interval = clamp((d.refresh || 10) * 1.2, 10, 30); let stamp = '';
    for (const t of d.transmitters || []) {
      if (!Number.isFinite(t.x) || !Number.isFinite(t.y)) continue;
      const train = t.cat === 1 || t.t === 'T', f = String(t.cn ?? '').split('|');
      const x = (t.y - LON0) * KX, z = -(t.x - LAT0) * KZ;
      if (x < B[0] - 300 || x > B[2] + 300 || z < B[1] - 300 || z > B[3] + 300) continue;
      const id = train ? 'T' + (f[2] || t.n || '') : 'B' + (f[11] || (f[0] + '-' + f[2]));
      const a = /a_(\d+)/.exec(t.ico || ''), ang = a ? +a[1] * Math.PI / 180 : null;       // compass bearing: 0 north, 90 east
      let v = this.v.get(id);
      if (!v) { v = { id, kind: train ? 'train' : 'bus', live: true, x, y: 0, z, yaw: 0, speed: 0, dist: 0, path: null, e: null, s: 0, fixAt: 0, shown: false, trail: null }; this.v.set(id, v); }
      v.seen = now; v.line = f[1] || ''; v.name = train ? (t.n || f[0] || '') : (f[1] || ''); v.dest = f[9] || ''; v.next = train ? '' : (f[5] || ''); v.last = f[3] || '';
      v.delay = train && Number.isFinite(t.dm) ? t.dm * 60 : delayOf(t.ds); v.carrier = t.cr || ''; v.plate = train ? '' : (f[11] || ''); v.tm = t.tm || ''; if (v.tm > stamp) stamp = v.tm;
      v.standing = /stoj/.test(t.ico || '');
      this.fix(v, x, z, ang, now);
    }
    if (stamp) this.stamp = stamp;
    for (const [id, v] of this.v) if (now - v.seen > (v.kind === 'train' ? 200 : 75)) this.v.delete(id);
    this.list = [...this.v.values()];
  }
  // nearest piece of road or track, preferring one that runs the way the vehicle is heading
  snap(kind, x, z, ang) {
    const g = this.g[kind], R = kind === 'train' ? 140 : 45; let best = null;
    for (const e of g.edgesNear(x, z, R)) {
      if (kind === 'bus' && e.type > 8 && e.type < 15) continue;
      const pr = project(e, x, z); if (pr.d > R) continue;
      let dir = 1, pen = 0;
      if (ang !== null) { const al = Math.sin(ang) * pr.tx - Math.cos(ang) * pr.tz; dir = al >= 0 ? 1 : -1; pen = (1 - Math.abs(al)) * 14; if (dir < 0 && e.oneway) { dir = 1; pen += 18; } }
      const score = pr.d + pen; if (!best || score < best.score) best = { e, s: pr.s, dir, score, d: pr.d };
    }
    return best;
  }
  point(kind, e, sPlus, out) { this.g[kind].sample(e, sPlus, 1, this.o); out.push(this.o.x, this.o.y || 0, this.o.z); }
  // the way along the network from one snapped place to another, as a line of points
  pathBetween(kind, e1, s1, e2, s2) {
    const g = this.g[kind], pts = [], walk = (e, a, b) => { const n = Math.max(1, Math.ceil(Math.abs(b - a) / 7)); for (let i = 0; i <= n; i++) this.point(kind, e, a + (b - a) * i / n, pts); };
    if (e1 === e2 && (!e1.oneway || s2 >= s1 - 3)) { walk(e1, s1, s2); return pts; }
    let best = null;
    for (const [n1, c1, t1] of [[e1.b, e1.L - s1, e1.L], [e1.a, s1, 0]]) {
      if (t1 === 0 && e1.oneway) continue;
      for (const [n2, c2, t2] of [[e2.a, s2, 0], [e2.b, e2.L - s2, e2.L]]) {
        if (t2 === e2.L && e2.oneway) continue;
        const r = n1 === n2 ? [] : this.router[kind].route(n1, n2); if (!r) continue;
        let L = c1 + c2; for (const q of r) L += q.e.L;
        if (!best || L < best.L) best = { L, r, t1, t2 };
      }
    }
    if (!best) return null;
    walk(e1, s1, best.t1); for (const q of best.r) walk(q.e, q.dir > 0 ? 0 : q.e.L, q.dir > 0 ? q.e.L : 0); walk(e2, best.t2, s2);
    return pts;
  }
  setPath(v, pts, now, dur) {
    const n = pts.length / 3, cum = new Float32Array(n); let L = 0;
    for (let k = 1; k < n; k++) { L += Math.hypot(pts[3 * k] - pts[3 * k - 3], pts[3 * k + 2] - pts[3 * k - 1]); cum[k] = L; }
    v.path = { pts, cum, L, k: 0 }; v.t0 = now; v.dur = dur;
  }
  fix(v, x, z, ang, now) {
    const kind = v.kind, sn = this.snap(kind, x, z, ang), g = this.g[kind];
    let tx = x, ty = 0, tz = z;
    if (sn) { g.sample(sn.e, sn.s, 1, this.o); tx = this.o.x; ty = this.o.y || 0; tz = this.o.z; }
    // buses report every few seconds, trains about once a minute: take the time the last hop really took
    const since = kind === 'train' ? (v.fixAt ? now - v.fixAt : 0) : (v.prevAt ? now - v.prevAt : 0); v.prevAt = now;
    if (!v.shown) {
      // first sighting: put it where it is, facing the way it reports
      v.x = tx; v.y = ty; v.z = tz; v.shown = true; v.fixAt = now; v.e = sn ? sn.e : null; v.s = sn ? sn.s : 0;
      if (sn) { g.sample(sn.e, sn.s, 1, this.o); v.yaw = Math.atan2(this.o.tx * sn.dir, this.o.tz * sn.dir); } else if (ang !== null) v.yaw = Math.atan2(Math.sin(ang), -Math.cos(ang));
      if (kind === 'train') v.trail = this.backTrail(v, sn);
      return;
    }
    const d = Math.hypot(tx - v.x, tz - v.z);
    if (d < (kind === 'train' ? 12 : 5)) { if (kind === 'train' && now - v.fixAt > 150) v.fixAt = now - 60; return; }   // standing, or the same report again
    // travel to the new position along the streets or the track, in about the time the real vehicle took
    let pts = null;
    if (sn && v.e) { pts = this.pathBetween(kind, v.e, v.s, sn.e, sn.s); if (pts) { let L = 0; for (let k = 3; k < pts.length; k += 3) L += Math.hypot(pts[k] - pts[k - 3], pts[k + 2] - pts[k - 1]); if (L > d * 2.3 + 140) pts = null; else { pts[0] = v.x; pts[1] = v.y; pts[2] = v.z; } } }
    if (!pts) pts = [v.x, v.y, v.z, tx, ty, tz];
    this.setPath(v, pts, now, clamp(since || this.interval, kind === 'train' ? 20 : 8, kind === 'train' ? 75 : 30) * 1.08);
    v.fixAt = now; v.e = sn ? sn.e : null; v.s = sn ? sn.s : 0;
  }
  // where the rest of a train stands behind its front: follow the track backwards
  backTrail(v, sn) {
    const out = [v.x, v.y, v.z]; if (!sn) return out;
    const g = this.g.train; let e = sn.e, s = sn.s, dir = -sn.dir, left = 110, guard = 0;
    while (left > 0 && guard++ < 40) {
      const end = dir > 0 ? e.L : 0, step = Math.min(left, Math.abs(end - s)), n = Math.max(1, Math.ceil(step / 5));
      for (let i = 1; i <= n; i++) { g.sample(e, s + dir * step * i / n, 1, this.o); out.push(this.o.x, this.o.y || 0, this.o.z); }
      left -= step; if (left <= 0) break;
      const node = dir > 0 ? e.b : e.a, px = out[out.length - 3] - out[out.length - 6], pz = out[out.length - 1] - out[out.length - 4]; let best = null, bc = 0.5;
      for (const q of g.out[node]) { if (q.e === e) continue; g.sample(q.e, q.dir > 0 ? 1 : q.e.L - 1, 1, this.o); const c = (this.o.tx * px + this.o.tz * pz) * q.dir / (Math.hypot(px, pz) || 1); if (c > bc) { bc = c; best = q; } }
      if (!best) break; e = best.e; dir = best.dir; s = dir > 0 ? 0 : e.L;
    }
    return out;
  }
  // move every vehicle along its path; called each frame
  update(dt) {
    const now = this.now(), real = clamp(now - (this.last || now), 0.001, 1); this.last = now;
    for (const v of this.list) {
      const p = v.path; if (!p) { v.speed = 0; continue; }
      const u = clamp((now - v.t0) / v.dur, 0, 1), su = u * u * (3 - 2 * u), d = su * p.L;      // eases in and out of stops
      while (p.k < p.cum.length - 2 && p.cum[p.k + 1] < d) p.k++;
      const k = p.k, seg = p.cum[k + 1] - p.cum[k] || 1, f = clamp((d - p.cum[k]) / seg, 0, 1), P = p.pts;
      const nx = P[3 * k] + (P[3 * k + 3] - P[3 * k]) * f, ny = P[3 * k + 1] + (P[3 * k + 4] - P[3 * k + 1]) * f, nz = P[3 * k + 2] + (P[3 * k + 5] - P[3 * k + 2]) * f;
      const mv = Math.hypot(nx - v.x, nz - v.z); v.dist = (v.dist + mv) % 4096; v.speed = mv / real;
      const hx = P[3 * k + 3] - P[3 * k], hz = P[3 * k + 5] - P[3 * k + 2];
      if (Math.hypot(hx, hz) > 0.05) { let dy = Math.atan2(hx, hz) - v.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy)); v.yaw += dy * (1 - Math.exp(-dt * 5)); }
      v.x = nx; v.y = ny; v.z = nz;
      if (v.trail && mv > 0) { const T = v.trail; if (Math.hypot(T[0] - nx, T[2] - nz) > 3) { T.unshift(nx, ny, nz); if (T.length > 3 * 60) T.length = 3 * 60; } }
      if (u >= 1) v.path = null;
    }
  }
  // a point on a train's trail, a given distance behind its front
  trailAt(v, back, out) {
    const T = v.trail; if (!T || T.length < 6) { out.x = v.x - Math.sin(v.yaw) * back; out.y = v.y; out.z = v.z - Math.cos(v.yaw) * back; out.yaw = v.yaw; return out; }
    let px = v.x, py = v.y, pz = v.z, acc = 0;
    for (let k = 0; k < T.length; k += 3) {
      const l = Math.hypot(T[k] - px, T[k + 2] - pz);
      if (acc + l >= back && l > 0) { const f = (back - acc) / l; out.x = px + (T[k] - px) * f; out.y = py + (T[k + 1] - py) * f; out.z = pz + (T[k + 2] - pz) * f; out.yaw = Math.atan2(px - T[k], pz - T[k + 2]); return out; }
      acc += l; px = T[k]; py = T[k + 1]; pz = T[k + 2];
    }
    const n = T.length, dx = T[n - 6] - T[n - 3], dz = T[n - 4] - T[n - 1], l = Math.hypot(dx, dz) || 1, ex = back - acc;
    out.x = px - dx / l * ex; out.y = py; out.z = pz - dz / l * ex; out.yaw = Math.atan2(dx, dz); return out;
  }
  static text(v) {
    const d = v.delay, late = d === null || d === undefined ? '' : d >= 90 ? ` +${Math.round(d / 60)} min` : d <= -60 ? ` −${Math.round(-d / 60)} min` : ' včas';
    return { head: v.kind === 'train' ? v.name : v.line, dest: v.dest.replace(/,/g, ', '), late, lateBad: d >= 180 };
  }
}
