#!/usr/bin/env python3
"""Cadastral building outlines (ČÚZK INSPIRE Buildings, from RÚIAN/ISKN) -> /tmp/cad.json
usage: python3 -I inspire.py "INSPIRE Karvina.xml" site/data out.json
Keeps buildings inside the municipal boundary used by the model and borrows kind/colours from
the overlapping OpenStreetMap building where there is one."""
import json, math, re, sys
import numpy as np
from shapely.geometry import Polygon, shape
from shapely.strtree import STRtree
import shapely

src, ddir, out = sys.argv[1:4]
LAT0, LON0, R = 49.85415, 18.54140, 6378137.0
KX = R * math.cos(math.radians(LAT0)) * math.pi / 180; KZ = R * math.pi / 180
Q = 10
def loc(lat, lon): return ((lon - LON0) * KX, -(lat - LAT0) * KZ)
def dec(r):
    o, px, pz = [], 0, 0
    for k in range(0, len(r), 2): px += r[k]; pz += r[k + 1]; o.append((px / Q, pz / Q))
    return o

meta = json.load(open(f'{ddir}/meta.json'))
bnd = meta.get('boundary')
boundary = None
if bnd:
    rings = [bnd] if isinstance(bnd[0], int) else bnd
    try:
        polys = [Polygon(dec(r) if isinstance(r[0], int) else r) for r in rings]
        boundary = shapely.union_all([p.buffer(0) for p in polys]).buffer(30)
    except Exception: boundary = None

B = json.load(open(f'{ddir}/buildings.json'))
osm = []
for i in range(len(B['h'])):
    try:
        r = [dec(x) for x in B['rings'][i]]; p = Polygon(r[0], r[1:]).buffer(0)
        if not p.is_empty: osm.append((p, i))
    except Exception: pass
tree = STRtree([p for p, _ in osm])

s = open(src, encoding='utf-8').read()
USE = {'residential': 'res', 'individualResidence': 'res', 'collectiveResidence': 'res', 'commerceAndServices': 'com', 'office': 'com',
       'trade': 'com', 'industrial': 'ind', 'agriculture': 'ind', 'publicServices': 'pub', 'ancillary': 'anc'}
cad = []
for m in re.finditer(r'<bu-ext2d:Building gml:id="([^"]+)">(.*?)</bu-ext2d:Building>', s, re.S):
    bid, body = m.group(1), m.group(2)
    if 'ConditionOfConstructionValue/functional' not in body and 'conditionOfConstruction' in body and 'functional' not in body: continue
    g = re.search(r'<bu-base:geometry>(.*?)</bu-base:geometry>', body, re.S)
    if not g: continue
    def ring(txt):
        v = list(map(float, txt.split())); return [loc(v[k], v[k + 1]) for k in range(0, len(v), 2)]
    ext = re.search(r'<gml:exterior>.*?<gml:posList>(.*?)</gml:posList>', g.group(1), re.S)
    if not ext: continue
    holes = [ring(t) for t in re.findall(r'<gml:interior>.*?<gml:posList>(.*?)</gml:posList>', g.group(1), re.S)]
    try: p = Polygon(ring(ext.group(1)), holes).buffer(0)
    except Exception: continue
    if p.is_empty or p.area < 4: continue
    if p.geom_type == 'MultiPolygon': p = max(p.geoms, key=lambda q: q.area)
    if boundary is not None and not boundary.intersects(p): continue
    use = re.search(r'CurrentUseValue/([A-Za-z]+)/', body)
    fl = re.search(r'<bu-base:numberOfFloorsAboveGround>(\d+)<', body)
    nm = re.search(r'<gn:text>(.*?)</gn:text>', body)
    cad.append({'id': bid, 'p': p, 'use': USE.get(use.group(1), 'oth') if use else 'oth', 'fl': int(fl.group(1)) if fl else None, 'name': nm.group(1) if nm else ''})
print('cadastral buildings', len(cad))

res = []
for c in cad:
    p = c['p']; best, bo = None, 0.0
    for k in tree.query(p):
        q, i = osm[k]
        try: ov = p.intersection(q).area
        except Exception: continue
        if ov > bo: bo, best = ov, i
    a = p.area
    if best is not None and bo > 0.3 * a:
        kind, wc, rc, seed = B['kind'][best], B['wc'][best], B['rc'][best], B['seed'][best]
        lv = B['lv'][best]; tilt = (B.get('tilt') or {}).get(str(best))
    else:
        u = c['use']; fl = c['fl'] or 1
        kind = {'res': 1 if (a > 160 and fl >= 3) else 0, 'com': 2, 'ind': 3, 'pub': 5, 'anc': 4}.get(u, 4 if a < 60 else 0)
        h = int(c['id'][3:]) if c['id'][3:].isdigit() else hash(c['id'])
        wc = None; rc = None; seed = h % 999; lv = 30; tilt = None
    ext = [list(map(lambda v: round(v, 2), xy)) for xy in p.exterior.coords[:-1]]
    holes = [[list(map(lambda v: round(v, 2), xy)) for xy in r.coords[:-1]] for r in p.interiors]
    res.append({'id': c['id'], 'ext': ext, 'holes': holes, 'kind': kind, 'wc': wc, 'rc': rc, 'seed': seed, 'lv': lv, 'fl': c['fl'], 'use': c['use'], 'osm': best if (best is not None and bo > 0.3 * a) else None, 'tilt': tilt})
json.dump(res, open(out, 'w'))
print('written', len(res), 'matched to OSM', sum(1 for r in res if r['osm'] is not None))
