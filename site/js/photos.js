// Photographed façades on a few well-known buildings. The pictures are rectified photos from Wikimedia Commons
// (data/photos.json lists them with their authors; tex/photo/*.webp). Each is hung just in front of the wall it
// shows: the wall is found from where the photographer stood, its height is measured on the model itself.
import * as THREE from 'three';

function pip(r, x, z) { let c = false; for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) if ((r[i + 1] > z) !== (r[j + 1] > z) && x < (r[j] - r[i]) * (z - r[i + 1]) / (r[j + 1] - r[i + 1]) + r[i]) c = !c; return c; }
// a footprint as runs of walls that continue in one direction
function runs(r) {
  const pts = []; for (let i = 0; i < r.length; i += 2) { const p = pts[pts.length - 1]; if (!p || Math.hypot(r[i] - p[0], r[i + 1] - p[1]) > 0.05) pts.push([r[i], r[i + 1]]); }
  if (pts.length > 2 && Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) < 0.05) pts.pop();
  const m = pts.length; if (m < 3) return [];
  const dir = (i) => { const a = pts[i], b = pts[(i + 1) % m], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / L, (b[1] - a[1]) / L, L]; };
  let s = 0; for (let i = 0; i < m; i++) { const d0 = dir((i + m - 1) % m), d1 = dir(i); if (d0[0] * d1[0] + d0[1] * d1[1] < 0.97) { s = i; break; } }
  const out = []; let cur = null;
  for (let k = 0; k < m; k++) { const i = (s + k) % m, d = dir(i); if (cur && cur.d[0] * d[0] + cur.d[1] * d[1] > 0.97) { cur.b = pts[(i + 1) % m]; cur.len += d[2]; } else { cur = { a: pts[i], b: pts[(i + 1) % m], d, len: d[2] }; out.push(cur); } }
  return out;
}
const tri = (q) => 1 - Math.abs(((q % 2) + 2) % 2 - 1);

