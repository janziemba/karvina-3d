// Public transport by the real timetable.
// data/transit.json (made by transit_build.py from the national timetable, CIS JŘ) holds every bus and train trip through the
// model: its stops with their times and the way between them on the street / rail graph of the model.
// Buses are vehicles of the traffic simulation that keep to that timetable - they leave each stop at the printed minute and
// still obey lights, priority and queues on the way. Trains run on the tracks exactly by the clock.
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const pad = (n) => String(n).padStart(2, '0');
export const hhmm = (s) => { s = ((Math.round(s) % 86400) + 86400) % 86400; return `${Math.floor(s / 3600)}:${pad(Math.floor(s % 3600 / 60))}`; };

// share of the way done at share u of the time, when the share r0 of the time goes on pulling away from rest
// and r1 on braking to rest (0 = passing at speed); profV is its slope
export function prof(u, r0, r1) {
  u = clamp(u, 0, 1); const area = 1 - r0 / 2 - r1 / 2;
  if (u < r0) return u * u / (2 * r0) / area;
  if (u > 1 - r1) { const w = 1 - u; return (area - w * w / (2 * r1)) / area; }
  return (r0 / 2 + (u - r0)) / area;
}
export function profV(u, r0, r1) { const area = 1 - r0 / 2 - r1 / 2; return (u < r0 ? u / r0 : u > 1 - r1 ? (1 - u) / r1 : 1) / area; }

const SIDE = 4.75;           // spacing of two tracks side by side, m
const DAY = 86400, ymdOf = (d) => d.getUTCFullYear() * 10000 + (d.getUTCMonth() + 1) * 100 + d.getUTCDate(), dateOf = (v) => Date.UTC(Math.floor(v / 10000), Math.floor(v / 100) % 100 - 1, v % 100);
const shortStop = (n) => n.replace(/^Karviná, /, '').replace(/ hlavní nádraží/, ' hl.n.');
const lineName = (t) => t.r.length > 9 ? (/Praha|Čadca|Košice|Žilina/.test(t.r) ? 'Ex' : t.r.slice(0, 9)) : t.r;
function consist(t, agency) {
  if (/Leo/i.test(agency)) return { n: 5, loco: 0, col: '#2a2a2e' };                         // black Leo Express unit
  if (/^(Ex|EC|IC|SC|EN|R\d)/.test(t.r) || / - /.test(t.r)) return { n: 6, loco: 1, col: '#2f8fd6' };   // express of České dráhy: engine and coaches
  return { n: /S3|S4|S8/.test(t.r) ? 2 : 3, loco: 0, col: '#2f8fd6' };                       // local electric unit of České dráhy
}

// Czech public holidays (for days the timetable data does not cover)
function easter(y) { const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451), n = h + l - 7 * m + 114; return Date.UTC(y, Math.floor(n / 31) - 1, (n % 31) + 1); }
function holiday(d) { const y = d.getUTCFullYear(), k = (d.getUTCMonth() + 1) * 100 + d.getUTCDate(); if ([101, 501, 508, 705, 706, 928, 1028, 1117, 1224, 1225, 1226].includes(k)) return true; const e = easter(y), t = Date.UTC(y, d.getUTCMonth(), d.getUTCDate()); return t === e - 2 * DAY * 1000 || t === e + DAY * 1000; }

export class Timetable {
  constructor(data, drive, rail) {
    this.d = data; this.g = drive; this.rail = rail; this.sim = null; this.on = true;
    this.clock = -1; this.abs = 0; this.day = null; this.key = ''; this.anchorAt = -1e9; this.jumped = false;
    this.inst = []; this.active = []; this.list = []; this.trains = []; this.nBus = 0;
    this.plans = new Map(); this.rplans = new Map(); this.redges = new Map(); this.epts = new Map();
    this.o = { x: 0, y: 0, z: 0, tx: 0, tz: 0 }; this.q = { v: 0, d: 1e9 }; this.sc = { D: 0, k: 0, v: 0, va: 8, st: false }; this.tmp = { x: 0, y: 0, z: 0 };
  }

