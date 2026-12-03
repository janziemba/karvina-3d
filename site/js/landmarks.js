// Two churches built by hand, because no rule makes a church: the church of the Exaltation of the Holy Cross in Fryštát
// (two naves side by side, a square tower with a tall pyramid roof at the north-west corner, a chapel on the south side) and
// the leaning church of St Peter of Alcantara in Doly (a baroque nave with a round apse, two small annexes, a ridge turret with
// an onion cap; the mined ground let it sink and lean 6.8 degrees to the south). Sizes come from the cadastral outline and the
// ČÚZK surface model, shapes and colours from photographs of the buildings (Wikimedia Commons, looked at, not copied).
// city.js takes the measured meshes of these two out (RINGS) and puts these in their place.
import * as THREE from 'three';

export const LANDMARK_RINGS = [
  [-75.0, 62.5, -76.6, 64.5, -74.8, 65.1, -75.6, 67.4, -75.4, 67.5, -74.4, 74.0, -77.8, 77.8, -79.0, 77.5, -78.5, 81.0, -78.9, 81.5, -90.3, 83.2, -89.8, 86.4, -88.6, 86.6, -88.9, 87.7, -90.1, 87.4, -91.2, 88.7, -90.6, 89.8, -91.4, 90.3, -92.1, 89.2, -93.9, 89.7, -94.0, 90.9, -95.1, 90.8, -95.0, 89.6, -96.5, 88.4, -97.5, 89.1, -97.9, 88.2, -97.0, 87.5, -97.5, 84.5, -98.7, 84.7, -98.8, 83.7, -97.7, 83.5, -98.3, 80.1, -103.1, 80.8, -102.8, 82.3, -104.0, 82.5, -104.3, 80.9, -109.6, 81.7, -111.8, 83.9, -112.3, 83.2, -114.8, 79.7, -115.7, 74.9, -116.4, 70.2, -114.5, 68.1, -113.9, 67.1, -112.1, 68.4, -111.6, 68.1, -112.2, 66.7, -111.0, 64.9, -110.1, 64.7, -111.1, 57.8, -101.1, 56.3, -100.9, 57.4, -99.5, 56.4, -100.1, 55.0, -99.2, 54.5, -98.5, 55.9, -96.7, 55.9, -96.2, 54.5, -95.2, 55.0, -95.6, 56.3, -94.6, 57.3, -94.0, 56.2, -88.6, 55.6, -88.8, 54.1, -87.6, 54.0, -87.5, 55.5, -86.6, 55.3, -86.8, 53.9, -83.6, 53.4, -83.4, 54.8, -82.4, 54.7, -82.4, 53.4, -81.5, 53.3, -79.9, 56.4, -78.0, 56.1, -77.0, 55.2, -76.4, 55.8, -77.2, 56.7, -75.4, 58.6, -74.2, 58.2, -73.9, 59.1, -75.0, 59.5, -74.6, 61.5, -73.6, 62.1, -73.9, 63.0],
  [-3731.3, 2181.3, -3731.3, 2179.1, -3730.6, 2178.3, -3725.1, 2178.0, -3724.3, 2178.7, -3724.2, 2180.5, -3723.4, 2181.8, -3721.2, 2182.2, -3719.7, 2183.2, -3718.6, 2184.9, -3718.2, 2186.7, -3718.3, 2188.9, -3719.2, 2190.6, -3720.5, 2191.8, -3722.8, 2192.5, -3723.4, 2193.0, -3723.3, 2195.5, -3724.0, 2196.3, -3729.5, 2196.7, -3730.3, 2196.0, -3730.4, 2193.5, -3744.7, 2194.4, -3745.4, 2182.3],
];

