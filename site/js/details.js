// Three-dimensional detail on the measured buildings: balconies and loggias on blocks of flats, chimneys on houses,
// lift rooms and ventilation plant on flat roofs. Everything is instanced and laid out from the same bay / storey grid
// the façade shader uses, so a balcony always sits in front of its own windows.
import * as THREE from 'three';
import { ORDER } from './city.js';
import { bakedDepth, noTerrain } from './terrain.js';
import { PANELS, panelOf, layout } from './panels.js';

const fr = (x) => x - Math.floor(x), hh = (a, b) => fr(Math.sin(a * 127.1 + b * 311.7) * 43758.5453);
const CELL = 400;

// a box list -> one geometry with a grey level per box (multiplied by the instance colour)
function boxes(list) {
  const pos = [], nor = [], col = [], idx = [];
  for (const [x0, x1, y0, y1, z0, z1, g = 1] of list) {
    const F = [[[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1]], [[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [0, 0, -1]],
      [[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [1, 0, 0]], [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0]],
      [[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], [0, 1, 0]], [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [0, -1, 0]]];
    for (const f of F) {
      const b = pos.length / 3, n = f[4], s = n[1] > 0 ? 1.06 : n[1] < 0 ? 0.6 : 1;
      for (let k = 0; k < 4; k++) { pos.push(...f[k]); nor.push(...n); col.push(g * s, g * s, g * s); }
      idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx);
  return g;
}
const D = 1.25;          // how far a balcony stands out
function shapes() {
  const slab = [-0.5, 0.5, -0.16, 0, 0, D, 0.74];
  const solid = [slab, [-0.5, 0.5, 0, 1.02, D - 0.07, D, 1], [-0.5, -0.47, 0, 1.02, 0, D, 1], [0.47, 0.5, 0, 1.02, 0, D, 1], [-0.5, 0.5, 1.02, 1.06, D - 0.09, D + 0.01, 0.5]];
  const rail = [slab, [-0.5, 0.5, 1.0, 1.05, D - 0.05, D, 0.42], [-0.5, 0.5, 0.06, 0.1, D - 0.05, D, 0.42], [-0.5, -0.485, 1.0, 1.05, 0, D, 0.42], [0.485, 0.5, 1.0, 1.05, 0, D, 0.42],
    [-0.46, 0.46, 0.14, 0.92, D - 0.035, D - 0.02, 1]];                                             // an infill sheet behind the bars
  for (let k = 0; k <= 10; k++) { const x = -0.5 + k / 10 * 0.99; rail.push([x, x + 0.01, 0.1, 1.0, D - 0.045, D - 0.015, 0.42]); }
  for (const sx of [-0.5, 0.49]) for (let k = 1; k <= 3; k++) rail.push([sx, sx + 0.01, 0.1, 1.0, D * k / 4, D * k / 4 + 0.03, 0.42]);
  const loggia = [slab, [-0.5, 0.5, 0, 1.0, D - 0.08, D, 1], [-0.5, -0.455, 0, 2.8, 0, D, 0.86], [0.455, 0.5, 0, 2.8, 0, D, 0.86], [-0.5, 0.5, 2.64, 2.8, 0, D, 0.74]];
  const box = [[-0.5, 0.5, 0, 1, -0.5, 0.5, 1]];
  const stack = [[-0.5, 0.5, 0, 0.9, -0.5, 0.5, 1], [-0.6, 0.6, 0.9, 1, -0.6, 0.6, 0.55]];           // chimney with its cap
  const vent = [[-0.5, 0.5, 0, 0.7, -0.5, 0.5, 0.8], [-0.42, 0.42, 0.7, 0.78, -0.42, 0.42, 0.35], [-0.5, 0.5, 0.78, 1, -0.5, 0.5, 0.8]];
  return { solid: boxes(solid), rail: boxes(rail), loggia: boxes(loggia), box: boxes(box), stack: boxes(stack), vent: boxes(vent) };
}

export function buildDetails(walls, roofAt, inside) {
  const group = new THREE.Group(); group.name = 'details';
  if (!walls || !walls.length) return group;
  // pieces of one wall -> one wall; walls -> buildings
  const seen = new Set(), B = new Map();
  for (const w of walls) {
    const k = Math.round(w.ox * 2) + ',' + Math.round(w.oz * 2) + ',' + Math.round(Math.atan2(w.ez, w.ex) * 20); if (seen.has(k)) continue; seen.add(k);
    let b = B.get(w.key); if (!b) B.set(w.key, b = { walls: [], kind: w.kind, L: 0, sx: 0, sz: 0, sl: 0 });
    b.walls.push(w); const mx = w.ox + w.ex * w.len / 2, mz = w.oz + w.ez * w.len / 2; b.sx += mx * w.len; b.sz += mz * w.len; b.sl += w.len; if (w.len > b.L) { b.L = w.len; b.long = w; }
  }
  const cells = new Map(), m4 = new THREE.Matrix4(), col = new THREE.Color();
  let gy = 0;
  const put = (type, x, y, z, ax, az, sx, sy, sz, c) => {
    y += gy;
    // local x along (az, -ax) so that local z points along (ax, az)
    const key = Math.floor(x / CELL) + ',' + Math.floor(z / CELL); let cell = cells.get(key); if (!cell) cells.set(key, cell = {});
    const a = cell[type] || (cell[type] = { m: [], c: [] });
    m4.set(az * sx, 0, ax * sz, x, 0, sy, 0, y, -ax * sx, 0, az * sz, z, 0, 0, 0, 1); a.m.push(...m4.elements); a.c.push(c[0], c[1], c[2]);
  };
  const ACC = [[0.93, 0.93, 0.9], [0.62, 0.62, 0.6], [0.6, 0.28, 0.22], [0.82, 0.62, 0.24], [0.28, 0.44, 0.62], [0.36, 0.55, 0.4], [0.86, 0.8, 0.64], [0.45, 0.3, 0.2]];
  // plant only stands on roofs that really are flat (a low-pitched tiled roof passes the eave test but not this one)
  const level = (x, z, y, w) => { for (const d of [-2.5, 2.5]) { const a = roofAt(x + w.nx * d, z + w.nz * d), b = roofAt(x + w.ex * d, z + w.ez * d); if ((a !== undefined && Math.abs(a - y) > 0.3) || (b !== undefined && Math.abs(b - y) > 0.3)) return false; } return true; };
  let nb = 0, nc = 0, nr = 0;
  for (const b of B.values()) {
    const w0 = b.long, sd = Math.floor(w0.sz * 65280 + 0.5) / 65280 * 255, cx = b.sx / b.sl, cz = b.sz / b.sl, kind = b.kind; gy = w0.base || 0;
    const top = roofAt(cx, cz);
    if (kind === 1 && w0.eave > 8 && b.L >= 9) {
      // ---- balconies: in stacks on one long side (the other side has the entrances)
      const hs = hh(sd, 3.3), type = hs < 0.4 ? 'loggia' : hs < 0.75 ? 'solid' : 'rail', flip = hh(sd, 5.1) < 0.5 ? 1 : -1, p = hh(sd, 7.7) < 0.55 ? 2 : (hh(sd, 7.7) < 0.85 ? 3 : 1), off = Math.floor(hh(sd, 9.9) * p);
      const both = hh(sd, 17.7) < 0.22, ha = hh(sd, 11.1), acc = type === 'rail' ? (ha < 0.5 ? [0.34, 0.36, 0.38] : [0.8, 0.82, 0.84]) : ha < 0.3 ? w0.col.map(v => v * 0.82) : ACC[Math.floor(hh(sd, 13.3) * ACC.length)];
      for (const w of b.walls) {
        const ti = w.rs ? panelOf(1, w.eave, w.rs) : -1;
        if (ti >= 0) {
          // a photographed façade (panels.js): balconies only where the picture has plain windows, hung on its own bays, on the
          // balcony side of the row - and the whole row has the same kind
          const t = PANELS.tiles[ti], sr = w.rs * 255; if (w.role !== 1 || !t.balconies || hh(sr, 15.5) >= 0.8) continue;
          const mx = w.ox + w.ex * w.len / 2, mz = w.oz + w.ez * w.len / 2; if (inside(mx + w.nx * 1.8, mz + w.nz * 1.8)) continue;
          const floors = Math.max(1, Math.floor(Math.max(w.eave, 2.6) / 2.8 + 0.35)), lvh = Math.max(w.eave, 2.6) / floors; if (floors < 3) continue;
          const hs = hh(sr, 3.3), ty = hs < 0.35 ? 'loggia' : hs < 0.7 ? 'solid' : 'rail', pp = hh(sr, 7.7) < 0.5 ? 2 : (hh(sr, 7.7) < 0.85 ? 3 : 1), of = Math.floor(hh(sr, 9.9) * pp), ha = hh(sr, 11.1);
          if (!t.lin) { const k = new THREE.Color(t.wall); t.lin = [k.r, k.g, k.b]; }
          const ac = ty === 'rail' ? (ha < 0.5 ? [0.34, 0.36, 0.38] : [0.8, 0.82, 0.84]) : ha < 0.45 ? t.lin.map(v => v * 0.8) : ha < 0.7 ? [0.8, 0.8, 0.77] : ACC[Math.floor(hh(sr, 13.3) * ACC.length)];
          layout(w.len, t, 1).forEach((bay, j) => {
            if (bay.kind !== 'win' || (pp > 1 && j % pp !== of)) return;
            const u = (bay.x0 + bay.x1) / 2, bw = bay.x1 - bay.x0;
            for (let f = 1; f < floors; f++) { put(ty, w.ox + w.ex * u, f * lvh + 0.02, w.oz + w.ez * u, w.nx, w.nz, bw * (ty === 'loggia' ? 1 : 0.86), ty === 'loggia' ? lvh / 2.8 : 1, 1, ac); nb++; }
          });
          continue;
        }
        if (hh(sd, 15.5) >= 0.86) continue;
        if (w.len < 6.5 || w.len < b.L * 0.3 || (w.role ? (w.role !== 1 && !(both && w.role === 2)) : ((w.nx * w0.nx + w.nz * w0.nz) * flip < 0.6 && !both))) continue;
        const mx = w.ox + w.ex * w.len / 2, mz = w.oz + w.ez * w.len / 2; if (inside(mx + w.nx * 1.8, mz + w.nz * 1.8) || inside(mx + w.ex * w.len * 0.3 + w.nx * 1.8, mz + w.ez * w.len * 0.3 + w.nz * 1.8)) continue;
        const sz = Math.floor(w.sz * 65280 + 0.5) / 65280, cwN = 2.9 * (0.85 + 0.35 * fr(sz * 13.1)), n = Math.max(1, Math.floor(w.len / cwN + 0.5)), cw = w.len / n;
        const floors = Math.max(1, Math.floor(Math.max(w.eave, 2.6) / 2.8 + 0.35)), lvh = Math.max(w.eave, 2.6) / floors; if (floors < 3) continue;
        for (let j = 0; j < n; j++) {
          if (j % p !== off && p > 1) continue;
          for (let f = 1; f < floors; f++) {
            const u = (j + 0.5) * cw; put(type, w.ox + w.ex * u, f * lvh + 0.02, w.oz + w.ez * u, w.nx, w.nz, cw * (type === 'loggia' ? 1 : 0.84), type === 'loggia' ? lvh / 2.8 : 1, 1, acc); nb++;
          }
        }
      }
      // ---- lift rooms and vents on the flat roof
      if (top !== undefined && top - w0.eave < 1.2) {
        const k = Math.max(1, Math.round(b.L / 24));
        for (let i = 0; i < k; i++) {
          const t = ((i + 0.5) / k - 0.5) * b.L * 0.8, x = cx + w0.ex * t - w0.nx * 1.2 * flip, z = cz + w0.ez * t - w0.nz * 1.2 * flip, y = roofAt(x, z); if (y === undefined || !inside(x, z) || !level(x, z, y, w0)) continue;
          put('box', x, y - 0.2, z, w0.nx, w0.nz, 3 + hh(sd, i) * 1.4, 2.4 + hh(sd, i + 9) * 0.8, 2.6 + hh(sd, i + 5) * 0.8, w0.col.map(v => v * 0.88)); nr++;
          const x2 = x + w0.ex * 4.5, z2 = z + w0.ez * 4.5, y2 = roofAt(x2, z2); if (y2 !== undefined) { put('vent', x2, y2 - 0.1, z2, w0.nx, w0.nz, 0.7, 0.9, 0.7, [0.6, 0.6, 0.6]); nr++; }
        }
      }
    } else if ((kind === 0 || kind === 5) && top !== undefined && top > 3.2 && b.L > 5) {
      // ---- chimneys: near the ridge, square to the house
      const k = kind === 5 ? 1 + Math.floor(hh(sd, 2.2) * 2.4) : (hh(sd, 2.2) < 0.86 ? 1 : 2);
      for (let i = 0; i < k; i++) {
        const t = (hh(sd, 4.4 + i) - 0.5) * b.L * 0.55, s = (hh(sd, 6.6 + i) - 0.5) * 2.2, x = cx + w0.ex * t + w0.nx * s, z = cz + w0.ez * t + w0.nz * s, y = roofAt(x, z);
        if (y === undefined || y < 3 || y < top - 2.5) continue;
        const hc = hh(sd, 8.8 + i), c = hc < 0.45 ? [0.5, 0.25, 0.19] : hc < 0.75 ? [0.78, 0.76, 0.7] : [0.36, 0.34, 0.33], wd = 0.42 + hh(sd, 10 + i) * 0.22;
        put('stack', x, y - 0.5, z, w0.nx, w0.nz, wd * (hh(sd, 12 + i) < 0.3 ? 1.9 : 1), 1.5 + hh(sd, 14 + i) * 0.7, wd, c); nc++;
      }
    } else if ((kind === 3 || kind === 2) && top !== undefined && top - w0.eave < 1.5 && b.L > 14) {
      // ---- air handling units on the big flat roofs
      const k = Math.min(7, Math.round(b.sl / 45));
      for (let i = 0; i < k; i++) {
        const x = cx + w0.ex * (hh(sd, i + 1) - 0.5) * b.L * 0.7 + w0.nx * (hh(sd, i + 21) - 0.5) * 8, z = cz + w0.ez * (hh(sd, i + 1) - 0.5) * b.L * 0.7 + w0.nz * (hh(sd, i + 21) - 0.5) * 8, y = roofAt(x, z);
        if (y === undefined || !inside(x, z) || !level(x, z, y, w0)) continue;
        if (hh(sd, i + 31) < 0.55) put('vent', x, y - 0.1, z, w0.nx, w0.nz, 1.6 + hh(sd, i + 41) * 1.6, 1.1, 1.2 + hh(sd, i + 51), [0.68, 0.7, 0.72]); else put('box', x, y - 0.1, z, w0.nx, w0.nz, 1 + hh(sd, i + 41) * 2.4, 0.7 + hh(sd, i + 61) * 1.2, 1 + hh(sd, i + 51) * 1.6, [0.62, 0.63, 0.64]); nr++;
      }
    }
  }
  const G = shapes(), mat = noTerrain(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.86, metalness: 0.02 })); mat.name = 'details';
  const list = [];
  for (const [key, cell] of cells) {
    const [ix, iz] = key.split(',').map(Number), cxz = [(ix + 0.5) * CELL, (iz + 0.5) * CELL];
    for (const type in cell) {
      const a = cell[type], n = a.c.length / 3, mesh = bakedDepth(new THREE.InstancedMesh(G[type], mat, n));
      mesh.instanceMatrix.array.set(a.m); for (let i = 0; i < n; i++) mesh.setColorAt(i, col.setRGB(a.c[3 * i], a.c[3 * i + 1], a.c[3 * i + 2]));
      mesh.castShadow = true; mesh.receiveShadow = true; mesh.renderOrder = ORDER.world; mesh.computeBoundingSphere(); mesh.userData.far = type === 'rail' ? 700 : type === 'stack' || type === 'vent' ? 1100 : 1700;
      mesh.userData.c = cxz; mesh.userData.type = type; group.add(mesh); list.push(mesh);
    }
  }
  group.userData.counts = { balconies: nb, chimneys: nc, roof: nr, meshes: list.length };
  // far cells are not worth drawing: from a distance the façade texture carries the look
  group.userData.update = (cam) => { for (const m of list) { const d = Math.hypot(cam.x - m.userData.c[0], cam.z - m.userData.c[1]) - CELL * 0.71; m.visible = Math.hypot(d, cam.y) < m.userData.far; } };
  return group;
}

