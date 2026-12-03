#!/usr/bin/env python3
"""Turn Overpass JSON extracts of Karviná into a compact JSON for the 3D viewer.

Usage: python3 -I process.py RAW_DIR OUT_DIR
"""
import json, math, sys, os, re, random, hashlib
from collections import defaultdict
import numpy as np
from shapely.geometry import Polygon, MultiPolygon, LineString, Point, box
from shapely.ops import unary_union, linemerge
from shapely.strtree import STRtree
from shapely.prepared import prep
from shapely import affinity

RAW, OUT = sys.argv[1], sys.argv[2]
random.seed(42)

def load(name):
    p = os.path.join(RAW, name)
    if not os.path.exists(p):
        return []
    with open(p) as f:
        return json.load(f)["elements"]

E = {}
for part in ["buildings", "transport", "areas", "nodes", "extra"]:
    for el in load(f"{part}.json"):
        E[(el["type"], el["id"])] = el
print("elements", len(E))

# ---------------------------------------------------------------- projection
LAT0, LON0 = 49.85415, 18.54140   # Masarykovo náměstí, Fryštát
R = 6378137.0
KX = R * math.cos(math.radians(LAT0)) * math.pi / 180
KZ = R * math.pi / 180
def proj(lat, lon):
    return ((lon - LON0) * KX, -(lat - LAT0) * KZ)
def geom_pts(g):
    return [proj(p["lat"], p["lon"]) for p in g if p is not None]

# ---------------------------------------------------------------- helpers
def num(v, default=None):
    if v is None: return default
    m = re.search(r"-?\d+(?:[.,]\d+)?", str(v))
    if not m: return default
    x = float(m.group(0).replace(",", "."))
    if "ft" in str(v) or "'" in str(v): x *= 0.3048
    return x

def h01(*a):
    s = hashlib.md5(("|".join(map(str, a))).encode()).digest()
    return int.from_bytes(s[:4], "little") / 2**32

NAMED = {
 "black": "#2b2b2b", "white": "#f2f0ea", "grey": "#9a9a9a", "gray": "#9a9a9a", "darkgrey": "#5a5a5a", "darkgray": "#5a5a5a",
 "lightgrey": "#c8c8c4", "lightgray": "#c8c8c4", "silver": "#c0c0c0", "red": "#a8382c", "darkred": "#7a2a22", "maroon": "#6e2a22",
 "brown": "#7a5136", "beige": "#e6d8b8", "yellow": "#e8d27a", "orange": "#d98a3c", "green": "#6f9a5a", "darkgreen": "#3e5e36",
 "blue": "#4f6f9a", "lightblue": "#a9c4dc", "cream": "#efe6cc", "pink": "#e4b8b0", "tan": "#cfb48a", "olive": "#7d7d4a",
 "purple": "#7a5a8a", "terracotta": "#b85c3c", "sand": "#d8c49a", "ochre": "#c8963c", "salmon": "#e09a80", "navy": "#2a3a5a",
 "teal": "#3a7a7a", "gold": "#c8a040", "ivory": "#f4f0e0",
}
def colour(v):
    if not v: return None
    v = v.strip().lower().replace(" ", "").replace("_", "")
    if v.startswith("#") and len(v) in (4, 7):
        if len(v) == 4: v = "#" + "".join(c * 2 for c in v[1:])
        return v
    if re.fullmatch(r"[0-9a-f]{6}", v): return "#" + v
    return NAMED.get(v)

def hex2int(h): return int(h[1:], 16)

def close_ring(pts):
    if len(pts) > 2 and pts[0] == pts[-1]:
        pts = pts[:-1]
    return pts

def assemble_rings(ways):
    """ways: list of point lists; join open segments into closed rings."""
    rings, open_ = [], []
    for w in ways:
        if len(w) < 2: continue
        if w[0] == w[-1] and len(w) >= 4: rings.append(w)
        else: open_.append(list(w))
    while open_:
        cur = open_.pop()
        changed = True
        while cur[0] != cur[-1] and changed:
            changed = False
            for i, w in enumerate(open_):
                if w[0] == cur[-1]: cur += w[1:]
                elif w[-1] == cur[-1]: cur += w[::-1][1:]
                elif w[-1] == cur[0]: cur = w[:-1] + cur
                elif w[0] == cur[0]: cur = w[::-1][:-1] + cur
                else: continue
                open_.pop(i); changed = True; break
        if cur[0] == cur[-1] and len(cur) >= 4: rings.append(cur)
    return rings

def rel_polygon(rel):
    outers, inners = [], []
    for m in rel.get("members", []):
        if m["type"] != "way" or "geometry" not in m: continue
        pts = geom_pts(m["geometry"])
        (inners if m.get("role") == "inner" else outers).append(pts)
    polys = []
    try:
        outer_rings = [Polygon(r) for r in assemble_rings(outers)]
        inner_rings = [Polygon(r) for r in assemble_rings(inners)]
    except Exception:
        return None
    for o in outer_rings:
        if not o.is_valid: o = o.buffer(0)
        if o.is_empty: continue
        holes = [i for i in inner_rings if o.contains(i.representative_point())]
        try:
            p = o
            for i in holes:
                p = p.difference(i.buffer(0))
            polys.append(p)
        except Exception:
            polys.append(o)
    if not polys: return None
    u = unary_union(polys)
    return u

def way_polygon(w):
    pts = geom_pts(w.get("geometry", []))
    if len(pts) < 4 or pts[0] != pts[-1]: return None
    p = Polygon(pts)
    if not p.is_valid: p = p.buffer(0)
    if p.is_empty or p.area < 1.0: return None
    return p

def polys_of(g):
    if g is None or g.is_empty: return []
    if isinstance(g, Polygon): return [g]
    if isinstance(g, MultiPolygon): return list(g.geoms)
    if hasattr(g, "geoms"): return [x for x in g.geoms if isinstance(x, Polygon)]
    return []

Q = 10  # decimetre quantisation
def enc_ring(coords):
    """Delta-encoded decimetre ints, flat [x0,z0,dx,dz,...]"""
    out, px, pz = [], 0, 0
    for i, (x, z) in enumerate(coords):
        ix, iz = int(round(x * Q)), int(round(z * Q))
        out += [ix - px, iz - pz]
        px, pz = ix, iz
    return out

def ring_coords(ring, simplify=0.0):
    c = list(ring.coords)[:-1]
    return c

def poly_rings(p, tol=0.0):
    if tol: p = p.simplify(tol, preserve_topology=True)
    if p.is_empty or not isinstance(p, Polygon): return None
    ext = list(p.exterior.coords)[:-1]
    if len(ext) < 3: return None
    holes = [list(i.coords)[:-1] for i in p.interiors if len(i.coords) > 3]
    return [ext] + holes

