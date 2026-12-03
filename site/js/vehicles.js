// Vehicles: parametric lofted bodies (tens of car shapes, vans, trucks, buses) and motorcycles with riders.
// Each model has a detailed and a simple version; paint colour is per instance.
import * as THREE from 'three';
import { patch } from './city.js';
import { MB, buildHuman, bakePose } from './people.js';

// parts: 0 paint 1 glass 2 tyre 3 headlight 4 tail light 5 grey trim 6 white 7 blue 8 alloy 9 black
//        10 orange 11 skin 12 denim 14 chrome 15 yellow 16 red 17 dark paint (two-tone)
const lerp = (a, b, t) => a + (b - a) * t;
function polyAt(P, z) {
  if (z <= P[0][0]) return P[0][1];
  for (let i = 1; i < P.length; i++) if (z <= P[i][0]) { const t = (z - P[i - 1][0]) / Math.max(1e-6, P[i][0] - P[i - 1][0]); return lerp(P[i - 1][1], P[i][1], t); }
  return P[P.length - 1][1];
}
function smoothPoly(P, z0, z1, sm) {
  const n = Math.max(8, Math.round((z1 - z0) / 0.02)), raw = new Float32Array(n + 1), out = new Float32Array(n + 1);
  for (let i = 0; i <= n; i++) raw[i] = polyAt(P, z0 + (z1 - z0) * i / n);
  const h = Math.max(0, Math.round(sm / 0.02 / 2));
  for (let i = 0; i <= n; i++) { let s = 0, c = 0; for (let k = -h; k <= h; k++) { const j = Math.min(n, Math.max(0, i + k)); s += raw[j]; c++; } out[i] = s / c; }
  return (z) => { const f = Math.min(n, Math.max(0, (z - z0) / (z1 - z0) * n)); const i = Math.min(n - 1, Math.floor(f)); return lerp(out[i], out[i + 1], f - i); };
}

// ---------------------------------------------------------------- lofted body
// S: L W H gc top[[z,y]] belt[[z,y]] zc zr1 zr0 zw0 sg[z0,z1] pillars[{z,hw,part}] seams[z] tumble sm (smoothing) corner {f,r}
function loftBody(S, lod, out) {
  const { L, W, H } = S, zr = -L / 2, zf = L / 2, hw = W / 2;
  const fTop = smoothPoly(S.top, zr, zf, S.sm ?? 0.16), fBelt = smoothPoly(S.belt, zr, zf, 0.2);
  const crF = S.corner?.f ?? 0.36, cwF = crF * 0.8, crR = S.corner?.r ?? 0.28, cwR = crR * 0.72, er = S.edge ?? 0.07;
  const g9 = S.g9 ?? 0.5, tum = S.tumble ?? 0.3, rb = 0.07;
  const sec = (z) => {
    const df = zf - z, dr = z - zr;
    let w = hw * (1 - 0.03 * (z / (L / 2)) ** 2);
    if (df < crF) w -= cwF * (1 - Math.sqrt(Math.max(0, 1 - (1 - df / crF) ** 2)));
    if (dr < crR) w -= cwR * (1 - Math.sqrt(Math.max(0, 1 - (1 - dr / crR) ** 2)));
    let yt = fTop(z); const d = Math.min(df, dr); if (d < er) yt -= er * (1 - Math.sqrt(Math.max(0, 1 - (1 - d / er) ** 2)));
    let yb = S.gc; if (df < 0.5) yb += (S.lift?.f ?? 0.1) * (1 - df / 0.5) ** 2; if (dr < 0.45) yb += (S.lift?.r ?? 0.14) * (1 - dr / 0.45) ** 2;
    const ybelt = Math.min(fBelt(z), yt), g = Math.max(0, yt - ybelt), tin = tum * g, rr = Math.min(0.07, g * 0.25), wl = w - 0.035, crown = (S.crown ?? 0.028) * Math.min(1, w / hw);
    const sx = w - 0.03, hb = ybelt - yb;
    const pts = [[0, yb], [0.55 * wl, yb], [wl - rb, yb], [wl - rb * 0.3, yb + rb * 0.3], [wl, yb + rb], [w - 0.012, yb + 0.38 * hb], [w, yb + 0.72 * hb], [w - 0.004, ybelt - 0.03],
      [sx, ybelt + Math.min(0.03, g * 0.3)], [sx - tin * g9, ybelt + g * g9], [sx - tin * 0.93, yt - rr], [sx - tin - rr * 0.35, yt - rr * 0.3], [Math.max(0.04, sx - tin - rr), yt]];
    const wr = pts[12][0]; pts.push([0.5 * wr, yt + crown * 0.75], [0, yt + crown]);
    return { pts, g, w, yb, ybelt, yt };
  };
  // stations
  const zs = new Set(), add = (z) => { if (z > zr - 1e-6 && z < zf + 1e-6) zs.add(Math.round(z * 1000) / 1000); };
  const n = lod ? Math.max(8, Math.round(L / 0.55)) : Math.round(L / 0.14);
  for (let k = 0; k <= n; k++) add(zr + L * k / n);
  (lod ? [0, 0.12, 0.3] : [0, 0.03, 0.08, 0.15, 0.24, 0.34]).forEach(d => { add(zf - d); add(zr + d); });
  [S.zc, S.zr1, S.zr0, S.zw0].forEach(add);
  if (!lod) { (S.sg || []).forEach(add); for (const p of S.pillars || []) { add(p.z - p.hw); add(p.z + p.hw); } for (const s of S.seams || []) { add(s - 0.007); add(s + 0.007); } for (const d of S.doors || []) { add(d[0]); add(d[1]); } }
  const Z = [...zs].sort((a, b) => a - b), HI = lod ? [0, 2, 4, 6, 7, 8, 10, 12, 14] : [...Array(15).keys()];
  const ring = HI.map(i => ({ i, s: 1 })).concat(HI.slice(1, -1).reverse().map(i => ({ i, s: -1 }))), nK = ring.length, nJ = Z.length;
  const S_ = Z.map(sec), P = new Float32Array(nJ * nK * 3);
  for (let j = 0; j < nJ; j++) for (let k = 0; k < nK; k++) { const p = S_[j].pts[ring[k].i]; P[(j * nK + k) * 3] = p[0] * ring[k].s; P[(j * nK + k) * 3 + 1] = p[1]; P[(j * nK + k) * 3 + 2] = Z[j]; }
  const gg = new THREE.BufferGeometry(); gg.setAttribute('position', new THREE.BufferAttribute(P, 3));
  const gi = []; for (let j = 0; j < nJ - 1; j++) for (let k = 0; k < nK; k++) { const a = j * nK + k, b = j * nK + (k + 1) % nK, c = (j + 1) * nK + (k + 1) % nK, d = (j + 1) * nK + k; gi.push(a, b, c, a, c, d); }
  gg.setIndex(gi); gg.computeVertexNormals();
  const N = gg.attributes.normal.array; const kTop = HI.length - 1, jm = nJ >> 1;
  const flip = N[(jm * nK + kTop) * 3 + 1] < 0; if (flip) for (let i = 0; i < N.length; i++) N[i] = -N[i];
  const inBand = (z, list, key = 'hw') => { for (const p of list || []) if (Math.abs(z - (p.z ?? p)) < (p[key] ?? 0.007)) return p; return null; };
  const partOf = (j, k) => {
    const a = ring[k], b = ring[(k + 1) % nK], i = Math.min(a.i, b.i), side = (a.s + b.s) < 0 || (a.s < 0 || b.s < 0) ? -1 : 1;
    const z = (Z[j] + Z[j + 1]) / 2, s = sec(z), g = s.g;
    if (i <= 1) return 9;
    if (i <= 3) return S.clad ? 9 : (S.sill ?? 0);
    if (i <= 7) {
      if (i >= 6 && z > zf - 0.3 && !S.noLights) return 3;
      if (i >= 6 && z < zr + 0.2 && !S.noLights) return 4;
      for (const d of S.doors || []) if (side < 0 && z > d[0] && z < d[1]) return i <= 4 ? 9 : 1;
      if (!lod && inBand(z, S.seams)) return 9;
      if (S.stripe && i === 5) return S.stripe;
      if (S.clad && i <= 4) return 9;
      return S.lower ?? 0;
    }
    if (i <= 9) {
      if (S.glassRows && !S.glassRows.includes(i)) return S.upper ?? 0;
      const sg = S.sg; if (!sg || g < 0.2 || z < sg[0] || z > sg[1]) return S.upper ?? 0;
      for (const d of S.doors || []) if (side < 0 && z > d[0] && z < d[1]) return 1;
      const pl = inBand(z, S.pillars); if (pl) return pl.part ?? 0;
      if (S.sgRight && side > 0 && (z < S.sgRight[0] || z > S.sgRight[1])) return S.upper ?? 0;
      return 1;
    }
    if (i <= 11) return (z > S.zr1 && z < S.zc) || (z > S.zw0 && z < S.zr0) ? (S.pillarPart ?? 0) : (S.roofPart ?? S.upper ?? 0);
    if (z > S.zc) return 0;
    if (z > S.zr1) return g > 0.1 ? 1 : 0;
    if (z >= S.zr0) return S.roofPart ?? S.upper ?? 0;
    if (z > S.zw0) return S.rearGlass === false ? (S.upper ?? 0) : 1;
    return S.deckPart ?? 0;
  };
  const V = (p, nrm, part) => { out.pos.push(p[0], p[1], p[2]); out.nor.push(nrm[0], nrm[1], nrm[2]); out.part.push(part); return out.part.length - 1; };
  for (let j = 0; j < nJ - 1; j++) for (let k = 0; k < nK; k++) {
    const id = [j * nK + k, j * nK + (k + 1) % nK, (j + 1) * nK + (k + 1) % nK, (j + 1) * nK + k], part = partOf(j, k);
    const q = id.map(v => V([P[v * 3], P[v * 3 + 1], P[v * 3 + 2]], [N[v * 3], N[v * 3 + 1], N[v * 3 + 2]], part));
    if (flip) out.idx.push(q[0], q[2], q[1], q[0], q[3], q[2]); else out.idx.push(q[0], q[1], q[2], q[0], q[2], q[3]);
  }
  // end caps
  const F = lod ? [-1, -0.5, 0.5, 1] : [-1, -0.62, -0.24, 0.24, 0.62, 1];
  for (const front of [true, false]) {
    const s = front ? S_[nJ - 1] : S_[0], ze = front ? zf : zr, dir = front ? 1 : -1, bulge = S.bulge ?? 0.035;
    const rows = HI.map(i => s.pts[i]);
    for (let q = 0; q < rows.length - 1; q++) {
      const A = rows[q], Bq = rows[q + 1]; if (Math.abs(Bq[1] - A[1]) < 0.004 && Math.abs(Bq[0] - A[0]) < 0.004) continue;
      const ym = (A[1] + Bq[1]) / 2, i = HI[q];
      for (let f = 0; f < F.length - 1; f++) {
        const outer = f === 0 || f === F.length - 2, centre = !outer && (lod || f === 2);
        let part = 0;
        if (Math.abs(Bq[1] - A[1]) < 0.004) part = i >= 12 ? (front ? 0 : (S.deckPart ?? 0)) : 9;
        else if (front) {
          if (ym < s.yb + 0.2) part = outer ? (S.clad ? 9 : 0) : 9;
          else if (i >= 8) part = (S.frontGlass && !outer) ? 1 : (S.upper ?? 0);
          else if (ym > s.ybelt - 0.2 && !S.noLights) part = outer ? 3 : (S.grille === false ? 0 : 9);
          else part = S.clad && ym < s.yb + 0.3 ? 9 : 0;
        } else {
          if (ym < s.yb + 0.2) part = 9;
          else if (i >= 8) part = (s.g > 0.25 && i <= 9 && S.rearCapGlass !== false && !(lod ? false : outer)) ? 1 : (S.rearPart ?? S.upper ?? 0);
          else if (ym > s.ybelt - 0.24 && !S.noLights) part = outer ? 4 : (S.rearPart ?? 0);
          else part = S.rearPart ?? 0;
        }
        const pt = (R, fr) => [R[0] * fr, R[1], ze + dir * bulge * (1 - fr * fr)];
        const p = [pt(A, F[f]), pt(A, F[f + 1]), pt(Bq, F[f + 1]), pt(Bq, F[f])], nz = [0, 0, dir];
        const v = p.map(x => V(x, nz, part));
        if (front) out.idx.push(v[0], v[1], v[2], v[0], v[2], v[3]); else out.idx.push(v[0], v[2], v[1], v[0], v[3], v[2]);
      }
    }
  }
  return { sec, sideX: (z, y) => { const p = sec(z).pts; for (let i = 2; i < 8; i++) if (y <= p[i + 1][1]) { const t = (y - p[i][1]) / Math.max(1e-4, p[i + 1][1] - p[i][1]); return lerp(p[i][0], p[i + 1][0], Math.max(0, t)); } return p[8][0]; } };
}