export async function buildPhotoFacades(bIndex, buildings) {
  let list; try { const r = await fetch('data/photos.json'); if (!r.ok) return null; list = await r.json(); if (!Array.isArray(list)) list = list.photos || []; } catch { return null; }
  const group = new THREE.Group(); group.name = 'photo façades'; group.userData.placed = [];
  buildings.updateMatrixWorld(true); const ray = new THREE.Raycaster(), down = new THREE.Vector3(0, -1, 0), from = new THREE.Vector3(), loader = new THREE.TextureLoader();
  for (const P of list) {
    const cx = P.cam[0], cz = P.cam[1]; let best = null;
    for (const b of bIndex) {
      if (b.mxx < cx - 95 || b.mnx > cx + 95 || b.mxz < cz - 95 || b.mnz > cz + 95) continue;
      if (P.at && !(pip(b.r, P.at[0], P.at[1]) || Math.hypot((b.mnx + b.mxx) / 2 - P.at[0], (b.mnz + b.mxz) / 2 - P.at[1]) < 30)) continue;
      for (const w of runs(b.r)) {
        if (w.len < 5) continue;
        const dx = w.b[0] - w.a[0], dz = w.b[1] - w.a[1], L = Math.hypot(dx, dz); if (L < 4) continue;
        const mx = (w.a[0] + w.b[0]) / 2, mz = (w.a[1] + w.b[1]) / 2; let nx = dz / L, nz = -dx / L; if (pip(b.r, mx + nx * 0.6, mz + nz * 0.6)) { nx = -nx; nz = -nz; }
        const vx = cx - mx, vz = cz - mz, dist = Math.hypot(vx, vz) || 1, facing = (vx * nx + vz * nz) / dist; if (facing < 0.55 || dist > 95) continue;
        let score;
        if (P.at && P.c) { if (L < 12) continue; score = -Math.hypot(mx - P.c[0], mz - P.c[1]) + facing * 5; }
        else if (P.at) score = L * facing - dist * 0.2;
        else { const ratio = L / (P.asp * b.top * 0.72); if (ratio < 0.5 || ratio > 1.9) continue; score = -Math.abs(Math.log(ratio)) * 1.5 - dist / 60 + facing * 0.5; }
        if (!best || score > best.score) best = { score, b, mx, mz, nx, nz, L, ax: w.a, bx: w.b };
      }
    }
    if (!best) continue;
    // the height of the wall, read off the roof just behind its edge
    let { mx, mz, L } = best; const { nx, nz } = best, rx = nz, rz = -nx; let eave = 1e9, proud = 0;         // (rx, rz): to the right, seen from outside
    // the same front often carries on past a small step in the wall: take the whole of it
    for (let pass = 0, grew = true; grew && pass < 6; pass++) {
      grew = false; const r = best.b.r;
      for (let i = 0; i < r.length; i += 2) {
        const j = (i + 2) % r.length, ex = r[j] - r[i], ez = r[j + 1] - r[i + 1], el = Math.hypot(ex, ez); if (el < 0.5 || Math.abs((ex * rx + ez * rz) / el) < 0.97) continue;
        const pa = (r[i] - mx) * nx + (r[i + 1] - mz) * nz, pb = (r[j] - mx) * nx + (r[j + 1] - mz) * nz; if (Math.abs(pa) > 2.5 || Math.abs(pb) > 2.5) continue;
        const sa = (r[i] - mx) * rx + (r[i + 1] - mz) * rz, sb = (r[j] - mx) * rx + (r[j + 1] - mz) * rz, lo = Math.min(sa, sb), hi = Math.max(sa, sb);
        if (lo > L / 2 + 3 || hi < -L / 2 - 3 || (lo >= -L / 2 - 0.01 && hi <= L / 2 + 0.01)) continue;
        const s0 = Math.min(-L / 2, lo), s1 = Math.max(L / 2, hi); mx += rx * (s0 + s1) / 2; mz += rz * (s0 + s1) / 2; L = s1 - s0; proud = Math.max(proud, pa, pb); grew = true;
      }
    }
    const gy = best.b.gy || 0;
    for (const f of [-0.3, 0, 0.3]) { from.set(mx + rx * L * f - nx * 0.8, 400, mz + rz * L * f - nz * 0.8); ray.set(from, down); ray.far = 500; const h = ray.intersectObjects(buildings.children, false)[0]; if (h && h.point.y - gy > 2) eave = Math.min(eave, h.point.y - gy); }
    if (eave > 1e8) eave = best.b.top * 0.75;
    const top = eave / (1 - (P.eaveV || 0)), pw = P.full ? L : Math.min(L, P.asp * top), s = P.strip || 0.2;
    if (P.full) { const fit = L / top / P.asp; if (fit < 0.6 || fit > 1.7) continue; }          // not the wall in the picture: better none than a stretched one
    // the photographed stretch sits where the photographer stood in front of the wall (or where the file says)
    const ref = P.c || P.cam; let off = P.full ? 0 : (ref[0] - mx) * rx + (ref[1] - mz) * rz; off = Math.max(-(L - pw) / 2, Math.min((L - pw) / 2, off)); if (P.align) off = (P.align === 'left' ? -1 : 1) * (L - pw) / 2;
    const t0 = P.only ? 0 : 0.5 - (L / 2 + off) / pw, t1 = P.only ? 1 : 0.5 + (L / 2 - off) / pw;
    const cuts = [t0, t1]; for (let t = 0; t > t0; t -= s) cuts.push(t); for (let t = 1; t < t1; t += s) cuts.push(t); cuts.sort((a, b) => a - b);
    const pos = [], uv = [], idx = [];
    cuts.forEach((t, k) => {
      const u = t < 0 ? s * tri(-t / s) : t > 1 ? 1 - s * tri((t - 1) / s) : t, d = (t - 0.5) * pw + off, x = mx + rx * d + nx * (0.14 + proud), z = mz + rz * d + nz * (0.14 + proud);
      pos.push(x, gy, z, x, gy + top, z); uv.push(u, 0, u, 1); if (k) { const i = 2 * k; idx.push(i - 2, i, i - 1, i - 1, i, i + 1); }
    });
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
    const tex = loader.load('tex/photo/' + P.id + '.webp'); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
    // the photos were taken in soft daylight and already carry their own shading: lift them so that a wall in shade still reads
    const mat = new THREE.MeshStandardMaterial({ map: tex, color: new THREE.Color(1.5, 1.5, 1.46), emissive: new THREE.Color(0.07, 0.07, 0.07), emissiveMap: tex, roughness: 0.93, metalness: 0, alphaTest: 0.5, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 }); mat.defines = Object.assign(mat.defines || {}, { NO_TERRAIN: 1 });
    const mesh = new THREE.Mesh(g, mat); mesh.receiveShadow = true; mesh.name = P.id; group.add(mesh);
    group.userData.placed.push({ id: P.id, x: Math.round(mx), z: Math.round(mz), len: +L.toFixed(1), eave: +eave.toFixed(1), n: [+nx.toFixed(2), +nz.toFixed(2)] });
  }
  return group;
}