# ---------------------------------------------------------------- boundary / region
bound_rel = E.get(("relation", 436994))
boundary = rel_polygon(bound_rel)
boundary = max(polys_of(boundary), key=lambda p: p.area) if boundary is not None else None
print("boundary area km2", boundary.area / 1e6)
REGION = boundary.buffer(220)
REGION_P = prep(REGION)
minx, minz, maxx, maxz = REGION.bounds

def inside(geom):
    return REGION_P.intersects(geom)

# ---------------------------------------------------------------- landuse index (for heuristics)
LANDUSE = []
for (t, i), el in E.items():
    tg = el.get("tags", {})
    lu = tg.get("landuse")
    if lu in ("residential", "industrial", "commercial", "retail", "railway", "farmyard", "garages", "allotments", "construction", "brownfield"):
        g = way_polygon(el) if t == "way" else (rel_polygon(el) if t == "relation" else None)
        for p in polys_of(g):
            LANDUSE.append((p, lu))
lu_tree = STRtree([p for p, _ in LANDUSE])
def landuse_at(pt):
    for idx in lu_tree.query(pt):
        p, lu = LANDUSE[idx]
        if p.contains(pt): return lu
    return None

# ---------------------------------------------------------------- buildings
SKIP_B = {"no", "construction", "proposed", "demolished", "abandoned_ruins", "destroyed", "razed"}
HOUSE = {"house", "detached", "semidetached_house", "bungalow", "farm", "cabin", "terrace", "villa", "dwelling_house"}
SMALL = {"garage", "garages", "carport", "shed", "hut", "kiosk", "toilets", "service", "storage_tank", "container", "bunker", "greenhouse", "barn", "stable", "cowshed", "farm_auxiliary", "allotment_house", "gazebo", "roof", "shelter", "transformer_tower", "sty", "boathouse", "outbuilding"}
INDUS = {"industrial", "warehouse", "manufacture", "factory", "hangar", "depot", "works", "mine", "silo"}
COMM = {"commercial", "retail", "office", "supermarket", "shop", "hotel", "mall", "store"}
PUBLIC = {"school", "university", "college", "hospital", "public", "civic", "government", "kindergarten", "train_station", "transportation", "sports_hall", "sports_centre", "stadium", "fire_station", "townhall", "museum", "library", "theatre", "cinema", "castle", "palace"}
RELIG = {"church", "chapel", "cathedral", "religious", "temple", "mosque", "synagogue", "monastery"}

# kinds: 0 house,1 apartments,2 commercial,3 industrial,4 small(no windows),5 public,6 church,7 roof-canopy
WALL_PAL = {
 0: ["#e9dcc0", "#f0e2b8", "#e8cfa5", "#dcc9a8", "#efe6d2", "#e5d0b5", "#d8c4a0", "#e3d9c3", "#cbbfa8", "#f1e4c7",
     "#d6b48c", "#e7c9a3", "#c9c3b6", "#e5d8a8", "#d9cdb8", "#e8d3c4", "#d5d8c4", "#f2eadb", "#c8b9a0", "#e6c88e"],
 1: ["#e8d9a8", "#e3c9a0", "#d9d4c8", "#cfd8c6", "#efe3c6", "#c9d3da", "#e6c3a5", "#d6dcc0", "#e9dfb4", "#d8c2b0",
     "#c7d4e0", "#f0e6cf", "#e0cfa0", "#d2c9bd", "#e9c79a", "#d4e0d0", "#e2d6c8", "#cdd2d4"],
 2: ["#d8d8d4", "#cfd3d6", "#e4ddd2", "#bfc6cc", "#e0d6c4", "#d6cbb5", "#c5cbd0"],
 3: ["#b9b6ae", "#a9a8a2", "#c4bfb2", "#9ea5a8", "#b7ad9a", "#a6a49c", "#b0a89a", "#8f9aa0"],
 4: ["#b8b2a6", "#a8a296", "#c9c0b0", "#9c968c", "#bfb3a0"],
 5: ["#e9d9a6", "#e6dcc8", "#e0cba8", "#ddd6c8", "#d8cfb0", "#e4d2b6"],
 6: ["#efe8da", "#e8dcc4", "#eadfbf"],
 7: ["#9a9a98"],
}
ROOF_PITCH_PAL = ["#8e3a28", "#9c4430", "#7a3324", "#6b3a2e", "#4a4643", "#3d3b3a", "#5a3a2c", "#8a4a32", "#a0533a", "#55524e"]
ROOF_FLAT_PAL = ["#6f6d69", "#7b7975", "#4f4e4c", "#8f8d87", "#5d5b58", "#a19d94", "#3f3e3d", "#767068", "#b3b0aa", "#62625e"]

ROOF_CODES = {"flat": 0, "gabled": 1, "hipped": 2, "pyramidal": 3, "skillion": 4, "half-hipped": 2, "mansard": 2,
              "gambrel": 1, "dome": 3, "onion": 3, "round": 1, "saltbox": 1, "cone": 3, "side_hipped": 2}

def building_items():
    items = []
    for (t, i), el in E.items():
        tg = el.get("tags", {})
        b = tg.get("building")
        bp = tg.get("building:part")
        if t == "node": continue
        if (b is None or b in SKIP_B) and (bp is None or bp == "no"): continue
        if t == "way": g = way_polygon(el)
        elif t == "relation" and tg.get("type") in ("multipolygon", "building"):
            if tg.get("type") == "building": continue
            g = rel_polygon(el)
        else: continue
        for p in polys_of(g):
            if p.area < 3 or not inside(p): continue
            items.append({"id": i, "t": t, "tags": tg, "poly": p, "part": bp is not None and (b is None or b in SKIP_B)})
    return items

items = building_items()
parts = [it for it in items if it["part"]]
outlines = [it for it in items if not it["part"]]
print("buildings", len(outlines), "parts", len(parts))
otree = STRtree([it["poly"] for it in outlines])
part_area = defaultdict(float)
for pt in parts:
    rp = pt["poly"].representative_point()
    for idx in otree.query(rp):
        if outlines[idx]["poly"].contains(rp):
            part_area[idx] += pt["poly"].area
for idx, a in part_area.items():
    if a > 0.4 * outlines[idx]["poly"].area:
        outlines[idx]["skip"] = True
render = [it for it in outlines if not it.get("skip")] + parts
print("rendered building volumes", len(render))

def classify(tg, area, lu):
    b = (tg.get("building") or tg.get("building:part") or "yes").lower()
    am = tg.get("amenity", "")
    if b in RELIG or am == "place_of_worship": return 6
    if b in HOUSE: return 0 if area < 400 else 1
    if b in ("apartments", "dormitory", "flats"): return 1
    if b == "residential": return 1 if area > 160 else 0
    if b in SMALL: return 7 if b in ("roof", "carport", "shelter") else 4
    if b in INDUS: return 3
    if b in COMM: return 2
    if b in PUBLIC or am in ("school", "hospital", "townhall", "university", "college", "kindergarten"): return 5
    # building=yes or unknown: use area + landuse
    if area < 30: return 4
    if lu in ("industrial", "railway", "farmyard", "construction", "brownfield"): return 3 if area > 80 else 4
    if lu == "garages": return 4
    if lu in ("commercial", "retail"): return 2 if area > 60 else 4
    if lu == "allotments": return 4
    if area < 260: return 0
    return 1

