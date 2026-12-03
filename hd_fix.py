#!/usr/bin/env python3
"""Turn karvina-hd.bin into photo cells for the viewer.
The pack was fetched with a square pixel size but a bounding box in degrees, and the ArcGIS server widens such a
box to the image's aspect ratio: every image covers its cell's width exactly, but 1/cos(lat) times its height,
centred on the cell. Keep the middle cos(lat) share of the rows (the viewer stretches the cell back to square),
make the blank area outside the Czech border transparent, and derive 0.5 m cells from the 0.25 m ones."""
import io, json, math, os, struct, sys
from PIL import Image
import numpy as np
from scipy import ndimage
src, site = sys.argv[1], sys.argv[2]; od = os.path.join(site, 'ortho')
LAT0 = 49.85415; K = math.cos(math.radians(LAT0))
data = open(src, 'rb').read(); hl = struct.unpack('<I', data[:4])[0]; hdr = json.loads(data[4:4 + hl]); base = 4 + hl
for f in os.listdir(od):
    if f[:2] in ('h_', 'm_'): os.remove(os.path.join(od, f))
lv = {'h': [], 'm': []}; cut = drop = 0; keepRGBA = {}
def outside(a):
    w = a.min(axis=2) >= 249
    if w.mean() < 0.012: return None
    lab, n = ndimage.label(w)
    if n == 0: return None
    area = ndimage.sum(w, lab, np.arange(1, n + 1)); big = np.zeros(n + 1, bool); big[1:] = area > 14000
    out = big[lab]
    return ndimage.binary_dilation(out, iterations=3) if out.any() else None
for it in hdr['items']:
    name = it['name']; key = name[0]
    im = Image.open(io.BytesIO(data[base + it['off']: base + it['off'] + it['len']])).convert('RGB')
    H = im.height; r0 = round(H * (1 - K) / 2); r1 = H - r0
    a = np.asarray(im)[r0:r1]
    out = outside(a)
    i, j = (int(v) for v in name[2:-5].split('_'))
    if out is not None and out.mean() > 0.995: drop += 1; continue
    p = os.path.join(od, name)
    if out is None: Image.fromarray(a, 'RGB').save(p, 'WEBP', quality=86, method=5); rgba = None
    else:
        rgba = np.dstack([a, np.where(out, 0, 255).astype(np.uint8)]); Image.fromarray(rgba, 'RGBA').save(p, 'WEBP', quality=86, method=5); cut += 1
    lv[key].append([i, j])
    if key == 'h': keepRGBA[(i, j)] = (a, None if out is None else ~out)
print('cells h/m', len(lv['h']), len(lv['m']), 'with cut-out', cut, 'blank dropped', drop, 'rows kept', r0, r1)
H = set(keepRGBA); M = {(i, j) for i, j in lv['m']}; made = 0
for I, J in sorted({(i >> 1, j >> 1) for i, j in H} - M):
    big = np.zeros((1024, 1024, 3), np.uint8); al = np.zeros((1024, 1024), np.uint8)
    for a in range(2):
        for b in range(2):
            c = (2 * I + a, 2 * J + b)
            if c not in H: continue
            rgb, ok = keepRGBA[c]
            big[b * 512:(b + 1) * 512, a * 512:(a + 1) * 512] = np.asarray(Image.fromarray(rgb, 'RGB').resize((512, 512), Image.LANCZOS))
            al[b * 512:(b + 1) * 512, a * 512:(a + 1) * 512] = 255 if ok is None else np.asarray(Image.fromarray((ok * 255).astype(np.uint8), 'L').resize((512, 512), Image.BOX).point(lambda v: 255 if v > 250 else 0))
    p = os.path.join(od, f'm_{I}_{J}.webp')
    if al.min() == 255: Image.fromarray(big, 'RGB').save(p, 'WEBP', quality=85, method=5)
    else: Image.fromarray(np.dstack([big, al]), 'RGBA').save(p, 'WEBP', quality=85, method=5)
    lv['m'].append([I, J]); made += 1
idx = json.load(open(os.path.join(od, 'index.json')))
idx['levels'] = {'c': idx['chunks'], 'm': lv['m'], 'h': lv['h']}
json.dump(idx, open(os.path.join(od, 'index.json'), 'w'))
size = sum(os.path.getsize(os.path.join(od, f)) for f in os.listdir(od))
print('derived m', made, 'total m', len(lv['m']), '| ortho MB', round(size / 1e6, 1), 'files', len(os.listdir(od)))
