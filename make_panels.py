# Façade tiles for the blocks of flats (site/tex/panel): the straightened photo crops in panel_src/ are cleaned up (a branch, a
# satellite dish, a window cut by the edge), given an alpha channel that marks the glazing, and described for the shader:
# which part of each tile is plain window bays, which is a stair bay or a balcony, where a row of bays may be cut.
import json, numpy as np
from PIL import Image
from scipy import ndimage as ndi
S, D = 'panel_src/', 'site/tex/panel/'
src = json.load(open(S + 'index.json'))
grid = lambda xs, ys: [[x0, y0, x1, y1] for (y0, y1) in ys for (x0, x1) in xs]
SPEC = {
  'yellow': dict(win=grid([(29, 104), (164, 237), (296, 368)], [(20, 75), (120, 174), (219, 274)]), plain=[0, 1, 3], bays=[1 / 3, 2 / 3], cells=3, balc=1),
  'green': dict(win=grid([(28, 101), (161, 232), (293, 364)], [(21, 75), (121, 177), (221, 275)]), plain=[0, 1, 3], bays=[1 / 3, 2 / 3], cells=3, balc=1),
  'pink': dict(win=grid([(196, 255), (318, 377)], [(25, 75), (125, 175), (225, 275)]) + [[24, 62, 122, 112], [24, 167, 122, 215], [24, 268, 122, 300], [24, 0, 122, 16]],
               plain=[164 / 400, 1, 2], stair=[0, 146 / 400], stairWall=[118 / 300, 163 / 300], bays=[164 / 400, 282 / 400], cells=3, balc=1, plainOnly=1),
  'sand': dict(crop=369, win=[[12, 35, 62, 87], [97, 36, 142, 87], [14, 133, 66, 186], [100, 135, 145, 187], [16, 232, 68, 290], [104, 238, 150, 292],
                              [176, 8, 229, 30], [262, 8, 322, 30], [182, 111, 235, 135], [272, 111, 329, 135], [186, 218, 239, 245], [259, 196, 349, 246]],
               plain=[0, 78 / 369, 1], bays=[78 / 369, 142 / 369], cells=4, balc=0),
  'mint': dict(win=grid([(35, 100), (173, 237), (303, 366)], [(28, 71), (128, 173), (228, 273)]), plain=[0, 1, 3], bays=[1 / 3, 2 / 3], cells=3, balc=1),
  'orange': dict(win=grid([(9, 122), (142, 255)], [(8, 51), (108, 153), (208, 251)]) + grid([(285, 317), (351, 389)], [(19, 68), (117, 166), (213, 263)]),
                 plain=[270 / 400, 1, 1], bays=[1 / 3, 270 / 400], cells=3, balc=0),
}
tiles = []
for i, t in enumerate(src['tiles']):
    sp = SPEC[t['name']]; im = np.asarray(Image.open(S + t['file']).convert('RGB')).astype(np.float32); H, W = im.shape[:2]
    if t['name'] == 'pink':                       # the stair window cut by the bottom edge carries on at the top
        im[0:22, 8:139] = im[199:221, 8:139]
    if t['name'] == 'mint':                       # a spruce branch on the left edge: plain wall from between the windows instead
        k = np.clip((34 - np.arange(40)) / 8, 0, 1)[None, :, None]; im[:, 0:40] = im[:, 104:144] * k + im[:, 0:40] * (1 - k)
    if t['name'] == 'orange':                     # a satellite dish
        im[216:270, 256:270] = im[117:171, 256:270]; im[216:270, 270:290] = im[216:270, 322:342]
    a = np.zeros((H, W), np.float32)
    for x0, y0, x1, y1 in sp['win']: a[max(0, y0 + 1):y1 - 1, x0 + 1:x1 - 1] = 1
    a = ndi.gaussian_filter(a, 0.7); cw = sp.get('crop', W)
    rgba = np.dstack([im, 255 - a * 155])[:, :cw].clip(0, 255).astype(np.uint8)        # alpha 255 = wall, 100 = glass (never 0: a 2-D canvas would drop the colour)
    out = Image.merge('RGBA', [*Image.fromarray(rgba[..., :3], 'RGB').resize((400, 300), Image.LANCZOS).split(), Image.fromarray(rgba[..., 3], 'L').resize((400, 300), Image.LANCZOS)]); out.save(D + t['file'], 'WEBP', quality=92, alpha_quality=90, method=6, exact=True)
    px0, px1 = int(sp['plain'][0] * cw), int(sp['plain'][1] * cw); wallpx = im[:, px0:px1][a[:, px0:px1] < 0.02]; med = np.median(wallpx, 0)       # the colour of the bare wall
    e = dict(t); e['wall'] = '#%02x%02x%02x' % tuple(int(round(v)) for v in med); e['width'] = round(t['width'] * cw / W, 2); e['plain'] = [round(v, 4) for v in sp['plain']]; e['bays'] = [round(v, 4) for v in sp['bays']]
    e['stair'] = [round(v, 4) for v in sp.get('stair', [0, 0])]; e.update({'stairWall': [round(v, 4) for v in sp['stairWall']]} if 'stairWall' in sp else {}); e['plainOnly'] = sp.get('plainOnly', 0); e['cells'] = sp['cells']; e['balconies'] = sp['balc']
    tiles.append(e)
note = ('Façades of blocks of flats cut from photographs (straightened, cropped to whole bays and three floors, repeated along the walls; alpha 255 is wall, 100 is glazing). '
        'width: metres across the tile. bays: where a row may be cut (fractions of the tile). plain: from, to and number of bays of the part that is only windows. '
        'stair: from, to of a stair bay, stairWall: rows of it (from the top) that are bare wall. Shared under the licence of each original.')
json.dump({'note': note, 'tiles': tiles}, open(D + 'index.json', 'w'), ensure_ascii=False, indent=1)
sheet = Image.new('RGB', (1210, 610), (40, 40, 40))
for i, t in enumerate(tiles):
    im = np.asarray(Image.open(D + t['file']).convert('RGBA')).astype(np.float32); rgb = im[..., :3]; al = (255 - im[..., 3:]) / 155
    sheet.paste(Image.fromarray((rgb * (1 - 0.5 * al) + np.array([255, 0, 255]) * 0.5 * al).astype(np.uint8)), (2 + (i % 3) * 403, 2 + (i // 3) * 303))
sheet.save('/tmp/pt/final_sheet.png'); print([(t['name'], t['width']) for t in tiles]); import os; print(sum(os.path.getsize(D + t['file']) for t in tiles))