def obb(p):
    r = p.minimum_rotated_rectangle
    if not isinstance(r, Polygon): return None
    c = list(r.exterior.coords)[:4]
    e1 = (c[1][0] - c[0][0], c[1][1] - c[0][1]); e2 = (c[2][0] - c[1][0], c[2][1] - c[1][1])
    l1, l2 = math.hypot(*e1), math.hypot(*e2)
    if l1 < 0.5 or l2 < 0.5: return None
    if l1 >= l2: ang, L, W = math.atan2(e1[1], e1[0]), l1, l2
    else: ang, L, W = math.atan2(e2[1], e2[0]), l2, l1
    cx, cz = r.centroid.x, r.centroid.y
    return cx, cz, ang, L / 2, W / 2, p.area / r.area

B_out = {"rings": [], "h": [], "mh": [], "roof": [], "rh": [], "ang": [], "obb": [], "kind": [], "wc": [], "rc": [], "lv": [], "seed": [], "tilt": {}}
landmarks = []
for it in render:
    tg, p = it["tags"], it["poly"]
    area = p.area
    lu = landuse_at(p.representative_point())
    kind = classify(tg, area, lu)
    levels = num(tg.get("building:levels"))
    minlev = num(tg.get("building:min_level"), 0)
    height = num(tg.get("height"))
    minh = num(tg.get("min_height"))
    roof_levels = num(tg.get("roof:levels"), 0)
    roof_h = num(tg.get("roof:height"))
    flats = num(tg.get("building:flats"))
    shape = (tg.get("roof:shape") or "").lower()
    seed = h01(it["id"])
    o = obb(p)
    rect = o[5] if o else 0
    # --- levels heuristics
    if levels is None and height is None:
        if kind == 0: levels = 2 if (area > 95 and seed < 0.7) or area > 160 else 1
        elif kind == 1:
            if flats:
                levels = max(2, min(14, round(flats * 64 / max(area, 50))))
            elif area > 900: levels = 8 if seed < 0.6 else 12
            elif area > 450: levels = 4 + int(seed * 5)
            else: levels = 3 + int(seed * 2)
        elif kind == 2: levels = 1 + int(seed * 3) if area < 1500 else 2
        elif kind == 3: levels = None; height = 6 + seed * 8 if area > 400 else 4.5 + seed * 2.5
        elif kind == 4: levels = None; height = 2.6 if area < 60 else 3.4
        elif kind == 5: levels = 2 + int(seed * 3)
        elif kind == 6: levels = None; height = (14 if area > 250 else 8) + seed * 4
        elif kind == 7: levels = None; height = 3.2; minh = 2.6
    lvh = 3.0 if kind in (0, 1) else (3.6 if kind in (2, 5) else 3.2)
    # --- roof shape heuristic
    if not shape:
        if kind == 0 and rect > 0.72 and area < 420:
            aspect = (o[3] / o[4]) if o else 1
            r = h01(it["id"], "roof")
            if aspect < 1.25: shape = "pyramidal" if r < 0.35 else ("hipped" if r < 0.75 else "gabled")
            else: shape = "gabled" if r < 0.58 else "hipped"
        elif kind == 6 and rect > 0.6: shape = "gabled"
        elif kind == 5 and rect > 0.8 and area < 900 and h01(it["id"], "pr") < 0.35: shape = "hipped"
        elif kind == 3 and rect > 0.85 and area < 2500 and h01(it["id"], "ir") < 0.25: shape = "gabled"
        elif kind == 4 and rect > 0.85 and 15 < area < 80 and h01(it["id"], "sr") < 0.25: shape = "gabled"
        else: shape = "flat"
    roof = ROOF_CODES.get(shape, 0)
    if roof and (rect < 0.55 or not o or len(p.interiors) > 0): roof = 0
    # --- roof height
    if roof:
        halfW = o[4]
        pitch = {0: 38, 1: 30, 2: 18, 3: 22, 4: 30, 5: 30, 6: 50, 7: 15}[kind] + (seed - 0.5) * 10
        if roof == 4: pitch *= 0.45
        if roof_h is None:
            if roof_levels: roof_h = roof_levels * 2.6
            else: roof_h = min((2 * halfW if roof == 4 else halfW) * math.tan(math.radians(pitch)), 9 if kind != 6 else 16)
        roof_h = max(0.8, min(roof_h, 18))
    else:
        roof_h = 0
    # --- wall height
    base = minh if minh is not None else minlev * lvh
    if height is not None:
        wall_top = max(base + 1.5, height - roof_h)
    else:
        wall_top = base + (levels or 1) * lvh + (0.6 if kind in (1, 2, 5) else 0.3)
    if minh is None and minlev == 0: base = 0.0
    # --- orientation
    ang = o[2] if o else 0
    if tg.get("roof:orientation") == "across": ang += math.pi / 2
    rd = num(tg.get("roof:direction"))
    if rd is not None and roof in (1, 4):
        # roof:direction is compass direction the slope faces; ridge is perpendicular
        ang = math.radians(90 - rd) + math.pi / 2  # x east, z south; compass 0 = north = -z
        ang = -ang + math.pi  # convert
    # --- colours
    wc = colour(tg.get("building:colour")) or WALL_PAL[kind][int(h01(it["id"], "wc") * len(WALL_PAL[kind]))]
    rc = colour(tg.get("roof:colour"))
    if not rc:
        if roof: rc = ROOF_PITCH_PAL[int(h01(it["id"], "rc") * len(ROOF_PITCH_PAL))]
        else: rc = ROOF_FLAT_PAL[int(h01(it["id"], "rc") * len(ROOF_FLAT_PAL))]
    rings = poly_rings(p, 0.12)
    if not rings: continue
    B_out["rings"].append([enc_ring(r) for r in rings])
    B_out["h"].append(round(wall_top * 10))
    B_out["mh"].append(round(base * 10))
    B_out["roof"].append(roof)
    B_out["rh"].append(round(roof_h * 10))
    B_out["ang"].append(round(ang * 1000))
    B_out["obb"].append([round(o[0] * 10), round(o[1] * 10), round(o[3] * 10), round(o[4] * 10)] if o else [0, 0, 0, 0])
    B_out["kind"].append(kind)
    B_out["wc"].append(hex2int(wc))
    B_out["rc"].append(hex2int(rc))
    B_out["lv"].append(round(lvh * 10))
    B_out["seed"].append(round(seed * 999))
    if re.search(r"Petra z Alkantary", tg.get("name", "")):
        B_out["tilt"][str(len(B_out["seed"]) - 1)] = 6.8   # the famous leaning church of Karviná-Doly
    nm = tg.get("name")
    if nm and (kind in (5, 6) or tg.get("tourism") or tg.get("historic") or area > 3000):
        c = p.centroid
        landmarks.append({"n": nm, "x": round(c.x), "z": round(c.y), "h": round(wall_top + roof_h), "k": kind})
