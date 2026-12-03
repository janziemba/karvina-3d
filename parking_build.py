# Car parks laid out the way they are driven: bays at right angles along the parking aisles and roads that serve them,
# mapped single bays exactly, and a plain grid only where a lot has no lane at all.
#   python3 -I parking_build.py   -> rewrites "parked" in site/data/furniture.json: [x dm, z dm, yaw mrad, kind * 1000 + hash]
# kind: 0 homes (full at night), 1 work, school, industry (full in working hours), 2 shops (busy by day and in the rush hour)
import json, math, hashlib, os, sys
from shapely.geometry import Polygon, LineString, Point, box
from shapely.ops import unary_union
from shapely.strtree import STRtree
from shapely.prepared import prep
from shapely import affinity

HERE = os.path.dirname(os.path.abspath(__file__)); RAW = os.path.join(HERE, 'raw'); SITE = os.path.join(HERE, 'site')
LAT0, LON0 = 49.85415, 18.54140
KZ = 6378137 * math.pi / 180; KX = KZ * math.cos(math.radians(LAT0))
proj = lambda lat, lon: ((lon - LON0) * KX, -(lat - LAT0) * KZ)
def h01(*a): return int.from_bytes(hashlib.md5("|".join(map(str, a)).encode()).digest()[:4], 'little') / 2**32
def load(n): return json.load(open(os.path.join(RAW, n + '.json')))['elements']
def pts_of(el): return [proj(g['lat'], g['lon']) for g in el.get('geometry', []) if g]
def poly_of(el):
    p = pts_of(el)
    if len(p) < 4 or p[0] != p[-1]: return None
    g = Polygon(p); g = g if g.is_valid else g.buffer(0)
    return None if g.is_empty or g.area < 1 or g.geom_type != 'Polygon' else g

BD = json.load(open(os.path.join(SITE, 'data/boundaries.json')))
def dec(r):
    out = []; x = z = 0
    for i in range(0, len(r), 2): x += r[i]; z += r[i + 1]; out.append((x / 10, z / 10))
    return out
CITY = prep(unary_union([Polygon(dec(r)) for r in BD['city']]).buffer(40))

lots, spaces, shopA, workA, roads = [], [], [], [], []
for el in load('areas'):
    if el['type'] != 'way': continue
    tg = el.get('tags', {})
    if tg.get('amenity') == 'parking' and tg.get('parking') not in ('underground', 'multi-storey', 'rooftop', 'sheds') and not tg.get('building'):
        p = poly_of(el)
        if p is not None and p.area >= 28 and CITY.contains(p.representative_point()): lots.append((el['id'], p, tg))
    elif tg.get('amenity') == 'parking_space':
        p = poly_of(el)
        if p is not None and 6 < p.area < 40: spaces.append(p)
    lu = tg.get('landuse')
    if lu in ('retail', 'commercial'): p = poly_of(el); shopA += [p] if p is not None else []
    elif lu == 'industrial' or tg.get('amenity') in ('school', 'kindergarten', 'university', 'college', 'hospital', 'clinic', 'townhall'): p = poly_of(el); workA += [p] if p is not None else []
shopB, workB = [], []
for el in load('buildings'):
    if el['type'] != 'way': continue
    tg = el.get('tags', {}); b = tg.get('building')
    big = tg.get('shop') in ('supermarket', 'mall', 'department_store', 'doityourself', 'furniture', 'garden_centre', 'wholesale', 'electronics') or b in ('retail', 'supermarket')
    if big or b in ('commercial', 'industrial', 'office', 'school', 'hospital', 'university'):
        p = poly_of(el)
        if p is None: continue
        if big and p.area > 300: shopB.append(p)
        elif p.area > 400: workB.append(p)