class Kit {
  constructor(ox, oz, ang, tilt, gy) { this.ox = ox; this.oz = oz; this.c = Math.cos(ang); this.s = Math.sin(ang); this.t = Math.tan((tilt || 0) * Math.PI / 180); this.gy = gy; this.pos = []; this.col = []; this.win = []; this.lev = []; this.seed = 0.37; this.mid = [0, 0]; }
  // local (u along the nave to the east, v across to the south, y up) -> world; a leaning building leans to the south
  W(p) { return [this.ox + p[0] * this.c - p[1] * this.s, p[2] + this.gy, this.oz + p[0] * this.s + p[1] * this.c + p[2] * this.t]; }
  // a flat polygon, turned so that it faces away from the point `inn` inside the building
  face(pts, col, kind, inn, eave = 10) {
    const a = pts[0], b = pts[1], c = pts[pts.length - 1]; let cx = 0, cy = 0, cz = 0; for (const p of pts) { cx += p[0]; cy += p[1]; cz += p[2]; } cx /= pts.length; cy /= pts.length; cz /= pts.length;
    let nx = 0, ny = 0, nz = 0; for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; nx += (p[1] - q[1]) * (p[2] + q[2]); ny += (p[2] - q[2]) * (p[0] + q[0]); nz += (p[0] - q[0]) * (p[1] + q[1]); }
    // (nx, ny, nz) is the normal in the (u, v, y) frame, which is left-handed against the world: flip when it points inwards
    const out = nx * (cx - inn[0]) + ny * (cy - inn[1]) + nz * (cz - inn[2]) > 0, P = out ? pts.slice().reverse() : pts;
    const r = (col >> 16) & 255, g = (col >> 8) & 255, bl = col & 255;
    for (let i = 1; i < P.length - 1; i++) for (const p of [P[0], P[i], P[i + 1]]) { const w = this.W(p); this.pos.push(w[0], w[1], w[2]); this.col.push(r, g, bl); this.win.push(p[0] + p[1], p[2], this.seed, kind); this.lev.push(3, eave); }
  }
  wall(p, q, y0, y1, col, inn, kind = 4) { this.face([[p[0], p[1], y0], [q[0], q[1], y0], [q[0], q[1], y1], [p[0], p[1], y1]], col, kind, inn); }
  ring(pts, y0, y1, col, inn, kind = 4) { for (let i = 0; i < pts.length; i++) this.wall(pts[i], pts[(i + 1) % pts.length], y0, y1, col, inn, kind); }
  box(u0, u1, v0, v1, y0, y1, col, kind = 4, top = true) { const inn = [(u0 + u1) / 2, (v0 + v1) / 2, (y0 + y1) / 2]; this.ring([[u0, v0], [u1, v0], [u1, v1], [u0, v1]], y0, y1, col, inn, kind); if (top) this.face([[u0, v0, y1], [u1, v0, y1], [u1, v1, y1], [u0, v1, y1]], col, kind < 0 ? kind : -2, inn); }
  // a roof over any outline: every eave edge rises to the ridge (a line along u); corners cut off become hips by themselves
  ridgeRoof(pts, eave, r0, r1, rv, ry, col, ov = 0.35, gableW = false) {
    let cu = 0, cv = 0; for (const p of pts) { cu += p[0]; cv += p[1]; } cu /= pts.length; cv /= pts.length; const inn = [cu, cv, eave - 3];
    const O = pts.map((p) => { const d = Math.hypot(p[0] - cu, p[1] - cv) || 1; return [p[0] + (p[0] - cu) / d * ov, p[1] + (p[1] - cv) / d * ov]; }), cl = (u) => Math.min(r1, Math.max(r0, u));
    for (let i = 0; i < O.length; i++) { const p = O[i], q = O[(i + 1) % O.length], a = [cl(p[0]), rv, ry], b = [cl(q[0]), rv, ry], lo = eave - ov * 0.5; if (gableW && pts[i][0] <= r0 + 0.6 && pts[(i + 1) % pts.length][0] <= r0 + 0.6) continue; const f = Math.abs(a[0] - b[0]) < 0.01 ? [[p[0], p[1], lo], [q[0], q[1], lo], a] : [[p[0], p[1], lo], [q[0], q[1], lo], b, a]; this.face(f, col, -2, inn); }
  }
  fan(pts, eave, apex, col, ov = 0.3) { let cu = 0, cv = 0; for (const p of pts) { cu += p[0]; cv += p[1]; } cu /= pts.length; cv /= pts.length; const inn = [cu, cv, eave - 2]; const O = pts.map((p) => { const d = Math.hypot(p[0] - cu, p[1] - cv) || 1; return [p[0] + (p[0] - cu) / d * ov, p[1] + (p[1] - cv) / d * ov, eave]; }); for (let i = 0; i < O.length; i++) this.face([O[i], O[(i + 1) % O.length], apex], col, -2, inn); }
  // a surface of revolution: prof = [[radius, y], ...] from the bottom up
  // (a third value on a profile point turns the band that starts there: 'u' looks up, 'i' looks in towards the axis and up)
  lathe(cu, cv, prof, n, col, kind = -2) { for (let k = 0; k < prof.length - 1; k++) { const [ra, ya, fl] = prof[k], [rb, yb] = prof[k + 1]; for (let i = 0; i < n; i++) { const a0 = i / n * Math.PI * 2, a1 = (i + 1) / n * Math.PI * 2, am = (a0 + a1) / 2, rm = (ra + rb) / 2, ym = (ya + yb) / 2, P = (r, a, y) => [cu + Math.cos(a) * r, cv + Math.sin(a) * r, y];
    const inn = fl === 'u' ? [cu + Math.cos(am) * rm, cv + Math.sin(am) * rm, ym - 1] : fl === 'i' ? [cu + Math.cos(am) * (rm + 0.7), cv + Math.sin(am) * (rm + 0.7), ym - 0.5] : [cu, cv, ym];
    const f = rb < 0.01 ? [P(ra, a0, ya), P(ra, a1, ya), P(0, 0, yb)] : ra < 0.01 ? [P(0, 0, ya), P(rb, a1, yb), P(rb, a0, yb)] : [P(ra, a0, ya), P(ra, a1, ya), P(rb, a1, yb), P(rb, a0, yb)]; this.face(f, col, kind, inn); } } }
  // a flat panel a little proud of the wall from p to q: centred at t along it, w wide, from y0 to y1 (the building's middle is at 0, 0)
  panel(p, q, t, w, y0, y1, col, o = 0.045, kind = -2) {
    const L = Math.hypot(q[0] - p[0], q[1] - p[1]), du = (q[0] - p[0]) / L, dv = (q[1] - p[1]) / L, cu = p[0] + du * L * t, cv = p[1] + dv * L * t; let nu = -dv, nv = du; if (nu * (cu - this.mid[0]) + nv * (cv - this.mid[1]) < 0) { nu = -nu; nv = -nv; }
    const at = (s, y) => [cu + du * s + nu * o, cv + dv * s + nv * o, y]; this.face([at(-w / 2, y0), at(w / 2, y0), at(w / 2, y1), at(-w / 2, y1)], col, kind, [cu - nu, cv - nv, (y0 + y1) / 2]);
  }
  // a round disc on the wall from p to q (a clock face)
  disc(p, q, t, y, r, col, o = 0.05) {
    const L = Math.hypot(q[0] - p[0], q[1] - p[1]), du = (q[0] - p[0]) / L, dv = (q[1] - p[1]) / L, cu = p[0] + du * L * t, cv = p[1] + dv * L * t; let nu = -dv, nv = du; if (nu * (cu - this.mid[0]) + nv * (cv - this.mid[1]) < 0) { nu = -nu; nv = -nv; }
    const pts = []; for (let k = 0; k < 20; k++) { const a = k / 20 * Math.PI * 2; pts.push([cu + du * Math.cos(a) * r + nu * o, cv + dv * Math.cos(a) * r + nv * o, y + Math.sin(a) * r]); } this.face(pts, col, -2, [cu - nu, cv - nv, y]);
  }
  // a flat piece seen from both sides
  both(pts, col, kind = -2) { let cx = 0, cy = 0, cz = 0; for (const p of pts) { cx += p[0]; cy += p[1]; cz += p[2]; } cx /= pts.length; cy /= pts.length; cz /= pts.length; const a = pts[0], b = pts[1], c = pts[2], nx = (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]), ny = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]), nz = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]), l = Math.hypot(nx, ny, nz) || 1;
    this.face(pts, col, kind, [cx + nx / l, cy + ny / l, cz + nz / l]); this.face(pts, col, kind, [cx - nx / l, cy - ny / l, cz - nz / l]); }
  // a window on the wall from p to q: a dark pane a hand's breadth proud of the wall, with a round or pointed head
  window(p, q, t, w, y0, h, inn, head = 1, col = 0x1c232c, frame = 0) {
    const L = Math.hypot(q[0] - p[0], q[1] - p[1]), du = (q[0] - p[0]) / L, dv = (q[1] - p[1]) / L, cu = p[0] + du * L * t, cv = p[1] + dv * L * t; let nu = -dv, nv = du; if (nu * (cu - inn[0]) + nv * (cv - inn[1]) < 0) { nu = -nu; nv = -nv; }
    const at = (s, y, o) => [cu + du * s + nu * o, cv + dv * s + nv * o, y], pts = [at(-w / 2, y0, 0.07), at(w / 2, y0, 0.07)], hs = head === 2 ? w * 0.95 : w / 2, top = y0 + h - hs;
    for (let k = 0; k <= 6; k++) { const a = k / 6 * Math.PI, s = Math.cos(a) * w / 2, y = head === 2 ? top + hs * (1 - Math.abs(Math.cos(a))) ** 0.75 * (Math.sin(a) > 0.999 ? 1 : Math.min(1, Math.sin(a) * 1.25)) : top + Math.sin(a) * hs; pts.push(at(s, head ? y : top + hs, 0.07)); }
    if (frame) {                                   // a surround of trim behind the pane, a little wider and taller
      const m = 0.16, F = [at(-w / 2 - m, y0, 0.035), at(w / 2 + m, y0, 0.035)]; for (let k = 0; k <= 6; k++) { const a = k / 6 * Math.PI, s = Math.cos(a) * (w / 2 + m), y = head === 2 ? top + (hs + m) * (1 - Math.abs(Math.cos(a))) ** 0.75 * (Math.sin(a) > 0.999 ? 1 : Math.min(1, Math.sin(a) * 1.25)) : top + Math.sin(a) * (hs + m); F.push(at(s, head ? y : top + hs + m, 0.035)); }
      this.face(F, frame, 4, [inn[0], inn[1], y0 + h / 2]);
    }
    this.face(pts, col, -2, [inn[0], inn[1], y0 + h / 2]);
  }
  cross(cu, cv, y, h, col = 0xc9a53a) { this.box(cu - 0.06, cu + 0.06, cv - 0.06, cv + 0.06, y, y + h, col, -2); this.box(cu - 0.06, cu + 0.06, cv - h * 0.28, cv + h * 0.28, y + h * 0.62, y + h * 0.74, col, -2); }
  geometry() {
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(Uint8Array.from(this.col), 3, true));
    g.setAttribute('aWin', new THREE.Float32BufferAttribute(this.win, 4)); g.setAttribute('aLev', new THREE.Float32BufferAttribute(this.lev, 2)); g.computeVertexNormals(); g.computeBoundingSphere(); return g;
  }
}