print("buildings out", len(B_out["h"]))

BTREE = STRtree([it["poly"] for it in render])

# ---------------------------------------------------------------- roads
ROAD_W = {"motorway": 11, "trunk": 10, "primary": 9, "secondary": 8, "tertiary": 7, "motorway_link": 5, "trunk_link": 5,
          "primary_link": 5, "secondary_link": 5, "tertiary_link": 5, "unclassified": 5.5, "residential": 5.5, "living_street": 4.5,
          "service": 3.6, "road": 5, "track": 2.8, "pedestrian": 5, "footway": 2.0, "path": 1.4, "cycleway": 2.2, "steps": 2.0,
          "bridleway": 2, "corridor": 2, "busway": 6, "bus_guideway": 6, "raceway": 8}
ROAD_CODE = {k: i for i, k in enumerate(["motorway", "trunk", "primary", "secondary", "tertiary", "unclassified", "residential",
             "living_street", "service", "track", "pedestrian", "footway", "path", "cycleway", "steps", "road", "busway"])}
DRIVE = {"motorway", "trunk", "primary", "secondary", "tertiary", "unclassified", "residential", "living_street", "road",
         "motorway_link", "trunk_link", "primary_link", "secondary_link", "tertiary_link", "busway"}
WALK = {"footway", "path", "pedestrian", "steps", "living_street", "residential", "cycleway", "track", "service", "unclassified", "tertiary", "secondary", "primary"}
SPEED = {"motorway": 110, "trunk": 70, "primary": 50, "secondary": 50, "tertiary": 45, "unclassified": 40, "residential": 30,
         "living_street": 15, "service": 20, "road": 30, "busway": 40}

def base_type(hw):
    return hw.replace("_link", "") if hw.endswith("_link") else hw

def bridge_profile(pts, layer):
    L = [0.0]
    for a, b in zip(pts, pts[1:]): L.append(L[-1] + math.hypot(b[0] - a[0], b[1] - a[1]))
    tot = L[-1]
    if tot < 2: return [0.0] * len(pts)
    H = max(1.2, min(tot * 0.09, 6.5)) * max(1, layer)
    H = min(H, 13)
    ramp = max(1.0, min(tot * 0.35, 45))
    def ss(t):
        t = max(0, min(1, t)); return t * t * (3 - 2 * t)
    return [H * ss(s / ramp) * ss((tot - s) / ramp) for s in L]

