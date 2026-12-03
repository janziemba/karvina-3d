#!/usr/bin/env python3
"""Reconstruct building volumes with real roof geometry (LoD2-like) from
- cadastral outlines (inspire.py -> cad.json) plus OSM buildings the cadastre lacks,
- ČÚZK DMP OK image-correlation surface minus DMR 5G terrain (0.5 m nDSM pack),
- the aerial photo to ignore tree crowns over roofs.
Roof = planar faces found by region growing on the height grid, each face triangulated with its
own plane; walls follow the roof edge; vertical step faces close height jumps between faces.
usage: python3 -I roofs.py cad.json osm_buildings.json ndsm.bin site/data/bmesh.bin
"""
import io, json, math, struct, sys, os
import numpy as np
from PIL import Image
from pyproj import Transformer
from scipy import ndimage
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components
import shapely
from shapely.geometry import Polygon, LineString, shape, MultiPolygon
from rasterio import features
from affine import Affine
import mapbox_earcut as earcut

cad_path, osm_path, pack_path, out_path = sys.argv[1:5]
LAT0, LON0, R = 49.85415, 18.54140, 6378137.0
KX = R * math.cos(math.radians(LAT0)) * math.pi / 180; KZ = R * math.pi / 180
Q = 10; CELL = 0.5; CH = 600

# ---------------------------------------------------------------- nDSM tiles
data = open(pack_path, 'rb').read()
hl = struct.unpack('<I', data[:4])[0]; hdr = json.loads(data[4:4 + hl]); base = 4 + hl
TN, TCELL, TILE = hdr['N'], hdr['cell'], hdr['tile']
tiles = {}
for it in hdr['items']:
    _, tx, ty = it['name'][:-4].split('_')
    tiles[(int(tx), int(ty))] = (it['off'], it['len'])
_tc = {}
def tile(key):
    if key not in _tc:
        if key not in tiles: _tc[key] = None
        else:
            off, ln = tiles[key]
            v = np.asarray(Image.open(io.BytesIO(data[base + off: base + off + ln])).convert('L')).astype(np.float32)
            _tc[key] = np.where(v < 192, v / 4, 48 + (v - 192) * 2)
        if len(_tc) > 24: _tc.pop(next(iter(_tc)))
    return _tc[key]
to_krovak = Transformer.from_crs(4326, 5514, always_xy=True)
def ndsm(x, z):
    X, Y = to_krovak.transform(LON0 + x / KX, LAT0 - z / KZ)
    tx = np.floor(X / TILE).astype(int); ty = np.floor(Y / TILE).astype(int)
    col = (X - tx * TILE) / TCELL - 0.5; row = ((ty + 1) * TILE - Y) / TCELL - 0.5
    out = np.full(len(x), np.nan, np.float32)
    for key in set(zip(tx.tolist(), ty.tolist())):
        t = tile(key)
        if t is None: continue
        m = (tx == key[0]) & (ty == key[1])
        c = np.clip(col[m], 0, TN - 1.001); r = np.clip(row[m], 0, TN - 1.001)
        c0 = c.astype(int); r0 = r.astype(int); fc = c - c0; fr = r - r0
        out[m] = t[r0, c0] * (1 - fc) * (1 - fr) + t[r0, c0 + 1] * fc * (1 - fr) + t[r0 + 1, c0] * (1 - fc) * fr + t[r0 + 1, c0 + 1] * fc * fr
    return out