  // ---------------------------------------------------------------- which trips run on a day
  runs(si, ymd, wd) { const s = this.d.services[si]; if (!s) return false; if (s.p.includes(ymd)) return true; return ymd >= s.a && ymd <= s.b && s.d[wd] === 1 && !s.x.includes(ymd); }
  // The data is complete for the days data.valid (it holds the timetables in force when it was made). Any other day is served
  // like the same weekday of a normal week (data.ref), a public holiday like a Sunday.
  effective(ms) {
    const d = new Date(ms), v = ymdOf(d), [a, b] = this.d.valid || this.d.feed;
    if (v >= a && v <= b) return { ymd: v, wd: (d.getUTCDay() + 6) % 7 };
    const wd = holiday(d) ? 6 : (d.getUTCDay() + 6) % 7, r = new Date(dateOf(this.d.ref || a) + wd * DAY * 1000);
    return { ymd: ymdOf(r), wd };
  }
  setDay(y, mo, d) {
    const old = new Map(); for (const a of this.inst) { a.dead = true; old.set(a.key, a); }
    const inst = [], T = this.d.trips;
    for (const off of [-1, 0]) {
      const ms = Date.UTC(y, mo, d + off), { ymd, wd } = this.effective(ms), tag = '@' + ymdOf(new Date(ms)), sec = off * DAY;
      for (let i = 0; i < T.length; i++) {
        const t = T[i]; if (!this.runs(t.s, ymd, wd)) continue;
        const st = t.st, t0 = st[0][2] + sec, t1 = st[st.length - 1][1] + sec; if (t1 < -900 || t0 > DAY + 900) continue;
        inst.push({ key: i + tag, i, trip: t, k: t.k, off: sec, t0, t1, w0: 0, w1: 0, next: null, prev: null, car: null, dead: false });
      }
    }
    inst.sort((a, b) => a.t0 - b.t0);
    // one bus serves several trips in a row: after a trip it waits at the terminus for the next one that starts there
    const L = this.d.legs, buses = inst.filter(a => a.k === 3), byEnd = [...buses].sort((a, b) => a.t1 - b.t1);
    for (const a of byEnd) {
      const st = a.trip.st; if (st[st.length - 1][0] < 0) continue;
      const le = L[a.trip.l[a.trip.l.length - 1]].p, pe = le[le.length - 1];
      for (const b of buses) {
        if (b.t0 < a.t1 - 20) continue; if (b.t0 > a.t1 + 1500) break;
        if (b.prev || b === a || b.trip.st[0][0] < 0) continue;
        const ps = L[b.trip.l[0]].p[0]; if (ps[0] !== pe[0] || Math.abs(ps[2] - pe[3]) > 25) continue;
        a.next = b; b.prev = a; break;
      }
    }
    for (const a of inst) {
      const st = a.trip.st, atStop0 = st[0][0] >= 0, atStop1 = st[st.length - 1][0] >= 0;
      a.w0 = a.prev ? Math.min(a.prev.t1, a.t0) : a.t0 - (atStop0 ? (a.k === 2 ? 150 : 50) : 0);
      a.w1 = a.next ? Math.max(a.t1, a.next.t0) : a.t1 + (atStop1 ? (a.k === 2 ? 120 : 25) : 0);
      // buses: out of the depot before the first trip of their day, back to it after the last
      a.pre = a.k === 3 && !a.prev && atStop0 && !!this.depot; a.post = a.k === 3 && !a.next && atStop1 && !!this.depot;
      if (a.pre || a.post) { const P = this.planOf(a); if (a.pre && P.pts[0].depot) a.w0 = P.pts[0].dep + a.off; if (a.post && P.pts[P.pts.length - 1].depot) a.w1 = P.pts[P.pts.length - 1].arr + a.off + 2; }
      const o = old.get(a.key); if (o && o.car) { a.car = o.car; o.car.tti = a; }
    }
    this.inst = inst;
  }

  // ---------------------------------------------------------------- the clock of the timetable
  // The buses and trains follow the clock of the model while that runs at its natural pace. While it is paused or runs fast
  // they keep their own natural pace (like the cars do) and are put right again now and then.
  tick(dt, localMs, rate, now) {
    const shown = localMs / 1000; this.jumped = false;
    if (rate === 1) { if (Math.abs(shown - this.abs - dt) > 4) this.jumped = true; this.abs = shown; }
    else { this.abs += dt; if (Math.abs(shown - this.abs) > 900 && now - this.anchorAt > 20) { this.abs = shown; this.anchorAt = now; this.jumped = true; } }
    const d = new Date(Math.floor(this.abs / DAY) * DAY * 1000), key = ymdOf(d);
    this.clock = this.abs - Math.floor(this.abs / DAY) * DAY;
    if (key !== this.key) { if (this.depot === undefined) this.initDepot(); this.key = key; this.setDay(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()); }
    this.active.length = 0; const tc = this.clock; for (const a of this.inst) if (tc >= a.w0 && tc <= a.w1) this.active.push(a);
  }

