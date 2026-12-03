# Unpacks the 12.5 cm aerial photo pack (karvina-ortho-x.bin: 4-byte length, JSON header, WebP files) into <site>/ortho
# and lists the new cells in ortho/index.json as level "x".   python3 unpack_x.py <pack> <site folder>
import sys, json, os, struct, hashlib
pack, site = sys.argv[1], sys.argv[2]
b = open(pack, 'rb').read(); hl = struct.unpack('<I', b[:4])[0]; hdr = json.loads(b[4:4 + hl].decode()); base = 4 + hl
assert hdr['kind'] == 'ortho-x' and hdr['cell'] == 128 and hdr['px'] == 1024, hdr.get('kind')
cells = []
for it in hdr['items']:
    name = it['name']; assert name.startswith('x_') and name.endswith('.webp') and '/' not in name and '\\' not in name and '..' not in name, name
    d = b[base + it['off']: base + it['off'] + it['len']]; assert d[:4] == b'RIFF' and d[8:12] == b'WEBP', name
    open(os.path.join(site, 'ortho', name), 'wb').write(d); i, j = name[2:-5].split('_'); cells.append([int(i), int(j)])
ip = os.path.join(site, 'ortho', 'index.json'); idx = json.load(open(ip)); idx.setdefault('levels', {})['x'] = cells
idx['sourceX'] = 'ČÚZK Ortofoto ČR (ArcGIS ORTOFOTO, 0.125 m), CC BY 4.0'
open(ip, 'w').write(json.dumps(idx, separators=(',', ':'), ensure_ascii=False))
print(len(cells), 'cells,', len(b), 'bytes, sha256', hashlib.sha256(b).hexdigest()[:16])
