#!/usr/bin/env python3
"""Terrain for the viewer: DMR 5G grid (/tmp/terrain_rel.npy, 7.74 x 12 m) upsampled x2 and graded along roads and railways
(each road gets a smooth long profile and a level cross-section, with shoulders blended back into the ground), then packed as
row-delta low/high byte planes -> bin2png -> site/data/terrain.png."""
import json, math, struct, sys, numpy as np
from scipy import ndimage as ndi
rel = np.load('/tmp/terrain_rel.npy'); H0, W0 = rel.shape
XMIN, ZMIN, DX0, DZ0 = -6900.0, -4750.0, 7.736826469884361, 12.0
F = 2; g = ndi.zoom(rel, F, order=3, mode='nearest', grid_mode=True).astype(np.float32); H, W = g.shape; DX, DZ = DX0 / F, DZ0 / F
print('grid', W, H, DX, DZ)
def sample(x, z):
    fx = np.clip((x - XMIN) / DX - 0.5, 0, W - 1.001); fz = np.clip((z - ZMIN) / DZ - 0.5, 0, H - 1.001)
    i = fx.astype(int); j = fz.astype(int); a = fx - i; b = fz - j
    return (g[j, i] * (1 - a) + g[j, i + 1] * a) * (1 - b) + (g[j + 1, i] * (1 - a) + g[j + 1, i + 1] * a) * b
def dec(r):
    a = np.cumsum(np.asarray(r, dtype=np.float64).reshape(-1, 2), axis=0) / 10; return a
D = json.load(open('site/data/roads.json')); R = D['roads']; RL = D['rails']
lines = []
for i in range(len(R['pts'])):
    if R['flags'][i] & 2: continue                      # bridges keep the ground under them
    w = R['w'][i] / 10
    lines.append((dec(R['pts'][i]), max(w, 2.0)))
for i in range(len(RL['pts'])):
    if RL['y'][i]: continue
    lines.append((dec(RL['pts'][i]), 4.5))
num = np.zeros_like(g); wgt = np.zeros_like(g)
orig = g.copy(); n_s = 0
for p, w in lines:
    seg = np.hypot(*np.diff(p, axis=0).T); L = seg.sum()
    if L < 4: continue
    cum = np.concatenate([[0], np.cumsum(seg)]); m = max(2, int(L / 3) + 1); s = np.linspace(0, L, m)
    x = np.interp(s, cum, p[:, 0]); z = np.interp(s, cum, p[:, 1]); h = sample(x, z)
    sig = 14 / (L / (m - 1)); hs = ndi.gaussian_filter1d(h, sig, mode='nearest') if m > 4 else h
    r1 = w / 2 + 1.2; r2 = r1 + (7 if w > 4 else 4)
    rx = int(r2 / DX) + 1; rz = int(r2 / DZ) + 1
    ci = ((x - XMIN) / DX - 0.5).round().astype(int); cj = ((z - ZMIN) / DZ - 0.5).round().astype(int)
    for k in range(m):
        i0, i1, j0, j1 = ci[k] - rx, ci[k] + rx + 1, cj[k] - rz, cj[k] + rz + 1
        if i0 < 0 or j0 < 0 or i1 > W or j1 > H: continue
        xs = XMIN + (np.arange(i0, i1) + 0.5) * DX - x[k]; zs = ZMIN + (np.arange(j0, j1) + 0.5) * DZ - z[k]
        d = np.hypot(xs[None, :], zs[:, None]); wk = np.clip((r2 - d) / (r2 - r1), 0, 1); wk = wk * wk * (3 - 2 * wk)
        num[j0:j1, i0:i1] += wk * hs[k]; wgt[j0:j1, i0:i1] += wk
    n_s += m
# weighted mean of the road heights that reach a cell; how much of it is used = the strongest single claim (approximated)
mean = np.where(wgt > 1e-6, num / np.maximum(wgt, 1e-6), orig)
alpha = np.clip(wgt / 2.0, 0, 1)                       # ~2 overlapping samples at the kerb line = full
g = (orig * (1 - alpha) + mean * alpha).astype(np.float32)
g = ndi.gaussian_filter(g, 0.6)
print('samples', n_s, 'graded cells %.1f%%' % (100 * (alpha > 0.5).mean()), 'max change %.2f' % float(np.abs(g - orig).max()), 'p99 change %.2f' % float(np.percentile(np.abs(g - orig), 99)))
np.save('/tmp/terrain_graded.npy', g)
mn = float(g.min()); u = 0.02; q = np.clip(np.round((g - mn) / u), 0, 65535).astype(np.int64)
d = np.diff(q, axis=1, prepend=0) & 65535
hdr = json.dumps({'W': W, 'H': H, 'xmin': XMIN, 'zmin': ZMIN, 'dx': DX, 'dz': DZ, 'min': mn, 'unit': u, 'h0': 235.6, 'enc': 'rowdelta-planes', 'src': 'ČÚZK DMR 5G, graded along roads'}).encode()
open('/tmp/terrain.bin', 'wb').write(struct.pack('<I', len(hdr)) + hdr + (d & 255).astype(np.uint8).tobytes() + (d >> 8).astype(np.uint8).tobytes())
