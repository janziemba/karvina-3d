#!/usr/bin/env python3
"""After unpack_hd.py: (1) make the blank (white) area outside the Czech border transparent in the 0.25 m and
0.5 m photo cells, dropping fully blank cells; (2) derive 0.5 m cells from 0.25 m ones where none was fetched."""
import json, os, sys
from PIL import Image
import numpy as np
from scipy import ndimage
site = sys.argv[1]; od = os.path.join(site, 'ortho')
idx = json.load(open(os.path.join(od, 'index.json')))
lv = idx['levels']
def clean(key):
    keep = []; cut = 0; drop = 0
    for i, j in lv[key]:
        p = os.path.join(od, f'{key}_{i}_{j}.webp')
        im = Image.open(p); im.load()
        if im.mode == 'RGBA':
            keep.append([i, j]); continue
        a = np.asarray(im.convert('RGB'))
        w = a.min(axis=2) >= 249
        if w.mean() < 0.015: keep.append([i, j]); continue
        lab, n = ndimage.label(w)
        if n == 0: keep.append([i, j]); continue
        area = ndimage.sum(w, lab, np.arange(1, n + 1))
        big = np.zeros(n + 1, bool); big[1:] = area > 20000
        out = big[lab]
        if not out.any(): keep.append([i, j]); continue
        out = ndimage.binary_dilation(out, iterations=3)
        if out.mean() > 0.995:
            os.remove(p); drop += 1; continue
        Image.fromarray(np.dstack([a, np.where(out, 0, 255).astype(np.uint8)]), 'RGBA').save(p, 'WEBP', quality=82, method=5, exact=False)
        keep.append([i, j]); cut += 1
    lv[key] = keep
    print(key, 'cells', len(keep), 'cut', cut, 'dropped', drop)
clean('h'); clean('m')
H = {(i, j) for i, j in lv['h']}; M = {(i, j) for i, j in lv['m']}
made = 0
for I, J in sorted({(i >> 1, j >> 1) for i, j in H} - M):
    big = np.zeros((2048, 2048, 4), np.uint8)
    for a in range(2):
        for b in range(2):
            c = (2 * I + a, 2 * J + b)
            if c not in H: continue
            im = Image.open(os.path.join(od, f'h_{c[0]}_{c[1]}.webp')).convert('RGBA')
            big[b * 1024:(b + 1) * 1024, a * 1024:(a + 1) * 1024] = np.asarray(im)
    alpha = big[..., 3]
    rgb = Image.fromarray(big[..., :3], 'RGB').resize((1024, 1024), Image.LANCZOS)
    p = os.path.join(od, f'm_{I}_{J}.webp')
    if alpha.min() == 255:
        rgb.save(p, 'WEBP', quality=84, method=5)
    else:
        al = Image.fromarray(alpha, 'L').resize((1024, 1024), Image.BOX).point(lambda v: 255 if v > 250 else 0)
        Image.merge('RGBA', (*rgb.split(), al)).save(p, 'WEBP', quality=84, method=5)
    lv['m'].append([I, J]); made += 1
print('derived m cells', made, 'total m', len(lv['m']))
json.dump(idx, open(os.path.join(od, 'index.json'), 'w'))
size = sum(os.path.getsize(os.path.join(od, f)) for f in os.listdir(od))
print('ortho MB', round(size / 1e6, 1), 'files', len(os.listdir(od)))