# ---------------------------------------------------------------- aerial photo: tree crowns
SITE = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'site')
ODIR = os.path.join(SITE, 'ortho')
_oc = {}
def veg(x, z):
    out = np.zeros(len(x), bool)
    ci = np.floor(x / 1024).astype(int); cj = np.floor(z / 1024).astype(int)
    for key in set(zip(ci.tolist(), cj.tolist())):
        if key not in _oc:
            f = os.path.join(ODIR, f'c_{key[0]}_{key[1]}.webp')
            _oc[key] = np.asarray(Image.open(f).convert('RGB')).astype(np.int16) if os.path.exists(f) else None
        im = _oc[key]
        if im is None: continue
        m = (ci == key[0]) & (cj == key[1])
        px = np.clip((x[m] - key[0] * 1024).astype(int), 0, im.shape[1] - 1); pz = np.clip((z[m] - key[1] * 1024).astype(int), 0, im.shape[0] - 1)
        rgb = im[pz, px]; r, g, b = rgb[:, 0], rgb[:, 1], rgb[:, 2]
        out[m] = (g > r + 6) & (g > b + 4) & (g * 3 > (r + g + b) * 1.08)
    return out

# ---------------------------------------------------------------- inputs
def dec(r):
    o, px, pz = [], 0, 0
    for k in range(0, len(r), 2): px += r[k]; pz += r[k + 1]; o.append((px / Q, pz / Q))
    return o
WALL = {0: [0xe9dcc0, 0xf0e2b8, 0xe8cfa5, 0xdcc9a8, 0xefe6d2, 0xe5d0b5, 0xd8c4a0, 0xe3d9c3], 1: [0xe8d9a8, 0xe3c9a0, 0xd9d4c8, 0xcfd8c6, 0xefe3c6, 0xc9d3da],
        2: [0xd8d8d4, 0xcfd3d6, 0xe4ddd2], 3: [0xb9b6ae, 0xa9a8a2, 0xc4bfb2], 4: [0xb8b2a6, 0xa8a296, 0xc9c0b0], 5: [0xe9d9a6, 0xe6dcc8, 0xe0cba8], 6: [0xefe8da], 7: [0x9a9a98]}
ROOFP = [0x8e3a28, 0x9c4430, 0x7a3324, 0x6b3a2e, 0x4a4643, 0x3d3b3a, 0x5a3a2c, 0x8a4a32]
ROOFF = [0x6f6d69, 0x7b7975, 0x4f4e4c, 0x8f8d87, 0x5d5b58, 0xa19d94]
# ---------------------------------------------------------------- local architecture palettes
# chosen from public photos of Karviná (Wikimedia Commons): pastel classicist houses round the Fryštát
# square, ochre/salmon 1950s blocks in Nové Město, renovated panel estates, white villas with dark roofs,
# dark red-brick mine buildings and colliery houses, white baroque churches
META = json.load(open(os.path.join(SITE, 'data', 'meta.json')))
PLACES = [(p['x'], p['z'], p['n']) for p in META['places'] if p['p'] in ('suburb', 'village', 'neighbourhood', 'town', 'hamlet')]
H = lambda *a: [int(x[1:], 16) for x in a]
PAL = {
 'core':   H('#f2ead8', '#efe0b0', '#f0d5c0', '#e8d8a8', '#dde4d0', '#f4f1ea', '#e9c9a8', '#d8dde2', '#f0e6c4', '#e6d2b8'),
 'sorela': H('#e0c9a0', '#d9b98c', '#e8d4b0', '#d7a98c', '#c9a07a', '#e6dcc8', '#dcc6a4', '#cfae8a'),
 'panel':  H('#e8e6e0', '#dcdad4', '#ece4cf', '#d8dde0', '#e4e0d4', '#d6d9cf'),
 'house':  H('#f2efe8', '#ece6d6', '#e9dcc0', '#e4d8c8', '#efe3c8', '#dcd8cc', '#f0e8dc', '#e2d4bc'),
 'brick':  H('#9a4a36', '#8a4030', '#a8583e', '#7a3e2e'),
 'mine':   H('#6e3e30', '#7a4a38', '#5e3a2e', '#8a5a44'),
 'conc':   H('#b9b6ae', '#a9a8a2', '#c4bfb2', '#9ea5a8'),
 'public': H('#d98c6c', '#c97a5e', '#e8d4b0', '#efe6d0', '#dca07e'),
 'church': H('#f4f2ec', '#f1ece0'),
}
ROOF_RED = H('#a24a32', '#8e3a28', '#7a3324', '#9c4430'); ROOF_DARK = H('#4a3a32', '#3d3b3a', '#5a3a2c', '#4a4643', '#55524e')
def district(x, z):
    if math.hypot(x - 10, z - 20) < 380: return 'core'
    best = min(PLACES, key=lambda p: (p[0] - x) ** 2 + (p[1] - z) ** 2)
    return best[2]