// ---------------------------------------------------------------- Fryštát: the church of the Exaltation of the Holy Cross
function holyCross(TH) {
  const k = new Kit(-111.1, 57.8, -0.1489, 0, TH(-95, 72)), W = 0xece5d2, S = 0xbdb6a6, R = 0x3a3d44, D = 0x1c232c;
  // the tower: plain walls, a string course, a cornice, the tall pyramid roof
  let inn = [5.05, 5.6, 11];
  k.box(0, 10.1, 0, 11.2, 0, 22, W, 4, false); k.box(-0.18, 10.28, -0.18, 11.38, 14.6, 15.0, S, 4, false); k.box(-0.3, 10.4, -0.3, 11.5, 21.6, 22.4, S);
  k.fan([[-0.3, -0.3], [10.4, -0.3], [10.4, 11.5], [-0.3, 11.5]], 22.4, [5.05, 5.6, 36.6], R, 0.25); k.lathe(5.05, 5.6, [[0.22, 36.2], [0.3, 36.7], [0.0, 37.1]], 8, 0xc9a53a); k.cross(5.05, 5.6, 37.0, 1.7);
  const T = [[0, 0], [10.1, 0], [10.1, 11.2], [0, 11.2]];
  for (let i = 0; i < 4; i++) { const p = T[i], q = T[(i + 1) % 4]; k.window(p, q, 0.5, 1.5, 16.4, 3.6, inn, 1, D, S); if (i !== 1) k.window(p, q, 0.5, 0.7, 8.5, 2.2, inn, 1, D); }
  k.window(T[3], T[0], 0.5, 1.9, 0, 3.4, inn, 2, 0x4a3524, S);                                  // the west door
  // the north nave with its polygonal choir, buttresses between tall pointed windows
  const N = [[10.1, 1], [30.5, 1], [33.3, 2.9], [35, 6.5], [33.3, 10.1], [30.5, 12], [10.1, 12]]; inn = [22, 6.5, 6];
  k.ring(N, 0, 11.5, W, inn); k.ring(N.map((p) => [p[0] + (p[0] - 22) * 0.012, p[1] + (p[1] - 6.5) * 0.03]), 11.1, 11.5, S, inn); k.ridgeRoof(N, 11.5, 10.1, 30.5, 6.5, 17.6, R);
  for (const u of [14.2, 19.3, 24.4, 29.5]) { k.box(u - 0.45, u + 0.45, -0.25, 1.05, 0, 7.2, W, 4, false); k.face([[u - 0.45, -0.25, 7.2], [u + 0.45, -0.25, 7.2], [u + 0.45, 1.0, 9.0], [u - 0.45, 1.0, 9.0]], S, -2, [u, 0.6, 4]); }
  for (const u of [16.75, 21.85, 26.95]) k.window([10.1, 1], [30.5, 1], (u - 10.1) / 20.4, 1.25, 3.6, 6.4, inn, 2, D, S);
  for (let i = 1; i < 5; i++) k.window(N[i], N[i + 1], 0.5, 1.15, 3.6, 6.4, inn, 2, D, S);
  k.lathe(27, 6.5, [[0.55, 17.2], [0.55, 19.0], [0.75, 19.1], [0.0, 22.2]], 8, R); k.cross(27, 6.5, 22.1, 1.0);          // the ridge turret
  // the south nave, a little lower, its ends cut at the corners
  const Sn = [[-7, 11.5], [30.5, 11.5], [33.9, 14.9], [33.9, 21.5], [30, 24], [-2, 24], [-5, 24.6], [-7, 21.1]]; inn = [13, 17.8, 5];
  k.ring(Sn, 0, 10.5, W, inn); k.ring(Sn.map((p) => [p[0] + (p[0] - 13) * 0.01, p[1] + (p[1] - 17.8) * 0.03]), 10.1, 10.5, S, inn); k.ridgeRoof(Sn, 10.5, -3.2, 30.6, 17.8, 16.9, R);
  for (const u of [1.5, 21.5, 26.5]) k.window([30, 24], [-2, 24], (30 - u) / 32, 1.35, 3.2, 5.6, inn, 2, D, S);
  k.window([-7, 21.1], [-7, 11.5], 0.5, 1.6, 4.2, 4.6, inn, 2, D, S); k.window([33.9, 14.9], [33.9, 21.5], 0.5, 1.3, 3.6, 5.4, inn, 2, D, S);
  // the chapel on the south side: a polygonal end under a pointed roof with a small lantern
  const C = [[8.3, 23.6], [17.5, 23.6], [17.5, 29.6], [15.4, 33.1], [10.4, 33.1], [8.3, 29.6]]; inn = [12.9, 28, 4];
  k.ring(C, 0, 7.6, W, inn); k.fan(C, 7.6, [12.9, 28.2, 13.2], R); k.lathe(12.9, 28.2, [[0.4, 12.6], [0.4, 13.8], [0.55, 13.9], [0.0, 15.6]], 8, R); k.cross(12.9, 28.2, 15.5, 0.8);
  for (const i of [2, 3, 4]) k.window(C[i], C[(i + 1) % 6], 0.5, 1.0, 2.6, 3.6, inn, 2, D, S);
  // the low sacristy in the south-east corner
  k.box(17.5, 28.4, 23.6, 28.2, 0, 4.1, W, 4, false); k.face([[17.3, 28.5, 4.0], [28.6, 28.5, 4.0], [28.6, 23.9, 5.5], [17.3, 23.9, 5.5]], R, -2, [23, 26, 2]);
  k.face([[28.4, 23.6, 4.1], [28.4, 28.2, 4.1], [28.4, 23.6, 5.5]], W, 4, [23, 26, 2]);
  return k.geometry();
}