// ---------------------------------------------------------------- wheels and details (MB, smooth-shaded primitives)
function wheel(m, x0, r, z0, tw, sd, lod, rim = 8) {
  const W0 = [r, r, z0], ringAt = (xi, R) => ({ c: [x0 + sd * xi, r, z0], u: [0, R, 0], v: [0, 0, sd * R] }), from = m.count;
  if (lod) { m.tube([ringAt(-tw / 2, r), ringAt(tw / 2, r)], 2, W0, { seg: 8 }); }
  else {
    m.tube([ringAt(-tw / 2, 0.6 * r), ringAt(-tw / 2, r - 0.025), ringAt(-tw / 2 + 0.025, r), ringAt(tw / 2 - 0.025, r), ringAt(tw / 2, r - 0.025), ringAt(tw / 2, 0.66 * r)], 2, W0, { seg: 18, cap1: false });
    m.tube([ringAt(tw / 2, 0.66 * r), ringAt(tw / 2 - 0.012, 0.6 * r)], rim, W0, { seg: 18, cap0: false, cap1: false });
    m.tube([ringAt(tw / 2 - 0.012, 0.6 * r), ringAt(tw / 2 - 0.05, 0.3 * r), ringAt(tw / 2 - 0.05, 0.02)], 9, W0, { seg: 18, cap0: false });
    for (let k = 0; k < 5; k++) { const a = k * Math.PI * 2 / 5 + 0.3; m.cyl([x0 + sd * (tw / 2 - 0.035), r, z0], [x0 + sd * (tw / 2 - 0.016), r + 0.6 * r * Math.cos(a), z0 + 0.6 * r * Math.sin(a)], 0.035, 0.022, rim, W0, 5); }
    m.cyl([x0 + sd * (tw / 2 - 0.05), r, z0], [x0 + sd * (tw / 2 - 0.012), r, z0], 0.05, 0.04, rim, W0, 8);
  }
  for (let i = from; i < m.count; i++) { m.bone[3 * i] = r; m.bone[3 * i + 1] = r; m.bone[3 * i + 2] = z0; }
}
function fan(m, pts, part) { const c = m._v(pts[0][0], pts[0][1], pts[0][2], part, [0, 0, 0]); const ids = pts.slice(1).map(p => m._v(p[0], p[1], p[2], part, [0, 0, 0])); for (let i = 0; i < ids.length - 1; i++) m.idx.push(c, ids[i], ids[i + 1], c, ids[i + 1], ids[i]); }

function finish(out, m, shift) {
  const g2 = m.geometry(); const P2 = g2.attributes.position.array, N2 = g2.attributes.normal.array, A2 = g2.attributes.aPart.array, B2 = g2.attributes.aBone.array, I2 = g2.index.array;
  const n0 = out.part.length, wheelA = new Array(n0 * 3).fill(0);
  for (let i = 0; i < A2.length; i++) { out.pos.push(P2[3 * i], P2[3 * i + 1], P2[3 * i + 2]); out.nor.push(N2[3 * i], N2[3 * i + 1], N2[3 * i + 2]); out.part.push(A2[i]); wheelA.push(B2[3 * i], B2[3 * i + 1], B2[3 * i + 2] - shift); }
  for (let i = 0; i < I2.length; i++) out.idx.push(I2[i] + n0);
  for (let i = 2; i < out.pos.length; i += 3) out.pos[i] -= shift;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(out.pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(out.nor, 3));
  g.setAttribute('aPart', new THREE.Float32BufferAttribute(out.part, 1)); g.setAttribute('aWheel', new THREE.Float32BufferAttribute(wheelA, 3));
  g.setIndex(out.idx); g.computeBoundingSphere();
  return g;
}

