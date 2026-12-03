#!/usr/bin/env python3
"""Timetables for the viewer. Reads the national GTFS (github.com/tangero/jizdni-rady-czech-republic, CC BY 4.0, from CIS JŘ),
keeps what runs through the model, puts every stop on the road / rail graph of the viewer and finds the way between
consecutive stops. Output: site/data/transit.json.   usage: python3 -I transit_build.py <gtfs dir>"""
import csv, sys, gzip, collections, math, json, heapq
D = sys.argv[1]
LAT0, LON0 = 49.85415, 18.54140; KZ = 6378137 * math.pi / 180; KX = KZ * math.cos(math.radians(LAT0))
XY = lambda la, lo: ((lo - LON0) * KX, -(la - LAT0) * KZ)
BOX = (-6786, 4837, -4621, 8460)
inb = lambda x, z: BOX[0] < x < BOX[1] and BOX[2] < z < BOX[3]
rd = lambda n: csv.DictReader(open(f'{D}/{n}', encoding='utf-8-sig', newline=''))
tsec = lambda s: sum(int(p) * m for p, m in zip(s.split(':'), (3600, 60, 1)))

# ---------------------------------------------------------------- graphs
class Graph:
    def __init__(self, g, drive):
        self.n = len(g['nodes']) // 2; self.nx = [g['nodes'][2 * i] / 10 for i in range(self.n)]; self.nz = [g['nodes'][2 * i + 1] / 10 for i in range(self.n)]
        self.E = []; self.out = [[] for _ in range(self.n)]
        for i, e in enumerate(g['edges']):
            pts = []; x = z = 0
            for k in range(0, len(e[2]), 2): x += e[2][k]; z += e[2][k + 1]; pts.append((x / 10, z / 10))
            cum = [0.0]
            for k in range(1, len(pts)): cum.append(cum[-1] + math.dist(pts[k - 1], pts[k]))
            typ = e[4]; one = bool(e[5]) if drive else False
            w = (1 if typ <= 4 else 1.5 if typ == 5 else 2.4 if typ == 6 else 6) if drive else 1
            self.E.append(dict(i=i, a=e[0], b=e[1], pts=pts, cum=cum, L=cum[-1], type=typ, one=one, w=w))
            self.out[e[0]].append((i, 1));
            if not one: self.out[e[1]].append((i, -1))
        self.tree = {}; self.inn = [[] for _ in range(self.n)]
        for u in range(self.n):
            for ei, dr in self.out[u]: self.inn[self.E[ei]['b'] if dr == 1 else self.E[ei]['a']].append((u, ei, dr))
    def snap(self, x, z, maxd, ok=lambda e: True):
        best = None
        for e in self.E:
            if not ok(e): continue
            p = e['pts']
            for k in range(len(p) - 1):
                ax, az = p[k]; bx, bz = p[k + 1]; dx, dz = bx - ax, bz - az; l2 = dx * dx + dz * dz or 1e-9
                t = max(0, min(1, ((x - ax) * dx + (z - az) * dz) / l2)); d = math.hypot(ax + dx * t - x, az + dz * t - z)
                if d < maxd and (best is None or d < best[0]): best = (d, e['i'], e['cum'][k] + math.sqrt(l2) * t)
        return best
    def cands(self, x, z, maxd):
        out = []
        for e in self.E:
            best = None; p = e['pts']
            for k in range(len(p) - 1):
                ax, az = p[k]; bx, bz = p[k + 1]; dx, dz = bx - ax, bz - az; l2 = dx * dx + dz * dz or 1e-9
                t = max(0, min(1, ((x - ax) * dx + (z - az) * dz) / l2)); d = math.hypot(ax + dx * t - x, az + dz * t - z)
                if d < maxd and (best is None or d < best[0]): best = (d, e['i'], e['cum'][k] + math.sqrt(l2) * t, ax + dx * t, az + dz * t)
            if best: out.append(best)
        return out
    def dijkstra(self, src, ban):
        key = (src, ban)
        if key in self.tree: return self.tree[key]
        dist = {src: 0.0}; prev = {}; pq = [(0.0, src)]
        while pq:
            d, u = heapq.heappop(pq)
            if d > dist.get(u, 1e18): continue
            for ei, dr in self.out[u]:
                if u == src and (ei, dr) == ban: continue
                e = self.E[ei]; v = e['b'] if dr == 1 else e['a']; nd = d + e['L'] * e['w']
                if nd < dist.get(v, 1e18): dist[v] = nd; prev[v] = (u, ei, dr); heapq.heappush(pq, (nd, v))
        self.tree[key] = (dist, prev); return self.tree[key]
    def leg(self, A, dA, B, dB):
        """A, B = (edge, s); returns (cost, [(edge, dir, s0, s1)]) driving off A in direction dA and arriving at B in direction dB"""
        eA, sA = A; eB, sB = B; EA, EB = self.E[eA], self.E[eB]
        if eA == eB and dA == dB and (sB - sA) * dA > -0.5: return (abs(sB - sA) * EA['w'], [(eA, dA, sA, sB)])
        hA = EA['b'] if dA == 1 else EA['a']; tB = EB['a'] if dB == 1 else EB['b']
        dist, prev = self.dijkstra(hA, (eA, -dA))
        if tB not in dist: return (1e18, None)
        mid = []; u = tB; dmid = dist[tB]
        if tB != hA and prev[tB][1] == eB:
            # the shortest way comes in along the very street of the stop, against its direction: that would be a U-turn at the junction. Come in another way.
            def through(u2):          # does the shortest way to u2 itself pass the junction? (then it would loop)
                while u2 != hA:
                    if u2 == tB: return True
                    u2 = prev[u2][0]
                return False
            alt = [(dist[u2] + self.E[ei]['L'] * self.E[ei]['w'], u2, ei, dr) for u2, ei, dr in self.inn[tB] if ei != eB and u2 in dist and not (u2 == hA and (ei, dr) == (eA, -dA)) and not through(u2)]
            if not alt: return (1e18, None)
            dmid, u2, ei, dr = min(alt); mid.append((ei, dr, 0.0 if dr == 1 else self.E[ei]['L'], self.E[ei]['L'] if dr == 1 else 0.0)); u = u2
        while u != hA: p, ei, dr = prev[u]; mid.append((ei, dr, 0.0 if dr == 1 else self.E[ei]['L'], self.E[ei]['L'] if dr == 1 else 0.0)); u = p
        mid.reverse()
        first = (eA, dA, sA, EA['L'] if dA == 1 else 0.0); last = (eB, dB, 0.0 if dB == 1 else EB['L'], sB)
        cost = abs(first[3] - first[2]) * EA['w'] + dmid + abs(last[3] - last[2]) * EB['w']
        return (cost, [first] + mid + [last])