// ---------------------------------------------------------------- Doly: the leaning church of St Peter of Alcantara
function leaning(TH) {
  const k = new Kit(-3745.4, 2182.3, -0.0709, 6.8, TH(-3731, 2187.5)), Y = 0xd9b45a, T = 0xf2eee2, R = 0x2f3136, D = 0x1c232c;
  const ap = []; for (let i = 0; i <= 8; i++) { const a = -Math.PI / 2 + i / 8 * Math.PI; ap.push([21.2 + Math.cos(a) * 5.75, 6.05 + Math.sin(a) * 5.75]); }
  const N = [[0, 0], ...ap, [0, 12.1]]; let inn = [11, 6.05, 5];
  k.ring(N, 0, 0.9, 0xb9b2a2, inn); k.ring(N, 0.9, 10.2, Y, inn); k.ring(N.map((p) => [p[0] + (p[0] - 11) * 0.016, p[1] + (p[1] - 6.05) * 0.035]), 9.6, 10.2, T, inn);
  k.ridgeRoof(N, 10.2, -0.25, 21.2, 6.05, 15.9, R, 0.4, true);
  // the west front: pilasters, the door, a window above it, the gable with its own little pediment
  k.face([[0, -0.2, 10.2], [0, 12.3, 10.2], [0, 9.3, 13.4], [0, 7.6, 16.4], [0, 4.5, 16.4], [0, 2.8, 13.4]], Y, 4, [3, 6.05, 12]);
  k.face([[-0.12, 4.2, 16.3], [-0.12, 7.9, 16.3], [-0.12, 6.05, 17.4]], T, 4, [3, 6.05, 16]); k.box(-0.14, 0.2, -0.3, 12.4, 10.1, 10.45, T, 4, false);
  for (const v of [0.05, 3.55, 7.95, 11.45]) k.box(-0.16, 0.1, v, v + 0.6, 0.9, 10.1, T, 4, false);
  k.window([0, 12.1], [0, 0], 0.5, 1.7, 0, 3.1, inn, 1, 0x4a3524, T); k.window([0, 12.1], [0, 0], 0.5, 1.2, 5.0, 2.6, inn, 1, D, T); k.window([0, 12.1], [0, 0], 0.5, 0.8, 11.6, 1.5, [3, 6.05, 12], 1, D, T);
  for (const u of [3.6, 9.4]) { k.window([0, 0], [21.2, 0.3], u / 21.2, 1.3, 4.6, 3.4, inn, 1, D, T); k.window([0, 12.1], [21.2, 11.8], u / 21.2, 1.3, 4.6, 3.4, inn, 1, D, T); }
  for (const i of [2, 5]) k.window(ap[i], ap[i + 1], 0.5, 1.1, 4.6, 3.2, inn, 1, D, T);
  // the two annexes beside the choir, under lean-to roofs
  for (const [u0, u1, v0, v1, hi] of [[14.4, 21.3, -2.9, 0.3, 0.3], [15, 21.9, 11.8, 15, 11.8]]) {
    const out = hi === v1 ? v0 : v1, c = [(u0 + u1) / 2, (v0 + v1) / 2, 4]; k.box(u0, u1, v0, v1, 0, 8.3, Y, 4, false); k.box(u0 - 0.08, u1 + 0.08, v0 - 0.08, v1 + 0.08, 7.9, 8.3, T, 4, false);
    const e = out < hi ? -0.3 : 0.3; k.face([[u0 - 0.3, out + e, 8.25], [u1 + 0.3, out + e, 8.25], [u1 + 0.3, hi, 10.3], [u0 - 0.3, hi, 10.3]], R, -2, c);
    k.face([[u0, out, 8.3], [u0, hi, 8.3], [u0, hi, 10.3]], Y, 4, c); k.face([[u1, out, 8.3], [u1, hi, 8.3], [u1, hi, 10.3]], Y, 4, c);
    k.window([u0, out], [u1, out], 0.5, 0.9, 1.6, 1.8, c, 1, D, T); k.window([u0, out], [u1, out], 0.5, 0.9, 5.0, 1.8, c, 1, D, T);
  }
  // the turret on the ridge behind the gable: a white body with openings, an onion cap, a ball and a cross
  k.box(1.75, 3.65, 5.1, 7.0, 15.0, 18.3, T, 4, false); inn = [2.7, 6.05, 17];
  for (const [p, q] of [[[1.75, 5.1], [3.65, 5.1]], [[3.65, 5.1], [3.65, 7.0]], [[3.65, 7.0], [1.75, 7.0]], [[1.75, 7.0], [1.75, 5.1]]]) k.window(p, q, 0.5, 0.75, 16.5, 1.4, inn, 1, D);
  k.lathe(2.7, 6.05, [[1.45, 18.2], [1.5, 18.5], [1.62, 19.0], [1.45, 19.6], [0.85, 20.2], [0.4, 20.7], [0.28, 21.3], [0.36, 21.6], [0.0, 22.0]], 12, 0x34373d); k.cross(2.7, 6.05, 21.9, 1.3);
  return k.geometry();
}