// ---------------------------------------------------------------- fences
// Fences, rails and walls round the kinds of ground that really have them: allotments and gardens (wire mesh), sports pitches
// (rail or high mesh), playgrounds (low coloured pickets), cemeteries (wall), works yards (high mesh). Panels that would stand on
// a road or a path are left out, which is also where the gates are.
export function buildFences(types, rings, graphs, inside) {
  const group = new THREE.Group(); group.name = 'fences';
  // type -> [style, height]
  const STYLE = { 9: ['mesh', 1.5], 18: ['picket', 1.1], 10: ['mesh', 1.5], 19: ['pitch', 1.1], 20: ['picket', 0.95], 8: ['wall', 1.9], 5: ['mesh', 2.1] };
  const P = [], grid = new Map(), seen = new Set(), key = (x, z) => Math.floor(x / 4) * 100003 + Math.floor(z / 4);
  for (let i = 0; i < types.length; i++) {
    const st = STYLE[types[i]]; if (!st) continue;
    const r = rings[i]; if (!r || r.length < 6) continue; const n = r.length / 2;
    let area = 0, per = 0; for (let k = 0; k < n; k++) { const j = (k + 1) % n; area += r[2 * k] * r[2 * j + 1] - r[2 * j] * r[2 * k + 1]; per += Math.hypot(r[2 * j] - r[2 * k], r[2 * j + 1] - r[2 * k + 1]); }
    area = Math.abs(area) / 2; if (area < 60 || per > 6000) continue;
    const hs = hh(r[0] * 0.37, r[1] * 0.53);
    let style = st[0], h = st[1];
    if (style === 'pitch') { if (area < 900) { style = 'mesh'; h = 3.2; } else if (hs < 0.45) continue; else style = 'rail'; }      // courts get a ball cage, big fields a rail (or nothing)
    if (types[i] === 5 && hs < 0.3) continue;
    for (let k = 0; k < n; k++) {
      const j = (k + 1) % n, ax = r[2 * k], az = r[2 * k + 1], bx = r[2 * j], bz = r[2 * j + 1], L = Math.hypot(bx - ax, bz - az); if (L < 0.8) continue;
      const m = Math.max(1, Math.round(L / 2.5)), dx = (bx - ax) / L, dz = (bz - az) / L, pl = L / m;
      for (let q = 0; q < m; q++) {
        const t = (q + 0.5) * pl, x = ax + dx * t, z = az + dz * t, sk = Math.round(x) * 100003 + Math.round(z); if (seen.has(sk)) continue; seen.add(sk);
        const p = { x, z, dx, dz, len: pl, style, h, hs, ok: true }; P.push(p); const g = key(x, z); let l = grid.get(g); if (!l) grid.set(g, l = []); l.push(p);
      }
    }
  }
  // roads and paths knock out the panels they pass through
  for (const g of graphs) for (const e of g.edges) {
    const rad = (e.w || 2) / 2 + (g.kind === 'drive' ? 1.6 : 1.1), p = e.pts, n = p.length / 2;
    for (let k = 1; k < n; k++) {
      const ax = p[2 * k - 2], az = p[2 * k - 1], bx = p[2 * k], bz = p[2 * k + 1], L = Math.hypot(bx - ax, bz - az), m = Math.max(1, Math.ceil(L / 2));
      for (let q = 0; q <= m; q++) {
        const x = ax + (bx - ax) * q / m, z = az + (bz - az) * q / m, c = Math.ceil(rad / 4);
        for (let gx = -c; gx <= c; gx++) for (let gz = -c; gz <= c; gz++) { const l = grid.get(key(x + gx * 4, z + gz * 4)); if (l) for (const f of l) if (f.ok && Math.hypot(f.x - x, f.z - z) < rad + f.len * 0.4) f.ok = false; }
      }
    }
  }
  const post = [-0.5, -0.5 + 0.028, 0, 1, -0.035, 0.035, 0.75];
  const G = {
    mesh: boxes([post, [-0.5, 0.5, 0.97, 1, -0.012, 0.012, 0.7], [-0.5, 0.5, 0.02, 0.05, -0.012, 0.012, 0.7]]),
    rail: boxes([[-0.5, -0.5 + 0.035, 0, 1, -0.04, 0.04, 1], [-0.5, 0.5, 0.92, 1, -0.03, 0.03, 1], [-0.5, 0.5, 0.45, 0.51, -0.02, 0.02, 1]]),
    wall: boxes([[-0.5, 0.5, 0, 0.93, -0.16, 0.16, 1], [-0.5, 0.5, 0.93, 1, -0.2, 0.2, 0.62]]),
    picket: boxes([post, [-0.5, 0.5, 0.74, 0.8, -0.02, 0.02, 0.8], [-0.5, 0.5, 0.2, 0.26, -0.02, 0.02, 0.8], ...Array.from({ length: 9 }, (_, k) => [-0.47 + k * 0.108, -0.47 + k * 0.108 + 0.04, 0.06, 1, 0.02, 0.04, 1])]),
  };
  const sheetG = new THREE.BufferGeometry();
  sheetG.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, 0.05, 0, 0.5, 0.05, 0, 0.5, 0.97, 0, -0.5, 0.97, 0], 3)); sheetG.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], 3)); sheetG.setIndex([0, 1, 2, 0, 2, 3]);
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, metalness: 0.05 }); mat.name = 'fences';
  const sheetMat = new THREE.MeshStandardMaterial({ color: 0x5d6b62, roughness: 0.7, transparent: true, opacity: 0.3, depthWrite: false, side: THREE.DoubleSide }); sheetMat.name = 'fence mesh';
  const PICK = [[0.42, 0.3, 0.2], [0.3, 0.42, 0.3], [0.85, 0.72, 0.2], [0.72, 0.25, 0.2], [0.25, 0.4, 0.62], [0.8, 0.8, 0.76]], WALL = [[0.8, 0.78, 0.72], [0.55, 0.3, 0.24], [0.66, 0.64, 0.6]];
  const cells = new Map(), m4 = new THREE.Matrix4(), col = new THREE.Color(); let count = 0;
  for (const p of P) {
    if (!p.ok || inside(p.x, p.z)) continue; count++;
    const k = Math.floor(p.x / CELL) + ',' + Math.floor(p.z / CELL); let cell = cells.get(k); if (!cell) cells.set(k, cell = {});
    const a = cell[p.style] || (cell[p.style] = { m: [], c: [] });
    m4.set(p.dx * p.len, 0, -p.dz, p.x, 0, p.h, 0, 0, p.dz * p.len, 0, p.dx, p.z, 0, 0, 0, 1); a.m.push(...m4.elements);
    const c = p.style === 'mesh' ? (p.hs < 0.6 ? [0.3, 0.4, 0.33] : [0.45, 0.47, 0.48]) : p.style === 'rail' ? [0.82, 0.83, 0.84] : p.style === 'wall' ? WALL[Math.floor(p.hs * 3)] : PICK[Math.floor(p.hs * PICK.length)]; a.c.push(c[0], c[1], c[2]);
  }
  const list = [];
  for (const [k, cell] of cells) {
    const [ix, iz] = k.split(',').map(Number), cxz = [(ix + 0.5) * CELL, (iz + 0.5) * CELL];
    for (const type in cell) {
      const a = cell[type], n = a.c.length / 3, mk = (geo, material, shadow) => { const mesh = new THREE.InstancedMesh(geo, material, n); mesh.instanceMatrix.array.set(a.m); mesh.castShadow = shadow; mesh.receiveShadow = shadow; mesh.renderOrder = shadow ? ORDER.world : ORDER.world + 1; mesh.computeBoundingSphere(); mesh.userData.c = cxz; group.add(mesh); list.push(mesh); return mesh; };
      const mesh = mk(G[type], mat, true); for (let i = 0; i < n; i++) mesh.setColorAt(i, col.setRGB(a.c[3 * i], a.c[3 * i + 1], a.c[3 * i + 2]));
      if (type === 'mesh') mk(sheetG, sheetMat, false);
    }
  }
  group.userData.count = count;
  group.userData.update = (cam) => { for (const m of list) { const d = Math.hypot(cam.x - m.userData.c[0], cam.z - m.userData.c[1]) - CELL * 0.71; m.visible = Math.hypot(d, cam.y) < 900; } };
  return group;
}
