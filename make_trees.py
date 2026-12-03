#!/usr/bin/env python3
"""Tree impostor atlases for the viewer.
Leafy trees: rendered tree images from Streets GL (github.com/StrandedKitty/streets-gl, MIT licence).
Bare winter trees and the top-view canopies are generated here.
Writes site/tex/trees_d.webp (colour + alpha), trees_n.webp (normals), trees_bare.webp and trees.json (tile boxes)."""
import json, math, os, random, sys
import numpy as np
from PIL import Image, ImageDraw, ImageFilter
SRC = sys.argv[1] if len(sys.argv) > 1 else '/tmp/ext/sgl/src/resources/models'
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'site', 'tex')
T = 512
def bleed(im, it=24):
    """spread colour into transparent pixels so mip-maps do not pick up dark fringes"""
    a = np.asarray(im).astype(np.float32); rgb, al = a[..., :3].copy(), a[..., 3] / 255
    w = (al > 0.15).astype(np.float32); acc = rgb * w[..., None]
    for _ in range(it):
        s = np.zeros_like(acc); n = np.zeros_like(w)
        for dy, dx in ((0, 1), (0, -1), (1, 0), (-1, 0)):
            s += np.roll(acc, (dy, dx), (0, 1)); n += np.roll(w, (dy, dx), (0, 1))
        fill = (w == 0) & (n > 0); acc[fill] = s[fill] / n[fill][:, None]; w[fill] = 1
    acc[w == 0] = acc[w > 0].mean(0) if (w > 0).any() else 0
    return Image.fromarray(np.dstack([acc.clip(0, 255), al * 255]).astype(np.uint8), 'RGBA')
def bbox(im):
    a = np.asarray(im)[..., 3] > 40; ys, xs = np.where(a); return [int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1]