for el in load('transport'):
    tg = el.get('tags', {}); hw = tg.get('highway')
    if el['type'] != 'way' or hw not in ('service', 'residential', 'unclassified', 'living_street', 'tertiary', 'secondary', 'primary', 'tertiary_link', 'secondary_link', 'primary_link', 'trunk', 'trunk_link'): continue
    if tg.get('tunnel') in ('yes', 'building_passage') or tg.get('bridge') == 'yes': continue
    p = pts_of(el)
    if len(p) >= 2: roads.append((LineString(p), hw, tg.get('service', ''), 1.6 + 0.9 * max(1, int(tg.get('lanes', '2')) if tg.get('lanes', '2').isdigit() else 2) if hw != 'service' else 2.6))
RT = STRtree([r[0] for r in roads]); ST = STRtree(spaces) if spaces else None
shopU, workU = unary_union(shopA + [b.buffer(55) for b in shopB]), unary_union(workA + [b.buffer(40) for b in workB])
shopP, workP = prep(shopU), prep(workU)

def rect(cx, cz, tx, tz, hl, hw):   # half-length along (tx, tz), half-width across
    nx, nz = -tz, tx
    return Polygon([(cx + tx * hl * a + nx * hw * b, cz + tz * hl * a + nz * hw * b) for a, b in ((1, 1), (1, -1), (-1, -1), (-1, 1))])