  // ---------------------------------------------------------------- buses
  // the way of a trip as a route of the traffic simulation, and where on it the stops are
  planOf(a) { return this.plan(a.i, a.pre, a.post); }
  // pre / post: with the run from the depot before the first stop / back to the depot after the last one
  plan(i, pre = false, post = false) {
    const key = i * 4 + (pre ? 2 : 0) + (post ? 1 : 0); let P = this.plans.get(key); if (P) return P;
    const t = this.d.trips[i], g = this.g, L = this.d.legs, route = [], cum = [], pts = []; let D = 0;
    const point = (j) => { const s = t.st[j], last = route[route.length - 1]; pts.push({ ri: Math.max(0, route.length - 1), s: last ? last.t1 : 0, D, arr: s[1], dep: s[2], portal: s[0] < 0, stop: s[0] }); };
    t.l.forEach((li, j) => {
      L[li].p.forEach((p, n) => {
        const e = g.edges[p[0]], dir = p[1], a = dir > 0 ? p[2] : e.L - p[2], b = dir > 0 ? p[3] : e.L - p[3], last = route[route.length - 1];
        if (last && last.e === e && last.dir === dir && Math.abs(last.t1 - a) < 1.5) last.t1 = b;
        else { route.push({ e, dir, t0: a, t1: b, turn: !!(last && last.e === e && last.dir !== dir) }); cum.push(D - a); }
        if (j === 0 && n === 0) { pts.push({ ri: 0, s: a, D: 0, arr: t.st[0][1], dep: t.st[0][2], portal: t.st[0][0] < 0, stop: t.st[0][0] }); }
        D += b - a;
      });
      point(j + 1);
    });
    // a stop right at a junction is moved a little back from it, and to the stop sign of the street if there is one near
    for (let k = 1; k < pts.length - 1; k++) {
      const p = pts[k], r = route[p.ri], nx = route[p.ri + 1]; if (p.portal || (nx && nx.turn) || p.s < r.t1 - 0.5 && p.s > r.e.L - 1) continue;
      let s = p.s, best = 70; for (const x of r.e.stops || []) { if (x.dir !== r.dir) continue; const xs = (r.dir > 0 ? x.s : r.e.L - x.s) + 4, d = Math.abs(xs - p.s); if (d < best && xs > r.t0 + 2) { best = d; s = xs; } }
      s = Math.min(s, r.e.L - 13); if (s < r.t0 + 2 || s < pts[k - 1].D - cum[p.ri] + 12) continue;
      if (p.s >= r.t1 - 0.5 && s > r.t1 && nx) continue;          // (would lie beyond the end of this street)
      p.D += s - p.s; p.s = s;
    }
    if ((pre || post) && this.depot) D = this.deadhead(route, cum, pts, D, pre, post);
    P = { i, route, cum, pts, L: D }; this.plans.set(key, P); return P;
  }
  // ---------------------------------------------------------------- the depot
  // The bus company's yard (found by the stop named after it): its buses stand there, drive out before their first trip of the
  // day and come back after the last one.
  initDepot() {
    this.depot = null; const S = this.d.stops, si = S.findIndex(s => /, ČSAD$/.test(s[0])); if (si < 0 || !this.sim) return;
    const g = this.g, x0 = S[si][1], z0 = S[si][2], mid = (e) => { const k = (e.pts.length >> 2) * 2; return [e.pts[k], e.pts[k + 1]]; };
    // the yard: the largest connected group of service roads next to the stop
    const yardE = g.edges.filter(e => e.type >= 7 && Math.hypot(mid(e)[0] - x0, mid(e)[1] - z0) < 330), par = new Map(); const find = (n) => { while (par.get(n) !== n) { par.set(n, par.get(par.get(n))); n = par.get(n); } return n; };
    for (const e of yardE) { for (const n of [e.a, e.b]) if (!par.has(n)) par.set(n, n); par.set(find(e.a), find(e.b)); }
    const size = new Map(); for (const e of yardE) size.set(find(e.a), (size.get(find(e.a)) || 0) + e.L);
    let root = -1, best = 0; for (const [r, L] of size) if (L > best) { best = L; root = r; } if (best < 400) return;
    const E = yardE.filter(e => find(e.a) === root), nodes = [...new Set(E.flatMap(e => [e.a, e.b]))];
    const cx = nodes.reduce((s, n) => s + g.nx[n], 0) / nodes.length, cz = nodes.reduce((s, n) => s + g.nz[n], 0) / nodes.length;
    const node = nodes.reduce((b, n) => Math.hypot(g.nx[n] - cx, g.nz[n] - cz) < Math.hypot(g.nx[b] - cx, g.nz[b] - cz) ? n : b, nodes[0]);
    // standing places: side by side across the rows of the yard, on the side towards its middle
    const slots = [], o = this.o, far = (x, z, skip) => E.every(e => { if (e === skip) return true; for (let k = 0; k < e.pts.length; k += 2) if ((e.pts[k] - x) ** 2 + (e.pts[k + 1] - z) ** 2 < 49) return false; return true; });
    for (const e of [...E].sort((a, b) => b.L - a.L)) {
      if (e.L < 55 || slots.length > 70) continue;
      for (let s = 10; s < e.L - 10; s += 3.5) {
        g.sample(e, s, 1, o); const side = (-o.tz) * (cx - o.x) + o.tx * (cz - o.z) > 0 ? 1 : -1, x = o.x - o.tz * side * 9.5, z = o.z + o.tx * side * 9.5;
        if (!far(x, z, e) || !far(o.x - o.tz * side * 14.5, o.z + o.tx * side * 14.5, e) || slots.some(q => (q.x - x) ** 2 + (q.z - z) ** 2 < 9.6) || (this.inside && this.inside(x, z))) continue;
        slots.push({ x, z, yaw: Math.atan2(-o.tz * side, o.tx * side) + (slots.length % 7 === 3 ? Math.PI : 0) });
      }
    }
    this.depot = { node, x: cx, z: cz, slots, edges: E.length };
  }
  // add the run from the depot to the first stop and / or from the last stop back
  deadhead(route, cum, pts, D, pre, post) {
    const R = this.sim.router, dn = this.depot.node, way = (a, b, avoid) => { const c0 = R.cost; R.cost = (e) => e === avoid ? 1e6 : c0(e); const w = R.route(a, b); R.cost = c0; return w; };
    const len = (w) => w.reduce((s, q) => s + q.e.L, 0);
    if (pre && !pts[0].portal) {
      const f = route[0], w = way(dn, f.dir > 0 ? f.e.a : f.e.b, f.e);
      if (w && w.length && len(w) < 9000) {
        const Lw = len(w) + f.t0, n = w.length; f.t0 = 0;
        route.unshift(...w.map(q => ({ e: q.e, dir: q.dir, t0: 0, t1: q.e.L, turn: false }))); for (const p of pts) { p.ri += n; p.D += Lw; }
        const T = pts[0].dep - 75 - Lw / 8; pts.unshift({ ri: 0, s: 0, D: 0, arr: T, dep: T, portal: true, stop: -1, depot: true }); D += Lw;
      }
    }
    const lp = pts[pts.length - 1];
    if (post && !lp.portal) {
      const l = route[route.length - 1], w = way(l.dir > 0 ? l.e.b : l.e.a, dn, l.e);
      if (w && w.length && len(w) < 9000) {
        const Lw = len(w) + (l.e.L - l.t1); l.t1 = l.e.L;
        pts[pts.length - 1] = { ...lp, dep: lp.arr + 35 }; route.push(...w.map(q => ({ e: q.e, dir: q.dir, t0: 0, t1: q.e.L, turn: false })));
        const T = lp.arr + 35 + Lw / 8 + 10; pts.push({ ri: route.length - 1, s: route[route.length - 1].e.L, D: D + Lw, arr: T, dep: T, portal: true, stop: -1, depot: true }); D += Lw;
      }
    }
    cum.length = 0; let acc = 0; for (const r of route) { cum.push(acc - r.t0); acc += r.t1 - r.t0; }
    return D;
  }
  // where the timetable has the bus at the time tc: way done, the stop it is heading for (or standing at), speed
  sched(P, tc, out) {
    const pts = P.pts, n = pts.length;
    out.va = 8; out.st = true; if (tc <= pts[0].dep) { out.st = !pts[0].portal; out.D = 0; out.k = pts[0].portal ? 1 : 0; out.v = pts[0].portal ? (pts[1].D / Math.max(1, pts[1].arr - pts[0].dep)) : 0; return out; }
    for (let j = 0; j < n - 1; j++) {
      const a = pts[j], b = pts[j + 1], tA = b.portal ? b.arr : Math.max(a.dep + 5, Math.min(b.arr, b.dep - 8));
      out.va = (b.D - a.D) / Math.max(1, tA - a.dep);
      if (tc < tA) { out.st = false; const T = tA - a.dep, u = (tc - a.dep) / T, r0 = a.portal ? 0 : Math.min(8 / T, 0.4), r1 = b.portal ? 0 : Math.min(9 / T, 0.4); out.D = a.D + (b.D - a.D) * prof(u, r0, r1); out.v = (b.D - a.D) / T * profV(u, r0, r1); out.k = j + 1; return out; }
      if (tc < b.dep || j === n - 2) { out.st = !b.portal; out.D = b.D; out.v = 0; out.k = j + 1; return out; }
    }
    return out;
  }
  // pose of a bus at arc D of its plan (front on the lane, body straight behind it)
  pose(c, P, D, side) {
    const g = this.g, o = this.o, sim = this.sim; let ri = 0;
    while (ri < P.route.length - 1 && D > P.cum[ri] + P.route[ri].t1 + 1e-3) ri++;
    const r = P.route[ri], e = r.e;
    c.route = P.route; c.ri = ri; c.s = clamp(D - P.cum[ri], 0, e.L); c.e = e; c.dir = r.dir; c.lane = e.oneway && e.lanes > 1 ? e.lanes - 1 : 0; c.off = sim.laneOff(c, e) + (side ? 2.9 : 0);
    this.place(c);
  }
  place(c) {
    const o = this.o; this.g.sample(c.e, c.s, c.dir, o);
    c.fx = o.x - o.tz * c.off; c.fz = o.z + o.tx * c.off; c.rx = c.fx - o.tx * c.wb; c.rz = c.fz - o.tz * c.wb; c.y = o.y || 0;
    c.x = (c.fx + c.rx) / 2; c.z = (c.fz + c.rz) / 2; c.yaw = Math.atan2(o.tx, o.tz);
  }
  // a free place at the kerb for a standing bus: where it is, else a bus length or more behind or ahead on the same street
  // (a terminus shows a few buses at the kerb; the rest of them are away - at the depot - until just before they leave)
  // on the road of a bus station the waiting buses form one long line
  spot(c) { const s0 = c.s, L = c.e.L; for (const d of c.e.type >= 7 ? [0, -13.5, -27, -40.5, -54, -67.5, -81, -94.5, -108] : [0, -13.5, 13.5, -27, 27]) { const s = s0 + d; if (s < 0.5 || s > L - 0.5) continue; c.s = s; this.place(c); if (this.clear(c, 7)) return true; } c.s = s0; this.place(c); return false; }
  clear(c, r) { for (const b of this.sim.cars) if (b !== c && b.live && (b.x - c.x) ** 2 + (b.z - c.z) ** 2 < (r + b.len * 0.5) ** 2) return false; return true; }
  // put the bus c where the timetable has it now - a little further back if another vehicle is just there.
  // false: it would stand at a stop where there is no room at the kerb now; it comes later
  put(c, a) {
    const P = this.planOf(a), tc = this.clock - a.off, sc = this.sched(P, tc, this.sc), pt = P.pts[Math.min(sc.k, P.pts.length - 1)];
    const k0 = sc.k, v0 = sc.v, D0 = sc.D, min = -P.route[0].t0 + 1, stands = sc.st && !pt.portal, end = sc.k === P.pts.length - 1; let moved = false;
    let wait = stands && (end || tc < pt.dep - 20);
    this.pose(c, P, D0, wait);
    if (wait && !this.spot(c)) { if (end || tc < pt.dep - 22) return false; wait = false; this.pose(c, P, D0, false); }
    if (!wait) for (let n = 1; n < 4 && !this.clear(c, 7) && D0 - 12 * n > min; n++) { this.pose(c, P, D0 - 12 * n, false); moved = true; }
    c.plan = P; c.tti = a; a.car = c; c.ttk = k0; c.ttDwell = 0; c.ttEnd = false; c.ttLate = 0; c.ttSide = wait; c.ttPark = wait; c.ttWill = wait; c.ttBehind = false; c.ttTurn = 0; c.sc = 1;
    c.v = moved ? 0 : v0; c.live = true; c.wait = 0; c.go = 0; c.dwell = 0; c.brake = 0; c.roll = 0; c.em = c.siren = c.work = c.home = false; c.crossGo = c.pedGo = 0;
    return true;
  }
  // the bus has finished a trip and goes on with the next one from the same stop
  give(c, a) {
    const P = this.planOf(a), r = P.route[0];
    if (c.tti) { c.tti.car = null; c.tti.done = true; }
    // a long wait at a terminus that is already full of waiting buses: this one goes away and comes back for its departure
    let near = 0; for (const b of this.sim.cars) if (b !== c && b.live && b.plan && b.ttPark && (b.x - c.x) ** 2 + (b.z - c.z) ** 2 < 55 * 55) near++;
    if (r.e !== c.e || (near >= (c.e.type >= 7 ? 9 : 4) && a.t0 - this.clock > 90)) { c.plan = null; c.tti = null; c.live = false; this.free(c); if (r.e !== c.e && this.put(c, a)) return; return; }
    c.plan = P; c.tti = a; a.car = c; c.route = P.route; c.ri = 0; c.ttk = P.pts[0].portal ? 1 : 0; c.ttDwell = 0; c.ttEnd = false; c.ttSide = c.ttPark = c.ttWill = true;
    c.ttTurn = r.dir !== c.dir ? 1e-3 : 0;                       // faces the wrong way for the new trip: it turns round first
  }
  // A bus that has to leave a stop the way it came (a terminus without a loop in the model) cannot turn in the street:
  // it shrinks away and reappears facing the other way on the other side - the stand-in for a turning loop.
  turning(c, dt, leaving) {
    const before = c.ttTurn < 1; c.ttTurn += dt / 0.45;
    if (before && c.ttTurn >= 1) {
      const r = c.route[c.ri]; if (r.dir === c.dir && c.route[c.ri + 1] && c.route[c.ri + 1].turn) c.ri++;
      c.dir = c.route[c.ri].dir; c.s = c.e.L - c.s; c.off = this.sim.laneOff(c, c.e) + 2.9;
      if (!this.spot(c)) {                                           // no room at the kerb on that side
        if (!leaving) { this.free(c); return; }                      // long before its departure: it goes away and comes back in time
        c.off = this.sim.laneOff(c, c.e); c.ttSide = c.ttPark = false; this.place(c); for (let n = 0; n < 4 && !this.clear(c, 7) && c.s > 13; n++) { c.s -= 12; this.place(c); }
      }
    }
    c.sc = clamp(c.ttTurn < 1 ? 1 - c.ttTurn : c.ttTurn - 1, 0, 1);
    if (c.ttTurn >= 2) { c.ttTurn = 0; c.sc = 1; }
  }
  free(c) { if (c.tti && c.tti.car === c) c.tti.car = null; c.plan = null; c.tti = null; c.live = false; c.followed = false; c.ttPark = c.ttSide = c.ttWill = c.ttBehind = false; c.ttTurn = 0; c.sc = 1; }
  pace(d, left, vRoad) { if (left <= 1) return Math.min(vRoad * 1.3, 21); const need = d / left; return need <= vRoad ? Math.max(Math.min(need * 1.12, vRoad), vRoad * 0.55) : Math.min(need * 1.05, vRoad * 1.3, 21); }
  // called by the traffic simulation for each timetable bus: the speed that keeps the timetable and the distance to its stop
  control(c, dt, vRoad) {
    const P = c.plan, a = c.tti, tc = this.clock - a.off, pts = P.pts, o = this.q; let k = c.ttk; o.d = 1e9; o.v = vRoad;
    if (k >= pts.length) return o;
    let pt = pts[k], d = pt.D - (P.cum[c.ri] + c.s);
    if (pt.portal) { c.ttPark = c.ttSide = c.ttWill = false; o.v = this.pace(d, pt.arr - tc, vRoad); return o; }       // on the way out of the model: no stop
    if (c.ttTurn > 0) { this.turning(c, dt, tc >= pt.dep - 4); o.d = 0.2; return o; }
    const last = k === pts.length - 1;
    if (c.v < 0.3 && (d < 4.5 || (c.ttBehind && d < 130))) {                                   // at the stop (or lined up behind the buses standing there)
      c.ttDwell += dt; const nx = P.route[c.ri + 1], turn = nx && nx.turn && pt.ri === c.ri;
      if (!last && turn && tc >= pt.dep - 1.2) { c.ttTurn = 1e-3; o.d = 0.2; return o; }      // leaves the way it came: turn round first
      if (!last && tc >= pt.dep && c.ttDwell > (k === 0 ? 1 : 6)) {                           // the minute of departure
        c.ttLate = tc - pt.dep; c.ttDwell = 0; c.ttk = ++k; c.ttPark = c.ttSide = c.ttWill = false;
        pt = pts[k]; d = pt.D - (P.cum[c.ri] + c.s);
        if (pt.portal) { o.v = this.pace(d, pt.arr - tc, vRoad); return o; }
      } else { if (last) c.ttEnd = true; c.ttPark = c.ttSide; o.d = Math.max(0.2, d + 2.2); return o; }
    } else c.ttPark = false;
    // with time to spare at the stop ahead (or at the end of the trip) the bus pulls in to the kerb there
    c.ttWill = d < 140 && (c.ttWill || last || tc + d / Math.max(c.v, 4) < pt.dep - 25);       // it will stand there for a while: it lines up behind buses already standing
    c.ttSide = c.ttWill && (d < 30 || c.ttBehind);
    o.v = this.pace(d, Math.min(pt.arr, pt.dep - 8) - tc, vRoad); o.d = d + 2.2; return o;
  }
  buses(focus, cam) {
    const sim = this.sim, tc = this.clock, Rr = clamp(cam.y * 4 + 900, 1000, 4500), o = this.o, sc = this.sc; this.nBus = 0;
    if (this.jumped) for (const a of this.inst) a.done = false;
    for (const c of sim.cars) {
      if (!c.plan) continue; const a = c.tti, P = c.plan;
      if (!c.live || a.dead || tc < a.w0 - 3) { this.free(c); continue; }
      const far = (c.x - focus.x) ** 2 + (c.z - focus.z) ** 2 > (Rr * 1.08) ** 2 && !c.followed, portalEnd = P.pts[P.pts.length - 1].portal;
      if (far || (c.ttEnd && portalEnd)) { this.free(c); continue; }
      if (c.ttEnd) { if (a.next && !a.next.dead && tc >= a.next.w0) { if (a.next.car) { a.done = true; this.free(c); } else this.give(c, a.next); } else if (tc > a.w1) { a.done = true; this.free(c); } continue; }
      if (tc > a.w1 + 420) { this.free(c); continue; }                                      // hopelessly late: given up
      // minutes behind the timetable and out of sight: put right
      this.sched(P, tc - a.off, sc); if (sc.D - (P.cum[c.ri] + c.s) > 150 * Math.max(5, sc.va) && (c.x - cam.x) ** 2 + (c.z - cam.z) ** 2 > 350 * 350 && !c.followed) { c.live = false; if (!this.put(c, a)) this.free(c); }
    }
    for (const a of this.active) {
      if (a.k !== 3) continue; if (a.car) { this.nBus++; continue; }
      if (a.done || (a.prev && a.prev.car) || (a.next && a.next.car) || (a.retry > tc && a.retry < tc + 5)) continue;          // its bus is still on the trip before, or has gone on to the next one
      const P = this.planOf(a); this.sched(P, tc - a.off, sc); let ri = 0; while (ri < P.route.length - 1 && sc.D > P.cum[ri] + P.route[ri].t1 + 1e-3) ri++;
      const r = P.route[ri]; this.g.sample(r.e, clamp(sc.D - P.cum[ri], 0, r.e.L), r.dir, o);
      if ((o.x - focus.x) ** 2 + (o.z - focus.z) ** 2 > (Rr * 0.9) ** 2) continue;
      const c = sim.cars.find(c => c.cls === 'bus' && !c.live && !c.plan); if (!c) break;
      if (this.put(c, a)) { c.newColor = true; this.nBus++; } else a.retry = tc + 2.5;
    }
  }