def load(name): return Image.open(os.path.join(SRC, name)).convert('RGBA').resize((T, T), Image.LANCZOS)
def canopy(src, box, rnd, conifer=False):
    """a tree crown seen from above, built from many small leafy clumps (broadleaf) or radial boughs (conifer)"""
    S = T * 2; im = Image.new('RGBA', (S, S), (0, 0, 0, 0)); x0, y0, x1, y1 = box; spr = src.crop(box)
    def shade(sp, k):
        a = np.asarray(sp).astype(np.float32); a[..., :3] = (a[..., :3] * k).clip(0, 255); return Image.fromarray(a.astype(np.uint8), 'RGBA')
    if conifer:
        for tier, (ln, n, k) in enumerate(((0.47, 13, 0.5), (0.4, 11, 0.62), (0.31, 9, 0.78), (0.21, 7, 0.95), (0.11, 5, 1.12))):
            for i in range(n):
                th = (i + rnd.uniform(-0.25, 0.25) + tier * 0.37) / n * 6.2832; L = ln * S * rnd.uniform(0.86, 1.06)
                sp = spr.resize((max(8, int(L * 0.62)), int(L)), Image.LANCZOS)
                big = Image.new('RGBA', (int(2 * L) + 4, int(2 * L) + 4), (0, 0, 0, 0)); big.paste(sp, (big.width // 2 - sp.width // 2, 2))   # tip up, base at the centre
                big = shade(big, k * rnd.uniform(0.88, 1.1)).rotate(math.degrees(th), Image.BICUBIC)
                im.alpha_composite(big, (S // 2 - big.width // 2, S // 2 - big.height // 2))
    else:
        cl = []
        for i in range(150):
            r = math.sqrt(rnd.random()) * 0.35; th = rnd.uniform(0, 6.2832); lobe = 1 + 0.12 * math.sin(th * 3 + 1) + 0.08 * math.sin(th * 7 + 2)
            cl.append((r * lobe, th))
        cl.sort(key=lambda c: -c[0])
        for r, th in cl:
            d = int(S * rnd.uniform(0.13, 0.22) * (1.08 - r)); sp = spr.resize((d, int(d * rnd.uniform(0.8, 1.0))), Image.LANCZOS).rotate(rnd.uniform(0, 360), Image.BICUBIC, expand=True)
            k = (0.6 + 0.4 * max(0.0, 1 - r / 0.36) ** 0.7) * rnd.uniform(0.74, 1.18)
            sp = shade(sp, k); im.alpha_composite(sp, (int(S / 2 + math.cos(th) * r * S - sp.width / 2), int(S / 2 + math.sin(th) * r * S - sp.height / 2)))
    return im.resize((T, T), Image.LANCZOS)
def bare(seed, spread, lean=0.0, birch=False):
    """a leafless tree: recursive branching drawn at 4x and reduced"""
    rnd = random.Random(seed); S = T * 4; im = Image.new('RGBA', (S, S), (0, 0, 0, 0)); d = ImageDraw.Draw(im)
    base = (118, 112, 106) if birch else (74, 62, 52)
    def col(w): k = 0.85 + 0.3 * rnd.random() + (0.25 if w < 6 else 0); return tuple(int(min(255, c * k)) for c in base) + (255,)
    def br(x, y, ang, ln, w, depth):
        steps = 3; px, py = x, y
        for i in range(steps):
            ang += rnd.uniform(-0.09, 0.09) + (-0.02 * math.sin(ang) if depth > 2 else 0)
            nx, ny = px + math.sin(ang) * ln / steps, py - math.cos(ang) * ln / steps
            d.line([(px, py), (nx, ny)], fill=col(w), width=max(1, int(w * (1 - 0.12 * i)))); px, py = nx, ny
        if depth <= 0 or ln < S * 0.012: return
        n = 2 if rnd.random() < 0.55 else 3
        for k in range(n):
            a2 = ang + (k - (n - 1) / 2) * rnd.uniform(0.45, 0.8) * spread + rnd.uniform(-0.2, 0.2)
            br(px, py, a2, ln * rnd.uniform(0.66, 0.8), max(1.0, w * rnd.uniform(0.55, 0.68)), depth - 1)
        if depth > 3 and rnd.random() < 0.5: br(x + (px - x) * 0.6, y + (py - y) * 0.6, ang + rnd.choice((-1, 1)) * rnd.uniform(0.5, 0.9), ln * 0.55, w * 0.4, depth - 2)
    br(S / 2, S - 4, lean, S * (0.3 if not birch else 0.34), S * (0.03 if not birch else 0.02), 8)
    return im.resize((T, T), Image.LANCZOS)
rnd = random.Random(7)
leaf = [load(f'tree/{n}_diffuse.png') for n in ('beech', 'linden0', 'linden1', 'oak')]; fir = load('tree/fir_diffuse.png'); _b = Image.open(os.path.join(SRC, 'shrubbery/diffuse.png')).convert('RGBA'); bush = _b.crop((_b.width // 2, 0, _b.width, _b.height // 2)).resize((T, T), Image.LANCZOS)
nrm = [Image.open(os.path.join(SRC, f'tree/{n}_normal.png')).convert('RGB').resize((T, T), Image.LANCZOS) for n in ('beech', 'linden0', 'linden1', 'oak', 'fir')]
def mean(im):
    a = np.asarray(im).astype(np.float32); w = a[..., 3:] / 255; return (a[..., :3] * w).sum((0, 1)) / max(w.sum(), 1)
def match(im, target, k=1.0):
    """bring a generated crown to the average colour of the photographed trees it sits on"""
    a = np.asarray(im).astype(np.float32); g = target / np.maximum(mean(im), 1); a[..., :3] = (a[..., :3] * (1 + (g - 1) * k)).clip(0, 255); return Image.fromarray(a.astype(np.uint8), 'RGBA')
leafMean = np.mean([mean(t) for t in leaf], axis=0)
tiles = leaf + [fir, bush, match(canopy(bush, bbox(bush), rnd), leafMean * 1.06), match(canopy(fir, bbox(fir), rnd, True), mean(fir) * 1.04)]
A = Image.new('RGBA', (4 * T, 2 * T), (0, 0, 0, 0)); N = Image.new('RGB', (4 * T, 2 * T), (128, 128, 255)); info = {'tiles': []}
pos = [(0, 0), (1, 0), (0, 1), (1, 1), (2, 0), (3, 0), (2, 1), (3, 1)]
for k, (t, (i, j)) in enumerate(zip(tiles, pos)):
    A.paste(bleed(t), (i * T, j * T)); x0, y0, x1, y1 = bbox(t)
    if k < 5: N.paste(nrm[k], (i * T, j * T))
    # box in texture coordinates with v measured from the bottom of the atlas (three.js flips images)
    info['tiles'].append({'rect': [round((i * T + x0) / (4 * T), 5), round(1 - (j * T + y1) / (2 * T), 5), round((x1 - x0) / (4 * T), 5), round((y1 - y0) / (2 * T), 5)], 'aspect': round((x1 - x0) / (y1 - y0), 3), 'base': round((x0 + x1) / 2 / T - 0.5, 3)})
B = Image.new('RGBA', (2 * T, 2 * T), (0, 0, 0, 0)); info['bare'] = []
for k, (seed, spread, birch) in enumerate(((11, 1.0, False), (23, 1.15, False), (37, 0.8, True), (51, 1.3, False))):
    t = bare(seed, spread, birch=birch); i, j = k % 2, k // 2; B.paste(bleed(t, 6), (i * T, j * T)); x0, y0, x1, y1 = bbox(t)
    info['bare'].append({'rect': [round((i * T + x0) / (2 * T), 5), round(1 - (j * T + y1) / (2 * T), 5), round((x1 - x0) / (2 * T), 5), round((y1 - y0) / (2 * T), 5)], 'aspect': round((x1 - x0) / (y1 - y0), 3)})
A.save(os.path.join(OUT, 'trees_d.webp'), 'WEBP', quality=88, method=6); N.save(os.path.join(OUT, 'trees_n.webp'), 'WEBP', quality=86, method=6); B.save(os.path.join(OUT, 'trees_bare.webp'), 'WEBP', quality=88, method=6)
open(os.path.join(os.path.dirname(OUT), 'js', 'treeatlas.js'), 'w').write('// generated by make_trees.py: where each tree image sits in the atlases (u, v, width, height) and its width/height ratio\nexport const TREE_TILES = ' + json.dumps(info['tiles']) + ';\nexport const TREE_BARE = ' + json.dumps(info['bare']) + ';\n')
print(json.dumps(info)[:900]); print({f: os.path.getsize(os.path.join(OUT, f)) // 1024 for f in ('trees_d.webp', 'trees_n.webp', 'trees_bare.webp')})
A.convert('RGB').resize((1024, 512)).save('/tmp/trees_d_preview.png'); bg = Image.new('RGBA', B.size, (150, 170, 190, 255)); bg.alpha_composite(B); bg.convert('RGB').resize((512, 512)).save('/tmp/trees_bare_preview.png')