def densify(pts, ys, step):
    """insert points so bridges ramp smoothly"""
    out, oy = [pts[0]], [ys[0]]
    for (a, b), (ya, yb) in zip(zip(pts, pts[1:]), zip(ys, ys[1:])):
        d = math.hypot(b[0] - a[0], b[1] - a[1])
        n = int(d // step)
        for k in range(1, n + 1):
            t = k / (n + 1)
            out.append((a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)); oy.append(None)
        out.append(b); oy.append(yb)
    return out, oy

R_out = {"pts": [], "type": [], "w": [], "flags": [], "y": [], "name": []}
NAMES = []; NAME_IDX = {}
def name_idx(n):
    if not n: return -1
    if n not in NAME_IDX: NAME_IDX[n] = len(NAMES); NAMES.append(n)
    return NAME_IDX[n]

drive_ways, walk_ways, rail_ways = [], [], []
area_highways = []
for (t, i), el in E.items():
    if t != "way": continue
    tg = el.get("tags", {})
    hw = tg.get("highway")
    if not hw: continue
    if hw in ("proposed", "construction", "platform", "elevator", "abandoned", "razed", "bus_stop", "rest_area", "services"): continue
    pts = geom_pts(el.get("geometry", []))
    if len(pts) < 2: continue
    ls = LineString(pts)
    if not inside(ls): continue
    if tg.get("area") == "yes" or (hw == "pedestrian" and pts[0] == pts[-1] and len(pts) > 3 and tg.get("area") != "no"):
        area_highways.append((el, hw)); continue
    bt = base_type(hw)
    if bt not in ROAD_CODE:
        if bt in ("corridor", "bridleway"): bt = "path"
        else: continue
    w = num(tg.get("width"))
    lanes = num(tg.get("lanes"))
    if w is None or w > 30 or w < 0.8:
        w = ROAD_W.get(hw, 4)
        if lanes and bt in ("primary", "secondary", "tertiary", "trunk", "motorway"): w = max(w, lanes * 3.25 + 0.6)
    tunnel = tg.get("tunnel") in ("yes", "building_passage", "culvert") or tg.get("covered") == "yes"
    bridge = tg.get("bridge") not in (None, "no")
    layer = int(num(tg.get("layer"), 0) or 0)
    oneway = tg.get("oneway") in ("yes", "1", "true", "-1") or tg.get("junction") in ("roundabout", "circular") or hw.endswith("motorway")
    rev = tg.get("oneway") == "-1"
    if rev: pts = pts[::-1]
    nodes = el.get("nodes", [])
    if rev: nodes = nodes[::-1]
    ys = bridge_profile(pts, max(1, layer)) if bridge else [0.0] * len(pts)
    if bridge:
        pts2, ys2 = densify(pts, ys, 6.0)
        # recompute ys on densified
        ys2 = bridge_profile(pts2, max(1, layer))
        rpts, rys = pts2, ys2
    else:
        rpts, rys = pts, ys
    if tunnel and layer < 0: pass
    flags = (1 if oneway else 0) | (2 if bridge else 0) | (4 if tunnel else 0) | ((tg.get("surface") in ("unpaved", "gravel", "dirt", "ground", "grass", "compacted", "fine_gravel", "earth", "mud", "sand")) << 3) \
        | ((tg.get("surface") in ("paving_stones", "sett", "cobblestone", "concrete:plates", "unhewn_cobblestone")) << 4) | ((1 if tg.get("junction") == "roundabout" else 0) << 5)
    if not tunnel:
        R_out["pts"].append(enc_ring(rpts))
        R_out["type"].append(ROAD_CODE[bt])
        R_out["w"].append(round(w * 10))
        R_out["flags"].append(flags)
        R_out["y"].append([round(y * 10) for y in rys] if bridge else 0)
        R_out["name"].append(name_idx(tg.get("name")))
    info = {"id": i, "pts": pts, "nodes": nodes, "ys": ys, "bt": bt, "hw": hw, "w": w, "oneway": oneway,
            "bridge": bridge, "tunnel": tunnel, "lanes": lanes, "maxspeed": num(tg.get("maxspeed")),
            "access": tg.get("access"), "service": tg.get("service")}
    if hw in DRIVE or (hw == "service" and tg.get("service") in (None, "alley")):
        if tg.get("access") not in ("no", "private") and tg.get("motor_vehicle") not in ("no", "private"):
            drive_ways.append(info)
    if bt in WALK and tg.get("foot") != "no" and tg.get("access") not in ("no", "private"):
        walk_ways.append(info)
print("roads", len(R_out["type"]), "drive", len(drive_ways), "walk", len(walk_ways))

# ---------------------------------------------------------------- graphs
def build_graph(ways, weighted_types=None):
    deg = defaultdict(int)
    for w in ways:
        for k, n in enumerate(w["nodes"]):
            deg[n] += 2 if (k == 0 or k == len(w["nodes"]) - 1) else 1
    node_ids = {}
    nodes_xy = []
    edges = []
    def nid(n, xy):
        if n not in node_ids:
            node_ids[n] = len(nodes_xy); nodes_xy.append(xy)
        return node_ids[n]
    for w in ways:
        ns, ps, ys = w["nodes"], w["pts"], w["ys"]
        if len(ns) != len(ps): continue
        start = 0
        for k in range(1, len(ns)):
            if deg[ns[k]] >= 2 or k == len(ns) - 1:
                seg = ps[start:k + 1]; sy = ys[start:k + 1]
                if len(seg) >= 2:
                    a, b = nid(ns[start], ps[start]), nid(ns[k], ps[k])
                    L = sum(math.hypot(q[0] - p_[0], q[1] - p_[1]) for p_, q in zip(seg, seg[1:]))
                    if L > 0.5:
                        edges.append({"a": a, "b": b, "pts": seg, "ys": sy, "L": L, "w": w})
                start = k
    return nodes_xy, edges

def largest_component(nodes_xy, edges):
    adj = defaultdict(list)
    for ei, e in enumerate(edges):
        adj[e["a"]].append(e["b"]); adj[e["b"]].append(e["a"])
    seen, best = {}, None
    comp_id = 0
    sizes = {}
    for n in range(len(nodes_xy)):
        if n in seen: continue
        stack = [n]; seen[n] = comp_id; cnt = 0
        while stack:
            u = stack.pop(); cnt += 1
            for v in adj[u]:
                if v not in seen: seen[v] = comp_id; stack.append(v)
        sizes[comp_id] = cnt; comp_id += 1
    return seen, sizes

def pack_graph(nodes_xy, edges, kind):
    seen, sizes = largest_component(nodes_xy, edges)
    keep_edges = [e for e in edges if sizes[seen[e["a"]]] >= 6]
    used = sorted({e["a"] for e in keep_edges} | {e["b"] for e in keep_edges})
    remap = {o: n for n, o in enumerate(used)}
    out = {"nodes": [], "edges": []}
    for o in used:
        x, z = nodes_xy[o]; out["nodes"] += [round(x * 10), round(z * 10)]
    for e in keep_edges:
        w = e["w"]
        if kind == "drive":
            sp = w["maxspeed"] or SPEED.get(w["bt"], 30)
            sp = min(sp, 70)
            meta = [ROAD_CODE.get(w["bt"], 6), 1 if w["oneway"] else 0, round(w["w"] * 10), round(sp), int(w["lanes"] or (2 if not w["oneway"] else 1))]
        else:
            meta = [ROAD_CODE.get(w["bt"], 11), round(w["w"] * 10)]
        ys = e["ys"]
        out["edges"].append([remap[e["a"]], remap[e["b"]], enc_ring(e["pts"]), [round(y * 10) for y in ys] if any(ys) else 0] + meta)
    return out

dn, de = build_graph(drive_ways)
DRIVE_G = pack_graph(dn, de, "drive")
wn, we = build_graph(walk_ways)
WALK_G = pack_graph(wn, we, "walk")
print("drive graph", len(DRIVE_G["nodes"]) // 2, len(DRIVE_G["edges"]), "walk graph", len(WALK_G["nodes"]) // 2, len(WALK_G["edges"]))

# ---------------------------------------------------------------- railways
RL_out = {"pts": [], "kind": [], "y": []}
for (t, i), el in E.items():
    if t != "way": continue
    tg = el.get("tags", {})
    rw = tg.get("railway")
    if rw not in ("rail", "light_rail", "narrow_gauge", "tram", "subway", "preserved", "funicular", "monorail", "miniature"): continue
    pts = geom_pts(el.get("geometry", []))
    if len(pts) < 2 or not inside(LineString(pts)): continue
    if tg.get("tunnel") == "yes": continue
    bridge = tg.get("bridge") not in (None, "no")
    layer = int(num(tg.get("layer"), 0) or 0)
    service = tg.get("service")
    k = 0 if not service else (1 if service in ("siding", "spur") else 2)
    if bridge:
        pts, _ = densify(pts, [0] * len(pts), 6.0)
        ys = bridge_profile(pts, max(1, layer))
    RL_out["pts"].append(enc_ring(pts)); RL_out["kind"].append(k)
    RL_out["y"].append([round(y * 10) for y in ys] if bridge else 0)
    if not service and tg.get("usage") != "industrial":
        rail_ways.append({"id": i, "pts": pts, "nodes": el.get("nodes", []) if not bridge else None, "ys": ys if bridge else [0.0] * len(pts),
                          "bt": "rail", "w": 3, "oneway": False, "maxspeed": num(tg.get("maxspeed")), "lanes": 1})
# rail graph: bridges were densified (node ids lost) -> rebuild those with synthetic ids at ends
rw2 = []
for w in rail_ways:
    if w["nodes"] is None:
        el = E[("way", w["id"])]
        nodes = el["nodes"]
        synth = [nodes[0]] + [-(w["id"] * 1000 + k) for k in range(1, len(w["pts"]) - 1)] + [nodes[-1]]
        w["nodes"] = synth
    rw2.append(w)
rn, re_ = build_graph(rw2)
RAIL_G = pack_graph(rn, re_, "walk")
print("rails", len(RL_out["kind"]), "rail graph edges", len(RAIL_G["edges"]))

# ---------------------------------------------------------------- areas
# codes and draw priority (lower drawn first)
AREA_T = {
 "residential": (0, 0), "farmland": (1, 0), "meadow": (2, 1), "grass": (3, 2), "forest": (4, 2), "industrial": (5, 0),
 "commercial": (6, 0), "retail": (6, 0), "railway": (7, 1), "cemetery": (8, 2), "allotments": (9, 1), "orchard": (10, 1),
 "farmyard": (11, 0), "brownfield": (12, 1), "construction": (12, 1), "landfill": (13, 1), "quarry": (13, 1), "scrub": (14, 2),
 "heath": (14, 2), "wetland": (15, 2), "sand": (16, 3), "bare_rock": (16, 3), "park": (17, 2), "garden": (18, 3),
 "pitch": (19, 4), "playground": (20, 4), "parking": (21, 5), "paved": (22, 5), "water": (23, 6), "garages": (24, 1),
 "track": (25, 4), "stadium": (17, 2), "swimming_pool": (26, 6), "plant_nursery": (9, 1), "greenhouse_horticulture": (9, 1),
 "vineyard": (10, 1), "village_green": (3, 2), "recreation_ground": (3, 2), "golf_course": (3, 2), "grassland": (2, 1),
 "school": (27, 1), "military": (5, 0), "religious": (8, 2), "fuel": (21, 5), "wood": (4, 2), "flowerbed": (18, 3),
}
def area_kind(tg):
    lu, nat, le, am, mm, wt = tg.get("landuse"), tg.get("natural"), tg.get("leisure"), tg.get("amenity"), tg.get("man_made"), tg.get("waterway")
    if nat == "water" or lu in ("reservoir", "basin") or wt in ("riverbank", "dock") or tg.get("water"): return "water"
    if le == "swimming_pool": return "swimming_pool"
    if am in ("parking", "fuel", "bicycle_parking", "motorcycle_parking") or lu == "garages" and False: return "parking"
    if le in ("pitch",): return "pitch"
    if le in ("track",): return "track"
    if le in ("playground",): return "playground"
    if le in ("park", "garden", "dog_park", "nature_reserve", "common"):
        return "garden" if le == "garden" else ("park" if le != "nature_reserve" else None)
    if le in ("stadium", "sports_centre", "recreation_ground", "golf_course"): return "stadium" if le == "stadium" else ("grass" if le != "sports_centre" else None)
    if nat in ("wood",) or lu == "forest": return "forest"
    if nat in ("scrub", "heath", "wetland", "sand", "bare_rock", "grassland", "scree", "shingle"):
        return {"scree": "bare_rock", "shingle": "sand"}.get(nat, nat)
    if lu in AREA_T: return lu
    if lu in ("village_green", "recreation_ground", "flowerbed", "plant_nursery", "greenhouse_horticulture", "vineyard"): return lu
    if lu in ("religious",): return "cemetery" if False else None
    if am in ("school", "university", "college", "kindergarten", "hospital"): return None
    if am == "grave_yard": return "cemetery"
    if mm in ("wastewater_plant", "works", "water_works"): return "industrial"
    return None

A_out = {"rings": [], "t": []}
area_list = []
for (t, i), el in E.items():
    if t == "node": continue
    tg = el.get("tags", {})
    if "building" in tg or "building:part" in tg: continue
    k = area_kind(tg)
    if k is None: continue
    if t == "way": g = way_polygon(el)
    elif tg.get("type") == "multipolygon": g = rel_polygon(el)
    else: continue
    if g is None: continue
    try:
        g = g.intersection(REGION)
    except Exception:
        continue
    for p in polys_of(g):
        if p.area < 4: continue
        area_list.append((AREA_T[k][1], p.area, k, p, i))
for el, hw in area_highways:
    g = way_polygon(el)
    for p in polys_of(g):
        area_list.append((5, p.area, "paved", p, el["id"]))
area_list.sort(key=lambda a: (a[0], -a[1]))
for pr, ar, k, p, i in area_list:
    rings = poly_rings(p, 0.4)
    if not rings: continue
    A_out["rings"].append([enc_ring(r) for r in rings]); A_out["t"].append(AREA_T[k][0])
print("areas", len(A_out["t"]))

# ---------------------------------------------------------------- waterways
WW_W = {"river": 12, "stream": 2.5, "canal": 5, "drain": 1.5, "ditch": 1.2, "brook": 1.5}
W_out = {"pts": [], "w": []}
for (t, i), el in E.items():
    if t != "way": continue
    tg = el.get("tags", {})
    wt = tg.get("waterway")
    if wt not in WW_W or tg.get("tunnel") in ("culvert", "yes"): continue
    pts = geom_pts(el.get("geometry", []))
    if len(pts) < 2 or not inside(LineString(pts)): continue
    w = num(tg.get("width"), WW_W[wt])
    if w > 60: w = WW_W[wt]
    W_out["pts"].append(enc_ring(pts)); W_out["w"].append(round(w * 10))
print("waterways", len(W_out["w"]))

# ---------------------------------------------------------------- obstacles for procedural placement
road_buf = []
for w in drive_ways + walk_ways:
    road_buf.append(LineString(w["pts"]).buffer(w["w"] / 2 + 1.2, cap_style=2, resolution=2))
for pts in RL_out["pts"]:
    pass
road_union = unary_union(road_buf) if road_buf else None
water_polys = [p for pr, ar, k, p, i in area_list if k in ("water", "swimming_pool", "parking", "paved", "pitch", "track")]
obst = unary_union([road_union] + water_polys + [it["poly"].buffer(1.0) for it in render])
OBST = prep(obst.buffer(0) if not obst.is_valid else obst)
print("obstacles ready")

def sample_poly(p, spacing, jitter=0.45, salt=0):
    x0, z0, x1, z1 = p.bounds
    pp = prep(p)
    pts = []
    nx = int((x1 - x0) / spacing) + 1; nz = int((z1 - z0) / spacing) + 1
    if nx * nz > 400000: return pts
    for ix in range(nx):
        for iz in range(nz):
            x = x0 + (ix + 0.5 + (random.random() - 0.5) * 2 * jitter) * spacing
            z = z0 + (iz + 0.5 + (random.random() - 0.5) * 2 * jitter) * spacing
            pt = Point(x, z)
            if pp.contains(pt): pts.append(pt)
    return pts

# ---------------------------------------------------------------- trees
T_out = []  # x, z, height dm, type (0 broadleaf, 1 conifer, 2 bush, 3 fruit, 4 birch-like)
def add_tree(x, z, h, typ):
    T_out.extend([round(x * 10), round(z * 10), round(h * 10), typ])

for (t, i), el in E.items():
    tg = el.get("tags", {})
    if t == "node" and tg.get("natural") == "tree":
        x, z = proj(el["lat"], el["lon"])
        if not REGION_P.contains(Point(x, z)): continue
        lt = tg.get("leaf_type")
        typ = 1 if lt == "needleleaved" else 0
        h = num(tg.get("height"), 7 + h01(i) * 9)
        add_tree(x, z, min(h, 30), typ)
    elif t == "way" and tg.get("natural") == "tree_row":
        pts = geom_pts(el.get("geometry", []))
        if len(pts) < 2: continue
        ls = LineString(pts)
        if not inside(ls): continue
        n = max(1, int(ls.length / 8))
        lt = tg.get("leaf_type")
        for k in range(n + 1):
            q = ls.interpolate(k / n, normalized=True)
            add_tree(q.x, q.y, 8 + random.random() * 7, 1 if lt == "needleleaved" else 0)
n_osm_trees = len(T_out) // 4

DENS = {"forest": (13.5, 0.9), "scrub": (7, 0.6), "park": (17, 0.55), "cemetery": (13, 0.6), "orchard": (7, 0.85),
        "residential": (24, 0.33), "allotments": (14, 0.5), "garden": (14, 0.5), "wetland": (16, 0.35), "heath": (14, 0.3),
        "meadow": (40, 0.06), "grass": (30, 0.12), "brownfield": (16, 0.35), "landfill": (14, 0.45), "stadium": (40, 0.1)}
for pr, ar, k, p, i in area_list:
    if k not in DENS: continue
    sp, prob = DENS[k]
    el_tags = (E.get(("way", i)) or E.get(("relation", i)) or {}).get("tags", {})
    lt = el_tags.get("leaf_type")
    for pt in sample_poly(p, sp):
        if random.random() > prob: continue
        if OBST.contains(pt): continue
        r = random.random()
        if k == "forest":
            if lt == "needleleaved": typ = 1 if r < 0.9 else 0
            elif lt == "broadleaved": typ = 0 if r < 0.85 else 4
            else: typ = 1 if r < 0.35 else (4 if r < 0.45 else 0)
            h = 12 + random.random() * 12
        elif k in ("scrub", "heath", "wetland"):
            typ = 2 if r < 0.75 else (4 if r < 0.9 else 0); h = 2 + random.random() * 3 if typ == 2 else 6 + random.random() * 6
        elif k == "orchard":
            typ = 3; h = 3.5 + random.random() * 2
        elif k in ("residential", "allotments", "garden"):
            typ = 3 if r < 0.3 else (1 if r < 0.45 else (2 if r < 0.6 else 0)); h = 4 + random.random() * 8 if typ != 2 else 1.5 + random.random() * 1.5
        elif k == "cemetery":
            typ = 1 if r < 0.4 else 0; h = 8 + random.random() * 10
        elif k == "brownfield" or k == "landfill":
            typ = 4 if r < 0.5 else (2 if r < 0.8 else 0); h = 5 + random.random() * 9
        else:
            typ = 0 if r < 0.75 else (1 if r < 0.9 else 4); h = 8 + random.random() * 12
        add_tree(pt.x, pt.y, h, typ)
print("trees", len(T_out) // 4, "(osm", n_osm_trees, ")")

# ---------------------------------------------------------------- street lamps
L_out = []
for (t, i), el in E.items():
    if t == "node" and el.get("tags", {}).get("highway") == "street_lamp":
        x, z = proj(el["lat"], el["lon"])
        if REGION_P.contains(Point(x, z)): L_out += [round(x * 10), round(z * 10), 0]
osm_lamps = len(L_out) // 3
LAMP_SP = {"primary": 34, "secondary": 34, "tertiary": 32, "residential": 33, "living_street": 28, "unclassified": 38, "pedestrian": 22, "footway": 30, "service": 45}
lamp_pts = []
for w in drive_ways + [w for w in walk_ways if w["bt"] in ("pedestrian", "footway")]:
    sp = LAMP_SP.get(w["bt"])
    if not sp or w["tunnel"]: continue
    if w["bt"] == "footway" and h01(w["id"], "fl") > 0.45: continue
    ls = LineString(w["pts"])
    n = int(ls.length / sp)
    side = 1 if h01(w["id"]) < 0.5 else -1
    for k in range(n):
        d = (k + 0.5) * sp
        a = ls.interpolate(max(0, d - 0.5)); b = ls.interpolate(min(ls.length, d + 0.5))
        dx, dz = b.x - a.x, b.y - a.y; L = math.hypot(dx, dz) or 1
        nx, nz = -dz / L, dx / L
        if w["bt"] in ("primary", "secondary", "tertiary"): s = side if k % 2 == 0 else -side
        else: s = side
        off = w["w"] / 2 + 0.7
        x, z = (a.x + b.x) / 2 + nx * off * s, (a.y + b.y) / 2 + nz * off * s
        lamp_pts.append((x, z, math.atan2(-nx * s, -nz * s)))
# thin lamps too close to each other
grid = {}
for x, z, ang in lamp_pts:
    key = (int(x // 14), int(z // 14))
    if key in grid: continue
    if any((key[0] + a, key[1] + b) in grid for a in (-1, 0, 1) for b in (-1, 0, 1)): continue
    pt = Point(x, z)
    hit = False
    for idx in BTREE.query(pt):
        if render[idx]["poly"].contains(pt): hit = True; break
    if hit: continue
    grid[key] = 1
    L_out += [round(x * 10), round(z * 10), round(ang * 100)]
print("lamps", len(L_out) // 3, "(osm", osm_lamps, ")")

# ---------------------------------------------------------------- vertical structures (chimneys, towers, masts, pylons)
S_out = []  # x, z, height dm, kind (0 chimney,1 tower,2 mast,3 water tower,4 pylon,5 headframe)
for (t, i), el in E.items():
    tg = el.get("tags", {})
    mm = tg.get("man_made"); pw = tg.get("power")
    kind = None
    if mm == "chimney": kind, dh = 0, 60
    elif mm in ("tower", "communications_tower"): kind, dh = 1, 25
    elif mm == "mast": kind, dh = 2, 40
    elif mm == "water_tower": kind, dh = 3, 30
    elif mm in ("headframe", "mineshaft") or tg.get("headframe") == "yes": kind, dh = 5, 45
    elif pw == "tower": kind, dh = 4, 32
    if kind is None: continue
    if mm == "tower" and tg.get("tower:type") in ("headframe", "mine"): kind = 5
    if t == "node":
        x, z = proj(el["lat"], el["lon"])
    else:
        g = way_polygon(el)
        if g is None:
            pts = geom_pts(el.get("geometry", []))
            if not pts: continue
            x, z = pts[0]
        else:
            x, z = g.centroid.x, g.centroid.y
    if not REGION_P.contains(Point(x, z)): continue
    S_out += [round(x * 10), round(z * 10), round(num(tg.get("height"), dh) * 10), kind]
print("structures", len(S_out) // 4)

# power lines between pylons
P_out = []
for (t, i), el in E.items():
    if t == "way" and el.get("tags", {}).get("power") == "line":
        pts = geom_pts(el.get("geometry", []))
        if len(pts) >= 2 and inside(LineString(pts)):
            P_out.append(enc_ring(pts))
print("power lines", len(P_out))

# ---------------------------------------------------------------- places / POIs
PL_out = []
for (t, i), el in E.items():
    tg = el.get("tags", {})
    if t == "node" and tg.get("place") in ("suburb", "quarter", "neighbourhood", "village", "hamlet", "locality", "town", "city", "isolated_dwelling"):
        x, z = proj(el["lat"], el["lon"])
        if REGION.buffer(1500).contains(Point(x, z)) and tg.get("name"):
            PL_out.append({"n": tg["name"], "x": round(x), "z": round(z), "p": tg["place"]})
POI = []
for (t, i), el in E.items():
    tg = el.get("tags", {})
    if not tg.get("name"): continue
    good = tg.get("tourism") in ("attraction", "museum", "viewpoint", "hotel", "gallery") or tg.get("historic") in ("castle", "church", "monument", "memorial", "manor", "chapel") \
        or tg.get("amenity") in ("place_of_worship", "townhall", "theatre", "cinema", "hospital") or tg.get("railway") == "station" or tg.get("leisure") in ("park", "stadium", "water_park")\
        or (tg.get("natural") == "water" and tg.get("name")) or tg.get("place") == "square"
    if not good: continue
    if t == "node": x, z = proj(el["lat"], el["lon"])
    else:
        if "bounds" not in el: continue
        bb = el["bounds"]; x, z = proj((bb["minlat"] + bb["maxlat"]) / 2, (bb["minlon"] + bb["maxlon"]) / 2)
    if not REGION_P.contains(Point(x, z)): continue
    POI.append({"n": tg["name"], "x": round(x), "z": round(z), "c": tg.get("tourism") or tg.get("historic") or tg.get("amenity") or tg.get("railway") or tg.get("leisure") or tg.get("natural") or tg.get("place")})
print("places", len(PL_out), "pois", len(POI))

# ---------------------------------------------------------------- write
bring = boundary.simplify(2.0)
meta = {
    "origin": [LAT0, LON0],
    "bounds": [round(minx), round(minz), round(maxx), round(maxz)],
    "boundary": enc_ring(list(bring.exterior.coords)[:-1]),
    "names": NAMES, "places": PL_out, "pois": POI, "landmarks": landmarks,
    "osm_timestamp": None,
}
for part in ["buildings", "transport", "areas", "nodes"]:
    p = os.path.join(RAW, f"{part}.json")
    if os.path.exists(p):
        with open(p) as f:
            head = f.read(2000)
        m = re.search(r'"timestamp_osm_base":\s*"([^"]+)"', head)
        if m: meta["osm_timestamp"] = m.group(1); break

os.makedirs(OUT, exist_ok=True)
def dump(name, obj):
    s = json.dumps(obj, separators=(",", ":"), ensure_ascii=False)
    with open(os.path.join(OUT, name), "w") as f: f.write(s)
    print(f"{name}: {len(s)/1e6:.2f} MB")
dump("meta.json", meta)
dump("buildings.json", B_out)
dump("roads.json", {"roads": R_out, "rails": RL_out, "water": W_out, "power": P_out})
dump("areas.json", A_out)
dump("nature.json", {"trees": T_out, "lamps": L_out, "structures": S_out})
dump("graphs.json", {"drive": DRIVE_G, "walk": WALK_G, "rail": RAIL_G})

# ---------------------------------------------------------------- street furniture, parked cars, hedges
road_lines = [(LineString(w["pts"]), w) for w in drive_ways]
RTREE = STRtree([l for l, _ in road_lines])
def road_dir(x, z, maxd=40):
    pt = Point(x, z)
    idx = RTREE.query_nearest(pt, max_distance=maxd)
    if len(idx) == 0: return None
    l, w = road_lines[int(idx[0])]
    d = l.project(pt); a = l.interpolate(max(0, d - 1)); b = l.interpolate(min(l.length, d + 1))
    ang = math.atan2(b.x - a.x, b.y - a.y)   # yaw so that local +z runs along the road
    c = l.interpolate(d)
    return ang, w["w"], (c.x, c.y), l.distance(pt)

F = {"crossings": [], "stops": [], "benches": [], "signals": [], "hedges": [], "parked": []}
node_way = {}
for w in drive_ways:
    for n in w["nodes"]: node_way[n] = w
for (t, i), el in E.items():
    if t != "node": continue
    tg = el.get("tags", {})
    x, z = proj(el["lat"], el["lon"])
    if not REGION_P.contains(Point(x, z)): continue
    hw = tg.get("highway")
    if hw == "crossing" and tg.get("crossing") not in ("unmarked", "no"):
        w = node_way.get(i)
        rd = road_dir(x, z, 6)
        if rd: F["crossings"] += [round(x * 10), round(z * 10), round(rd[0] * 1000), round((w["w"] if w else rd[1]) * 10)]
    elif hw == "bus_stop" or (tg.get("public_transport") == "platform" and tg.get("bus") == "yes"):
        rd = road_dir(x, z, 30)
        if rd:
            ang, rw, (cx, cz), dist = rd
            # stand beside the kerb, facing the road
            sx, sz = x - cx, z - cz; L = math.hypot(sx, sz)
            if L < 0.5:
                sx, sz = math.cos(ang), -math.sin(ang); L = 1
            off = rw / 2 + 2.2
            px, pz = cx + sx / L * off, cz + sz / L * off
            face = math.atan2(-sx, -sz)
            shelter = 0 if tg.get("shelter") == "no" else 1
            F["stops"] += [round(px * 10), round(pz * 10), round(face * 1000), shelter]
    elif tg.get("amenity") == "bench":
        a = num(tg.get("direction"))
        ang = math.radians(a) if a is not None else h01(i, "b") * 6.283
        F["benches"] += [round(x * 10), round(z * 10), round(ang * 1000)]
    elif hw == "traffic_signals":
        rd = road_dir(x, z, 10)
        if rd:
            ang, rw, (cx, cz), _ = rd
            nx, nz = math.cos(ang), -math.sin(ang)
            for s in (1, -1):
                F["signals"] += [round((cx + nx * s * (rw / 2 + 1.2)) * 10), round((cz + nz * s * (rw / 2 + 1.2)) * 10), round((ang + (0 if s > 0 else math.pi)) * 1000)]
for (t, i), el in E.items():
    if t != "way": continue
    tg = el.get("tags", {})
    if tg.get("barrier") == "hedge":
        pts = geom_pts(el.get("geometry", []))
        if len(pts) >= 2 and inside(LineString(pts)): F["hedges"].append(enc_ring(pts))
    elif tg.get("amenity") == "parking" and tg.get("parking") not in ("underground", "multi-storey", "rooftop") and tg.get("building") is None:
        p = way_polygon(el)
        if p is None or p.area < 120 or not inside(p): continue
        o = obb(p)
        if not o: continue
        cx, cz, ang, hl, hw_, _ = o
        inner = prep(p.buffer(-1.2))
        ca, sa = math.cos(ang), math.sin(ang)
        # rows run along the long axis; cars stand across it, back to back, with a 6 m aisle every two rows
        v = -hw_ + 2.6; row = 0
        while v < hw_ - 2.4:
            u = -hl + 1.4
            while u < hl - 1.2:
                x = cx + ca * u - sa * v; z = cz + sa * u + ca * v
                if inner.contains(Point(x, z)) and h01(i, round(u, 1), round(v, 1)) < 0.62:
                    yaw = math.atan2(-sa, ca) + (math.pi if row % 2 else 0) + (h01(i, u, "j") - 0.5) * 0.06
                    F["parked"] += [round(x * 10), round(z * 10), round(yaw * 1000), int(h01(i, u, v, "c") * 1000)]
                u += 2.55
            v += 5.2 if row % 2 == 0 else 5.2 + 6.0
            row += 1
print("crossings", len(F["crossings"]) // 4, "stops", len(F["stops"]) // 4, "benches", len(F["benches"]) // 3,
      "signals", len(F["signals"]) // 3, "hedges", len(F["hedges"]), "parked cars", len(F["parked"]) // 4)
dump("furniture.json", F)