def style(b):
    c = b['poly'].centroid; d = district(c.x, c.y); k = b['kind']; r = (b['seed'] * 7919) % 1000 / 1000
    pick = lambda pal: pal[int(r * 997) % len(pal)]
    if k == 6: return pick(PAL['church']), pick(ROOF_DARK)
    if k == 3: return (pick(PAL['mine']) if r < 0.55 else pick(PAL['conc'])), pick(ROOF_DARK)
    if k == 4: return (pick(PAL['brick']) if r < 0.25 else pick(PAL['conc'])), pick(ROOF_DARK)
    if d == 'core': return pick(PAL['core']), (pick(ROOF_RED) if r < 0.7 else pick(ROOF_DARK))
    if k == 5: return pick(PAL['public']), pick(ROOF_RED if r < 0.5 else ROOF_DARK)
    if k == 1: return (pick(PAL['sorela']) if d in ('Nové Město', 'Fryštát', 'Karviná') else pick(PAL['panel'])), pick(ROOF_DARK if r < 0.6 else ROOF_RED)
    if k == 2: return pick(PAL['panel'] + PAL['sorela']), pick(ROOF_DARK)
    colliery = d in ('Doly', 'Ráj', 'Staré Město', 'Lázně Darkov', 'Louky', 'Darkov')
    if colliery and r < 0.3: return pick(PAL['brick']), pick(ROOF_RED)
    return pick(PAL['house']), (pick(ROOF_DARK) if r < 0.6 else pick(ROOF_RED))

cad = json.load(open(cad_path))
O = json.load(open(osm_path))
blds = []
for c in cad:
    blds.append({'poly': Polygon(c['ext'], c['holes']).buffer(0), 'kind': c['kind'], 'wc': c['wc'], 'rc': c['rc'], 'seed': c['seed'], 'lv': c['lv'] or 30, 'fl': c['fl'], 'tilt': c['tilt']})
cad_union = shapely.STRtree([b['poly'] for b in blds])
extra = 0
for i in range(len(O['h'])):
    try:
        r = [dec(x) for x in O['rings'][i]]; p = Polygon(r[0], r[1:]).buffer(0)
    except Exception: continue
    if p.is_empty or p.area < 6 or O['mh'][i] > 5: continue
    ov = sum(p.intersection(blds[k]['poly']).area for k in cad_union.query(p))
    if ov > 0.3 * p.area: continue
    blds.append({'poly': p, 'kind': O['kind'][i], 'wc': O['wc'][i], 'rc': O['rc'][i], 'seed': O['seed'][i], 'lv': O['lv'][i], 'fl': None, 'tilt': (O.get('tilt') or {}).get(str(i)), 'oh': O['h'][i] / 10 + O['rh'][i] / 10})
    extra += 1