Gj = json.load(open('site/data/graphs.json')); GR = {3: Graph(Gj['drive'], True), 2: Graph(Gj['rail'], False)}

# ---------------------------------------------------------------- timetable
stops = {}
for s in rd('stops.txt'):
    try: la, lo = float(s['stop_lat']), float(s['stop_lon'])
    except ValueError: continue
    if la == 0: continue
    stops[s['stop_id']] = (s['stop_name'],) + XY(la, lo)
routes = {r['route_id']: r for r in rd('routes.txt')}
near = {k for k, v in stops.items() if inb(v[1], v[2])}
touch = set()
def st_rows():
    with gzip.open(f'{D}/stop_times.txt.gz', 'rt', encoding='utf-8-sig', newline='') as f:
        r = csv.reader(f); ix = {h: i for i, h in enumerate(next(r))}
        for row in r: yield row[ix['trip_id']], row[ix['stop_id']], int(row[ix['stop_sequence']]), row[ix['arrival_time']], row[ix['departure_time']]
for t, s, *_ in st_rows():
    if s in near: touch.add(t)
rows = collections.defaultdict(list)
for t, s, q, a, d in st_rows():
    if t in touch and s in stops and a and d: rows[t].append((q, s, tsec(a), tsec(d)))
trips_meta = {t['trip_id']: t for t in rd('trips.txt') if t['trip_id'] in touch}

# ---------------------------------------------------------------- where things are on the networks
def components(g):
    par = list(range(g.n))
    def f(a):
        while par[a] != a: par[a] = par[par[a]]; a = par[a]
        return a
    for e in g.E: par[f(e['a'])] = f(e['b'])
    return [f(i) for i in range(g.n)]