// ---------------------------------------------------------------- the bus stands in front of the main station
// Not a building: flat roofs on a row of steel posts over the island platforms, joined to the station by a covered crossing.
// The outline is the map's (OpenStreetMap way 1423050912), the height the surface model's (the roof lies about 5 m up).
// Each part: the four corners of its roof, and whether its posts run along it (1) or across it (0).
export const CANOPY_RINGS = [
  [-1012.3, -216.4, -1006.9, -218.7, -1002.2, -206.9, -997.4, -208.9, -1001.9, -220.3, -996.6, -222.5, -967.5, -148.9, -973.0, -146.8, -993.5, -198.9, -998.2, -196.2, -957.0, -92.7, -962.6, -90.4,
    -1003.8, -194.9, -1009.5, -192.6, -1010.2, -194.4, -1008.7, -195.0, -1009.9, -197.8, -1010.6, -199.6, -1011.4, -201.7, -1012.8, -201.2, -1013.4, -202.7, -1007.8, -204.8],
];
const CANOPY_PARTS = [
  [[-1012.3, -216.4], [-1006.9, -218.7], [-1002.2, -206.9], [-1007.8, -204.8], 1],
  [[-1001.9, -220.3], [-996.6, -222.5], [-967.5, -148.9], [-973.0, -146.8], 1],
  [[-1003.8, -194.9], [-998.2, -196.2], [-957.0, -92.7], [-962.6, -90.4], 1],
  [[-1009.5, -192.6], [-993.5, -198.9], [-997.4, -208.9], [-1013.4, -202.7], 0],
];
function busCanopy(TH) {
  const ox = -1000, oz = -200, ang = Math.atan2(0.9291, 0.3698), c = Math.cos(ang), s = Math.sin(ang);
  let gy = 0, gn = 0; for (const p of CANOPY_PARTS) for (let i = 0; i < 4; i++) { gy += TH(p[i][0], p[i][1]); gn++; } gy /= gn;
  const k = new Kit(ox, oz, ang, 0, gy), H = 5.0, T = 0.28, TOP = 0x8d9296, UNDER = 0xd4d7da, STEEL = 0x3b4046, CONC = 0x9a9a96;
  k.seed = 0.53;
  for (const p of CANOPY_PARTS) {
    let u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9; for (let i = 0; i < 4; i++) { const x = p[i][0] - ox, z = p[i][1] - oz, u = x * c + z * s, v = -x * s + z * c; u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v); }
    const along = p[4], vc = (v0 + v1) / 2, uc = (u0 + u1) / 2;
    // the roof: a thin slab with a dark edge, pale underneath
    k.box(u0, u1, v0, v1, H - T, H, STEEL, -2, false);
    k.face([[u0, v0, H], [u1, v0, H], [u1, v1, H], [u0, v1, H]], TOP, -2, [uc, vc, H - 1]);
    k.face([[u0, v0, H - T], [u1, v0, H - T], [u1, v1, H - T], [u0, v1, H - T]], UNDER, -2, [uc, vc, H + 1]);
    // posts down the middle, an arm across the roof on each, a beam joining them
    const L = along ? u1 - u0 : v1 - v0, n = Math.max(2, Math.round(L / 9)), post = (u, v) => {
      k.box(u - 0.13, u + 0.13, v - 0.13, v + 0.13, -1.5, H - T - 0.3, STEEL, -2, false); k.box(u - 0.3, u + 0.3, v - 0.3, v + 0.3, -1.5, 0.35, CONC, -2);
      if (along) k.box(u - 0.09, u + 0.09, v0 + 0.25, v1 - 0.25, H - T - 0.32, H - T, STEEL, -2, false); else k.box(u0 + 0.25, u1 - 0.25, v - 0.09, v + 0.09, H - T - 0.32, H - T, STEEL, -2, false);
    };
    for (let i = 0; i < n; i++) { const t = (i + 0.5) / n; if (along) post(u0 + L * t, vc); else post(uc, v0 + L * t); }
    if (along) k.box(u0 + 0.5, u1 - 0.5, vc - 0.11, vc + 0.11, H - T - 0.3, H - T, STEEL, -2, false); else k.box(uc - 0.11, uc + 0.11, v0 + 0.5, v1 - 0.5, H - T - 0.3, H - T, STEEL, -2, false);
  }
  return k.geometry();
}


// ---------------------------------------------------------------- Masarykovo náměstí: the town hall tower and the fountain
// The tower of the town hall stands at the west tip of the building: 4.7 m square, white below, a blind arcade with yellow
// fields, a storey of yellow blocks on cream, a band of lattice panels, the clock, a wide cornice and a low copper roof.
// The outline is the map's (a part of OpenStreetMap way 90095451), the heights the surface model's (roof ridge 21.5 m),
// the look that of photographs on Wikimedia Commons (looked at, not copied). city.js cuts the measured block out (CUT_RINGS).
export const CUT_RINGS = [{ m: 0.45, ring: [88.9, 10.9, 90.5, 6.5, 94.8, 8.1, 93.2, 12.5] }];
function townTower(TH) {
  const k = new Kit(91.85, 9.5, 0.3562, 0, Math.min(TH(89.5, 8.6), TH(91.85, 9.5))), a = 2.33, WH = 0xf3f0e7, YE = 0xf0d470, CR = 0xf4ecc8, TRIM = 0xe6ddb8, COP = 0x79bba6, DK = 0x2b2d30, inn = [0, 0, 10];
  k.seed = 0.61;
  const sq = (h) => [[-h, -h], [h, -h], [h, h], [-h, h]], C = sq(a), cornice = (y0, y1, o) => k.box(-a - o, a + o, -a - o, a + o, y0, y1, TRIM, -2);
  k.ring(C, -1.5, 5.0, WH, [0, 0, 2], -2); cornice(5.0, 5.22, 0.14);
  k.ring(C, 5.22, 10.2, WH, [0, 0, 8], -2); cornice(10.2, 10.44, 0.16);
  k.ring(C, 10.44, 15.3, CR, [0, 0, 13], -2); k.ring(C, 15.3, 16.7, WH, [0, 0, 16], -2); cornice(16.7, 16.95, 0.2);
  k.ring(C, 16.95, 19.7, CR, [0, 0, 18], -2); k.box(-a - 0.5, a + 0.5, -a - 0.5, a + 0.5, 19.7, 20.0, WH, -2);
  k.fan(sq(a + 0.55), 20.0, [0, 0, 21.9], COP, 0.28);
  k.box(-0.05, 0.05, -0.05, 0.05, 21.8, 23.3, DK, -2); k.lathe(0, 0, [[0.0, 23.2], [0.13, 23.35], [0.0, 23.5]], 8, 0xc9a53a);
  for (let i = 0; i < 4; i++) {
    const p = C[i], q = C[(i + 1) % 4];
    // the blind arcade: two round-headed fields in yellow; the storey of blocks; the lattice band
    for (const t of [0.27, 0.73]) { k.window(p, q, t, 1.5, 5.75, 3.9, [0, 0, 8], 1, YE, 0); k.panel(p, q, t, 1.55, 15.5, 16.5, 0xd8c074); k.panel(p, q, t, 1.25, 15.62, 16.38, 0xefe4b4, 0.06); k.window(p, q, t < 0.5 ? 0.16 : 0.84, 0.42, 17.2, 0.75, [0, 0, 18], 1, YE, 0); }
    for (let r = 0; r < 5; r++) for (const t of (r % 2 ? [0.33, 0.67] : [0.18, 0.5, 0.82])) k.panel(p, q, t, 0.95, 10.95 + r * 0.84, 11.45 + r * 0.84, YE);
    // the clock
    k.disc(p, q, 0.5, 18.45, 0.92, DK, 0.04); k.disc(p, q, 0.5, 18.45, 0.8, 0xf7f5ee, 0.055); k.panel(p, q, 0.5, 0.07, 18.45, 19.05, DK, 0.07); k.panel(p, q, 0.56, 0.4, 18.42, 18.49, DK, 0.07);
    // stone blocks at the foot of the corners
    k.box(p[0] - 0.3, p[0] + 0.3, p[1] - 0.3, p[1] + 0.3, -1.5, 1.7, 0x8d8375, 4);
  }
  k.window(C[3], C[0], 0.5, 1.15, 0, 2.3, [0, 0, 1], 0, 0x5e3f2a, 0);                  // the door, towards the square
  return k.geometry();
}