# ---- colours measured on public photographs (Wikimedia Commons, geotagged in Karviná): photo_colours.json holds
# [x, z, is_object_position, photos, [r, g, b] wall or None, [r, g, b] roof or None] per 25 m cell
PHOTO = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'photo_colours.json')
if os.path.exists(PHOTO):
    import colorsys
    def tone(c, lo, hi, smax):
        h, sat, v = colorsys.rgb_to_hsv(c[0] / 255, c[1] / 255, c[2] / 255); r, g, b_ = colorsys.hsv_to_rgb(h, min(sat, smax), min(max(v, lo), hi)); return [r * 255, g * 255, b_ * 255]
    def blend(old, new, w):
        o = new if old is None else [(old >> 16) & 255, (old >> 8) & 255, old & 255]; m = [int(round(o[i] * (1 - w) + new[i] * w)) for i in range(3)]; return (m[0] << 16) | (m[1] << 8) | m[2]
    cells = json.load(open(PHOTO)); tree_ = shapely.STRtree([b['poly'] for b in blds]); hit = set()
    cells.sort(key=lambda c: c[2])           # camera positions first, exact object positions last (they win)
    for x, z, o, n, wall, roof in cells:
        pt = shapely.Point(x, z); cand = [k for k in tree_.query(pt.buffer(20 if o else 48)) if blds[k]['poly'].area > 45]
        cand.sort(key=lambda k: blds[k]['poly'].distance(pt))
        for k in cand[: (1 if o else 2)]:
            b = blds[k]; w = (0.85 if o else 0.5) * min(1, 0.6 + 0.2 * n)
            if wall: sat_ = (max(wall) - min(wall)) / max(max(wall), 1); b['wc'] = blend(b['wc'], tone(wall, 0.5 if sat_ > 0.32 else 0.72, 0.93, 0.6), w)      # photos in shade read too dark: plaster is kept light, brick is not
            if roof: b['rc'] = blend(b['rc'], tone(roof, 0.22, 0.62, 0.75), w)
            hit.add(k)
    print('photo colours:', len(cells), 'cells ->', len(hit), 'buildings')
RADIUS = float(sys.argv[5]) if len(sys.argv) > 5 else 0
if RADIUS: blds = [b for b in blds if b['poly'].centroid.distance(shapely.Point(0, 0)) < RADIUS]
print('buildings', len(blds), 'of which OSM-only', extra)

# ---------------------------------------------------------------- reconstruction
chunks = {}
def chunk(x, z):
    k = (math.floor(x / CH), math.floor(z / CH))
    if k not in chunks: chunks[k] = {'pos': [], 'u': [], 'seed': [], 'kind': [], 'col': [], 'lvh': [], 'top': [], 'idx': []}
    return chunks[k]
index = []
st = {'flat': 0, 'faces': 0, 'nodata': 0, 'tris': 0}

def plane_fit(x, z, h):
    A = np.c_[x, z, np.ones_like(x)]
    sol, *_ = np.linalg.lstsq(A, h, rcond=None)
    return sol