COMP = {k: components(g) for k, g in GR.items()}; BIG = collections.Counter(COMP[3]).most_common(1)[0][0]
inc = {k: collections.defaultdict(list) for k in GR}
for k, g in GR.items():
    for e in g.E: inc[k][e['a']].append(e); inc[k][e['b']].append(e)
# the places where a line enters or leaves the model: ends of the tracks, cut ends of the main roads
PORTALS = {k: [n for n, es in inc[k].items() if len(es) == 1 and (k == 2 or (es[0]['type'] <= 5 and COMP[3][n] == BIG))] for k in GR}
snapc = {}
def snap(sid, kind, tx=0.0, tz=0.0):
    """bus stop: nearest street. station: nearest track, of parallel tracks the right-hand one for the direction of travel (tx, tz)"""
    key = (sid, kind, round(math.atan2(tx, tz) / 0.8) if kind == 2 else 0)
    if key not in snapc:
        _, x, z = stops[sid]; g = GR[kind]
        if kind == 3:
            r = g.snap(x, z, 70, lambda e: e['type'] <= 6 and COMP[3][e['a']] == BIG) or g.snap(x, z, 130, lambda e: COMP[3][e['a']] == BIG); snapc[key] = (r[1], r[2]) if r else None
    return snapc[key]
railc = {}
def rail_cands(sid):
    if sid not in railc: railc[sid] = GR[2].cands(stops[sid][1], stops[sid][2], 260)
    return railc[sid]
def right(tx, tz): return lambda v: v[3] * -tz + v[4] * tx
def rail_snaps(full, xy, heading):
    """stations of one train on the tracks: all on one connected piece of the network (the one that fits the way the train comes and goes),
    and of parallel tracks the right-hand one for its direction"""
    g = GR[2]; N = len(full); cs = [rail_cands(v[0]) if v[0] in near else [] for v in full]
    comps = collections.Counter(c for l in cs for c in {COMP[2][g.E[v[1]]['a']] for v in l})
    if not comps: return [None] * N
    top = max(comps.values()); fit = []
    for c in [c for c, n in comps.items() if n == top]:
        ks = [k for k in range(N) if any(COMP[2][g.E[v[1]]['a']] == c for v in cs[k])]; sc = 0.0; ends = []
        for o, k in ((ks[0] - 1, ks[0]), (ks[-1] + 1, ks[-1])):
            if 0 <= o < N:
                d, n = min((math.hypot(g.nx[n] - xy[o][0], g.nz[n] - xy[o][1]), n) for n in PORTALS[2] if COMP[2][n] == c); sc += d; ends.append(n)
        if len(ends) == 2 and math.hypot(g.nx[ends[0]] - g.nx[ends[1]], g.nz[ends[0]] - g.nz[ends[1]]) < 200: sc += 1e6      # in and out by the same end: not this line
        k = ks[0]; v = max((v for v in cs[k] if COMP[2][g.E[v[1]]['a']] == c), key=right(*heading(k))); fit.append((sc, right(*heading(k))(v), c))
    best = min(f[0] for f in fit); c = max((f for f in fit if f[0] < best + 700), key=lambda f: f[1])[2]
    out = []
    for k in range(N):
        l = [v for v in cs[k] if COMP[2][g.E[v[1]]['a']] == c]
        if not l: out.append(None); continue
        dm = min(v[0] for v in l); v = max((v for v in l if v[0] < dm + 14), key=right(*heading(k))); out.append((v[1], v[2]))
    return out
