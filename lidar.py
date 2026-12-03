#!/usr/bin/env python3
"""Refine building volumes with ČÚZK laser-scan heights (nDSM = DMP 1G - DMR 5G).

usage: python3 -I lidar.py karvina-lidar.bin site/data/buildings.json
For every OSM footprint the normalised surface heights inside it are sampled on a 1 m grid:
- flat vs pitched roof, eave and ridge heights, ridge direction (gabled / hipped / pyramidal)
- higher parts (towers, taller wings, stair cores) become extra volumes with their own height
Buildings without laser data (built after the survey) keep their estimated shape.
"""
import io, json, math, struct, sys
import numpy as np
from PIL import Image
from pyproj import Transformer
from scipy import ndimage
import shapely
from shapely.geometry import Polygon

pack_path, bpath = sys.argv[1], sys.argv[2]
LAT0, LON0, R = 49.85415, 18.54140, 6378137.0
KX = R * math.cos(math.radians(LAT0)) * math.pi / 180
KZ = R * math.pi / 180
Q = 10

data = open(pack_path, 'rb').read()
hl = struct.unpack('<I', data[:4])[0]; hdr = json.loads(data[4:4 + hl]); base = 4 + hl
CELL, TILE, N = hdr['cell'], hdr['tile'], hdr['N']
tiles = {}
for it in hdr['items']:
    _, tx, ty = it['name'][:-4].split('_')
    v = np.asarray(Image.open(io.BytesIO(data[base + it['off']: base + it['off'] + it['len']])).convert('L')).astype(np.float32)
    tiles[(int(tx), int(ty))] = np.where(v < 192, v / 4, 48 + (v - 192) * 2)
print('tiles', len(tiles))

to_krovak = Transformer.from_crs(4326, 5514, always_xy=True)
def ndsm(x, z):
    """bilinear nDSM at local coords (arrays); NaN where no tile"""
    lon = LON0 + x / KX; lat = LAT0 - z / KZ
    X, Y = to_krovak.transform(lon, lat)
    tx = np.floor(X / TILE).astype(int); ty = np.floor(Y / TILE).astype(int)
    col = (X - tx * TILE) / CELL - 0.5; row = ((ty + 1) * TILE - Y) / CELL - 0.5
    out = np.full(len(x), np.nan, np.float32)
    for key in set(zip(tx.tolist(), ty.tolist())):
        t = tiles.get(key)
        m = (tx == key[0]) & (ty == key[1])
        if t is None: continue
        c = np.clip(col[m], 0, N - 1.001); r = np.clip(row[m], 0, N - 1.001)
        c0 = np.floor(c).astype(int); r0 = np.floor(r).astype(int); fc = c - c0; fr = r - r0
        c1 = np.minimum(c0 + 1, N - 1); r1 = np.minimum(r0 + 1, N - 1)
        out[m] = (t[r0, c0] * (1 - fc) * (1 - fr) + t[r0, c1] * fc * (1 - fr) + t[r1, c0] * (1 - fc) * fr + t[r1, c1] * fc * fr)
    return out

# aerial photo (site/ortho, 1 m/px chunks in local coordinates) to tell tree crowns from roofs
import os
ODIR = os.path.join(os.path.dirname(os.path.abspath(bpath)), '..', 'ortho')
_oc = {}
def photo_veg(x, z):
    out = np.zeros(len(x), bool)
    if not os.path.isdir(ODIR): return out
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

def dec(r):
    out, px, pz = [], 0, 0
    for k in range(0, len(r), 2):
        px += r[k]; pz += r[k + 1]; out.append((px / Q, pz / Q))
    return out
def enc(coords):
    out, px, pz = [], 0, 0
    for x, z in coords:
        ix, iz = int(round(x * Q)), int(round(z * Q)); out += [ix - px, iz - pz]; px, pz = ix, iz
    return out