function buildCar(S, lod) {
  const out = { pos: [], nor: [], part: [], idx: [] }, { L, W } = S, zf = L / 2, zr = -L / 2;
  const body = loftBody(S, lod, out), m = new MB();
  const zfa = zf - S.fo, zra = zfa - S.wb, r = S.r, tw = S.tw ?? 0.2;
  const axles = S.axles || [zfa, zra];
  for (const za of axles) for (const sd of [1, -1]) {
    const w = body.sec(za).w, ra = r + (S.clad ? 0.1 : 0.065);
    if (!lod && !S.noArch) {
      const pts = [[sd * (body.sideX(za, r) + 0.008), Math.max(body.sec(za).yb, r * 0.8), za]];
      for (let a = -30; a <= 210; a += 15) { const z = za + ra * Math.cos(a * Math.PI / 180), y = Math.max(body.sec(z).yb - 0.02, r + ra * Math.sin(a * Math.PI / 180)); pts.push([sd * (body.sideX(z, y) + 0.008), y, z]); }
      fan(m, pts, 9);
    }
    wheel(m, sd * (w + 0.018 - tw / 2), r, za, tw, sd, lod, S.rim ?? 8);
    if (S.dual && za < 0) wheel(m, sd * (w + 0.018 - tw * 1.6), r, za, tw, sd, 1);
  }
  if (!lod) {
    const P0 = [0, 0, 0], zm = S.zc - 0.2, sm = body.sec(zm);
    if (!S.noMirror) for (const sd of [1, -1]) { m.ellipsoid([sd * (sm.w + (S.mirror ?? 0.1)), sm.ybelt + 0.075, zm], [0.07, 0.055, 0.045], S.mirrorPart ?? 0, P0, { seg: 8, rings: 4 }); m.box([sd * (sm.w + 0.03), sm.ybelt + 0.05, zm], [0.09, 0.02, 0.04], 9, P0); }
    for (const s of S.handles || []) for (const sd of [1, -1]) { const b = body.sec(s); m.box([sd * (body.sideX(s, b.ybelt - 0.09) + 0.008), b.ybelt - 0.09, s], [0.022, 0.028, 0.15], S.handlePart ?? 0, P0); }
    const sf = body.sec(zf), sr = body.sec(zr);
    m.box([0, sf.yb + 0.27, zf + 0.04], [0.52, 0.11, 0.012], 6, P0); m.box([0, S.plateR ?? (sr.yb + 0.42), zr - 0.04], [0.52, 0.11, 0.012], 6, P0);
    if (S.rails) for (const sd of [1, -1]) { const a = body.sec(S.zr0 + 0.15), b = body.sec(S.zr1 - 0.25); m.cyl([sd * (a.pts[12][0] - 0.03), a.yt + 0.045, S.zr0 + 0.15], [sd * (b.pts[12][0] - 0.03), b.yt + 0.045, S.zr1 - 0.25], 0.016, 0.016, 9, P0, 5); }
    if (S.taxi) m.box([0, S.H + 0.075, (S.zr0 + S.zr1) / 2 + 0.2], [0.34, 0.11, 0.13], 15, P0);
    if (S.bar) { m.box([0, S.H + 0.06, (S.zr0 + S.zr1) / 2 + (S.barZ ?? 0.3)], [W * 0.55, 0.09, 0.22], 7, P0); }
    for (const b of S.boxes || []) m.box(b.c, b.s, b.part, P0);
  } else for (const b of S.boxes || []) if (b.lod !== false) m.box(b.c, b.s, b.part, [0, 0, 0]);
  return finish(out, m, (zfa + axles[axles.length - 1]) / 2);
}

