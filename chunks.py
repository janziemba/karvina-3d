import json, math, sys
from shapely.geometry import box, Polygon
m = json.load(open('site/data/meta.json'))
def dec(r):
    x=z=0; out=[]
    for i in range(0,len(r),2):
        x+=r[i]; z+=r[i+1]; out.append((x/10,z/10))
    return out
B = Polygon(dec(m['boundary'])).buffer(450)
S = 1024
x0,z0,x1,z1 = B.bounds
ch = []
for i in range(math.floor(x0/S), math.floor(x1/S)+1):
    for j in range(math.floor(z0/S), math.floor(z1/S)+1):
        if B.intersects(box(i*S, j*S, (i+1)*S, (j+1)*S)): ch.append([i,j])
print(len(ch), min(c[0] for c in ch), max(c[0] for c in ch), min(c[1] for c in ch), max(c[1] for c in ch))
json.dump(ch, open('/tmp/chunks.json','w'), separators=(',',':'))