def emit_building(b, faces, walls, steps, top):
    """faces: list of (coords2d ext, holes, plane); walls: list of (x0,z0,x1,z1,y0a,y0b?, ya, yb, u0, u1)"""
    p = b['poly']; cx, cz = p.centroid.x, p.centroid.y
    C = chunk(cx, cz)
    seed = (b['seed'] % 256) * 256 + ((int(cx * 7.3) * 73856093) ^ (int(cz * 7.3) * 19349663)) % 256; kind = b['kind']; lvh = b['lv'] / 10 if b['lv'] else 3.0
    wc_s, rc_s = style(b)
    wc = wc_s
    flatroof = all(abs(f[2][0]) < 0.08 and abs(f[2][1]) < 0.08 for f in faces)
    rc = ROOFF[b['seed'] % len(ROOFF)] if flatroof else rc_s
    tilt = math.tan(math.radians(b['tilt'])) if b.get('tilt') else 0
    def V(x, y, z, u, k, col, wt, el=0.0):
        C['pos'] += [x, y, z + y * tilt]; C['u'].append(u); C['seed'].append(seed); C['kind'].append(k); C['col'].append(col); C['lvh'].append(el); C['top'].append(wt)
        return len(C['u']) - 1
    hat = b.get('hat')
    for face in faces:
        ext, holes, pl = face[0], face[1], face[2]; fk = face[3] if len(face) > 3 else None
        rings = [ext] + holes
        verts = np.array([pt for r in rings for pt in r], dtype=np.float64)
        ends = np.cumsum([len(r) for r in rings]).astype(np.uint32)
        try: tri = earcut.triangulate_float64(verts, ends)
        except Exception: continue
        if len(tri) < 3: continue
        ids = [V(x, max(0.3, hat(x, z, fk) if (hat and fk is not None) else pl[0] * x + pl[1] * z + pl[2]), z, 0, -1, rc, top) for x, z in verts]
        for k in range(0, len(tri), 3):
            a_, b_, c_ = tri[k], tri[k + 1], tri[k + 2]
            ny = (verts[b_][1] - verts[a_][1]) * (verts[c_][0] - verts[a_][0]) - (verts[b_][0] - verts[a_][0]) * (verts[c_][1] - verts[a_][1])
            C['idx'] += ([ids[a_], ids[b_], ids[c_]] if ny > 0 else [ids[a_], ids[c_], ids[b_]])
        st['tris'] += len(tri) // 3
    tops = [max(w[4], w[5]) if not isinstance(w[4], tuple) else 0 for w in walls]
    eave = float(np.percentile(tops, 25)) if tops else top
    if flatroof: eave = max(tops) if tops else top
    for (x0, z0, x1, z1, ya, yb, u0, u1, k, outward, el) in walls + steps:
        lo0, hi0 = ya if isinstance(ya, tuple) else (0.0, ya)
        lo1, hi1 = yb if isinstance(yb, tuple) else (0.0, yb)
        if hi0 - lo0 < 0.05 and hi1 - lo1 < 0.05: continue
        col = wc
        wt = eave if k != 4 or el > 0 else max(hi0, hi1)
        if outward is None:
            L = math.hypot(x1 - x0, z1 - z0) or 1
            mx, mz = (x0 + x1) / 2 - (z1 - z0) / L * 0.08, (z0 + z1) / 2 + (x1 - x0) / L * 0.08
            outward = not p.contains(shapely.Point(mx, mz))
        a = V(x0, lo0, z0, u0, k, col, wt, el); bq = V(x1, lo1, z1, u1, k, col, wt, el); c = V(x1, hi1, z1, u1, k, col, wt, el); d = V(x0, hi0, z0, u0, k, col, wt, el)
        C['idx'] += ([a, bq, c, a, c, d] if outward else [a, c, bq, a, d, c])
        st['tris'] += 2

def ring_walls(ring, ccw_outer, region_of, kind, hat_=None):
    """split each footprint edge into <=1 m pieces; top follows the region plane under each piece"""
    out = []; u = 0.0
    pts = list(ring.coords)
    for (x0, z0), (x1, z1) in zip(pts[:-1], pts[1:]):
        L = math.hypot(x1 - x0, z1 - z0)
        if L < 1e-3: continue
        n = max(1, int(math.ceil(L / 1.0)))
        # one region per piece (decided at the piece middle); merge equal neighbours
        segs = []
        for k in range(n):
            t0, t1 = k / n, (k + 1) / n
            mx, mz = x0 + (x1 - x0) * (t0 + t1) / 2, z0 + (z1 - z0) * (t0 + t1) / 2
            r = region_of(mx, mz)
            if segs and segs[-1][2][1] == r[1]: segs[-1][1] = t1
            else: segs.append([t0, t1, r])
        for t0, t1, (pl, _k) in segs:
            ax, az = x0 + (x1 - x0) * t0, z0 + (z1 - z0) * t0
            bx, bz = x0 + (x1 - x0) * t1, z0 + (z1 - z0) * t1
            if hat_ is not None: ya, yb = max(0.3, hat_(ax, az, _k)), max(0.3, hat_(bx, bz, _k))
            else: ya = max(0.3, pl[0] * ax + pl[1] * az + pl[2]); yb = max(0.3, pl[0] * bx + pl[1] * bz + pl[2])
            out.append((ax, az, bx, bz, ya, yb, L * t0, L * t1, kind, None, L))
        u += L
    return out

