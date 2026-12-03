# Exact boundary of Karviná and of its nine parts (části obce) from the RÚIAN register (ČÚZK, CC BY 4.0).
#   python3 -I boundary_build.py "<folder with the RÚIAN shapefiles: OBEC_P, ZSJ_P, SO_B, CO_B>"   ->  site/data/boundaries.json
# The register has polygons for the municipality and for the basic settlement units (ZSJ), not for the parts of the municipality.
# A part is the union of its settlement units; a unit belongs to the part most of its numbered buildings are registered in
# (units without such buildings: the only part of their cadastral area). One unit, Ráj-východ, is shared by Ráj and Mizerov:
# it is divided along the line between the buildings of the two parts.
import sys, os, json, math, struct, datetime
from collections import Counter, defaultdict
from pyproj import Transformer
from shapely.geometry import Polygon, Point, MultiPoint, LineString, MultiLineString
from shapely.ops import unary_union, voronoi_diagram, linemerge
from shapely.strtree import STRtree

D = sys.argv[1]
LAT0, LON0 = 49.85415, 18.54140
KZ = 6378137 * math.pi / 180; KX = KZ * math.cos(math.radians(LAT0))
T = Transformer.from_crs(5514, 4326, always_xy=True)

def dbf(path):
    b = open(path, 'rb').read(); n, hl, rl = struct.unpack('<IHH', b[4:12]); fields = []; o = 32
    while b[o] != 0x0D: fields.append((b[o:o+11].split(b'\0')[0].decode(), b[o+16])); o += 32
    rows = []
    for i in range(n):
        r = b[hl + i*rl: hl + (i+1)*rl]; p = 1; row = {}
        for name, l in fields: row[name] = r[p:p+l].decode('cp1250', 'replace').strip(); p += l
        rows.append(row)
    return rows
def shp(path):
    b = open(path, 'rb').read(); o = 100; out = []
    while o < len(b):
        _, clen = struct.unpack('>II', b[o:o+8]); rec = b[o+8:o+8+clen*2]; o += 8 + clen*2; st = struct.unpack('<I', rec[:4])[0]
        if st in (5, 15, 25):
            nparts, npts = struct.unpack('<II', rec[36:44]); parts = list(struct.unpack('<%dI' % nparts, rec[44:44+4*nparts])) + [npts]
            pts = struct.unpack('<%dd' % (npts*2), rec[44+4*nparts:44+4*nparts+16*npts]); out.append([[(pts[2*k], pts[2*k+1]) for k in range(parts[i], parts[i+1])] for i in range(nparts)])
        elif st in (1, 11, 21): out.append(struct.unpack('<dd', rec[4:20]))
        else: out.append(None)
    return out
def poly(rings):
    outs, holes = [], []
    for r in rings: (outs if sum(r[i][0] * r[i+1][1] - r[i+1][0] * r[i][1] for i in range(len(r) - 1)) < 0 else holes).append(r)
    return unary_union([Polygon(o, [h for h in holes if Polygon(o).contains(Point(h[0]))]) for o in outs])
def local(x, y):
    lon, lat = T.transform(x, y); return (lon - LON0) * KX, -(lat - LAT0) * KZ

city = poly(shp(D + '/OBEC_P.shp')[0])
zr = dbf(D + '/ZSJ_P.dbf'); zg = [poly(g) for g in shp(D + '/ZSJ_P.shp')]
sr = dbf(D + '/SO_B.dbf'); sg = shp(D + '/SO_B.shp'); CO = {r['KOD']: r['NAZEV'] for r in dbf(D + '/CO_B.dbf')}
tree = STRtree(zg); votes = defaultdict(Counter); inside = defaultdict(list)
for r, p in zip(sr, sg):
    if not r['COBCE_KOD']: continue
    pt = Point(p)
    for i in tree.query(pt):
        if zg[i].contains(pt): votes[i][r['COBCE_KOD']] += 1; inside[i].append((pt, r['COBCE_KOD'])); break
byku = defaultdict(Counter)
for i, r in enumerate(zr):
    for k, n in votes[i].items(): byku[r['KATUZE_KOD']][k] += n
