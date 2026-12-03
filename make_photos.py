#!/usr/bin/env python3
"""Façade textures from photographs on Wikimedia Commons (CC BY-SA 3.0; Michal Klajban, ŠJů), rectified in the browser
and captured as screenshots into photo/raw/. Crops, hides things parked in front, cuts the sky out, and writes
site/tex/photo/<id>.webp + site/data/photos.json (which wall each one belongs to is worked out by the viewer)."""
import json, os
import numpy as np
from PIL import Image
from scipy import ndimage
HERE = os.path.dirname(os.path.abspath(__file__)); RAW = os.path.join(HERE, 'photo', 'raw'); OUT = os.path.join(HERE, 'site', 'tex', 'photo'); os.makedirs(OUT, exist_ok=True)
def load(n): return np.asarray(Image.open(os.path.join(RAW, n + '.jpg')).convert('RGB')).astype(np.float32)
def save(n, a, alpha=None):
    im = Image.fromarray(a.clip(0, 255).astype(np.uint8), 'RGB')
    if alpha is not None: im.putalpha(Image.fromarray(alpha.astype(np.uint8), 'L'))
    im.save(os.path.join(OUT, n + '.webp'), 'WEBP', quality=90, method=6); return im.size
items = []
# Fryštát château, front to the square: the photo shows the middle of a longer wing
a = load('zamek'); H, W = a.shape[:2]; a = a[: int(H * 0.937)]
items.append({'id': 'zamek', 'at': [-24, 74], 'cam': [-25, 45], 'asp': round(2.535 / 0.937, 3), 'full': False, 'strip': 0.2, 'eaveV': 0, 'size': save('zamek', a),
              'title': 'Karviná, Fryštát, zámek (1).JPG', 'author': 'Michal Klajban'})
# rectory: a wall, a car and a heap of cobbles stand in front of the right half
a = load('fara'); H, W = a.shape[:2]
ref = a[int(0.60 * H): int(0.64 * H), int(0.60 * W): int(0.66 * W)].reshape(-1, 3).mean(0)          # clean ground-floor wall
plinth = a[int(0.905 * H):, int(0.03 * W): int(0.10 * W)]
rng = np.random.default_rng(3)
for (u0, u1, v0) in ((0.42, 0.64, 0.775), (0.64, 1.0, 0.695)):
    x0, x1, y0, y1 = int(u0 * W), int(u1 * W), int(v0 * H), int(0.905 * H)
    top = a[y0 - 5: y0 - 1, x0:x1].mean(0); top = ndimage.uniform_filter1d(top, 9, axis=0)
    for y in range(y0, y1):
        t = min(1, (y - y0) / 26); a[y, x0:x1] = top * (1 - t) + ref * t + rng.normal(0, 1.6, (x1 - x0, 1))
        if (y - y0) % 22 == 21: a[y, x0:x1] *= 0.93                                                # a hint of the rusticated courses
    for x in range(x0, x1): a[y1:, x] = plinth[:, (x - x0) % plinth.shape[1]]