def grid_fill(piece, lid, add):
    r = piece.minimum_rotated_rectangle
    if r.geom_type != 'Polygon': return
    c = list(r.exterior.coords)[:4]; e1 = (c[1][0] - c[0][0], c[1][1] - c[0][1]); e2 = (c[2][0] - c[1][0], c[2][1] - c[1][1]); l1, l2 = math.hypot(*e1), math.hypot(*e2)
    if min(l1, l2) < 1.9: return
    (ax, az), L, W = ((e1[0] / l1, e1[1] / l1), l1, l2) if l1 >= l2 else ((e2[0] / l2, e2[1] / l2), l2, l1)
    cx, cz = r.centroid.x, r.centroid.y; nx, nz = -az, ax
    if W < 3.9:                                   # a strip beside the road: cars one behind the other
        n = int((L - 0.6) // 5.7)
        for k in range(n): u = (k - (n - 1) / 2) * 5.7; add(cx + ax * u, cz + az * u, ax, az, lid)
        return
    rows = []; v = -W / 2 + 2.5; k = 0
    if W < 7.4: rows = [0.0]
    else:
        while v < W / 2 - 2.3: rows.append(v); v += 5.0 if k % 2 == 0 else 5.0 + 6.2; k += 1
    for ri, v in enumerate(rows):
        n = int((L - 0.5) // 2.55); s = 1 if ri % 2 == 0 else -1
        for k in range(n): u = (k - (n - 1) / 2) * 2.55; add(cx + ax * u + nx * v, cz + az * u + nz * v, nx * s, nz * s, lid)

out = []; stats = {'lots': 0, 'aisle': 0, 'space': 0, 'grid': 0, 'kinds': [0, 0, 0]}
for lid, P, tg in lots:
    stats['lots'] += 1
    c = P.representative_point(); acc = tg.get('access', '')
    kind = 2 if (shopP.contains(c) or acc == 'customers') else 1 if (workP.contains(c) or (acc == 'private' and workU.distance(c) < 80)) else 0
    Pin = P.buffer(0.35); placed = []; cells = {}
    near = [roads[i] for i in RT.query(P.buffer(14))]
    blocked = unary_union([r[0].buffer(r[3]) for r in near]) if near else None; blockedP = prep(blocked) if blocked is not None else None
    def add(x, z, tx, tz, lid, how='grid', L=4.5, check_road=True):
        g = rect(x, z, tx, tz, L / 2, 1.05)
        if not Pin.contains(g): return False
        if check_road and blockedP is not None and blockedP.intersects(g): return False
        ci, cj = int(x // 6), int(z // 6)
        for a in (-1, 0, 1):
            for b in (-1, 0, 1):
                for q in cells.get((ci + a, cj + b), ()):
                    if q.intersects(g): return False
        cells.setdefault((ci, cj), []).append(g)
        yaw = math.atan2(tx, tz) + (math.pi if h01(lid, round(x), round(z), 'f') < (0.3 if how == 'aisle' else 0.5) else 0) + (h01(lid, round(x, 1), round(z, 1), 'j') - 0.5) * 0.05
        out.append([round(x * 10), round(z * 10), round((yaw % (2 * math.pi)) * 1000), kind * 1000 + int(h01(lid, round(x, 1), round(z, 1), 'c') * 1000)]); stats[how] += 1; stats['kinds'][kind] += 1
        return True
    for i in (ST.query(P.buffer(2)) if ST is not None else []):       # 1. single bays drawn on the map keep their place (added below)
        cells.setdefault((int(spaces[i].centroid.x // 6), int(spaces[i].centroid.y // 6)), []).append(spaces[i].buffer(0.1))
    # 2. bays at right angles on both sides of the lanes that run through the lot or along it
    lanes = []
    for line, hw, svc, half in near:
        part = line.intersection(P.buffer(half + 6.5))
        for seg in (part.geoms if hasattr(part, 'geoms') else [part]):
            if seg.geom_type == 'LineString' and seg.length > 4: lanes.append((seg, half, hw == 'service'))
    lanes.sort(key=lambda l: (not l[2], -l[0].length))
    for seg, half, _ in lanes:
        n = int(seg.length // 2.55)
        for k in range(n):
            s = (seg.length - n * 2.55) / 2 + (k + 0.5) * 2.55; a = seg.interpolate(max(0, s - 0.6)); b = seg.interpolate(min(seg.length, s + 0.6)); l = math.hypot(b.x - a.x, b.y - a.y) or 1; tx, tz = (b.x - a.x) / l, (b.y - a.y) / l; p = seg.interpolate(s)
            for side in (1, -1):
                nx, nz = -tz * side, tx * side; d = half + 0.45 + 2.25
                add(p.x + nx * d, p.y + nz * d, nx, nz, lid, 'aisle')
    # 3. what is left away from any lane: plain rows
    rest = P.buffer(-0.3)
    if lanes: rest = rest.difference(unary_union([l[0].buffer(l[1] + 5.6) for l in lanes]))
    for piece in (rest.geoms if hasattr(rest, 'geoms') else [rest]):
        if piece.geom_type == 'Polygon' and piece.area > (60 if lanes else 12): grid_fill(piece, lid, add)
for sp in spaces:
    c = sp.centroid
    if not CITY.contains(c): continue
    r = sp.minimum_rotated_rectangle; cc = list(r.exterior.coords)[:4]; e1 = (cc[1][0] - cc[0][0], cc[1][1] - cc[0][1]); e2 = (cc[2][0] - cc[1][0], cc[2][1] - cc[1][1]); l1, l2 = math.hypot(*e1), math.hypot(*e2)
    if min(l1, l2) < 1.6: continue
    ax, az = (e1[0] / l1, e1[1] / l1) if l1 >= l2 else (e2[0] / l2, e2[1] / l2); kind = 2 if shopP.contains(c) else 1 if workP.contains(c) else 0
    yaw = math.atan2(ax, az) + (math.pi if h01('sp', round(c.x), round(c.y)) < 0.5 else 0)
    out.append([round(c.x * 10), round(c.y * 10), round((yaw % (2 * math.pi)) * 1000), kind * 1000 + int(h01('sp', round(c.x, 1), round(c.y, 1), 'c') * 1000)]); stats['space'] += 1; stats['kinds'][kind] += 1
F = json.load(open(os.path.join(SITE, 'data/furniture.json'))); old = len(F['parked']) // 4
F['parked'] = [v for q in out for v in q]
open(os.path.join(SITE, 'data/furniture.json'), 'w').write(json.dumps(F, separators=(',', ':')))
print(stats, 'places', len(out), 'before', old)