// ---------------------------------------------------------------- shapes
function car(p) {
  const L = p.L, W = p.W, H = p.H, zf = L / 2, zr = -L / 2, gc = p.gc ?? 0.17, belt = p.belt ?? 0.93, hn = p.hn ?? 0.7, hc = p.hc ?? belt + 0.06;
  const zc = zf - p.bon, zr1 = zc - (p.ws ?? 0.75), rear = p.rear || 'hatch';
  let zw0, zr0, top, sg, pillars = [], rearGlass = true, rearCapGlass = false, deck = p.deck ?? 0;
  const roofTail = H - (p.drop ?? 0.03);
  if (rear === 'hatch' || rear === 'fast') { zw0 = zr + (p.tail ?? 0.1) + deck; zr0 = zw0 + (p.rw ?? 0.55); top = [[zr, (p.hd ?? belt + 0.1) - 0.02], [zw0, p.hd ?? belt + 0.12], [zr0, roofTail]]; }
  else if (rear === 'sedan') { zw0 = zr + (deck || 0.55); zr0 = zw0 + (p.rw ?? 0.62); top = [[zr, (p.hd ?? belt + 0.07) - 0.03], [zw0, p.hd ?? belt + 0.07], [zr0, roofTail]]; }
  else if (rear === 'pickup') { zw0 = zr + deck; zr0 = zw0 + 0.06; top = [[zr, p.hd], [zw0 - 0.02, p.hd], [zr0, H - 0.02]]; rearGlass = true; }
  else { zw0 = zr; zr0 = zr; top = [[zr, roofTail - 0.02], [zr + 0.3, roofTail]]; rearCapGlass = p.rearCapGlass ?? true; rearGlass = false; }   // estate / suv / van: upright tail
  top.push([zr1 - (zr1 - zr0) * 0.45, H], [zr1, H - 0.02], [zc, hc], [zf - 0.12, hn], [zf, hn - 0.04]);
  const beltL = [[zr, p.beltR ?? belt + 0.03], [(zr0 + zr1) / 2, belt], [zc, hc - 0.015], [zf, hn]];
  const s1 = zc - 0.1, zb = s1 - (p.door ?? 1.05), s3 = zb - (p.door2 ?? 0.92);
  const seams = p.doors === 2 ? [s1, s1 - 1.3] : [s1, zb, s3];
  const sgEnd = p.sgEnd ?? (rear === 'hatch' || rear === 'fast' ? zr0 - 0.12 : rear === 'sedan' ? zr0 + 0.08 : rear === 'pickup' ? zr0 + 0.12 : zr + 0.22);
  sg = [sgEnd, zc - 0.16];
  pillars.push({ z: p.doors === 2 ? s1 - 1.3 : zb, hw: 0.045, part: 9 });
  if (p.doors !== 2 && sgEnd < s3 - 0.3) pillars.push({ z: s3 - 0.02, hw: p.cp ?? 0.05, part: p.cpPart ?? 0 });
  return { L, W, H, gc, wb: p.wb, fo: p.fo ?? 0.88, r: p.r ?? 0.31, tw: p.tw ?? 0.2, top, belt: beltL, zc, zr1, zr0, zw0, sg, pillars, seams, handles: p.doors === 2 ? [s1 - 1.15] : [zb + 0.14, s3 + 0.14],
    tumble: p.tumble ?? 0.32, sm: p.sm ?? 0.18, corner: p.corner, rearGlass, rearCapGlass, deckPart: rear === 'pickup' ? 9 : 0, ...(p.x || {}) };
}
function vanSpec(p) {
  const L = p.L, W = p.W, H = p.H, zf = L / 2, zr = -L / 2, belt = p.belt ?? 1.12, hn = p.hn ?? 0.88, hc = p.hc ?? 1.16, zc = zf - (p.bon ?? 0.55), zr1 = zc - (p.ws ?? 0.62);
  const top = [[zr, H - 0.05], [zr + 0.25, H - 0.02], [zr1, H], [zc, hc], [zf - 0.1, hn], [zf, hn - 0.05]];
  const s1 = zc - 0.12, zb = s1 - 1.0;
  const S = { L, W, H, gc: p.gc ?? 0.2, wb: p.wb, fo: p.fo ?? 0.95, r: p.r ?? 0.34, tw: 0.22, top, belt: [[zr, belt], [zc, hc - 0.015], [zf, hn]], zc, zr1, zr0: zr, zw0: zr, tumble: 0.1, sm: 0.1, corner: { f: 0.22, r: 0.1 }, edge: 0.05,
    sg: [p.windows ? zr + 0.25 : zb + 0.05, zc - 0.14], pillars: [{ z: zb, hw: 0.05, part: 9 }], seams: [s1, zb, ...(p.windows ? [] : [zb - 1.1])], handles: [zb + 0.14], rearGlass: false, rearCapGlass: !!p.windows, g9: 0.62, glassRows: [8], sill: 9, ...(p.x || {}) };
  if (p.windows) for (let z = zb - 1.15; z > zr + 0.5; z -= 1.15) S.pillars.push({ z, hw: 0.05, part: 9 });
  return S;
}
function busSpec(L) {
  const W = 2.55, H = 3.05, zf = L / 2, zr = -L / 2, zc = zf - 0.1, zr1 = zf - 0.42;
  const S = { L, W, H, gc: 0.3, wb: L * 0.49, fo: 2.6, r: 0.48, tw: 0.3, top: [[zr, H - 0.06], [zr + 0.3, H], [zr1, H], [zc, 1.28], [zf, 1.2]], belt: [[zr, 1.02], [zc, 1.02], [zf, 1.2]], zc, zr1, zr0: zr, zw0: zr,
    tumble: 0.035, sm: 0.06, corner: { f: 0.18, r: 0.14 }, edge: 0.06, g9: 0.66, glassRows: [8], sg: [zr + 0.5, zc - 0.25], pillars: [], seams: [], handles: [], rearGlass: false, rearCapGlass: true, noMirror: false, mirror: 0.2, mirrorPart: 9,
    doors: [[zf - 2.2, zf - 0.9], [zf - L * 0.55, zf - L * 0.55 + 1.35]], sill: 9, lower: 0, stripe: 7, upper: 6, roofPart: 6, crown: 0.06, lift: { f: 0.04, r: 0.06 }, bulge: 0.05, grille: false, plateR: 0.75 };
  for (let z = zr + 1.6; z < zc - 0.8; z += 1.5) S.pillars.push({ z, hw: 0.05, part: 9 });
  if (L > 11.5) S.doors.push([zr + 1.3, zr + 2.6]);
  S.boxes = [{ c: [0, H + 0.1, zr + L * 0.3 + 0.2], s: [1.9, 0.2, 2.6], part: 6 }, { c: [0, 2.72, zf + 0.03], s: [1.7, 0.26, 0.03], part: 9 }];
  return S;
}
function truckSpec(p) {
  const cab = 2.25, L = p.L, W = 2.45, zf = L / 2, zr = -L / 2, H = 2.9, zc = zf - 0.12, zr1 = zf - 0.48, zcab = zf - cab;
  const S = { L, W, H, gc: 0.42, wb: p.wb, fo: 1.35, r: 0.5, tw: 0.3, top: [[zr, 0.95], [zcab - 0.05, 0.95], [zcab, H], [zr1, H], [zc, 1.55], [zf, 1.45]], belt: [[zr, 0.95], [zcab - 0.05, 0.95], [zcab, 1.5], [zc, 1.5], [zf, 1.45]], zc, zr1, zr0: zcab, zw0: zcab,
    tumble: 0.05, sm: 0.05, corner: { f: 0.16, r: 0.05 }, edge: 0.04, sg: [zcab + 0.25, zc - 0.2], pillars: [], seams: [zc - 0.3, zcab + 0.2], handles: [zcab + 0.4], rearGlass: false, rearCapGlass: false, deckPart: 9, lower: 0, sill: 9, mirror: 0.22, mirrorPart: 9, noLights: false,
    lift: { f: 0.05, r: 0 }, grille: true, dual: true, noArch: true, plateR: 0.7, glassRows: [8], g9: 0.55 };
  const bz = (zcab - 0.12 + zr) / 2, bl = zcab - 0.12 - zr;
  if (p.body === 'box') S.boxes = [{ c: [0, 2.3, bz], s: [2.5, 2.6, bl], part: p.boxPart ?? 6 }, { c: [0, 0.82, bz], s: [1.0, 0.3, bl], part: 9 }];
  else if (p.body === 'tipper') S.boxes = [{ c: [0, 1.55, bz], s: [2.45, 1.1, bl], part: 17 }, { c: [0, 2.14, bz], s: [2.3, 0.1, bl - 0.2], part: 5 }, { c: [0, 0.82, bz], s: [1.0, 0.3, bl], part: 9 }];
  else if (p.body === 'fire') {
    // fire engine: bodywork in the paint colour with roller shutters, a reflective band, a ladder on the roof and a light bar
    S.bar = 1; S.barZ = 0;
    S.boxes = [{ c: [0, 1.95, bz], s: [2.46, 1.9, bl], part: 0 }, { c: [0, 0.82, bz], s: [1.0, 0.3, bl], part: 9 }, { c: [0, 3.0, bz + bl * 0.28], s: [1.3, 0.22, 1.0], part: 16 }];
    for (const sd of [1, -1]) S.boxes.push({ c: [sd * 1.235, 1.9, bz], s: [0.02, 1.2, bl * 0.86], part: 14 }, { c: [sd * 1.24, 1.12, bz], s: [0.02, 0.17, bl], part: 15 }, { c: [sd * 0.38, 3.0, bz - 0.5], s: [0.06, 0.07, bl * 0.7], part: 14 }, { c: [sd * 1.235, 1.9, bz], s: [0.03, 1.2, 0.06], part: 9, lod: false }, { c: [sd * 1.235, 1.9, bz + bl * 0.29], s: [0.03, 1.2, 0.06], part: 9, lod: false }, { c: [sd * 1.235, 1.9, bz - bl * 0.29], s: [0.03, 1.2, 0.06], part: 9, lod: false });
    for (let k = 0; k < 7; k++) S.boxes.push({ c: [0, 3.0, bz - 0.5 + (k - 3) * bl * 0.1], s: [0.76, 0.04, 0.04], part: 14, lod: false });
  } else if (p.body === 'garbage') {
    // refuse lorry: compactor body in the paint colour, dark tailgate with the loading hopper, amber beacon on the cab
    S.boxes = [{ c: [0, 2.08, bz + 0.55], s: [2.46, 2.05, bl - 1.1], part: 0 }, { c: [0, 1.85, zr + 0.6], s: [2.42, 2.3, 1.2], part: 5 }, { c: [0, 1.02, zr + 0.06], s: [2.3, 0.55, 0.22], part: 9 }, { c: [0, 2.2, zr + 0.02], s: [1.9, 0.9, 0.06], part: 9, lod: false },
      { c: [0, H + 0.08, (zcab + zr1) / 2], s: [0.5, 0.15, 0.18], part: 10 }, { c: [0, 0.82, bz], s: [1.0, 0.3, bl], part: 9 }];
    for (const sd of [1, -1]) S.boxes.push({ c: [sd * 1.24, 2.0, bz + 0.55], s: [0.02, 0.45, bl - 1.6], part: 6 }, { c: [sd * 1.0, 0.75, zr + 0.3], s: [0.34, 0.06, 0.5], part: 14, lod: false });
  } else if (p.body === 'tractor') {
    // the tractor of an articulated lorry: a bare frame with the fifth wheel just ahead of the rear axle, a wind deflector on the cab
    const zk = zr + 0.95 + 0.35;
    S.boxes = [{ c: [0, 1.0, zk], s: [1.05, 0.1, 1.05], part: 14 }, { c: [0, 0.97, zk - 0.1], s: [2.3, 0.05, 1.9], part: 9 },
      { c: [0, H + 0.36, zcab + 0.62], s: [2.3, 0.72, 1.15], part: 0 }, { c: [0, H + 0.2, zcab + 1.45], s: [2.1, 0.4, 0.55], part: 0 },
      { c: [0, 1.75, zcab - 0.16], s: [0.9, 1.5, 0.14], part: 9 }];
    for (const sd of [1, -1]) S.boxes.push({ c: [sd * 1.17, 1.9, zcab - 0.2], s: [0.08, 1.9, 0.5], part: 0 }, { c: [sd * 0.98, 0.7, zcab - 0.75], s: [0.5, 0.5, 1.0], part: 14 });
  } else S.boxes = [{ c: [0, 1.08, bz], s: [2.5, 0.16, bl], part: 5 }, { c: [0, 1.6, bz - bl / 2 + 0.06], s: [2.5, 1.0, 0.1], part: 5 }, { c: [0, 1.55, bz + 0.4], s: [2.2, 0.85, bl * 0.55], part: p.loadPart ?? 6 }, { c: [0, 0.82, bz], s: [1.0, 0.3, bl], part: 9 }];
  if (p.axles === 3) S.axles = [zf - 1.35, zf - 1.35 - p.wb, zf - 1.35 - p.wb - 1.3];
  return S;
}