busc = {}; PLAT = {}
def platform(sid):
    """a bus station: the stop is on the station's own road (the longest through one near the point), not on the street outside.
    Returns (edge, direction of travel along it) or None. The buses pass the platforms with their doors (right side) to the
    station building, i.e. towards the nearest railway stop."""
    if sid not in PLAT:
        name, x, z = stops[sid]; g = GR[3]; PLAT[sid] = None
        if 'autobusové nádraží' in name:
            c = [v for v in g.cands(x, z, 130) if COMP[3][g.E[v[1]]['a']] == BIG and g.E[v[1]]['type'] >= 7 and g.E[v[1]]['L'] >= 100 and len(inc[3][g.E[v[1]]['a']]) >= 2 and len(inc[3][g.E[v[1]]['b']]) >= 2]
            rail = [v for k, v in stops.items() if k in near and ('nádraží' in v[0] and 'autobus' not in v[0] and ',' not in v[0])]
            if c:
                e = g.E[min(c)[1]]; d = 1
                if rail:
                    r = min(rail, key=lambda v: math.hypot(v[1] - x, v[2] - z)); (ax, az), (bx, bz) = e['pts'][0], e['pts'][-1]; tx, tz = bx - ax, bz - az
                    d = 1 if (-tz) * (r[1] - (ax + bx) / 2) + tx * (r[2] - (az + bz) / 2) > 0 else -1          # station on the right-hand side
                PLAT[sid] = (e['i'], d); print('bus station', name, 'on edge', e['i'], 'L', round(e['L']), 'dir', d)
    return PLAT[sid]
def bus_cands(sid, line=''):
    """streets a bus stop may lie on: [(P, extra cost)], the nearest first"""
    pl = platform(sid)
    if pl:
        PLAT_DIR[pl[0]] = pl[1]          # the stop is at the far end of the station road: the waiting buses line up behind one another along it
        L = GR[3].E[pl[0]]['L']; return [((pl[0], round(L * 0.86 if pl[1] > 0 else L * 0.14, 1)), 0.0)]
    if sid not in busc:
        _, x, z = stops[sid]; g = GR[3]; c = [v for v in g.cands(x, z, 130) if COMP[3][g.E[v[1]]['a']] == BIG]
        main = [v for v in c if g.E[v[1]]['type'] <= 6 and v[0] < 70]; c = sorted(main or c)
        busc[sid] = [((v[1], v[2]), 4.0 * (v[0] - c[0][0]) + (320.0 if g.E[v[1]]['L'] < 35 else 0.0)) for v in c if v[0] < c[0][0] + 45][:5] if c else []
    return busc[sid]
netc = {}
def near_net(sid):
    if sid not in netc: netc[sid] = GR[3].snap(stops[sid][1], stops[sid][2], 500) is not None
    return netc[sid]
def node_of(kind, P): e = GR[kind].E[P[0]]; return e['a'] if P[1] == 0 else e['b']
PLAT_DIR = {}
def stop_states(kind, P):
    if kind == 3 and P[0] in PLAT_DIR: return [(P, PLAT_DIR[P[0]])]
    return [(P, 1)] if GR[kind].E[P[0]]['one'] else [(P, 1), (P, -1)]
def portal_states(kind, n, entering):
    out = []
    for e in inc[kind][n]:
        if entering:
            if e['a'] == n: out.append(((e['i'], 0.0), 1))
            elif not e['one']: out.append(((e['i'], e['L']), -1))
        else:
            if e['b'] == n: out.append(((e['i'], e['L']), 1))
            elif not e['one']: out.append(((e['i'], 0.0), -1))
    return out
def rail_end(comp, o, tx, tz):
    """end of the tracks nearest to the station outside; of two tracks side by side the right-hand one for the heading (tx, tz)"""
    g = GR[2]; c = [(math.hypot(g.nx[n] - o[0], g.nz[n] - o[1]), n) for n in PORTALS[2] if COMP[2][n] == comp]
    if not c: return None
    dm = min(c)[0]; return max((v for v in c if v[0] < dm + 80), key=lambda v: g.nx[v[1]] * -tz + g.nz[v[1]] * tx)[1]
def portal_point(kind, comp, o, otime, entering, ref):
    """where the line crosses the edge of the model on its way from / to the stop outside (at o). Buses: several candidates,
    the routing then takes the one on the way (way through the model + what is left outside)"""
    g = GR[kind]
    if kind == 2:
        n = rail_end(comp, o, *((ref[0] - o[0], ref[1] - o[1]) if entering else (o[0] - ref[0], o[1] - ref[1])))
        ns = [] if n is None else [n]
    else: ns = [n for _, n in sorted((math.hypot(g.nx[n] - o[0], g.nz[n] - o[1]), n) for n in PORTALS[3])[:7]]
    st = []; pen = {}
    for n in ns:
        for q in portal_states(kind, n, entering): st.append(q); pen[q] = 1.5 * math.hypot(g.nx[n] - o[0], g.nz[n] - o[1])
    return dict(sid=None, o=otime, oxy=o, st=st, pen=pen, portal=True) if st else None