B = json.load(open(bpath))
n0 = len(B['h'])
stats = {'lidar': 0, 'nodata': 0, 'flat': 0, 'pitched': 0, 'parts': 0, 'turned': 0}
extra = []
for i in range(n0):
    rings = [dec(r) for r in B['rings'][i]]
    try:
        poly = Polygon(rings[0], rings[1:])
        if not poly.is_valid: poly = poly.buffer(0)
    except Exception:
        continue
    if poly.is_empty or poly.area < 6: continue
    mnx, mnz, mxx, mxz = poly.bounds
    gx, gz = np.meshgrid(np.arange(math.floor(mnx) + 0.5, mxx, 1.0), np.arange(math.floor(mnz) + 0.5, mxz, 1.0))
    inside = shapely.contains_xy(poly, gx, gz)
    if inside.sum() < 4: continue
    xs, zs = gx[inside], gz[inside]
    h = ndsm(xs, zs)
    ok = np.isfinite(h)
    if ok.mean() < 0.6: stats['nodata'] += 1; continue
    h = np.where(ok, h, 0)
    base_h = B['mh'][i] / 10
    if np.percentile(h, 80) < 1.8 or base_h > 0.5:   # nothing standing here in the survey, or a raised part (keep OSM)
        stats['nodata'] += 1; continue
    stats['lidar'] += 1
    o = B['obb'][i]; cx, cz, hlen, hwid = o[0] / 10, o[1] / 10, o[2] / 10, o[3] / 10
    ang = B['ang'][i] / 1000
    ca, sa = math.cos(ang), math.sin(ang)
    u = (xs - cx) * ca + (zs - cz) * sa; v = -(xs - cx) * sa + (zs - cz) * ca
    dist = shapely.distance(poly.boundary, shapely.points(xs, zs))
    veg = photo_veg(xs, zs)
    core = (dist >= 1.0) & ~veg
    if core.sum() < max(3, 0.25 * len(h)): core = (dist >= 0.6) & ~veg
    if core.sum() < 3: core = ~veg if (~veg).sum() >= 3 else np.ones(len(h), bool)
    hc = h[core]
    p15, p50, p80, p85, p90 = np.percentile(hc, [15, 50, 80, 85, 90])
    main = core.copy()
    # --- higher parts: towers, taller wings
    if len(h) >= 40:
        thr = max(p50 + 4.0, p80 + 2.5)
        high = (h > thr) & core
        if high.sum() >= max(8, 0.03 * len(h)) and high.mean() < 0.6:
            grid = np.zeros(gx.shape, bool); grid[inside] = high
            lab, nl = ndimage.label(grid)
            idx_grid = np.full(gx.shape, -1); idx_grid[inside] = np.arange(len(h))
            for k in range(1, nl + 1):
                cells = idx_grid[lab == k]; cells = cells[cells >= 0]
                if len(cells) < 6: continue
                px, pz, ph = xs[cells], zs[cells], h[cells]
                mx, mz = px.mean(), pz.mean()
                cov = np.cov(np.vstack([px - mx, pz - mz])) if len(cells) > 2 else np.eye(2)
                w, vec = np.linalg.eigh(cov); a = math.atan2(vec[1, 1], vec[0, 1])
                c2, s2 = math.cos(a), math.sin(a)
                pu = (px - mx) * c2 + (pz - mz) * s2; pv = -(px - mx) * s2 + (pz - mz) * c2
                u0, u1, v0, v1 = pu.min() + 0.3, pu.max() - 0.3, pv.min() + 0.3, pv.max() - 0.3
                if u1 - u0 < 2: u0, u1 = (u0 + u1) / 2 - 1, (u0 + u1) / 2 + 1
                if v1 - v0 < 2: v0, v1 = (v0 + v1) / 2 - 1, (v0 + v1) / 2 + 1
                L2, W2 = (u1 - u0) / 2, (v1 - v0) / 2
                ccx, ccz = mx + (u0 + u1) / 2 * c2 - (v0 + v1) / 2 * s2, mz + (u0 + u1) / 2 * s2 + (v0 + v1) / 2 * c2
                corners = [(ccx + du * L2 * c2 - dv * W2 * s2, ccz + du * L2 * s2 + dv * W2 * c2) for du, dv in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
                if Polygon(corners).area < 1: continue
                if Polygon(corners).exterior.is_ccw is False: corners = corners[::-1]
                q50, q90, q99 = np.percentile(ph, [50, 90, 99])
                church = B['kind'][i] == 6
                peaked = (church and L2 < 2.2 * W2) or (len(cells) < 90 and q99 - q50 > 2.5 and L2 < 1.8 * W2)
                rh = min(max(q99 - q50, 2.4 * W2 if church else 0), 2.6 * W2, 25) if peaked else 0
                top = (q50 if peaked else q90)
                extra.append({'ring': corners, 'h': top, 'roof': 3 if peaked else 0, 'rh': rh, 'ang': a,
                              'obb': [ccx, ccz, L2, W2], 'src': i})
                main[cells] = False
                stats['parts'] += 1
    hm, um, vm = h[main], u[main], v[main]
    if len(hm) < 4: hm, um, vm = hc, u[core], v[core]
    q8, q15, q85, q95 = np.percentile(hm, [8, 15, 85, 95])
    eave = q8 - 0.5
    top = q95
    rect = poly.area / max(1, 4 * hlen * hwid)
    if q85 - q15 < 1.6 or top - eave < 1.6 or rect < 0.6 or hwid < 2:
        wall = max(2.4, float(np.percentile(hm, 60)))
        B['h'][i] = round(wall * 10); B['roof'][i] = 0; B['rh'][i] = 0
        stats['flat'] += 1
        continue
    # pitched: which way does it fall off? compare the drop across (|v|) and along (|u|) the long axis
    du = np.abs(um) / max(hlen, 0.5); dv = np.abs(vm) / max(hwid, 0.5)
    A = np.vstack([dv, du, np.ones_like(dv)]).T
    coef, *_ = np.linalg.lstsq(A, hm, rcond=None)
    drop_v, drop_u = -coef[0], -coef[1]
    turned = False
    if drop_u > drop_v * 1.25 and hlen < 2.2 * hwid:   # ridge runs across the long axis
        turned = True; drop_u, drop_v = drop_v, drop_u
        ang += math.pi / 2; hlen, hwid = hwid, hlen
        stats['turned'] += 1
    if drop_u < 0.25 * max(drop_v, 0.1): roof = 1                 # gabled
    elif hlen < 1.25 * hwid and drop_u > 0.7 * drop_v: roof = 3   # pyramidal
    else: roof = 2                                                # hipped
    rh = min(top - eave, 1.8 * hwid, 18)
    wall = max(2.2, eave)
    B['h'][i] = round(wall * 10); B['rh'][i] = round(rh * 10); B['roof'][i] = roof
    B['ang'][i] = round(ang * 1000); B['obb'][i] = [o[0], o[1], round(hlen * 10), round(hwid * 10)]
    stats['pitched'] += 1

for e in extra:
    i = e['src']
    B['rings'].append([enc(e['ring'])])
    B['h'].append(round(e['h'] * 10)); B['mh'].append(0); B['roof'].append(e['roof']); B['rh'].append(round(e['rh'] * 10))
    B['ang'].append(round(e['ang'] * 1000)); B['obb'].append([round(v * 10) for v in e['obb']])
    small = e['obb'][2] * e['obb'][3] * 4 < 90
    B['kind'].append(4 if (small or B['kind'][i] == 6) else B['kind'][i])
    for k in ('wc', 'rc', 'lv'): B[k].append(B[k][i])
    B['seed'].append(B['seed'][i])
B['lidar'] = 'ČÚZK DMP 1G / DMR 5G'
json.dump(B, open(bpath, 'w'), separators=(',', ':'))
print(stats, 'buildings', n0, '->', len(B['h']))