// ---------------------------------------------------------------- motorcycles
function motorcycle(kind, lod) {
  const m = new MB(), P0 = [0, 0, 0], sc = kind === 'scooter', r = sc ? 0.22 : 0.3, wb = sc ? 1.3 : 1.42, zF = wb / 2, zR = -wb / 2;
  wheel(m, 0, r, zF, 0.11, 1, lod, 14); wheel(m, 0, r, zR, sc ? 0.13 : 0.16, 1, lod, 14);
  if (sc) {
    m.box([0, 0.3, 0.02], [0.3, 0.1, 0.5], 9, P0); m.box([0, 0.55, -0.32], [0.36, 0.42, 0.62], 0, P0); m.box([0, 0.8, -0.32], [0.32, 0.08, 0.6], 9, P0);
    m.box([0, 0.62, 0.42], [0.36, 0.72, 0.08], 0, P0); m.ellipsoid([0, 0.95, 0.47], [0.08, 0.07, 0.05], 3, P0, { seg: 8, rings: 3 });
  } else {
    m.box([0, 0.42, 0.02], [0.3, 0.32, 0.52], 9, P0); m.ellipsoid([0, 0.83, 0.16], [0.16, 0.12, 0.28], 0, P0, { seg: 10, rings: 5 });
    m.box([0, 0.8, -0.3], [0.26, 0.08, 0.56], 9, P0); m.ellipsoid([0, 0.83, -0.6], [0.1, 0.06, 0.2], 0, P0, { seg: 8, rings: 4 });
    m.cyl([0.15, 0.4, -0.05], [0.17, 0.46, -0.82], 0.045, 0.05, 14, P0, 6); m.ellipsoid([0, 0.95, 0.5], [0.09, 0.09, 0.07], 3, P0, { seg: 8, rings: 4 });
    m.box([0, r * 2 + 0.03, zF], [0.13, 0.03, 0.42], 0, P0);
  }
  for (const sx of [-0.08, 0.08]) m.cyl([sx, r, zF], [sx, 1.0, zF - 0.3], 0.022, 0.022, 14, P0, 5);
  m.cyl([-0.34, sc ? 1.02 : 1.0, zF - 0.3], [0.34, sc ? 1.02 : 1.0, zF - 0.3], 0.014, 0.014, 9, P0, 5);
  m.box([0, sc ? 0.62 : 0.78, zR - r * 0.6], [0.14, 0.06, 0.03], 4, P0); m.box([0, sc ? 0.5 : 0.62, zR - r * 0.75], [0.2, 0.1, 0.012], 6, P0);
  // rider
  const h = bakePose(buildHuman({ sex: 'm', hair: 'bald', hat: 'helmet', build: 1.04 }).geometry(), sc ? 10 : 8, 0);
  const HP = h.attributes.position, HA = h.attributes.aPart, HI = h.index.array, map = { 0: 11, 1: 9, 10: 9, 2: 12, 11: 12, 3: 9, 4: 9, 6: 0, 7: 9 }, base = m.count;
  const dy = (sc ? 0.86 : 0.84) - 0.94 + 0.02, dz = sc ? -0.3 : -0.27, keep = new Int32Array(HP.count).fill(-1);
  for (let i = 0; i < HP.count; i++) { const pt = Math.round(HA.getX(i)); if (!(pt in map)) continue; keep[i] = m._v(HP.getX(i), HP.getY(i) + dy, HP.getZ(i) + dz, map[pt], P0); }
  for (let i = 0; i < HI.length; i += 3) { const a = keep[HI[i]], b = keep[HI[i + 1]], c = keep[HI[i + 2]]; if (a >= 0 && b >= 0 && c >= 0) m.idx.push(a, b, c); }
  return finish({ pos: [], nor: [], part: [], idx: [] }, m, 0);
}