WHY = collections.Counter(); DROP = collections.Counter(); legs = {}
def leg(g, A, dA, B, dB):
    key = (id(g), A, dA, B, dB)
    if key not in legs:
        cost, path = g.leg(A, dA, B, dB)
        if path is None: legs[key] = None
        else:
            path = [p for p in path if abs(p[3] - p[2]) > 0.01] or path[:1]
            legs[key] = dict(cost=cost, k=3 if g is GR[3] else 2, p=[[p[0], p[1], round(p[2], 1), round(p[3], 1)] for p in path], L=round(sum(abs(p[3] - p[2]) for p in path), 1))
    return legs[key]
TURN = 260.0          # turning round at a stop (arriving one way, leaving the other) is taken only where there is no way round
def solve(g, pts):
    """the cheapest chain of legs through the points; returns [leg, ...] or None"""
    best = {q: (pts[0].get('pen', {}).get(q, 0.0), []) for q in pts[0]['st']}
    for a, b in zip(pts, pts[1:]):
        nxt = {}
        for PB, dB in b['st']:
            cand = None
            for (PA, dArr), (c0, chain) in best.items():
                for PA2, dA in a['st']:
                    if PA2 != PA or (a['portal'] and dA != dArr): continue
                    l = leg(g, PA, dA, PB, dB)
                    if l is None: continue
                    c = c0 + l['cost'] + (0 if dA == dArr or not chain else TURN) + b.get('pen', {}).get((PB, dB), 0.0)
                    if cand is None or c < cand[0]: cand = (c, chain + [l])
            if cand: nxt[(PB, dB)] = cand
        if not nxt: return None
        best = nxt
    return min(best.values(), key=lambda v: v[0])[1]

agencies = {a['agency_id']: a['agency_name'] for a in rd('agency.txt')}
out_trips = []; used_stops = {}; used_serv = set(); used_ag = {}; skipped = collections.Counter(); leg_list = []
def stop_ix(sid):
    if sid not in used_stops: used_stops[sid] = len(used_stops)
    return used_stops[sid]
def leg_ix(l):
    if 'i' not in l: l['i'] = len(leg_list); leg_list.append({'k': l['k'], 'p': l['p'], 'L': l['L']})
    return l['i']