// The cast-iron fountain of 1900 in the square (by Georg Wirth of Vienna): two round steps, a low stone basin 8 m across,
// and in it the dark green column with two bowls and a gilded top, about 5 m tall. Sizes from the aerial photograph,
// the shape from photographs on Wikimedia Commons. The water in the basin is one of POOLS.
function fountain(TH) {
  const k = new Kit(53.7, -12.7, 0, 0, TH(53.7, -12.7)), GR = 0xb4afa5, ST = 0xcdc6b6, IR = 0x2c5446, WA = 0x58858c; k.seed = 0.29;
  k.lathe(0, 0, [[6.2, -0.6], [6.2, 0.16, 'u'], [5.8, 0.16], [5.8, 0.32, 'u'], [4.55, 0.32]], 48, GR, 4);
  k.lathe(0, 0, [[4.56, 0.3], [4.62, 0.8], [4.55, 0.93, 'u'], [4.1, 0.93]], 48, ST, 4); k.lathe(0, 0, [[4.1, 0.93, 'i'], [4.1, 0.0]], 48, ST, 4);
  k.lathe(0, 0, [[1.05, 0.0], [1.05, 0.98], [0.85, 1.1, 'u'], [0.6, 1.1]], 8, ST, 4);
  k.lathe(0, 0, [[0.6, 1.1], [0.5, 1.4], [0.33, 1.62], [0.3, 2.1], [0.46, 2.3], [0.3, 2.5], [0.48, 2.74], [1.68, 3.06], [1.74, 3.17], [1.62, 3.19]], 20, IR);
  k.lathe(0, 0, [[1.62, 3.19, 'u'], [0.32, 3.24]], 20, WA);
  k.lathe(0, 0, [[0.32, 3.2], [0.3, 3.5], [0.44, 3.8], [0.28, 4.1], [0.38, 4.3], [0.96, 4.56], [1.0, 4.64], [0.9, 4.66]], 16, IR);
  k.lathe(0, 0, [[0.9, 4.66, 'u'], [0.24, 4.7]], 16, WA);
  k.lathe(0, 0, [[0.24, 4.66], [0.2, 4.95], [0.32, 5.15], [0.15, 5.38]], 12, IR); k.lathe(0, 0, [[0.15, 5.38], [0.21, 5.52], [0.1, 5.66], [0.0, 5.85]], 12, 0xc9a53a);
  return k.geometry();
}

// ---------------------------------------------------------------- the winter stadium: its glazed, folded north-west front
// Sixteen glass faces in eight shallow folds between red steel posts, a dark ground floor with a red band of signs and a
// pale fascia whose top follows the folds of the roof (photograph on Wikimedia Commons). The outline is the map's.
const STADIUM_FRONT = [-267.5, -118.3, -262.9, -123.0, -257.5, -125.9, -253.2, -130.3, -247.7, -133.2, -243.5, -137.7, -238.0, -140.6, -233.8, -145.1, -228.3, -147.9, -224.1, -152.4, -218.6, -155.3, -214.4, -159.8, -208.9, -162.6, -204.7, -167.1, -199.2, -170.0, -195.0, -174.5, -189.1, -177.5];
// (the measured wall along it is taken out: a line there and back, walls only)
CUT_RINGS.push({ m: 1.6, walls: true, ring: [...STADIUM_FRONT, ...STADIUM_FRONT.slice(2, -2).reduce((o, v, i, a) => (i % 2 ? o : [a[i], a[i + 1], ...o]), [])] });
function wallBand(k, p, q, mid, parts, o = 0.07) {
  // layers on the wall from p to q (world x, z): [y0, y1, colour, kind, y1 at q (optional), y1 at p (optional)]
  const L = Math.hypot(q[0] - p[0], q[1] - p[1]), du = (q[0] - p[0]) / L, dv = (q[1] - p[1]) / L; let nu = -dv, nv = du; if (nu * ((p[0] + q[0]) / 2 - mid[0]) + nv * ((p[1] + q[1]) / 2 - mid[1]) < 0) { nu = -nu; nv = -nv; }
  const at = (s, y, oo = o) => [p[0] + du * s + nu * oo, p[1] + dv * s + nv * oo, y], inn = [(p[0] + q[0]) / 2 - nu * 2, (p[1] + q[1]) / 2 - nv * 2, 5];
  for (const [y0, y1, col, kind, yq, yp] of parts) k.face([at(0, y0), at(L, y0), at(L, yq ?? y1), at(0, yp ?? y1)], col, kind, inn);
  return { L, at, inn, nu, nv };
}
function stadiumFront(TH) {
  const Z = []; for (let i = 0; i < STADIUM_FRONT.length; i += 2) Z.push([STADIUM_FRONT[i], STADIUM_FRONT[i + 1]]);
  let gy = 1e9; for (const p of Z) gy = Math.min(gy, TH(p[0], p[1]));
  const k = new Kit(0, 0, 0, 0, gy), mid = [-207, -119], GL = 0x3d6283, RED = 0xa3282b, MU = 0xaebbc6; k.seed = 0.44;
  for (let i = 0; i < Z.length - 1; i++) {
    const p = Z[i], q = Z[i + 1], hp = i % 2 ? 16.3 : 15.3, hq = i % 2 ? 15.3 : 16.3;                // the fascia rises to every outward fold
    const w = wallBand(k, p, q, mid, [[-1.5, 3.4, 0x474a4f, -2], [3.4, 4.0, RED, -2], [4.0, 13.7, GL, -3], [13.7, 15.3, 0xc4c7c9, -2, hq, hp]]);
    for (let j = 1; j < 4; j++) { const s = w.L * j / 4; k.face([w.at(s - 0.035, 4.0, 0.1), w.at(s + 0.035, 4.0, 0.1), w.at(s + 0.035, 13.7, 0.1), w.at(s - 0.035, 13.7, 0.1)], MU, -2, w.inn); }
    for (const y of [6.4, 8.85, 11.3]) k.face([w.at(0, y - 0.035, 0.1), w.at(w.L, y - 0.035, 0.1), w.at(w.L, y + 0.035, 0.1), w.at(0, y + 0.035, 0.1)], MU, -2, w.inn);
    if (i % 2 === 0) k.box(p[0] + w.nu * 0.22 - 0.17, p[0] + w.nu * 0.22 + 0.17, p[1] + w.nv * 0.22 - 0.17, p[1] + w.nv * 0.22 + 0.17, -1.5, 15.3, RED, -2);
  }
  { const p = Z[Z.length - 1]; k.box(p[0] - 0.6 - 0.17, p[0] - 0.6 + 0.17, p[1] - 0.8 - 0.17, p[1] - 0.8 + 0.17, -1.5, 15.3, RED, -2); }
  return k.geometry();
}