items.append({'id': 'fara', 'at': [-134, 59], 'cam': [-102, 45], 'asp': 2.9, 'full': True, 'eaveV': 0, 'size': save('fara', a), 'title': 'Karviná, Fryštát, fara (1).JPG', 'author': 'Michal Klajban'})
# Masarykovo náměstí 3
a = load('nam3'); items.append({'id': 'nam3', 'cam': [-29, 31], 'asp': 1.605, 'full': True, 'eaveV': 0, 'size': save('nam3', a), 'title': 'Karviná, Masarykovo náměstí 3 (1).JPG', 'author': 'Michal Klajban'})
# main station: the clock tower stands above the eaves, the white sky around it is cut away
a = load('nadrazi'); H, W = a.shape[:2]; a = a[: int(H * 0.955)]; H = a.shape[0]
white = a.min(axis=2) > 222; lab, n = ndimage.label(white); edge = set(lab[0][lab[0] > 0].tolist()) | set(lab[: H // 6, 0][lab[: H // 6, 0] > 0].tolist()) | set(lab[: H // 6, -1][lab[: H // 6, -1] > 0].tolist())
sky = np.isin(lab, list(edge)); sky[H // 4:] = False; sky = ndimage.binary_dilation(sky, iterations=2)
items.append({'id': 'nadrazi', 'at': [-1019, -192], 'cam': [-940, -175], 'c': [-1019, -172], 'only': True, 'asp': round(2.877 / 0.955, 3), 'full': False, 'eaveV': 0.065, 'size': save('nadrazi', a, np.where(sky, 0, 255)), 'title': 'Karviná hlavní nádraží, přes autobusové nádraží.jpg', 'author': 'ŠJů'})
# Masarykovo náměstí 4: the photo shows the upper floor and the gable; the ground floor is a repeat of the floor above
a = load('nam4'); H, W = a.shape[:2]
blue = (a[..., 2] > a[..., 0] + 8) & (a[..., 2] > a[..., 1]); blue[int(0.42 * H):] = False; blue = ndimage.binary_closing(blue, iterations=2)
lab, n = ndimage.label(blue); top = lab[:8]; edge = set(top[top > 0].tolist()); sky = np.isin(lab, list(edge)); sky[:4] = True; sky = ndimage.binary_dilation(sky, iterations=2)      # (closing empties the border rows: look just below them)
sky[: int(0.245 * H), : int(0.105 * W)] = True; sky[: int(0.225 * H), int(0.86 * W):] = True
floor = a[int(0.425 * H):].copy(); floor[-int(0.05 * H):] *= 0.8                       # a plinth at the bottom of the made-up floor
a2 = np.concatenate([a, floor], 0); al = np.concatenate([np.where(sky, 0, 255), np.full(floor.shape[:2], 255)], 0)
k4 = a2.shape[0] / H
items.append({'id': 'nam4', 'at': [-49, 7], 'cam': [-23, 23], 'asp': round(1.796 / k4, 3), 'full': True, 'eaveV': round(0.37 / k4, 3), 'size': save('nam4', a2, al),
              'title': '2012 Karwina, Frysztat, Masarykovo náměstí 4, Kamienica.jpg', 'author': 'Marcin Konsek', 'license': 'CC BY-SA 4.0'})
# Lottyhaus on the east side of the square: a statue and a long shadow cover the right end; mirror the left end over it
a = load('lotty'); H, W = a.shape[:2]; a = a[: int(H * 0.895)]; x0 = int(0.575 * W); a[:, x0:] = a[:, W - x0 - (W - x0): W - x0][:, ::-1][:, : W - x0] if False else a[:, : W - x0][:, ::-1]
items.append({'id': 'lotty', 'at': [23, 39], 'cam': [-30, 24], 'asp': round(3.279 / 0.895, 3), 'full': True, 'eaveV': 0, 'size': save('lotty', a), 'title': '2013 Karwina, Frysztat, Lottyhaus.jpg', 'author': 'Hons084', 'license': 'CC BY-SA 4.0'})
# town hall, the side to Fryštátská street: the left half of the wall (two window bays), the rest is a repeat of the right bay
a = load('radnice'); H, W = a.shape[:2]
for (x0, x1) in ((int(0.03 * W), int(0.058 * W)), (int(0.288 * W), int(0.322 * W))):                    # two bollards on the pavement
    w = x1 - x0; src = a[int(0.85 * H):, x1 + 2: x1 + 2 + w]; a[int(0.85 * H):, x0:x1] = src[:, ::-1]
items.append({'id': 'radnice', 'at': [65, 35], 'cam': [80, 34], 'c': [70, 30.5], 'asp': 0.876, 'full': False, 'strip': 0.47, 'align': 'left', 'eaveV': 0, 'size': save('radnice', a), 'title': 'Karviná, Fryštát, radnice (3).JPG', 'author': 'Michal Klajban'})
for it in items: it['license'] = it.get('license') or 'CC BY-SA 3.0'; it['source'] = 'https://commons.wikimedia.org/wiki/File:' + it['title'].replace(' ', '_')
json.dump(items, open(os.path.join(HERE, 'site', 'data', 'photos.json'), 'w'), ensure_ascii=False, indent=1)
print([(i['id'], i['size'], os.path.getsize(os.path.join(OUT, i['id'] + '.webp')) // 1024) for i in items])
sheet = Image.new('RGB', (1600, 600), (255, 0, 255))
for k, it in enumerate(items): im = Image.open(os.path.join(OUT, it['id'] + '.webp')).convert('RGBA'); bg = Image.new('RGBA', im.size, (255, 0, 255, 255)); bg.alpha_composite(im); sheet.paste(bg.convert('RGB').resize((800, 300)), ((k % 2) * 800, (k // 2) * 300))
sheet.save('/tmp/photo_sheet.png')