for tid, rr in rows.items():
    m = trips_meta.get(tid)
    if not m: continue
    r = routes[m['route_id']]; kind = 2 if r['route_type'] == '2' else 3 if r['route_type'] in ('3', '700', '800', '11') else 0
    if not kind: skipped['type ' + r['route_type']] += 1; continue
    rr.sort(); g = GR[kind]; full = [(s, a, d) for _, s, a, d in rr]; N = len(full); xy = [stops[v[0]][1:] for v in full]
    def heading(k):
        a = xy[max(0, k - 1)]; b = xy[min(N - 1, k + 1)]; return (b[0] - a[0], b[1] - a[1])
    name = r['route_short_name'] or r['route_long_name']
    sn = [(bus_cands(v[0], name) or [(None, 0)])[0][0] if v[0] in near else None for v in full] if kind == 3 else rail_snaps(full, xy, heading)
    # runs of stops on the network; a stop just off it does not break a run, a stop far outside does (the line left the model)
    runs = []; cur = []
    for k, v in enumerate(full):
        if sn[k] is not None: cur.append(k)
        elif cur and not (kind == 3 and v[0] in near and near_net(v[0])): runs.append(cur); cur = []
    if cur: runs.append(cur)
    if not runs: skipped['not on the network'] += 1; continue
    name = r['route_short_name'] or r['route_long_name']
    def emit(pts, chain):
        inner = chain[(1 if pts[0]['portal'] else 0):(len(chain) - 1 if pts[-1]['portal'] else len(chain))]
        if kind == 3 and any(l['L'] > 9000 for l in inner): skipped['long leg'] += 1; return
        # times at the portals: the share of the way from the stop outside that lies outside the model, within sensible speeds
        lo, hi = (13.0, 40.0) if kind == 2 else (5.0, 13.5)
        if pts[0]['portal']:
            L = chain[0]['L']; n = node_of(kind, chain[0]['p'][0][0:1] and (chain[0]['p'][0][0], chain[0]['p'][0][2])); Do = 1.15 * math.hypot(g.nx[n] - pts[0]['oxy'][0], g.nz[n] - pts[0]['oxy'][1])
            t1 = pts[1]['arr']; T = (t1 - pts[0]['o']) * L / (L + Do); T = min(max(T, L / hi + 4), L / lo + 4); pts[0]['arr'] = pts[0]['dep'] = int(round(t1 - T))
        if pts[-1]['portal']:
            L = chain[-1]['L']; q = chain[-1]['p'][-1]; n = node_of(kind, (q[0], q[3])); Do = 1.15 * math.hypot(g.nx[n] - pts[-1]['oxy'][0], g.nz[n] - pts[-1]['oxy'][1])
            t0 = pts[-2]['dep']; T = (pts[-1]['o'] - t0) * L / (L + Do); T = min(max(T, L / hi + 4), L / lo + 4); pts[-1]['arr'] = pts[-1]['dep'] = int(round(t0 + T))
        used_serv.add(m['service_id']); ag = used_ag.setdefault(agencies.get(r.get('agency_id'), ''), len(used_ag))
        out_trips.append({'r': name, 'k': kind, 'h': stops[full[-1][0]][0], 'g': ag, 's': m['service_id'],
                          'st': [[stop_ix(p['sid']) if p['sid'] else -1, p['arr'], p['dep']] for p in pts], 'l': [leg_ix(l) for l in chain]})
    for run in runs:
        pts = []
        for k in run:
            if pts and pts[-1]['P'] == sn[k]: pts[-1]['dep'] = full[k][2]; continue
            p = dict(sid=full[k][0], arr=full[k][1], dep=full[k][2], P=sn[k], st=stop_states(kind, sn[k]), portal=False)
            if kind == 3: p['st'] = [q for P, _ in bus_cands(full[k][0], name) for q in stop_states(3, P)]; p['pen'] = {q: c for P, c in bus_cands(full[k][0], name) for q in stop_states(3, P)}
            pts.append(p)
        comp = COMP[kind][g.E[pts[0]['P'][0]]['a']]; core = list(pts); f, l = run[0], run[-1]
        ent = portal_point(kind, comp, xy[f - 1], full[f - 1][2], True, xy[f]) if f > 0 else None
        ext = portal_point(kind, comp, xy[l + 1], full[l + 1][1], False, xy[l]) if l < N - 1 else None
        chain = None
        if kind == 2 and ent and ext and len(core) == 1:
            n1 = node_of(2, ent['st'][0][0]); n2 = node_of(2, ext['st'][0][0])
            if math.hypot(g.nx[n1] - g.nx[n2], g.nz[n1] - g.nz[n2]) < 200:
                # the train turns back at the station: in on the right-hand track, out again on the other one (the viewer moves it across)
                sx, sz = xy[f]; hx, hz = sx - g.nx[n1], sz - g.nz[n1]; cs = [v for v in rail_cands(full[f][0]) if COMP[2][g.E[v[1]]['a']] == comp]; dm = min(v[0] for v in cs); cs = [v for v in cs if v[0] < dm + 14]
                vi = max(cs, key=right(hx, hz)); vo = max(cs, key=right(-hx, -hz)); ni = rail_end(comp, (g.nx[n1], g.nz[n1]), hx, hz); no = rail_end(comp, (g.nx[n1], g.nz[n1]), -hx, -hz)
                pin = dict(core[0], P=(vi[1], vi[2]), st=stop_states(2, (vi[1], vi[2]))); pout = dict(core[0], P=(vo[1], vo[2]), st=stop_states(2, (vo[1], vo[2])))
                e2 = dict(ent, st=portal_states(2, ni, True), pen={}); x2 = dict(ext, st=portal_states(2, no, False), pen={})
                c1 = solve(g, [e2, pin]); c2 = solve(g, [pout, x2])
                if c1 and c2: chain = c1 + c2; pts = [e2, pin, x2]
        if chain is None:
            pts = ([ent] if ent else []) + core + ([ext] if ext else [])
            chain = solve(g, pts) if len(pts) > 1 else None
            if chain is None and len(pts) != len(core):
                for alt in (pts[1:] if ent else None, pts[:-1] if ext else None, core):
                    if alt and len(alt) > 1:
                        chain = solve(g, alt)
                        if chain is not None: pts = alt; skipped['(without a portal)'] += 1; break
        if chain is None: skipped['no way' if len(core) > 1 else 'one stop, no way in'] += 1; WHY[(kind, name, tuple(stops[full[k][0]][0] for k in run)[:6])] += 1; continue
        # a stop that lies at the very edge of the network needs no way in or out
        def silly(l, P):          # ... nor a way in that wanders through half the town: the real road is not in the model
            q = l['p'][0] if P is pts[0] else l['p'][-1]; n = node_of(kind, (q[0], q[2] if P is pts[0] else q[3])); o = pts[1] if P is pts[0] else pts[-2]
            x, z = stops[o['sid']][1:]; bad = l['L'] < 8 or l['L'] > 1.6 * math.hypot(g.nx[n] - x, g.nz[n] - z) + 800
            if bad: DROP[(name, stops[o['sid']][0], 'in' if P is pts[0] else 'out', round(l['L']), round(math.hypot(g.nx[n] - x, g.nz[n] - z)), stops[full[(run[0] - 1) if P is pts[0] else (run[-1] + 1)][0]][0])] += 1
            return bad
        if pts[0]['portal'] and silly(chain[0], pts[0]): pts = pts[1:]; chain = chain[1:]; skipped['(way in dropped)'] += 1
        if len(pts) > 1 and pts[-1]['portal'] and silly(chain[-1], pts[-1]): pts = pts[:-1]; chain = chain[:-1]; skipped['(way out dropped)'] += 1
        if len(pts) < 2: skipped['one stop at the edge'] += 1; continue
        if any(l['L'] < 1 for l in chain): skipped['same place'] += 1; continue
        # a leg far longer than the straight line and far faster than a bus: the real road is missing in the model, the line is cut there
        cut = [j for j, l in enumerate(chain) if kind == 3 and not pts[j]['portal'] and not pts[j + 1]['portal'] and l['L'] > 2.5 * math.hypot(stops[pts[j]['sid']][1] - stops[pts[j + 1]['sid']][1], stops[pts[j]['sid']][2] - stops[pts[j + 1]['sid']][2]) + 600 and l['L'] > 17 * max(1, pts[j + 1]['arr'] - pts[j]['dep'])]
        j0 = 0
        for j in cut + [len(chain)]:
            if j > j0: emit(pts[j0:j + 1], chain[j0:j])
            j0 = j + 1
        if cut: skipped['(cut at a missing road)'] += len(cut)