def build(b):
    p = b['poly']
    if p.geom_type == 'MultiPolygon': p = max(p.geoms, key=lambda q: q.area); b['poly'] = p
    mnx, mnz, mxx, mxz = p.bounds
    x0, z0 = math.floor(mnx / CELL) * CELL - 2 * CELL, math.floor(mnz / CELL) * CELL - 2 * CELL
    nx, nz = int((mxx - x0) / CELL) + 3, int((mxz - z0) / CELL) + 3
    gx, gz = np.meshgrid(x0 + (np.arange(nx) + 0.5) * CELL, z0 + (np.arange(nz) + 0.5) * CELL)
    inside = shapely.contains_xy(p, gx, gz)
    if inside.sum() < 6: inside = shapely.contains_xy(p.buffer(0.4), gx, gz)
    H = np.full(gx.shape, np.nan, np.float32)
    if inside.sum():
        xs, zs = gx[inside], gz[inside]
        h = ndsm(xs, zs); h[veg(xs, zs)] = np.nan
        H[inside] = h
    valid = np.isfinite(H) & inside & (H > 1.5)
    fallback = b.get('oh') or ((b['fl'] or 1) * 3.0 + 0.6)
    if valid.sum() < max(4, 0.35 * inside.sum()):
        # nothing measurable (new, covered by trees, or gone): a simple prism
        st['nodata'] += 1
        return prism(b, fallback)
    # fill gaps (tree crowns, edges) from nearest valid cell, then de-noise
    idx = ndimage.distance_transform_edt(~valid, return_distances=False, return_indices=True)
    Hf = H[idx[0], idx[1]]
    Hm = ndimage.median_filter(Hf, size=3)
    Hm[~inside] = np.nan
    vals = Hm[inside]
    if np.percentile(vals, 85) - np.percentile(vals, 15) < 0.8 and p.area < 40000:
        st['flat'] += 1
        return prism(b, float(np.percentile(vals, 60)))
    # ---- region growing on slope + height continuity
    G = np.nan_to_num(Hm, nan=0.0)
    gzr, gxr = np.gradient(ndimage.gaussian_filter(G, 0.7), CELL)
    ids = np.arange(nx * nz).reshape(nz, nx)
    ok = inside
    def pairs(a, b_, ma, mb):
        m = ok[ma] & ok[mb] & (np.abs(gxr[ma] - gxr[mb]) < 0.16) & (np.abs(gzr[ma] - gzr[mb]) < 0.16) & (np.abs(Hm[ma] - Hm[mb]) < 0.45)
        return ids[ma][m], ids[mb][m]
    a1, b1 = pairs(None, None, (slice(None), slice(0, -1)), (slice(None), slice(1, None)))
    a2, b2 = pairs(None, None, (slice(0, -1), slice(None)), (slice(1, None), slice(None)))
    rows = np.r_[a1, a2]; cols = np.r_[b1, b2]
    g = coo_matrix((np.ones(len(rows)), (rows, cols)), shape=(nx * nz, nx * nz))
    nc, lab = connected_components(g, directed=False)
    lab = lab.reshape(nz, nx)
    lab[~inside] = -1
    cnt = np.bincount(lab[inside], minlength=nc)
    big = cnt >= max(10, 0.01 * inside.sum())
    keep = inside & big[np.where(lab >= 0, lab, 0)]
    if keep.sum() < 4:
        st['flat'] += 1
        return prism(b, float(np.percentile(vals, 60)))
    # unassigned cells (edges, noise, small bumps) join the nearest kept region; grow outside the footprint too
    near = ndimage.distance_transform_edt(~keep, return_distances=False, return_indices=True)
    L2 = lab[near[0], near[1]]
    planes = {}
    lo_h, hi_h = float(np.nanpercentile(vals, 1)) - 0.5, float(np.nanpercentile(vals, 99.5)) + 0.5
    for r in np.unique(L2[inside]):
        m = (L2 == r) & inside
        pl = plane_fit(gx[m], gz[m], Hm[m])
        if math.hypot(pl[0], pl[1]) > 1.9 and m.sum() < 0.3 * inside.sum():
            pl = np.array([0.0, 0.0, float(np.median(Hm[m]))])
        if abs(pl[0]) < 0.06 and abs(pl[1]) < 0.06:  # nearly level: make it exactly level
            pl = np.array([0.0, 0.0, float(np.median(Hm[m]))])
        planes[int(r)] = pl
    # merge neighbouring regions that lie on (almost) the same plane
    shapes_ = list(features.shapes(L2.astype(np.int32), mask=np.ones_like(inside), transform=Affine(CELL, 0, x0, 0, CELL, z0)))
    polys = {}
    for geom, val in shapes_:
        g_ = shape(geom)
        polys.setdefault(int(val), []).append(g_)
    keys = [k for k in polys if k in planes]
    geoms = [shapely.union_all(polys[k]) for k in keys]
    try: geoms = list(shapely.coverage_simplify(np.array(geoms, dtype=object), 0.6))
    except Exception: pass
    faces = []
    regs = []
    for k, g_ in zip(keys, geoms):
        c = g_.intersection(p)
        if c.is_empty: continue
        regs.append((k, c))
        for part in (c.geoms if hasattr(c, 'geoms') else [c]):
            if part.geom_type != 'Polygon' or part.area < 0.05: continue
            faces.append(([tuple(v) for v in part.exterior.coords[:-1]], [[tuple(v) for v in r.coords[:-1]] for r in part.interiors], planes[k], k))
    if not faces:
        return prism(b, float(np.percentile(vals, 60)))
    tree = shapely.STRtree([c for _, c in regs])
    def hat(x, z, k):
        own = planes[k]; ho = own[0] * x + own[1] * z + own[2]
        hs = [ho]
        for j in tree.query(shapely.Point(x, z).buffer(0.08)):
            kk = regs[int(j)][0]
            if kk == k: continue
            pl = planes[kk]; hs.append(pl[0] * x + pl[1] * z + pl[2])
        near = [h for h in hs if abs(h - ho) < 1.2]
        return float(min(hi_h, max(lo_h, sum(near) / len(near))))
    def region_of(x, z):
        pt = shapely.Point(x, z)
        j = tree.nearest(pt)
        k = regs[int(j)][0]
        return (planes[k], k)
    b['hat'] = hat
    walls = ring_walls(p.exterior, p.exterior.is_ccw is False, region_of, b['kind'], hat)
    for r in p.interiors: walls += ring_walls(r, r.is_ccw is True, region_of, b['kind'], hat)
    # vertical faces where two roof faces meet at different heights (towers, stepped wings, ridge gaps)
    steps = []
    for i in range(len(regs)):
        for j in range(i + 1, len(regs)):
            ki, ci = regs[i]; kj, cj = regs[j]
            if not ci.buffer(0.05).intersects(cj): continue
            line = ci.boundary.intersection(cj.buffer(0.05))
            for seg in (line.geoms if hasattr(line, 'geoms') else [line]):
                if seg.geom_type != 'LineString': continue
                cs = list(seg.coords)
                for (ax, az), (bx, bz) in zip(cs[:-1], cs[1:]):
                    pi, pj = planes[ki], planes[kj]
                    ha, hb = pi[0] * ax + pi[1] * az + pi[2], pi[0] * bx + pi[1] * bz + pi[2]
                    ga, gb = pj[0] * ax + pj[1] * az + pj[2], pj[0] * bx + pj[1] * bz + pj[2]
                    ha, hb = hat(ax, az, ki), hat(bx, bz, ki); ga, gb = hat(ax, az, kj), hat(bx, bz, kj)
                    if max(abs(ha - ga), abs(hb - gb)) < 0.25: continue
                    lo = (min(ha, ga), min(hb, gb)); hi = (max(ha, ga), max(hb, gb))
                    lower = cj if (ha + hb) > (ga + gb) else ci
                    L_ = math.hypot(bx - ax, bz - az) or 1
                    mx, mz = (ax + bx) / 2 - (bz - az) / L_ * 0.15, (az + bz) / 2 + (bx - ax) / L_ * 0.15
                    steps.append((ax, az, bx, bz, (lo[0], hi[0]), (lo[1], hi[1]), 0, L_, 4, bool(lower.contains(shapely.Point(mx, mz))), 0.0))
    top = float(np.nanpercentile(vals, 98))
    emit_building(b, faces, walls, steps, top)
    st['faces'] += 1
    index.append((p, top))