// ---------------------------------------------------------------- catalogue
const C = (id, cls, w, p, spec, extra = {}) => ({ id, cls, w, spec: spec(p), ...extra });
// the third number is the share of the model on the roads and in the car parks: the four SUVs together make a third of the cars
const DEFS = [
  C('city', 'car', 4.1, { L: 3.6, W: 1.62, H: 1.48, wb: 2.4, fo: 0.72, bon: 0.82, ws: 0.62, rw: 0.36, r: 0.29, belt: 0.9, hn: 0.7, doors: 2 }, car),
  C('supermini', 'car', 8.2, { L: 4.0, W: 1.72, H: 1.47, wb: 2.55, fo: 0.84, bon: 0.98, ws: 0.72, rw: 0.42, r: 0.3 }, car),
  C('supermini5', 'car', 5.8, { L: 4.06, W: 1.74, H: 1.45, wb: 2.57, fo: 0.85, bon: 1.02, ws: 0.76, rw: 0.5, r: 0.31, belt: 0.95 }, car),
  C('hatch', 'car', 8.2, { L: 4.28, W: 1.79, H: 1.46, wb: 2.64, bon: 1.08, ws: 0.78, rw: 0.5 }, car),
  C('hatchsport', 'car', 2.5, { L: 4.3, W: 1.8, H: 1.42, wb: 2.63, bon: 1.1, ws: 0.82, rw: 0.62, r: 0.33, belt: 0.95, x: { roofPart: 9, mirrorPart: 9 } }, car),
  C('estate', 'car', 4.9, { L: 4.58, W: 1.8, H: 1.48, wb: 2.66, bon: 1.08, ws: 0.78, rear: 'estate', x: { rails: 1 } }, car),
  C('liftback', 'car', 9.1, { L: 4.69, W: 1.83, H: 1.47, wb: 2.69, bon: 1.12, ws: 0.8, rear: 'fast', rw: 0.86, deck: 0.22, hd: 1.04 }, car),
  C('liftestate', 'car', 7.4, { L: 4.69, W: 1.83, H: 1.5, wb: 2.69, bon: 1.12, ws: 0.8, rear: 'estate', x: { rails: 1 } }, car),
  C('sedan', 'car', 4.1, { L: 4.4, W: 1.75, H: 1.46, wb: 2.6, bon: 1.05, ws: 0.76, rear: 'sedan', deck: 0.5, rw: 0.6 }, car),
  C('sedanmid', 'car', 3.3, { L: 4.86, W: 1.86, H: 1.45, wb: 2.84, bon: 1.2, ws: 0.84, rear: 'sedan', deck: 0.58, rw: 0.7, r: 0.33 }, car),
  C('sedanlux', 'car', 1.6, { L: 5.0, W: 1.9, H: 1.46, wb: 2.95, bon: 1.28, ws: 0.86, rear: 'sedan', deck: 0.62, rw: 0.72, r: 0.34, x: { handlePart: 14 } }, car),
  C('suvsmall', 'car', 14, { L: 4.24, W: 1.79, H: 1.6, wb: 2.6, bon: 1.02, ws: 0.72, rear: 'suv', gc: 0.2, r: 0.34, belt: 1.03, hn: 0.86, x: { clad: 1, rails: 1 } }, car),
  C('suv', 'car', 14, { L: 4.42, W: 1.84, H: 1.63, wb: 2.64, bon: 1.08, ws: 0.76, rear: 'suv', gc: 0.2, r: 0.35, belt: 1.05, hn: 0.9, x: { clad: 1, rails: 1 } }, car),
  C('suvlarge', 'car', 7, { L: 4.72, W: 1.89, H: 1.68, wb: 2.79, bon: 1.15, ws: 0.8, rear: 'suv', gc: 0.21, r: 0.37, belt: 1.08, hn: 0.94, x: { rails: 1 } }, car),
  C('suvcoupe', 'car', 3.5, { L: 4.6, W: 1.87, H: 1.6, wb: 2.75, bon: 1.12, ws: 0.82, rear: 'fast', rw: 0.95, deck: 0.12, hd: 1.2, gc: 0.2, r: 0.36, belt: 1.05, hn: 0.9, x: { clad: 1 } }, car),
  C('mpv', 'car', 3.3, { L: 4.5, W: 1.81, H: 1.66, wb: 2.78, bon: 0.82, ws: 0.95, rear: 'van', belt: 1.0, hn: 0.78, hc: 1.02 }, car),
  C('kombivan', 'car', 3.3, { L: 4.45, W: 1.8, H: 1.83, wb: 2.68, bon: 0.85, ws: 0.72, rear: 'van', belt: 1.06, hn: 0.86, hc: 1.1, tumble: 0.14, sm: 0.1, corner: { f: 0.26, r: 0.12 } }, car),
  C('coupe', 'car', 1.2, { L: 4.42, W: 1.82, H: 1.36, wb: 2.6, bon: 1.25, ws: 0.82, rear: 'fast', rw: 0.9, deck: 0.3, hd: 0.98, doors: 2, r: 0.33, belt: 0.92, hn: 0.66 }, car),
  C('pickup', 'car', 1.2, { L: 5.3, W: 1.86, H: 1.8, wb: 3.1, bon: 1.2, ws: 0.7, rear: 'pickup', deck: 1.6, hd: 1.22, gc: 0.24, r: 0.38, belt: 1.15, hn: 1.0, tumble: 0.18, sm: 0.08, corner: { f: 0.2, r: 0.08 }, x: { clad: 1 } }, car),
  C('oldsedan', 'car', 1.6, { L: 4.16, W: 1.61, H: 1.4, wb: 2.4, fo: 0.8, bon: 1.02, ws: 0.5, rear: 'sedan', deck: 0.68, rw: 0.42, r: 0.29, belt: 0.9, hn: 0.74, tumble: 0.2, sm: 0.05, corner: { f: 0.12, r: 0.1 }, x: { handlePart: 14, mirrorPart: 9 } }, car),
  C('oldhatch', 'car', 2.5, { L: 3.82, W: 1.62, H: 1.42, wb: 2.45, fo: 0.78, bon: 0.95, ws: 0.52, rw: 0.36, r: 0.28, belt: 0.9, hn: 0.72, tumble: 0.22, sm: 0.06, corner: { f: 0.14, r: 0.1 }, x: { mirrorPart: 9 } }, car),
  C('oldestate', 'car', 1.2, { L: 4.22, W: 1.64, H: 1.43, wb: 2.45, fo: 0.8, bon: 0.98, ws: 0.52, rear: 'estate', r: 0.28, belt: 0.9, hn: 0.72, tumble: 0.2, sm: 0.06, corner: { f: 0.14, r: 0.08 }, x: { mirrorPart: 9 } }, car),
  C('ev', 'car', 2.5, { L: 4.26, W: 1.81, H: 1.57, wb: 2.77, fo: 0.78, bon: 0.82, ws: 0.92, rw: 0.5, r: 0.34, belt: 1.0, hn: 0.8, x: { grille: false, roofPart: 9 } }, car),
  C('taxi', 'car', 1.2, { L: 4.69, W: 1.83, H: 1.47, wb: 2.69, bon: 1.12, ws: 0.8, rear: 'fast', rw: 0.86, deck: 0.22, hd: 1.04, x: { taxi: 1 } }, car, { colors: ['#e6e6e2', '#c8ccd0', '#1a1a1c'], noPark: 1 }),
  C('police', 'car', 1.6, { L: 4.69, W: 1.83, H: 1.5, wb: 2.69, bon: 1.12, ws: 0.8, rear: 'estate', x: { bar: 1, stripe: 7 } }, car, { colors: ['#c9cdd2'], noPark: 1 }),
  C('van', 'van', 3, { L: 4.9, W: 1.9, H: 1.98, wb: 3.0 }, vanSpec, { colors: ['#eceae6', '#eceae6', '#b0b4b8', '#2a4a8a', '#8a1c1c', '#1e1e20'] }),
  C('minibus', 'van', 1.6, { L: 5.3, W: 1.92, H: 1.97, wb: 3.4, windows: 1 }, vanSpec, { colors: ['#eceae6', '#b0b4b8', '#1e1e20', '#3a4a5a'] }),
  C('vanlarge', 'van', 2.2, { L: 5.95, W: 2.05, H: 2.52, wb: 3.6, bon: 0.5, hc: 1.3, hn: 0.95, belt: 1.25, r: 0.36 }, vanSpec, { colors: ['#eceae6', '#eceae6', '#e8c81a', '#b0b4b8'] }),
  C('ambulance', 'van', 1.6, { L: 5.6, W: 2.05, H: 2.5, wb: 3.5, bon: 0.5, hc: 1.3, hn: 0.95, belt: 1.25, r: 0.36, x: { bar: 1, barZ: 2.0, stripe: 16, sgRight: [0, 9] } }, vanSpec, { colors: ['#f2d21a'], noPark: 1 }),
  C('truckbox', 'truck', 1.6, { L: 7.6, wb: 4.3, body: 'box' }, truckSpec, { colors: ['#e8e8e6', '#2a5a9a', '#b8302a', '#e0a020', '#2a6a3a'], noPark: 1 }),
  C('tipper', 'truck', 0.9, { L: 7.0, wb: 3.9, body: 'tipper' }, truckSpec, { colors: ['#e07a1a', '#d8d8d4', '#2a5a9a'], noPark: 1 }),
  // an articulated lorry: this is its tractor; the semi-trailer (trailerGeo) is drawn behind it, and on the road the pair counts
  // as 17 m long (simLen). Weight 0: the simulation keeps a couple of them for the main roads.
  C('semi', 'truck', 0, { L: 5.9, wb: 3.6, body: 'tractor' }, truckSpec, { colors: ['#e8e8e6', '#b8302a', '#2a5a9a', '#1f2a3a', '#e0a020', '#2f7a4a'], noPark: 1, simLen: 17, trailer: 1 }),
  C('lorry', 'truck', 0.8, { L: 9.6, wb: 4.6, body: 'flat', axles: 3 }, truckSpec, { colors: ['#e8e8e6', '#b8302a', '#2a5a9a'], noPark: 1 }),
  C('firetruck', 'truck', 1.6, { L: 7.8, wb: 4.2, body: 'fire' }, truckSpec, { colors: ['#c2201a'], noPark: 1 }),
  C('garbage', 'truck', 1.0, { L: 7.9, wb: 4.0, body: 'garbage' }, truckSpec, { colors: ['#e2701a', '#2f7a46', '#e9e9e4'], noPark: 1 }),
  // buses of ČSAD Karviná: a white body with the operator's band low along the sides (livery: the instance colour is the
  // band): green, the usual one, the black of the town buses bought since 2023, now and then the older blue
  C('bus', 'bus', 1.6, 12.0, busSpec, { colors: ['#3aaa35', '#3aaa35', '#35a03a', '#3aaa35', '#1b1c1f', '#1b1c1f', '#1b1c1f', '#1d4f9e'], noPark: 1, livery: 1 }),
  C('midibus', 'bus', 0.7, 9.4, busSpec, { colors: ['#3aaa35', '#3aaa35', '#1b1c1f', '#1d4f9e'], noPark: 1, livery: 1 }),
];
export const PAINT = [['#e9e9e6', 15], ['#f4f4f2', 6], ['#b9bcc0', 13], ['#8c9096', 11], ['#5a5d62', 9], ['#1b1b1d', 14], ['#2a3e66', 6], ['#1e5a8a', 4], ['#7a1c1c', 5], ['#b3261e', 3], ['#2f4a3a', 2], ['#5a4634', 2], ['#cdbf9f', 2], ['#3a6a8a', 2], ['#cfa23a', 0.8], ['#e0621a', 0.7], ['#0f3d3e', 1.5], ['#5b0f1a', 2], ['#d8d2c4', 2], ['#6f7f8f', 3], ['#394b2f', 1], ['#f2c21a', 0.6], ['#0d5c2f', 1], ['#7a4a8a', 0.4], ['#a35a2a', 0.8], ['#c9ced6', 3], ['#11253f', 3], ['#9a1f2b', 2], ['#7a2a6a', 0.3], ['#9ab0a8', 1.2]];
const MOTO_PAINT = ['#b3261e', '#1b1b1d', '#1e5a8a', '#e9e9e6', '#e0621a', '#2f6a3a'];
export function pickPaint(r) { let t = 0; for (const p of PAINT) t += p[1]; let x = r * t; for (const p of PAINT) { x -= p[1]; if (x <= 0) return p[0]; } return PAINT[0][0]; }

