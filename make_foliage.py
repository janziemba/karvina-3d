# Foliage atlas from CC0 ambientCG leaf scans (LeafSet024/023, PineNeedles001).
# Output: grey (luminance) + alpha. Left half: leafy cluster, right half: bare twigs. Plus a conifer tier texture.
import sys, math, random
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage
SRC = '/tmp/cc0/ambientcg-atlases'; OUT = sys.argv[1]
rnd = random.Random(7)

def sprites(asset, min_area=20000):
    col = np.asarray(Image.open(f'{SRC}/{asset}/2K-JPG/{asset}_2K-JPG_Color.jpg').convert('RGB')).astype(np.float32) / 255
    op = np.asarray(Image.open(f'{SRC}/{asset}/2K-JPG/{asset}_2K-JPG_Opacity.jpg').convert('L')).astype(np.float32) / 255
    lab, n = ndimage.label(op > 0.4)
    out = []
    for i, sl in enumerate(ndimage.find_objects(lab)):
        m = lab[sl] == i + 1
        if m.sum() < min_area: continue
        c = col[sl] ** 2.2; a = op[sl] * ndimage.binary_dilation(m, iterations=3)
        L = (0.2126 * c[..., 0] + 0.7152 * c[..., 1] + 0.0722 * c[..., 2]) ** (1 / 2.2)
        L = L / max(1e-3, (L * (a > 0.5)).sum() / max(1, (a > 0.5).sum()))
        # long axis horizontal
        h, w = L.shape
        img = Image.fromarray(np.dstack([np.clip(L * 160, 0, 255), a * 255]).astype(np.uint8), 'LA')
        if h > w: img = img.rotate(90, expand=True)
        out.append(img)
    return out

leaves = sprites('LeafSet024') + sprites('LeafSet023')
print('leaf sprites', len(leaves))

W, H = 2048, 1024
acc = np.zeros((H, W), np.float32); alpha = np.zeros((H, W), np.float32)
def paste(img, x, y, ang, length, shade):
    s = length / img.width
    im = img.resize((max(2, int(img.width * s)), max(2, int(img.height * s))), Image.LANCZOS).rotate(ang, expand=True, resample=Image.BICUBIC)
    a = np.asarray(im).astype(np.float32) / 255
    g, al = a[..., 0] * (255 / 160) * shade, a[..., 1]
    x0, y0 = int(x - im.width / 2), int(y - im.height / 2)
    xa, ya, xb, yb = max(0, x0), max(0, y0), min(W, x0 + im.width), min(H, y0 + im.height)
    if xb <= xa or yb <= ya: return
    g = g[ya - y0:yb - y0, xa - x0:xb - x0]; al = al[ya - y0:yb - y0, xa - x0:xb - x0]
    acc[ya:yb, xa:xb] = acc[ya:yb, xa:xb] * (1 - al) + g * al
    alpha[ya:yb, xa:xb] = np.maximum(alpha[ya:yb, xa:xb], al)

# crown = lumpy union of leaf clusters around a few twigs, with gaps and a ragged outline
C, R0 = 512, 470
clusters = []
for i in range(64):
    a = rnd.random() * math.tau; rad = rnd.random() ** 0.55 * R0 * 0.78
    clusters.append((C + math.cos(a) * rad, C + math.sin(a) * rad * 0.95, 45 + rnd.random() * 55, rnd.random()))
# twigs from the centre to each cluster (visible through gaps)
TWG = Image.new('LA', (W, H), (0, 0)); dtw = ImageDraw.Draw(TWG)
for cx, cy, cr, cl in clusters:
    dtw.line([(C + (rnd.random() - .5) * 40, C + 60), ((C + cx) / 2 + (rnd.random() - .5) * 30, (C + cy) / 2), (cx, cy)], fill=(70, 255), width=3, joint='curve')
tg = np.asarray(TWG).astype(np.float32) / 255
acc[:, :1024] = np.where(tg[:, :1024, 1] > 0.5, 0.2, acc[:, :1024]); alpha[:, :1024] = np.maximum(alpha[:, :1024], tg[:, :1024, 1])
# dark under-layer: each cluster's inner part, so the crown interior never looks see-through
yy, xx = np.mgrid[0:H, 0:1024]
for cx, cy, cr, cl in clusters:
    m = ((xx - cx) ** 2 + (yy - cy) ** 2) < (cr * 0.55) ** 2
    acc[:, :1024][m] = 0.2 + 0.08 * cl; alpha[:, :1024][m] = 1
m0 = ((xx - C) ** 2 + (yy - C) ** 2) < 80 ** 2
acc[:, :1024][m0] = 0.24; alpha[:, :1024][m0] = 1
pts = []
for cx, cy, cr, cl in clusters:
    for k in range(int(55 + cr * 0.9)):
        r_ = abs(rnd.gauss(0, cr * 0.55)); a = rnd.random() * math.tau
        pts.append((cx + math.cos(a) * r_, cy + math.sin(a) * r_, rnd.random() * 0.7 + 0.3 * cl, cy))
for i in range(120):  # stray single leaves around the edge
    a = rnd.random() * math.tau; r_ = R0 * (0.7 + rnd.random() * 0.3)
    pts.append((C + math.cos(a) * r_, C + math.sin(a) * r_ * 0.95, 0.35 + 0.4 * rnd.random(), C))
pts.sort(key=lambda p: p[2])
for x, y, d, cy in pts:
    shade = 0.24 + 0.52 * d - 0.1 * (y - C) / R0
    paste(rnd.choice(leaves), x, y, rnd.random() * 360, 24 + rnd.random() * 20, shade)

