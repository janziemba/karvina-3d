#!/usr/bin/env python3
"""Wall finishes for the buildings: 16 photographed materials (ambientCG, CC0, via the zuujis-cc0 GitHub mirror)
packed 4 x 4 into site/tex/walls_d.webp (colour) and walls_n.webp (normals); site/tex/walls.json lists them."""
import json, os
from PIL import Image
SRC = '/tmp/cc0'; OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'site', 'tex'); T = 512
M = [  # key, repo, asset, metres covered by one repeat
 ('smooth', 'painted-plaster', 'PaintedPlaster017', 2.0), ('flaking', 'painted-plaster', 'PaintedPlaster015', 2.4), ('ruined', 'painted-plaster', 'PaintedPlaster006', 2.6), ('render', 'more-5', 'Plaster001', 1.8),
 ('coarse', 'more-5', 'Plaster003', 1.8), ('aggregate', 'concrete', 'Concrete011', 1.4), ('panels', 'concrete', 'Concrete007', 2.8), ('concrete', 'concrete-2', 'Concrete034', 2.4),
 ('brick', 'bricks', 'Bricks025', 1.2), ('klinker', 'bricks', 'Bricks023', 0.75), ('oldbrick', 'bricks', 'Bricks012', 1.2), ('palebrick', 'bricks', 'Bricks019', 1.2),
 ('paintedbrick', 'more-5', 'PaintedBricks004', 1.5), ('boards', 'wood-siding', 'WoodSiding003', 1.8), ('sheet', 'corrugated-steel', 'CorrugatedSteel005', 2.0), ('tiles', 'tiles', 'Tiles009', 1.2)]
D = Image.new('RGB', (4 * T, 4 * T)); N = Image.new('RGB', (4 * T, 4 * T), (128, 128, 255)); info = []
for k, (key, repo, a, size) in enumerate(M):
    base = f'{SRC}/ambientcg-materials-{repo}/{a}/1K-JPG/{a}_1K-JPG_'
    D.paste(Image.open(base + 'Color.jpg').convert('RGB').resize((T, T), Image.LANCZOS), ((k % 4) * T, (k // 4) * T))
    N.paste(Image.open(base + 'NormalGL.jpg').convert('RGB').resize((T, T), Image.LANCZOS), ((k % 4) * T, (k // 4) * T))
    info.append({'key': key, 'asset': a, 'size_m': size, 'source': f'https://ambientcg.com/a/{a}', 'license': 'CC0 1.0'})
D.save(os.path.join(OUT, 'walls_d.webp'), 'WEBP', quality=88, method=6); N.save(os.path.join(OUT, 'walls_n.webp'), 'WEBP', quality=90, method=6)
json.dump(info, open(os.path.join(OUT, 'walls.json'), 'w'), indent=1)
print({f: os.path.getsize(os.path.join(OUT, f)) // 1024 for f in ('walls_d.webp', 'walls_n.webp')}); D.resize((1024, 1024)).save('/tmp/walls_preview.png')