def prism(b, h):
    p = b['poly']; h = max(2.5, min(h, 200))
    pl = np.array([0.0, 0.0, h])
    region_of = lambda x, z: (pl, 0)
    walls = ring_walls(p.exterior, p.exterior.is_ccw is False, region_of, b['kind'])
    for r in p.interiors: walls += ring_walls(r, r.is_ccw is True, region_of, b['kind'])
    faces = [([tuple(v) for v in p.exterior.coords[:-1]], [[tuple(v) for v in r.coords[:-1]] for r in p.interiors], pl)]
    emit_building(b, faces, walls, [], h)
    index.append((p, h))

for n, b in enumerate(blds):
    try: build(b)
    except Exception as e:
        if st.get('err', 0) < 1: import traceback; traceback.print_exc(); st['err'] = st.get('err', 0) + 1
        try: prism(b, b.get('oh') or 6)
        except Exception: pass
    if n % 1000 == 0: print(n, st, flush=True)
print('done', st)

# ---------------------------------------------------------------- write binary
parts = []; table = []; off = 0
for (ci, cj), C in chunks.items():
    if not C['idx']: continue
    cx, cz = (ci + 0.5) * CH, (cj + 0.5) * CH
    pos = np.array(C['pos'], np.float64).reshape(-1, 3)
    P = np.empty((len(pos), 3), np.int16)
    P[:, 0] = np.round((pos[:, 0] - cx) * 10); P[:, 1] = np.round(np.clip(pos[:, 1], 0, 3200) * 10); P[:, 2] = np.round((pos[:, 2] - cz) * 10)
    U = np.round(np.mod(np.array(C['u']), 3000) * 10).astype(np.int16)
    S = np.array(C['seed'], np.uint16); K = np.array(C['kind'], np.int8)
    col = np.array(C['col'], np.uint32); RGB = np.stack([(col >> 16) & 255, (col >> 8) & 255, col & 255], 1).astype(np.uint8)
    LV = np.round(np.array(C['lvh']) * 10).clip(0, 32000).astype(np.int16); TP = np.round(np.array(C['top']) * 10).clip(0, 32000).astype(np.int16)
    I = np.array(C['idx'], np.uint32)
    blobs = [P.tobytes(), U.tobytes(), S.tobytes(), K.tobytes(), RGB.tobytes(), LV.tobytes(), TP.tobytes(), I.tobytes()]
    ent = {'cx': cx, 'cz': cz, 'nv': len(pos), 'ni': len(I), 'off': []}
    for bl in blobs:
        pad = (-off) % 4
        if pad: parts.append(b'\0' * pad); off += pad
        ent['off'].append(off); parts.append(bl); off += len(bl)
    table.append(ent)
idx_out = []
for p, top in index:
    ring = p.exterior.simplify(0.3)
    idx_out.append([round(top, 1)] + [round(v, 1) for xy in list(ring.coords)[:-1] for v in xy])
hdr = json.dumps({'chunks': table, 'index': idx_out, 'seed16': True, 'source': 'ČÚZK cadastre (INSPIRE BU) + DMP OK/DMR 5G + OSM'}).encode()
pad = (-(4 + len(hdr))) % 4
hdr += b' ' * pad
with open(out_path, 'wb') as f:
    f.write(struct.pack('<I', len(hdr))); f.write(hdr); f.write(b''.join(parts))
print('written', out_path, round(os.path.getsize(out_path) / 1e6, 1), 'MB', 'triangles', st['tris'])