// The semi-trailer of an articulated lorry: a 13.6 m box body on three axles. Its origin lies half-way between the king pin
// (z = +3.85) and the middle axle (z = -3.85); the body takes the instance colour.
let _trailer = null;
export function trailerGeo() {
  if (_trailer) return _trailer;
  const out = { pos: [], nor: [], part: [], idx: [] }, m = new MB(), P0 = [0, 0, 0], zF = 5.2, zR = -8.4, L = zF - zR, zm = (zF + zR) / 2;
  m.box([0, 2.62, zm], [2.55, 2.75, L], 0, P0);                                                          // the body
  m.box([0, 1.14, zm], [2.5, 0.2, L], 9, P0); m.box([0, 0.92, zm - 1.2], [1.0, 0.26, L - 3.2], 9, P0);   // floor and frame
  m.box([0, 2.62, zR - 0.015], [2.4, 2.6, 0.03], 14, P0); m.box([0, 2.62, zR - 0.035], [0.05, 2.6, 0.03], 9, P0);   // rear doors
  m.box([0, 0.62, zR + 0.12], [2.4, 0.12, 0.1], 9, P0); m.box([0, 0.86, zR - 0.02], [0.52, 0.11, 0.012], 6, P0);     // under-run bar, plate
  for (const sd of [1, -1]) {
    m.box([sd * 0.55, 0.52, 2.2], [0.1, 0.9, 0.1], 9, P0);                                               // landing legs
    m.box([sd * 1.0, 0.78, -1.4], [0.5, 0.42, 1.5], 14, P0);                                             // pallet boxes
    m.box([sd * 1.14, 1.12, -3.85], [0.3, 0.05, 4.4], 9, P0);                                            // mudguards
    m.box([sd * 1.05, 0.95, zR + 0.03], [0.34, 0.14, 0.04], 4, P0);                                      // tail lights
    for (const za of [-2.54, -3.85, -5.16]) wheel(m, sd * 1.05, 0.5, za, 0.38, sd, 0, 9);
  }
  return (_trailer = finish(out, m, 0));
}

// A small high-wing four-seater (the 'Letadlo' view): 8 m long, 11 m across the wings, on a nose wheel. Origin on the ground
// under the wing; the nose points along +z. The propeller is a piece of its own, turned about its axis by the renderer.
let _plane = null, _prop = null;
export function planeGeo() {
  if (_plane) return _plane;
  const out = { pos: [], nor: [], part: [], idx: [] }, m = new MB(), P0 = [0, 0, 0], ring = (z, rx, ry, y) => ({ c: [0, y, z], u: [rx, 0, 0], v: [0, ry, 0] });
  m.tube([ring(3.32, 0.3, 0.3, 1.22), ring(3.2, 0.44, 0.42, 1.22), ring(2.55, 0.57, 0.55, 1.25)], 16, P0, { seg: 12 });                       // the cowling, red
  m.tube([ring(2.55, 0.57, 0.55, 1.25), ring(1.6, 0.62, 0.62, 1.3), ring(0.2, 0.62, 0.66, 1.34), ring(-1.0, 0.55, 0.56, 1.32), ring(-2.6, 0.32, 0.36, 1.37), ring(-4.35, 0.09, 0.17, 1.46)], 0, P0, { seg: 12 });
  m.box([0, 1.78, 0.62], [1.1, 0.46, 1.75], 1, P0);                                           // the cabin glass under the wing
  m.box([0, 2.08, 0.5], [10.9, 0.15, 1.5], 0, P0); for (const sd of [1, -1]) m.box([sd * 5.3, 2.085, 0.5], [0.34, 0.16, 1.5], 16, P0);          // the wing, red tips
  m.box([0, 1.5, -3.95], [3.5, 0.07, 0.95], 0, P0); m.box([0, 2.08, -3.95], [0.08, 1.25, 0.95], 16, P0); m.box([0, 1.62, -3.3], [0.07, 0.34, 0.9], 16, P0);   // tailplane and fin
  for (const sd of [1, -1]) { m.cyl([sd * 0.56, 1.0, 0.75], [sd * 2.5, 2.02, 0.55], 0.04, 0.04, 5, P0, 6); m.cyl([sd * 0.45, 0.85, 0.3], [sd * 1.15, 0.26, 0.3], 0.045, 0.04, 5, P0, 6); wheel(m, sd * 1.15, 0.22, 0.3, 0.14, sd, 1); }
  m.cyl([0, 0.85, 2.3], [0, 0.22, 2.3], 0.04, 0.035, 5, P0, 6); wheel(m, 0, 0.2, 2.3, 0.12, 1, 1);
  return (_plane = finish(out, m, 0));
}
export function propGeo() {
  if (_prop) return _prop;
  const out = { pos: [], nor: [], part: [], idx: [] }, m = new MB(), P0 = [0, 0, 0];
  m.cyl([0, 0, -0.06], [0, 0, 0.34], 0.21, 0.04, 14, P0, 10); m.box([0, 0, 0.1], [0.15, 1.9, 0.035], 9, P0);
  return (_prop = finish(out, m, 0));
}

let _cat = null;
export function vehicleCatalogue() {
  if (_cat) return _cat;
  _cat = DEFS.map(d => { const S = d.spec; return { id: d.id, cls: d.cls, w: d.w, len: d.simLen || S.L, glen: S.L, trailer: d.trailer, wid: S.W, wb: S.axles ? S.axles[0] - S.axles[S.axles.length - 1] : S.wb, colors: d.colors, noPark: d.noPark, livery: d.livery, spec: S, _g: [null, null], geo(lod) { if (!this._g[lod]) { const g = this._g[lod] = buildCar(S, lod); if (d.livery) { const a = g.attributes.aPart; for (let i = 0; i < a.count; i++) if (a.getX(i) < 0.5) a.setX(i, 18); a.needsUpdate = true; } } return this._g[lod]; } }; });
  for (const k of ['moto', 'scooter']) _cat.push({ id: k, cls: 'moto', w: k === 'moto' ? 1.1 : 0.6, len: 2.1, wid: 0.8, wb: k === 'moto' ? 1.42 : 1.3, colors: MOTO_PAINT, noPark: 1, _g: [null, null], geo(lod) { return this._g[lod] || (this._g[lod] = motorcycle(k, lod)); } });
  return _cat;
}