# twigs (right half), drawn at 2x then reduced
TW = Image.new('LA', (W * 2, H * 2), (0, 0)); dr = ImageDraw.Draw(TW)
def branch(x, y, ang, ln, w, depth):
    x2, y2 = x + math.cos(ang) * ln, y + math.sin(ang) * ln
    mx, my = (x + x2) / 2 + (rnd.random() - .5) * ln * .3, (y + y2) / 2
    v = 112 + depth * 13
    pts = [(x + (mx - x) * t * 2, y + (my - y) * t * 2) if t < .5 else (mx + (x2 - mx) * (t - .5) * 2, my + (y2 - my) * (t - .5) * 2) for t in [i / 8 for i in range(9)]]
    dr.line(pts, fill=(v, 255), width=max(2, int(w)), joint='curve')
    r = max(1, int(w) // 2); dr.ellipse([x2 - r, y2 - r, x2 + r, y2 + r], fill=(v, 255))
    if depth > 0:
        for k in range(2 + (rnd.random() < .45)):
            branch(x2, y2, ang + (rnd.random() - .5) * 1.3, ln * (.62 + rnd.random() * .18), max(2, w * .62), depth - 1)
for k in range(8):
    branch((1536 + (rnd.random() - .5) * 120) * 2, 2020, -math.pi / 2 + (rnd.random() - .5) * 1.2, (200 + rnd.random() * 90) * 2, 26, 6)
tw = np.asarray(TW.resize((W, H), Image.LANCZOS)).astype(np.float32) / 255
tm = tw[..., 1] > 0.02
acc[:, 1024:][tm[:, 1024:]] = tw[..., 0][:, 1024:][tm[:, 1024:]] / np.maximum(tw[..., 1][:, 1024:][tm[:, 1024:]], 1e-3)
alpha[:, 1024:] = np.maximum(alpha[:, 1024:], tw[..., 1][:, 1024:])
out = np.dstack([np.clip(acc * 255, 0, 255), np.clip(alpha * 255, 0, 255)]).astype(np.uint8)
# bleed colour into transparent texels so mipmaps don't darken edges
g = out[..., 0].astype(np.float32); m = out[..., 1] > 8
for _ in range(6):
    blur = ndimage.uniform_filter(np.where(m, g, 0), 5); wts = ndimage.uniform_filter(m.astype(np.float32), 5)
    fill = (~m) & (wts > 0.01); g[fill] = blur[fill] / wts[fill]; m = m | fill
out[..., 0] = np.clip(g, 0, 255)
Image.fromarray(np.dstack([out[..., 0]] * 3 + [out[..., 1]]), 'RGBA').save(f'{OUT}/foliage.webp', quality=88, method=6)

# conifer tier: needle bundles hanging down/out, ragged lower edge
NW = 512
needle = np.asarray(Image.open(f'{SRC}/PineNeedles001/2K-JPG/PineNeedles001_2K-JPG_Opacity.jpg').convert('L')).astype(np.float32) / 255
lab, n = ndimage.label(needle > 0.3)
nsp = []
for i, sl in enumerate(ndimage.find_objects(lab)):
    m = lab[sl] == i + 1
    if m.sum() < 1500: continue
    a = ndimage.binary_dilation(m, iterations=1).astype(np.float32) * needle[sl]
    nsp.append(Image.fromarray((np.clip(a, 0, 1) * 255).astype(np.uint8), 'L'))
print('needle sprites', len(nsp))
acc = np.full((NW, NW), 0.26, np.float32); al = np.zeros((NW, NW), np.float32)
for k in range(1400):
    sp = rnd.choice(nsp); L = 60 + rnd.random() * 70
    s = L / max(sp.width, sp.height)
    im = sp.resize((max(2, int(sp.width * s)), max(2, int(sp.height * s))), Image.LANCZOS)
    if sp.width > sp.height: im = im.rotate(-90 + (rnd.random() - .5) * 50, expand=True, resample=Image.BICUBIC)
    a = np.asarray(im).astype(np.float32) / 255
    x0, y0 = int(rnd.random() * NW) - im.width // 2, int(rnd.random() * NW * 1.05) - im.height // 2
    shade = 0.38 + 0.4 * rnd.random()
    for ox in (-NW, 0, NW):  # wrap horizontally
        xa, xb = max(0, x0 + ox), min(NW, x0 + ox + im.width); ya, yb = max(0, y0), min(NW, y0 + im.height)
        if xb <= xa or yb <= ya: continue
        aa = a[ya - y0:yb - y0, xa - x0 - ox:xb - x0 - ox]
        acc[ya:yb, xa:xb] = acc[ya:yb, xa:xb] * (1 - aa) + shade * aa
        al[ya:yb, xa:xb] = np.maximum(al[ya:yb, xa:xb], aa)
# solid body above the ragged lower edge
yy, xx = np.mgrid[0:NW, 0:NW]
teeth = 0.1 + 0.1 * np.abs(np.sin(xx * 0.09 + np.sin(xx * 0.023) * 4))
body = (1 - yy / NW) > teeth
al = np.where(body, np.maximum(al, 0.85), al * ((1 - yy / NW) > 0.03))
Image.fromarray(np.dstack([np.clip(acc * 255, 0, 255).astype(np.uint8)] * 3 + [(np.clip(al, 0, 1) * 255).astype(np.uint8)]), 'RGBA').save(f'{OUT}/needles.webp', quality=88, method=6)
print('ok')
