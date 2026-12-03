# Builds site/tex from CC0 ambientCG materials (GitHub mirror) -> tex_<layer>_d.jpg / _n.jpg
import json, os, sys
from PIL import Image
SRC = '/tmp/cc0'
OUT = sys.argv[1]
SIZE = int(sys.argv[2]) if len(sys.argv) > 2 else 1024
M = {  # layer: (repo, asset, metres per repeat)
 'plaster': ('ambientcg-materials-painted-plaster', 'PaintedPlaster017', 2.0),
 'brick': ('ambientcg-materials-bricks', 'Bricks005', 2.0),
 'roof': ('ambientcg-materials-roofing-tiles', 'RoofingTiles012A', 2.6),
 'flatroof': ('ambientcg-materials-ground', 'Ground002', 2.0),
 'metal': ('ambientcg-materials-corrugated-steel', 'CorrugatedSteel007A', 2.4),
 'asphalt': ('ambientcg-materials-road', 'Road012A', 3.0),
 'paving': ('ambientcg-materials-paving-stones', 'PavingStones006', 0.8),
 'cobble': ('ambientcg-materials-paving-stones', 'PavingStones009', 0.8),
 'grass': ('ambientcg-materials-grass', 'Grass001', 2.0),
 'forest': ('ambientcg-materials-ground', 'Ground003', 2.0),
 'gravel': ('ambientcg-materials-ground', 'Ground022', 1.5),
 'concrete': ('ambientcg-materials-concrete', 'Concrete015', 3.0),
}
os.makedirs(OUT, exist_ok=True)
files, info = [], {}
for k, (repo, a, size_m) in M.items():
    base = f'{SRC}/{repo}/{a}/2K-JPG/{a}_2K-JPG_'
    d = Image.open(base + 'Color.jpg').convert('RGB')
    ao = base + 'AmbientOcclusion.jpg'
    if os.path.exists(ao):  # bake a little AO into albedo for depth
        from PIL import ImageChops
        a_ = Image.open(ao).convert('L').point(lambda v: int(255 - (255 - v) * 0.6))
        d = ImageChops.multiply(d, Image.merge('RGB', (a_, a_, a_)))
    d.resize((SIZE, SIZE), Image.LANCZOS).save(f'{OUT}/tex_{k}_d.jpg', quality=88, optimize=True)
    n = Image.open(base + 'NormalGL.jpg').convert('RGB')
    n.resize((SIZE, SIZE), Image.LANCZOS).save(f'{OUT}/tex_{k}_n.jpg', quality=92, optimize=True)
    files += [f'tex_{k}_d.jpg', f'tex_{k}_n.jpg']
    info[k] = {'asset': a, 'size_m': size_m, 'source': f'https://ambientcg.com/a/{a}', 'license': 'CC0 1.0'}
json.dump({'files': files, 'size': SIZE}, open(f'{OUT}/index.json', 'w'))
json.dump(info, open(f'{OUT}/info.json', 'w'), indent=1)
print('ok', len(files))