// ---------------------------------------------------------------- material
export const VEHICLE_MATS = [];
export function vehicleMaterial(U, name = 'vehicle') {
  const m = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.3, metalness: 0.45, clearcoat: 1, clearcoatRoughness: 0.07 });
  m.name = name;
  patch(m, { uNight: U.uNight, uLampOn: U.uLampOn, uSnow: U.uSnow, uWet: U.uWet, uTime: U.uTime }, {
    vertHead: 'attribute float aPart; attribute vec3 aWheel; attribute vec2 iV; varying float vPart; varying vec3 vN0; varying vec3 vObj; varying float vBrake;',
    beginVertex: /* glsl */`vPart = aPart; vN0 = normal; vObj = position; vBrake = iV.y;
      if (aWheel.x > 0.) { float a = iV.x / aWheel.x; float c = cos(a), s = sin(a); float dy = transformed.y - aWheel.y, dz = transformed.z - aWheel.z; transformed.y = aWheel.y + dy * c - dz * s; transformed.z = aWheel.z + dy * s + dz * c; }`,
    fragHead: 'varying float vPart; varying vec3 vN0; varying vec3 vObj; varying float vBrake; float gR = 0.3; float gM = 0.45; float gCC = 0.; float gLens = 0.;',
    color: /* glsl */`
      float pt = vPart; vec3 c = diffuseColor.rgb;
      if (pt < 0.5) {
        // lacquered paint: a little metallic flake, road film low on the sills and behind the wheels
        float fl = hash12(floor(vObj.xy * 900.) + floor(vObj.z * 900.)); c *= 0.94 + 0.12 * fl;
        float film = smoothstep(0.62, 0.2, vObj.y) * (0.35 + 0.65 * vnoise(vObj.zy * 7.));
        c = mix(c, vec3(0.2, 0.185, 0.16), film * 0.3); gR = 0.26 + 0.4 * film; gM = 0.3 * (1. - film); gCC = 1. - 0.6 * film; }
      else if (pt < 1.5) { c = mix(vec3(0.045, 0.06, 0.066), vec3(0.016, 0.02, 0.024), smoothstep(0.95, 1.45, vObj.y)); gR = 0.04; gM = 0.62; gCC = 1.; }
      else if (pt < 2.5) { c = vec3(0.028); gR = 0.92; gM = 0.; }
      else if (pt < 3.5) {
        // lamp unit: a chromed bowl with projector lenses and a dark surround behind clear glass
        vec2 lq = vec2(fract(abs(vObj.x) * 6.2) - 0.5, fract(vObj.y * 6.2 + 0.15) - 0.5); float ld = length(lq);
        gLens = smoothstep(0.34, 0.2, ld); float ring = smoothstep(0.46, 0.4, ld) * smoothstep(0.3, 0.36, ld);
        c = mix(vec3(0.2, 0.21, 0.23), vec3(0.88, 0.9, 0.93), gLens); c = mix(c, vec3(0.04), ring * 0.8); gR = 0.07; gM = 0.85; gCC = 1.; }
      else if (pt < 4.5) {
        float st = smoothstep(0.3, 0.45, abs(fract(vObj.y * 18.) - 0.5)); c = mix(vec3(0.5, 0.03, 0.025), vec3(0.2, 0.006, 0.006), st);
        float inner = step(abs(vObj.x), 0.52) * step(0.5, fract(vObj.y * 4.6)); c = mix(c, vec3(0.62, 0.6, 0.58), inner * 0.55); gR = 0.12; gM = 0.3; gCC = 1.; }
      else if (pt < 5.5) { c = vec3(0.2); gR = 0.7; gM = 0.1; }
      else if (pt < 6.5) { c = vec3(0.86, 0.86, 0.84); gR = 0.5; gM = 0.05; gCC = 0.8;
        if (abs(vN0.z) > 0.8 && abs(vObj.x) < 0.27) { float pu = vObj.x * sign(vN0.z); if (pu < -0.205) c = vec3(0.05, 0.16, 0.5); else { vec2 gp = vec2(pu * 15., vObj.y * 46.); float glyph = step(0.42, hash12(floor(gp * vec2(3., 1.)))) * step(0.12, fract(gp.x)) * step(fract(gp.x), 0.8) * step(abs(fract(vObj.y * 9.1 + 0.2) - 0.5), 0.3); c = mix(c, vec3(0.06), glyph * 0.85); } } }
      else if (pt < 7.5) { c = vec3(0.06, 0.24, 0.6); gR = 0.4; gM = 0.2; gCC = 0.8; }
      else if (pt < 8.5) { c = vec3(0.7, 0.72, 0.74); gR = 0.3; gM = 0.9; }
      else if (pt < 9.5) { c = vec3(0.022); gR = 0.55; gM = 0.1;
        if (vN0.z > 0.8) { float sl = smoothstep(0.26, 0.4, abs(fract(vObj.y * 22.) - 0.5)); c = mix(vec3(0.01), vec3(0.2, 0.21, 0.22), sl * 0.8); gM = 0.7 * sl; gR = 0.3; } }
      else if (pt < 10.5) { c = vec3(0.9, 0.45, 0.05); gR = 0.4; gM = 0.1; }
      else if (pt < 11.5) { c = vec3(0.78, 0.58, 0.47); gR = 0.8; gM = 0.; }
      else if (pt < 12.5) { c = vec3(0.09, 0.12, 0.22); gR = 0.9; gM = 0.; }
      else if (pt < 14.5) { c = vec3(0.85); gR = 0.14; gM = 1.; }
      else if (pt < 15.5) { c = vec3(0.92, 0.74, 0.08); gR = 0.45; gM = 0.1; gCC = 0.8; }
      else if (pt < 16.5) { c = vec3(0.7, 0.05, 0.05); gR = 0.4; gM = 0.2; gCC = 0.8; }
      else if (pt > 17.5) {
        // a bus in its operator's colours: white, the band of colour low along the sides and a thin line of it under the windows
        float band = 1. - smoothstep(0.86, 0.9, vObj.y), line = smoothstep(1.2, 1.215, vObj.y) * (1. - smoothstep(1.275, 1.29, vObj.y)) * step(0.6, abs(vN0.x));
        c = mix(vec3(0.9, 0.91, 0.9), diffuseColor.rgb, max(band, line));
        float film = smoothstep(0.62, 0.2, vObj.y) * (0.35 + 0.65 * vnoise(vObj.zy * 7.)); c = mix(c, vec3(0.2, 0.185, 0.16), film * 0.3); gR = 0.28 + 0.4 * film; gM = 0.2 * (1. - film); gCC = 1. - 0.6 * film; }
      else { c = diffuseColor.rgb * 0.45; gR = 0.5; gM = 0.3; gCC = 0.6; }
      if ((pt < 1.5 || (pt > 5.5 && pt < 6.5) || pt > 16.5) && vN0.y > 0.7) { c = mix(c, vec3(0.92), uSnow * 0.85); gR = mix(gR, 0.9, uSnow); gM *= 1. - uSnow; gCC *= 1. - uSnow; }
      diffuseColor.rgb = c;`,
    rough: 'roughnessFactor = gR;',
    normal: 'metalnessFactor = gM;',
    emissive: /* glsl */`
      // iV.y: -1 parked, 0..1 braking, +2 when the beacons are on
      float em = step(1.5, vBrake), brk = vBrake - 2. * em, fl = step(0.5, fract(uTime * 2.3));
      float run = step(-0.5, brk), on = clamp(uLampOn * 1.5, 0., 1.) * run;
      if (vPart > 2.5 && vPart < 3.5) totalEmissiveRadiance += vec3(1.0, 0.96, 0.86) * (0.1 * run + 0.9 * run * gLens + 2.4 * on);
      if (vPart > 3.5 && vPart < 4.5) totalEmissiveRadiance += vec3(1.0, 0.04, 0.02) * (0.25 * run + 1.6 * on + 3.2 * max(brk, 0.));
      if (vPart > 6.5 && vPart < 7.5) totalEmissiveRadiance += vec3(0.06, 0.22, 1.0) * (0.15 + em * 5. * (vObj.x > 0. ? fl : 1. - fl));
      if (vPart > 9.5 && vPart < 10.5 && vObj.y > 2.6) totalEmissiveRadiance += vec3(1.0, 0.42, 0.02) * (0.2 + em * 4. * fl);`,
  });
  // lacquer only on painted panels
  const base = m.onBeforeCompile;
  m.onBeforeCompile = (sh, r) => { base(sh, r); sh.fragmentShader = sh.fragmentShader.replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\nmaterial.clearcoat *= gCC;'); };
  VEHICLE_MATS.push(m);
  return m;
}