pieces = defaultdict(list); notes = []
for i, r in enumerate(zr):
    v = votes[i]; tot = sum(v.values())
    if not tot: k = byku[r['KATUZE_KOD']].most_common(1)[0][0]; pieces[k].append(zg[i]); notes.append(f"{r['NAZEV']}: no numbered buildings -> {CO[k]}"); continue
    top = v.most_common(2)
    if len(top) > 1 and top[1][1] >= 0.1 * tot:
        # shared by two parts: each building's surroundings (Voronoi cell) go with its part
        cells = voronoi_diagram(MultiPoint([p for p, _ in inside[i]]), envelope=zg[i].envelope.buffer(200)); pts = inside[i]; pt_tree = STRtree([p for p, _ in pts]); sub = defaultdict(list)
        for c in cells.geoms: j = pt_tree.nearest(c.representative_point()); sub[pts[j][1]].append(c)
        for k, cs in sub.items():
            if k not in (top[0][0], top[1][0]): k = top[0][0]
            g = unary_union(cs).intersection(zg[i]); pieces[k].append(g)
        notes.append(f"{r['NAZEV']}: divided between " + ' and '.join(f"{CO[k]} ({n})" for k, n in top)); continue
    pieces[top[0][0]].append(zg[i])
parts = {}
for k, gs in pieces.items():
    g = unary_union(gs)
    # crumbs of the division (a few houses of one part among the other's) join the part around them
    if g.geom_type == 'MultiPolygon':
        big = max(g.geoms, key=lambda q: q.area); parts[k] = big
        for q in g.geoms:
            if q is not big: parts.setdefault('_crumbs', []).append((k, q)) if q.area < 30000 else parts.__setitem__(k, unary_union([parts[k], q]))
    else: parts[k] = g
for k0, q in parts.pop('_crumbs', []):
    best = max((k for k in parts if k != k0), key=lambda k: parts[k].buffer(1).intersection(q.buffer(1)).area); parts[best] = unary_union([parts[best], q])
print('parts:', {CO[k]: round(g.area / 1e6, 2) for k, g in parts.items()}, 'sum', round(sum(g.area for g in parts.values()) / 1e6, 2), 'city', round(city.area / 1e6, 2))
for n in notes: print('  ', n)

def enc(coords):
    out = []; px = pz = 0
    for x, y in coords:
        lx, lz = local(x, y); ix, iz = round(lx * 10), round(lz * 10)
        if out and ix == px and iz == pz: continue
        out += [ix - px, iz - pz]; px, pz = ix, iz
    return out
def rings(g, tol):
    g = g.simplify(tol, preserve_topology=True); gs = g.geoms if g.geom_type == 'MultiPolygon' else [g]
    return [enc(r.coords) for q in gs for r in [q.exterior, *q.interiors]]
# borders between the parts, without the stretches that run along the city boundary
lines = []; ks = sorted(parts)
for i, a in enumerate(ks):
    for b in ks[i + 1:]:
        sh = parts[a].intersection(parts[b]); segs = [q for q in (sh.geoms if hasattr(sh, 'geoms') else [sh]) if q.geom_type in ('LineString', 'MultiLineString') and q.length > 0]
        if not segs: continue
        u = unary_union(segs); m = linemerge(u) if u.geom_type == 'MultiLineString' else u; ls = [l for l in (m.geoms if hasattr(m, 'geoms') else [m]) if l.length > 5]; lines += ls
        print(f'   border {CO[a]} / {CO[b]}: {sum(l.length for l in ls) / 1000:.2f} km in {len(ls)} lines')
out = {
    'src': 'RÚIAN © ČÚZK, CC BY 4.0', 'date': datetime.date.fromtimestamp(os.path.getmtime(D + '/OBEC_P.shp')).isoformat(),
    'city': rings(city, 0.25), 'inner': [enc(l.simplify(0.35).coords) for l in lines],
    'parts': [{'n': CO[k], 'km2': round(g.area / 1e6, 2), 'p': [round(v) for v in local(*g.representative_point().coords[0])], 'c': [round(v) for v in local(*max((g.geoms if g.geom_type == 'MultiPolygon' else [g]), key=lambda q: q.area).centroid.coords[0])], 'r': rings(g, 1.5)} for k, g in sorted(parts.items(), key=lambda kv: CO[kv[0]])],
}
js = json.dumps(out, ensure_ascii=False, separators=(',', ':')); open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'site/data/boundaries.json'), 'w').write(js)
print('city points', sum(len(r) // 2 for r in out['city']), 'inner lines', len(out['inner']), 'points', sum(len(r) // 2 for r in out['inner']), 'km', round(sum(l.length for l in lines) / 1000, 1), 'bytes', len(js.encode()))