  // ---------------------------------------------------------------- trains
  edgePts(e, dir) {
    const key = e.i * 2 + (dir > 0 ? 1 : 0); let l = this.epts.get(key); if (l) return l;
    const n = e.pts.length / 2, o = this.o; l = [];
    for (let k = 0; k < n; k++) { const kk = dir > 0 ? k : n - 1 - k, t = dir > 0 ? e.cum[kk] : e.L - e.cum[kk]; this.rail.sample(e, t, dir, o); l.push([e.pts[2 * kk], o.y || 0, e.pts[2 * kk + 1], t]); }
    this.epts.set(key, l); return l;
  }
  // the way of a train: one or more runs of track (a new run where it turns back), each a line that also reaches some way beyond
  // its ends, because the train is as long as it is; arc 0 of a run is its first timetable point
  rplan(i) {
    let R = this.rplans.get(i); if (R) return R;
    const t = this.d.trips[i], g = this.rail, L = this.d.legs, runs = [], legs = []; let cur = null;
    const nodeEnd = (p) => p.dir > 0 ? p.e.b : p.e.a, nodeStart = (e, dir) => dir > 0 ? e.a : e.b;
    t.l.forEach((li) => {
      let sA = -1;
      for (const p of L[li].p) {
        const e = g.edges[p[0]], dir = p[1], a = dir > 0 ? p[2] : e.L - p[2], b = dir > 0 ? p[3] : e.L - p[3], prev = cur && cur.parts[cur.parts.length - 1];
        const same = prev && prev.e === e && prev.dir === dir && Math.abs(prev.b - a) < 1.5, on = prev && prev.e !== e && prev.b > prev.e.L - 1.5 && a < 1.5 && nodeEnd(prev) === nodeStart(e, dir);
        if (!same && !on) { cur = { parts: [], len: 0 }; runs.push(cur); }
        if (sA < 0) sA = cur.len;
        if (same) prev.b = b; else cur.parts.push({ e, dir, a, b });
        cur.len += b - a;
      }
      legs.push({ run: cur, sA, sB: cur.len });
    });
    for (const r of runs) {
      const pts = [], first = r.parts[0], last = r.parts[r.parts.length - 1]; let arc = -first.a;
      r.parts.forEach((p, n) => {
        const l = this.edgePts(p.e, p.dir);
        for (const q of l) { if (n > 0 && q[3] < 1e-3) continue; pts.push(q[0], q[1], q[2], arc + q[3]); }
        arc += p.e.L;
      });
      r.pts = pts; r.n = pts.length / 4; r.s0 = pts[3]; r.s1 = pts[pts.length - 1];
    }
    const st = t.st; runs[0].open0 = st[0][0] < 0; runs[runs.length - 1].open1 = st[st.length - 1][0] < 0;
    const edges = new Set(); for (const li of t.l) for (const p of L[li].p) edges.add(p[0]);
    R = { runs, legs, edges, ...consist(t, this.d.agencies[t.g] || '') }; this.rplans.set(i, R); return R;
  }
  // point at arc s of a run; false where the train is still (or already) outside the model
  // m: metres to the right of the track (for a train standing beside the through tracks)
  railAt(r, s, out, m = 0) {
    const p = r.pts, n = r.n; let i0, i1;
    if (s <= r.s0) { if (r.open0) return false; i0 = 0; i1 = 1; } else if (s >= r.s1) { if (r.open1) return false; i0 = n - 2; i1 = n - 1; }
    else { let lo = 0, hi = n - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (p[4 * m + 3] <= s) lo = m; else hi = m; } i0 = lo; i1 = hi; }
    const a = 4 * i0, b = 4 * i1, t = (s - p[a + 3]) / ((p[b + 3] - p[a + 3]) || 1);
    out.x = p[a] + (p[b] - p[a]) * t; out.y = p[a + 1] + (p[b + 1] - p[a + 1]) * clamp(t, 0, 1); out.z = p[a + 2] + (p[b + 2] - p[a + 2]) * t;
    if (m) { const dx = p[b] - p[a], dz = p[b + 2] - p[a + 2], l = Math.hypot(dx, dz) || 1; out.x -= dz / l * m; out.z += dx / l * m; }
    return true;
  }
  // point of the train tr at arc s of its run. A train that turns back at a station stands there beside the through tracks
  // (as on a platform track of its own), so that the trains passing meanwhile do not run through it; it leaves on the track
  // it came in on and moves over to its own track on the first few hundred metres, as over crossovers.
  trainAt(tr, s, out) {
    const sd = tr.side, b = tr.blend;
    if (!this.railAt(tr.run, s, out, sd ? SIDE * (1 - smooth(50, 300, sd - s)) : 0)) return false;
    if (!b) return true;
    const w = smooth(60, 330, s - b.sB); if (w >= 1) return true;
    if (!this.railAt(b.run, b.sA - (s - b.sB), this.tmp, SIDE * (1 - smooth(50, 300, s - b.sB)))) return true;
    out.x = this.tmp.x + (out.x - this.tmp.x) * w; out.y = this.tmp.y + (out.y - this.tmp.y) * w; out.z = this.tmp.z + (out.z - this.tmp.z) * w; return true;
  }
  rails() {
    const tc0 = this.clock, T = this.trains; T.length = 0; const due = this.due || (this.due = []); due.length = 0; if (this.sim) this.sim.shared.due = due;
    for (const a of this.active) {
      if (a.k !== 2) continue;
      const R = this.rplan(a.i), st = a.trip.st, tc = tc0 - a.off, n = st.length; let leg = R.legs[0], s = leg.sA, v = 0, blend = null, at = 0, side = 0;
      if (tc > st[0][2]) for (let j = 0; j < n - 1; j++) {
        const A = st[j], B = st[j + 1]; leg = R.legs[j]; at = j + 1;
        const prevRun = j > 0 ? R.legs[j - 1].run : null, nextRun = j < n - 2 ? R.legs[j + 1].run : null; blend = prevRun && prevRun !== leg.run ? { run: prevRun, sA: R.legs[j - 1].sB, sB: leg.sA } : null; side = nextRun && nextRun !== leg.run ? leg.sB : 0;
        if (tc < B[1]) { const TT = Math.max(1, B[1] - A[2]), u = (tc - A[2]) / TT, r0 = A[0] < 0 ? 0 : Math.min(45 / TT, 0.45), r1 = B[0] < 0 ? 0 : Math.min(40 / TT, 0.45); s = leg.sA + (leg.sB - leg.sA) * prof(u, r0, r1); v = (leg.sB - leg.sA) / TT * profV(u, r0, r1); break; }
        s = leg.sB; v = 0; if (tc < B[2] || j === n - 2) break;
      }
      const tr = { id: a.key, kind: 'train', run: leg.run, s, blend, side, v, n: R.n, loco: R.loco, col: R.col, len: R.n * 26.2 + (R.loco ? 17.8 : 0), x: 0, y: 0, z: 0, yaw: 0, shown: false, inst: a, at, text: null };
      const o = this.o;
      if (this.trainAt(tr, s, o)) { tr.x = o.x; tr.y = o.y; tr.z = o.z; tr.shown = true; const b = this.tmp2 || (this.tmp2 = { x: 0, y: 0, z: 0 }); if (this.trainAt(tr, s - 8, b) || this.railAt(tr.run, s - 8, b)) tr.yaw = Math.atan2(o.x - b.x, o.z - b.z); }
      T.push(tr);
      // a train that stops here within a few minutes: where it will stand (people gather on the platform, sim.js)
      const nx = st[Math.min(at, n - 1)];
      if (v > 0 && tr.shown && nx && nx[0] >= 0 && at < n - 1 && nx[1] - tc < 300) { const p = this.tmp3 || (this.tmp3 = { x: 0, y: 0, z: 0 }), q = this.tmp4 || (this.tmp4 = { x: 0, y: 0, z: 0 }), L = Math.min(tr.len, 110);
        if (this.trainAt(tr, leg.sB, p) && (this.trainAt(tr, leg.sB - 8, q) || this.railAt(tr.run, leg.sB - 8, q))) { const d = Math.hypot(p.x - q.x, p.z - q.z) || 1, hx = (p.x - q.x) / d, hz = (p.z - q.z) / d; due.push({ id: a.key + ':' + at, x: p.x - hx * L * 0.5, z: p.z - hz * L * 0.5, tx: hx, tz: hz, len: L * 0.8, eta: nx[1] - tc }); } }
    }
  }
  // is a piece of track (set of edge numbers) used by a timetable train between the times tA and tB?
  railBusy(edges, tA, tB) {
    for (const a of this.inst) {
      if (a.k !== 2 || a.w1 < tA || a.w0 > tB) continue;
      for (const e of this.rplan(a.i).edges) if (edges.has(e)) return true;
    }
    return false;
  }
  // do the timetable trains run along the edge e mostly in its own direction (+1) or against it (-1)?
  railFlow(ei) {
    if (!this.flow) { this.flow = new Map(); for (const t of this.d.trips) if (t.k === 2) for (const li of t.l) for (const p of this.d.legs[li].p) this.flow.set(p[0], (this.flow.get(p[0]) || 0) + p[1]); }
    return Math.sign(this.flow.get(ei) || 0);
  }

  // ---------------------------------------------------------------- every frame
  // localMs: the clock of the model as local time (ms); rate: how fast it runs (0 paused, 1 natural, more = fast)
  update(dt, localMs, rate, focus, cam, now, { buses = true } = {}) {
    this.tick(dt, localMs, rate, now);
    if (this.sim) { if (buses && this.on) this.buses(focus, cam); else for (const c of this.sim.cars) if (c.plan) this.free(c); }
    this.rails();
    if (this.depot) { let out = 0; for (const a of this.active) if (a.k === 3) out++; this.depot.parked = Math.round(clamp(this.depot.slots.length - out * 0.85, Math.min(8, this.depot.slots.length), this.depot.slots.length)); }
    // for the labels and the list
    const list = this.list; list.length = 0; const S = this.d.stops;
    // vehicles standing at a stop with their doors open, for the people who get on and off (sim.js CrowdSim.boarding)
    const board = this.board || (this.board = []); board.length = 0; if (this.sim) this.sim.shared.board = board;
    if (this.sim && buses) for (const c of this.sim.cars) {
      if (!c.plan || !c.live) continue; const a = c.tti, t = a.trip, pt = c.plan.pts[Math.min(c.ttk, c.plan.pts.length - 1)];
      if (c.ttPark && c.v < 0.2 && pt && pt.stop >= 0 && !pt.depot && (c.sc === undefined || c.sc >= 1)) { const hx = Math.sin(c.yaw), hz = Math.cos(c.yaw); board.push({ id: a.key + ':' + c.ttk, bus: true, x: c.x - hz * 1.75 + hx * 1.5, z: c.z + hx * 1.75 + hz * 1.5, tx: hx, tz: hz, nx: -hz, nz: hx, len: 5, last: c.ttk >= c.plan.pts.length - 1, first: c.ttk === 0, left: (pt.dep + a.off) - this.clock }); }
      list.push({ id: a.key, kind: 'bus', x: c.x, y: c.y, z: c.z, yaw: c.yaw, car: c, text: { head: t.r, dest: shortStop(t.h), late: c.ttLate >= 90 ? ` +${Math.round(c.ttLate / 60)} min` : '', lateBad: c.ttLate >= 180, next: pt && pt.stop >= 0 ? `${shortStop(S[pt.stop][0])} ${hhmm(pt.dep + a.off)}` : '' } });
    }
    for (const tr of this.trains) {
      if (!tr.shown) continue; const t = tr.inst.trip, st = t.st[Math.min(tr.at, t.st.length - 1)];
      const tcs = this.clock - tr.inst.off;
      if (tr.v === 0 && tr.at > 0 && st && st[0] >= 0 && tcs >= st[1] - 0.5 && tcs <= st[2] + 0.5) { const hx = Math.sin(tr.yaw), hz = Math.cos(tr.yaw), L = Math.min(tr.len, 110); board.push({ id: tr.id + ':' + tr.at, bus: false, x: tr.x - hx * L * 0.5, z: tr.z - hz * L * 0.5, tx: hx, tz: hz, nx: 0, nz: 0, len: L * 0.8, last: tr.at >= t.st.length - 1, first: false, left: (st[2] + tr.inst.off) - this.clock }); }
      tr.text = { head: lineName(t), dest: shortStop(t.h), late: '', lateBad: false, next: st && st[0] >= 0 ? `${shortStop(S[st[0]][0])} ${hhmm(st[2] + tr.inst.off)}` : '' }; list.push(tr);
    }
  }
}