cal = {}
for c in rd('calendar.txt'):
    if c['service_id'] in used_serv: cal[c['service_id']] = {'d': [int(c[k]) for k in ('monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday')], 'a': int(c['start_date']), 'b': int(c['end_date']), 'x': [], 'p': []}
for c in rd('calendar_dates.txt'):
    if c['service_id'] in used_serv:
        e = cal.setdefault(c['service_id'], {'d': [0] * 7, 'a': 0, 'b': 0, 'x': [], 'p': []}); e['p' if c['exception_type'] == '1' else 'x'].append(int(c['date']))
feed = [min(c['a'] for c in cal.values() if c['a']), max(c['b'] for c in cal.values() if c['b'])]
sid = {s: i for i, s in enumerate(sorted(cal))}
for t in out_trips: t['s'] = sid.get(t['s'], -1)
out_trips.sort(key=lambda t: t['st'][0][2])
names = [None] * len(used_stops)
for s, i in used_stops.items(): names[i] = [stops[s][0], round(stops[s][1]), round(stops[s][2])]
# The data is a snapshot: it holds the timetables in force now, older versions of this timetable year are missing. Find the span of
# days for which it is complete, and a normal week (no holiday) to stand for any day outside that span.
import datetime
def ymd(v): return datetime.date(v // 10000, v // 100 % 100, v % 100)
def num(d): return d.year * 10000 + d.month * 100 + d.day
def runs_on(c, v, wd): return v in c['p'] or (c['a'] <= v <= c['b'] and c['d'][wd] and v not in c['x'])
calI = {sid[k]: c for k, c in cal.items()}; per = {}; d = ymd(feed[0]); P = {k: set(c['p']) for k, c in calI.items()}; X = {k: set(c['x']) for k, c in calI.items()}
tc = collections.Counter(t['s'] for t in out_trips if t['k'] == 3)
while d <= ymd(feed[1]):
    v = num(d); wd = d.weekday(); per[d] = sum(n for k, n in tc.items() if k in calI and (v in P[k] or (calI[k]['a'] <= v <= calI[k]['b'] and calI[k]['d'][wd] and v not in X[k]))); d += datetime.timedelta(1)
mx = [max(n for d, n in per.items() if d.weekday() < 5), max(n for d, n in per.items() if d.weekday() == 5), max(n for d, n in per.items() if d.weekday() == 6)]   # weekday / Saturday / Sunday
def ok(d):
    n = per[d]; w = d.weekday()
    return n >= 0.8 * mx[0] or abs(n - mx[2]) < 0.15 * mx[2] if w < 5 else n >= 0.8 * mx[w - 4]
days = sorted(per); i = len(days)
while i > 0 and ok(days[i - 1]): i -= 1
valid = [num(days[min(i, len(days) - 1)]), feed[1]]; ref = None
for d in reversed(days):
    if d.weekday() == 0 and d + datetime.timedelta(6) <= days[-1] and d >= days[i] and all(per[d + datetime.timedelta(k)] >= 0.8 * mx[0] for k in range(5)) and all(ok(d + datetime.timedelta(k)) for k in (5, 6)): ref = num(d); break
print('bus trips a day: weekday', mx[0], 'Sat', mx[1], 'Sun', mx[2], '| complete from', valid[0], 'to', valid[1], '| normal week from', ref)
res = {'feed': feed, 'valid': valid, 'ref': ref, 'agencies': [a for a, _ in sorted(used_ag.items(), key=lambda kv: kv[1])], 'src': 'CIS JŘ via github.com/tangero/jizdni-rady-czech-republic (CC BY 4.0)', 'stops': names, 'legs': leg_list, 'services': [cal[s] for s in sorted(cal)], 'trips': out_trips}
json.dump(res, open('site/data/transit.json', 'w'), ensure_ascii=False, separators=(',', ':'))
kc = collections.Counter(t['k'] for t in out_trips)
print('trips', len(out_trips), dict(kc), 'legs', len(leg_list), 'stops', len(names), 'services', len(cal), 'skipped', dict(skipped))
print('lines:', sorted({t['r'] for t in out_trips})[:80])
import os; print('bytes', os.path.getsize('site/data/transit.json'))
lens = sorted(l['L'] for l in leg_list); print('leg length median %.0f max %.0f' % (lens[len(lens) // 2], lens[-1]))
if '--why' in sys.argv:
    T = res; pl = collections.Counter()
    for t in T['trips']:
        for j, l in enumerate(t['l']):
            if t['st'][j][0] < 0 or t['st'][j + 1][0] < 0: pl[(t['k'], t['r'], l, round(T['legs'][l]['L']))] += 1
    print('longest portal legs:', sorted(pl.items(), key=lambda kv: -kv[0][3])[:14])
    print('train lines:', collections.Counter(t['r'] for t in T['trips'] if t['k'] == 2))
    for line in ('S2', 'S3/S4', 'S4', '531', '582', '540'):
        tt = [t for t in T['trips'] if t['r'] == line]
        if not tt: continue
        t = max(tt, key=lambda t: max(T['legs'][l]['L'] for l in t['l']))
        print(line, '->', t['h'], [(T['stops'][s][0] if s >= 0 else 'PORTAL', '%02d:%02d:%02d' % (a // 3600, a % 3600 // 60, a % 60), '%02d:%02d:%02d' % (d // 3600, d % 3600 // 60, d % 60)) for s, a, d in t['st']], [T['legs'][l]['L'] for l in t['l']])
    print('no way:'); [print('  ', k, v) for k, v in WHY.most_common(16)]
    print('dropped:'); [print('  ', k, v) for k, v in DROP.most_common(40)]