// ---------------------------------------------------------------- the indoor pool: the glazed south side of the hall
// A brick plinth, a long band of square-paned glazing and a terracotta fascia above it (photograph on Wikimedia Commons).
function poolHall(TH) {
  const W = [[[700.5, -995.0], [736.9, -997.0]], [[736.7, -1001.1], [767.6, -1002.7]]], mid = [740, -1025];
  let gy = 1e9; for (const [p, q] of W) gy = Math.min(gy, TH(p[0], p[1]), TH(q[0], q[1]));
  const k = new Kit(0, 0, 0, 0, gy), MU = 0xe9e9e4; k.seed = 0.47;
  for (const [p, q] of W) {
    const w = wallBand(k, p, q, mid, [[-1.5, 1.3, 0x8e5a45, 4], [1.3, 4.7, 0x587684, -3], [4.7, 7.0, 0xc98f66, -2]]);
    const n = Math.round(w.L / 1.5); for (let j = 0; j <= n; j++) { const s = Math.min(w.L - 0.04, Math.max(0.04, w.L * j / n)); k.face([w.at(s - 0.04, 1.3, 0.1), w.at(s + 0.04, 1.3, 0.1), w.at(s + 0.04, 4.7, 0.1), w.at(s - 0.04, 4.7, 0.1)], MU, -2, w.inn); }
    for (const y of [1.34, 2.45, 3.58, 4.66]) k.face([w.at(0, y - 0.04, 0.1), w.at(w.L, y - 0.04, 0.1), w.at(w.L, y + 0.04, 0.1), w.at(0, y + 0.04, 0.1)], MU, -2, w.inn);
  }
  return k.geometry();
}

// ---------------------------------------------------------------- the lido: what stands by the pools
// From the aerial photograph: the island in the round pool, the yellow spiral slide on its mast and the wide red slide
// from the pavilion into the leisure pool. The pools themselves are water (POOLS); the paving is the photograph's.
function lido(TH) {
  const k = new Kit(0, 0, 0, 0, TH(215, -1378)), YE = 0xe6bd3a, RD = 0xd9512c, STEEL = 0x8f959a; k.seed = 0.58;
  k.lathe(234.1, -1375.1, [[2.7, -1.0], [2.7, 0.3], [0.0, 0.42]], 20, 0xe9e6dc, 4);
  // the spiral: two turns and a quarter round a mast, from 5.4 m down, then a straight run-out to the splash basin by the round pool
  const cx = 218.5, cz = -1372.5, r = 2.4, w = 0.5, turns = 2.25, n = 54, a0 = Math.PI, P = [];
  for (let i = 0; i <= n; i++) { const t = i / n, a = a0 - t * turns * 2 * Math.PI, y = 5.4 - 4.5 * t; P.push([Math.cos(a), Math.sin(a), y]); }
  { const A = [cx, cz + r, 0.9], Bq = [226.4, -1369.4, 0.32], L = Math.hypot(Bq[0] - A[0], Bq[1] - A[1]), nu = -(Bq[1] - A[1]) / L, nv = (Bq[0] - A[0]) / L, c = (q, s, dy) => [q[0] + nu * s, q[1] + nv * s, q[2] + dy];
    k.both([c(A, -w, 0), c(A, w, 0), c(Bq, w, 0), c(Bq, -w, 0)], YE); for (const sd of [-w, w]) k.both([c(A, sd, 0), c(Bq, sd, 0), c(Bq, sd, 0.36), c(A, sd, 0.36)], YE); }
  for (let i = 0; i < n; i++) {
    const A = P[i], Bq = P[i + 1], pt = (q, rr, dy) => [cx + q[0] * rr, cz + q[1] * rr, q[2] + dy];
    k.both([pt(A, r - w, 0), pt(A, r + w, 0), pt(Bq, r + w, 0), pt(Bq, r - w, 0)], YE);
    k.both([pt(A, r + w, 0), pt(Bq, r + w, 0), pt(Bq, r + w, 0.42), pt(A, r + w, 0.42)], YE); k.both([pt(A, r - w, 0), pt(Bq, r - w, 0), pt(Bq, r - w, 0.3), pt(A, r - w, 0.3)], YE);
    if (i % 9 === 4) { const m = pt(A, r, -0.06); k.box(m[0] - 0.06, m[0] + 0.06, m[1] - 0.06, m[1] + 0.06, -1, m[2], STEEL, -2, false); }
  }
  k.lathe(cx, cz, [[0.22, -1.0], [0.22, 5.9]], 10, STEEL);
  { const s = P[0], px = cx + s[0] * r, pz = cz + s[1] * r; k.box(px - 1.0, px + 1.0, pz - 1.0, pz + 1.0, 5.25, 5.4, STEEL, -2); for (const [u, v] of [[-0.9, -0.9], [0.9, -0.9], [0.9, 0.9], [-0.9, 0.9]]) k.box(px + u - 0.07, px + u + 0.07, pz + v - 0.07, pz + v + 0.07, -1, 6.4, STEEL, -2, false);
    for (const [u0, u1, v0, v1] of [[-0.9, 0.9, -0.93, -0.87], [-0.9, 0.9, 0.87, 0.93], [-0.93, -0.87, -0.9, 0.9]]) k.box(px + u0, px + u1, pz + v0, pz + v1, 6.3, 6.4, STEEL, -2); }
  // the wide red slide
  { const A = [207.6, -1382.2, 3.1], Bq = [205.1, -1393.3, 0.25], L = Math.hypot(Bq[0] - A[0], Bq[1] - A[1]), du = (Bq[0] - A[0]) / L, dv = (Bq[1] - A[1]) / L, nu = -dv, nv = du, hw = 2.2, c = (q, s, dy) => [q[0] + nu * s, q[1] + nv * s, q[2] + dy];
    k.both([c(A, -hw, 0), c(A, hw, 0), c(Bq, hw, 0), c(Bq, -hw, 0)], RD);
    for (const s of [-hw, 0, hw]) k.both([c(A, s, 0), c(Bq, s, 0), c(Bq, s, 0.35), c(A, s, 0.35)], RD);
    k.box(A[0] - 2.3, A[0] + 2.3, A[1] - 0.2, A[1] + 1.6, -1, 3.1, 0xd9d6cc, 4); }
  return k.geometry();
}

