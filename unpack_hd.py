#!/usr/bin/env python3
"""Unpack karvina-hd.bin: nested 1 m/px pack (l0.bin), 0.5 m/px (m_*) and 0.25 m/px (h_*) photo cells,
and Poly Haven textures. Writes site/ortho/* (+ index.json with all levels) and site/tex/*."""
import json, struct, sys, os, io, subprocess
from PIL import Image
import numpy as np
src, site = sys.argv[1], sys.argv[2]
data = open(src, 'rb').read()
hl = struct.unpack('<I', data[:4])[0]; hdr = json.loads(data[4:4 + hl]); base = 4 + hl
odir, tdir = os.path.join(site, 'ortho'), os.path.join(site, 'tex')
os.makedirs(odir, exist_ok=True); os.makedirs(tdir, exist_ok=True)
FILL = np.array([0x55, 0x60, 0x3f])
levels = {'m': [], 'h': []}; tex = []
here = os.path.dirname(os.path.abspath(__file__))
# the site now ships ambientCG textures (make_tex.py); keep them and only take the aerial photo from the pack
KEEP_TEX = os.path.exists(os.path.join(tdir, 'info.json')) and 'ambientcg' in open(os.path.join(tdir, 'info.json')).read()
for it in hdr['items']:
    raw = data[base + it['off']: base + it['off'] + it['len']]
    name = it['name']
    if name == 'l0.bin':
        p = '/tmp/l0.bin'; open(p, 'wb').write(raw)
        subprocess.run([sys.executable, '-I', os.path.join(here, 'unpack_ortho.py'), p, odir], check=True)
    elif name[:2] in ('m_', 'h_'):
        img = Image.open(io.BytesIO(raw)); img.load()
        a = np.asarray(img.convert('RGB')).astype(np.int16)
        miss = (np.abs(a - FILL).sum(axis=2) <= 6)
        path = os.path.join(odir, name)
        if miss.mean() > 0.002:
            Image.fromarray(np.dstack([a.astype(np.uint8), np.where(miss, 0, 255).astype(np.uint8)]), 'RGBA').save(path, 'WEBP', quality=80, method=6)
        else:
            open(path, 'wb').write(raw)
        i, j = name[2:-5].split('_'); levels[name[0]].append([int(i), int(j)])
    elif KEEP_TEX and name.startswith('tex_'):
        continue
    elif name.startswith('tex_') and name.endswith('.jpg'):
        img = Image.open(io.BytesIO(raw)).convert('RGB')
        if img.size[0] > 1024: img = img.resize((1024, 1024), Image.LANCZOS)
        img.save(os.path.join(tdir, name), 'JPEG', quality=88 if name.endswith('_n.jpg') else 84, optimize=True)
        tex.append(name)
    elif name == 'tex_info.json':
        open(os.path.join(tdir, 'info.json'), 'wb').write(raw)
idx = json.load(open(os.path.join(odir, 'index.json')))
idx['levels'] = {'c': idx['chunks'], 'm': levels['m'], 'h': levels['h']}
json.dump(idx, open(os.path.join(odir, 'index.json'), 'w'))
if not KEEP_TEX: json.dump({'files': sorted(tex)}, open(os.path.join(tdir, 'index.json'), 'w'))
size = lambda d: sum(os.path.getsize(os.path.join(d, f)) for f in os.listdir(d))
print('photo cells c/m/h:', len(idx['chunks']), len(levels['m']), len(levels['h']), 'MB', round(size(odir) / 1e6, 1), '| textures', len(tex), 'MB', round(size(tdir) / 1e6, 1))
