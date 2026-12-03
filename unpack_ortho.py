#!/usr/bin/env python3
"""Split karvina-ortho.bin (packed in the browser) into site/ortho/*.webp + index.json.
Areas the photo service had no tiles for (filled with #55603f) get alpha 0 so the viewer falls back."""
import json, struct, sys, os, io
from PIL import Image
import numpy as np
src, out = sys.argv[1], sys.argv[2]
data = open(src, 'rb').read()
hl = struct.unpack('<I', data[:4])[0]
hdr = json.loads(data[4:4 + hl].decode())
base = 4 + hl
os.makedirs(out, exist_ok=True)
FILL = np.array([0x55, 0x60, 0x3f])
def fix_alpha(img):
    a = np.asarray(img.convert('RGB')).astype(np.int16)
    miss = (np.abs(a - FILL).sum(axis=2) <= 6)
    if miss.mean() < 0.002: return img.convert('RGB'), False
    rgba = np.dstack([a.astype(np.uint8), np.where(miss, 0, 255).astype(np.uint8)])
    return Image.fromarray(rgba, 'RGBA'), True
chunks = []
for it in hdr['items']:
    raw = data[base + it['off']: base + it['off'] + it['len']]
    img = Image.open(io.BytesIO(raw)); img.load()
    img, changed = fix_alpha(img)
    path = os.path.join(out, it['name'])
    if changed: img.save(path, 'WEBP', quality=80, method=6)
    else: open(path, 'wb').write(raw)
    if it['name'].startswith('c_'):
        i, j = it['name'][2:-5].split('_'); chunks.append([int(i), int(j)])
index = {'S': hdr['S'], 'px': hdr['PX'], 'chunks': chunks,
         'overview': {'file': 'overview.webp', 'i0': hdr['imin'], 'j0': hdr['jmin'], 'cols': hdr['cols'], 'rows': hdr['rows']},
         'source': 'ČÚZK Ortofoto ČR (ORTOFOTO_WM, z17), CC BY 4.0'}
json.dump(index, open(os.path.join(out, 'index.json'), 'w'))
tot = sum(os.path.getsize(os.path.join(out, f)) for f in os.listdir(out))
print('chunks', len(chunks), 'MB', round(tot / 1e6, 2))