// ---------------------------------------------------------------- the drive-through restaurant (KFC) on Karola Śliwky
// A low flat-roofed box across the street from the winter stadium. From the aerial photograph: the red band along the roof
// edge on the street sides, the lane round the building with the ordering canopy at its north-east corner. The glazed
// front, the red corner tower with white stripes and the sign mast are the usual build of such restaurants; the mast and
// the tower carry no logo or lettering (the name is a label on the map only).
function driveIn(TH) {
  const P = [[-134.7, -199.5], [-139.2, -212.6], [-119.8, -219.4], [-118.9, -216.6], [-115.4, -217.8], [-111.8, -207.6]], mid = [-126, -209];
  let gy = 1e9; for (const p of P) gy = Math.min(gy, TH(p[0], p[1]));
  const k = new Kit(0, 0, 0, 0, gy), RED = 0xc0182a, WH = 0xf3f2ee, DK = 0x38393c, GL = 0x2c4350, GR = 0x8e9194; k.seed = 0.52; k.mid = mid;
  const top = 5.7;
  // street sides (south and west): dark plinth, glazing or white cladding, white fascia, the red band
  { const w = wallBand(k, P[5], P[0], mid, [[-1.5, 0.5, DK, -2], [0.5, 3.1, GL, -3], [3.1, 4.5, WH, -2], [4.5, top, RED, -2]]);
    for (let j = 1; j < 12; j++) { const s = w.L * j / 12; k.face([w.at(s - 0.04, 0.5, 0.1), w.at(s + 0.04, 0.5, 0.1), w.at(s + 0.04, 3.1, 0.1), w.at(s - 0.04, 3.1, 0.1)], DK, -2, w.inn); }
    k.panel(P[5], P[0], 0.5, 1.9, 0.5, 2.6, 0x1d2a31, 0.12, -3); }
  wallBand(k, P[0], P[1], mid, [[-1.5, 0.5, DK, -2], [0.5, 4.5, WH, -2], [4.5, top, RED, -2]]);
  for (const [a, b] of [[1, 2], [2, 3], [3, 4], [4, 5]]) wallBand(k, P[a], P[b], mid, [[-1.5, 4.5, GR, -2], [4.5, top, DK, -2]]);
  // the corner tower: red with white stripes
  { const U = [0.943, -0.334], V = [0.334, 0.943], at = (u, v) => [P[0][0] + U[0] * u + V[0] * v, P[0][1] + U[1] * u + V[1] * v], T = [at(-0.45, -3.2), at(3.2, -3.2), at(3.2, 0.45), at(-0.45, 0.45)], inn = [P[0][0] + 1.3, P[0][1] - 1.3, 4];
    k.ring(T, -1.5, 8.4, RED, inn, -2); k.face(T.map((p) => [p[0], p[1], 8.4]), RED, -2, [inn[0], inn[1], 5]);
    const m0 = k.mid; k.mid = [inn[0], inn[1]]; for (const [a, b] of [[2, 3], [3, 0]]) for (const t of [0.2, 0.5, 0.8]) k.panel(T[a], T[b], t, 0.42, 0.6, 8.0, WH, 0.05); k.mid = m0; }
  // the canopy of the drive-through and the sign mast by the entrance
  k.box(-108.4, -103.4, -223.2, -216.8, 3.0, 3.3, GR, -2); for (const [x, z] of [[-107.9, -222.6], [-103.9, -217.4]]) k.box(x - 0.1, x + 0.1, z - 0.1, z + 0.1, -1, 3.0, DK, -2, false);
  k.box(-154.6, -154.2, -196.3, -195.9, -1, 8.2, GR, -2, false); k.box(-155.6, -153.2, -196.35, -195.85, 8.2, 10.4, RED, -2); k.box(-155.6, -153.2, -196.37, -195.83, 8.9, 9.25, WH, -2, false);
  return k.geometry();
}

// Water that is not in the map: the pools of the lido (outlines from the aerial photograph) and the basin of the fountain.
// y = height of the surface above the ground.
export const POOLS = [
  { y: 0.03, ring: [182.6,-1413.8,196.3,-1414.2,196.4,-1412.8,198.2,-1410.1,201.2,-1408.6,204.2,-1408.3,207.1,-1409.5,208.9,-1411.6,209.6,-1414.2,214.0,-1414.8,216.7,-1417.8,216.4,-1419.0,225.0,-1422.3,227.7,-1414.8,225.6,-1413.7,223.8,-1411.6,224.4,-1409.8,228.0,-1408.2,229.9,-1408.0,229.8,-1401.6,207.1,-1393.1,187.8,-1386.2,182.7,-1399.7,187.5,-1403.2,187.5,-1404.1,185.7,-1405.6,182.6,-1406.4] },
  { y: 0.03, ring: [231.0,-1361.9,243.5,-1366.2,252.1,-1342.2,239.3,-1338.1,237.5,-1342.8,233.3,-1345.2,231.0,-1349.4,230.1,-1352.3,226.8,-1361.9,225.6,-1368.4,228.6,-1370.2,231.5,-1367.8,230.7,-1364.2] },
  { y: 0.03, ring: [240.7,-1377.3,240.48,-1375.32,239.82,-1373.44,238.76,-1371.75,237.35,-1370.34,235.66,-1369.28,233.78,-1368.62,231.8,-1368.4,229.82,-1368.62,227.94,-1369.28,226.25,-1370.34,224.84,-1371.75,223.78,-1373.44,223.12,-1375.32,222.9,-1377.3,223.12,-1379.28,223.78,-1381.16,224.84,-1382.85,226.25,-1384.26,227.94,-1385.32,229.82,-1385.98,231.8,-1386.2,233.78,-1385.98,235.66,-1385.32,237.35,-1384.26,238.76,-1382.85,239.82,-1381.16,240.48,-1379.28] },
  { y: 0.03, ring: [162.4,-1386.3,162.2,-1385.31,161.64,-1384.46,160.79,-1383.9,159.8,-1383.7,158.81,-1383.9,157.96,-1384.46,157.4,-1385.31,157.2,-1386.3,157.4,-1387.29,157.96,-1388.14,158.81,-1388.7,159.8,-1388.9,160.79,-1388.7,161.64,-1388.14,162.2,-1387.29] },
  { y: 0.03, ring: [164.8,-1387.3,164.61,-1386.48,164.08,-1385.81,163.32,-1385.45,162.48,-1385.45,161.72,-1385.81,161.19,-1386.48,161.0,-1387.3,161.19,-1388.12,161.72,-1388.79,162.48,-1389.15,163.32,-1389.15,164.08,-1388.79,164.61,-1388.12] },
  { y: 0.8, ring: [57.78,-12.7,57.7,-11.9,57.47,-11.14,57.09,-10.43,56.58,-9.82,55.97,-9.31,55.26,-8.93,54.5,-8.7,53.7,-8.62,52.9,-8.7,52.14,-8.93,51.43,-9.31,50.82,-9.82,50.31,-10.43,49.93,-11.14,49.7,-11.9,49.62,-12.7,49.7,-13.5,49.93,-14.26,50.31,-14.97,50.82,-15.58,51.43,-16.09,52.14,-16.47,52.9,-16.7,53.7,-16.78,54.5,-16.7,55.26,-16.47,55.97,-16.09,56.58,-15.58,57.09,-14.97,57.47,-14.26,57.7,-13.5] },
];

export function buildLandmarks(TH) { const out = []; for (const f of [holyCross, leaning, busCanopy, townTower, fountain, stadiumFront, poolHall, lido, driveIn]) { try { out.push(f(TH)); } catch (err) { console.error('landmark failed', f.name, err); } } return out; }
