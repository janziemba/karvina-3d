// Street furniture and parked cars: zebra crossings, bus shelters, benches, traffic lights, parking lots.
import * as THREE from 'three';
import { patch, ORDER } from './city.js';

function coloredMerge(parts) {
  const pos = [], nor = [], col = [], ap = [];
  const c = new THREE.Color();
  for (const { g, color, part = 0 } of parts) {
    const ng = g.index ? g.toNonIndexed() : g; ng.computeVertexNormals();
    c.set(color);
    const P = ng.attributes.position.array, N = ng.attributes.normal.array;
    for (let i = 0; i < P.length; i++) { pos.push(P[i]); nor.push(N[i]); }
    for (let i = 0; i < P.length / 3; i++) { col.push(c.r, c.g, c.b); ap.push(part); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('aPart', new THREE.Float32BufferAttribute(ap, 1));
  return g;
}
const B = (w, h, d, x, y, z) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);

function instanced(geo, mat, list, stride, toMatrix) {
  const n = list.length / stride; if (!n) return null;
  const mesh = new THREE.InstancedMesh(geo, mat, n);
  const m4 = new THREE.Matrix4();
  for (let i = 0; i < n; i++) { toMatrix(list, i * stride, m4); mesh.setMatrixAt(i, m4); }
  mesh.castShadow = true; mesh.receiveShadow = true; mesh.renderOrder = ORDER.world;
  mesh.computeBoundingSphere();
  return mesh;
}
const q = new THREE.Quaternion(), p = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1), Y = new THREE.Vector3(0, 1, 0);
const placeYaw = (L, o, m4) => { q.setFromAxisAngle(Y, L[o + 2] / 1000); p.set(L[o] / 10, 0, L[o + 1] / 10); m4.compose(p, q, one); };

const m4k = new THREE.Matrix4(), qa = new THREE.Quaternion(), qb = new THREE.Quaternion(), X = new THREE.Vector3(1, 0, 0);
export function buildFurniture(F, U, plan, places, inside, graph, axes, Bd = null) {
  const group = new THREE.Group(); group.name = 'furniture';
  // What the car the viewer drives can knock over (sim.js Props): every instance of a sign, a traffic light or a bin, with
  // what happens to it. Poles and small bins fall flat the way they were pushed; the big containers are shoved along.
  const knock = []; group.userData.knock = knock;
  const reg = (mesh, list, r, m, kind, lay = 0.08) => { if (!mesh) return; for (let i = 0; i < list.length / 3; i++) knock.push({ x: list[3 * i] / 10, z: list[3 * i + 1] / 10, yaw: list[3 * i + 2] / 1000, r, m, kind, mesh, i, down: false, tilt: 0, dir: 0,
    place() {      // where it is now: upright, or tipped over towards dir (tilt 0 … 1)
      if (this.tilt > 0) qa.setFromAxisAngle(Y, this.dir).multiply(qb.setFromAxisAngle(X, this.tilt * Math.PI / 2 * 0.985)).multiply(qb.setFromAxisAngle(Y, this.yaw - this.dir)); else qa.setFromAxisAngle(Y, this.yaw);
      p.set(this.x, lay * this.tilt, this.z); m4k.compose(p, qa, one); this.mesh.setMatrixAt(this.i, m4k); this.mesh.instanceMatrix.needsUpdate = true;
    } }); };
  const distEdge = (q, x, z) => { const pt = q.pts; let best = 1e9, bi = 2, bt = 0; for (let i = 2; i < pt.length; i += 2) { const ax = pt[i - 2], az = pt[i - 1], bx = pt[i] - ax, bz = pt[i + 1] - az, t = Math.max(0, Math.min(1, ((x - ax) * bx + (z - az) * bz) / (bx * bx + bz * bz || 1))), d = Math.hypot(ax + bx * t - x, az + bz * t - z); if (d < best) { best = d; bi = i; bt = t; } } distEdge.i = bi; distEdge.t = bt; return best; };
  const onRoad = (x, z, m = 0.5) => { if (!graph) return false; for (const q of graph.edgesNear(x, z, 16)) if (distEdge(q, x, z) < (q.w || 6) / 2 + m) return true; return false; };
  // --- zebra crossings (painted over the asphalt, hidden under snow)
  if (F.crossings.length) {
    const pos = [], uv = [], nor = [], idx = [];
    for (let o = 0; o < F.crossings.length; o += 4) {
      const x = F.crossings[o] / 10, z = F.crossings[o + 1] / 10, a = F.crossings[o + 2] / 1000, w = Math.max(4, F.crossings[o + 3] / 10);
      const fx = Math.sin(a), fz = Math.cos(a), rx = fz, rz = -fx; const hw = w / 2 - 0.3, hl = 1.6;
      // the crossing follows the footpath: where that meets the road askew, the zebra is sheared (stripes stay along the road)
      const k = o / 2, jx = axes ? axes[k] : rx, jz = axes ? axes[k + 1] : rz, sk = hw / Math.max(0.7, jx * rx + jz * rz);
      const v0 = pos.length / 3;
      for (const [s, t] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        pos.push(x + jx * s * sk + fx * t * hl, 0.03, z + jz * s * sk + fz * t * hl); uv.push(s * hw, t * hl); nor.push(0, 1, 0);
      }
      idx.push(v0, v0 + 2, v0 + 1, v0, v0 + 3, v0 + 2);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setIndex(idx);
    const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6, transparent: true, depthWrite: false }); m.defines = Object.assign(m.defines || {}, { GROUND_LAYER: 1 });
    m.name = 'zebra';
    patch(m, { uSnow: U.uSnow, uWet: U.uWet }, {
      vertHead: 'varying vec2 vZ;', beginVertex: 'vZ = uv;', fragHead: 'varying vec2 vZ;',
      color: 'float f = fract(vZ.x / 1.0 + 0.25); float fw = fwidth(vZ.x) + 1e-4; float st = smoothstep(0.5 - fw, 0.5 + fw, f) ; diffuseColor = vec4(vec3(0.86), (1. - st) * (1. - smoothstep(0.1, 0.4, uSnow)) * (1. - smoothstep(0.3, 1.2, fw * 6.)));',
    });
    const mesh = new THREE.Mesh(g, m); mesh.renderOrder = ORDER.roads + 1; mesh.receiveShadow = true;
    group.add(mesh);
  }
  // --- bus stop shelters and signs (local +z faces the road)
  const shelterGeo = coloredMerge([
    { g: B(3.4, 0.1, 1.7, 0, 2.45, 0), color: '#3b4248' },
    { g: B(3.2, 2.0, 0.04, 0, 1.3, -0.75), color: '#9fb3c0', part: 1 },
    { g: B(0.04, 2.0, 1.4, -1.6, 1.3, -0.05), color: '#9fb3c0', part: 1 },
    { g: B(0.08, 2.4, 0.08, -1.62, 1.2, 0.75), color: '#3b4248' }, { g: B(0.08, 2.4, 0.08, 1.62, 1.2, 0.75), color: '#3b4248' },
    { g: B(0.08, 2.4, 0.08, -1.62, 1.2, -0.76), color: '#3b4248' }, { g: B(0.08, 2.4, 0.08, 1.62, 1.2, -0.76), color: '#3b4248' },
    { g: B(2.2, 0.06, 0.4, 0, 0.48, -0.5), color: '#6b4a32' }, { g: B(2.2, 0.45, 0.05, 0, 0.25, -0.45), color: '#3b4248' },
    { g: B(0.08, 2.9, 0.08, 2.3, 1.45, 0.5), color: '#5b6066' }, { g: B(0.55, 0.42, 0.06, 2.3, 2.75, 0.5), color: '#f2c40c' },
    { g: B(0.5, 0.18, 0.07, 2.3, 2.6, 0.5), color: '#1f5fae' },
  ]);
  const signGeo = coloredMerge([{ g: B(0.08, 2.9, 0.08, 0, 1.45, 0), color: '#5b6066' }, { g: B(0.55, 0.42, 0.06, 0, 2.75, 0), color: '#f2c40c' }, { g: B(0.5, 0.18, 0.07, 0, 2.6, 0), color: '#1f5fae' }]);
  const furnMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.2 }); furnMat.name = 'furniture';
  patch(furnMat, { uSnow: U.uSnow }, {
    vertHead: 'attribute float aPart; varying float vPart; varying vec3 vN0;', beginVertex: 'vPart = aPart; vN0 = normal;', fragHead: 'varying float vPart; varying vec3 vN0;',
    color: 'if (vN0.y > 0.8) diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.92), uSnow);',
    rough: 'if (vPart > 0.5) roughnessFactor = 0.05;',
  });
  const withShelter = [], noShelter = [];
  for (let o = 0; o < F.stops.length; o += 4) (F.stops[o + 3] ? withShelter : noShelter).push(F.stops[o], F.stops[o + 1], F.stops[o + 2]);
  const sh = instanced(shelterGeo, furnMat, withShelter, 3, placeYaw); if (sh) group.add(sh);
  const sg = instanced(signGeo, furnMat, noShelter, 3, placeYaw); if (sg) group.add(sg);
  // --- benches
  const benchGeo = coloredMerge([
    { g: B(1.8, 0.05, 0.12, 0, 0.45, -0.12), color: '#7a5434' }, { g: B(1.8, 0.05, 0.12, 0, 0.45, 0.02), color: '#7a5434' }, { g: B(1.8, 0.05, 0.12, 0, 0.45, 0.16), color: '#7a5434' },
    { g: B(1.8, 0.12, 0.04, 0, 0.72, -0.22), color: '#7a5434' }, { g: B(1.8, 0.12, 0.04, 0, 0.88, -0.24), color: '#7a5434' },
    { g: B(0.06, 0.45, 0.5, -0.8, 0.22, 0), color: '#2e3134' }, { g: B(0.06, 0.45, 0.5, 0.8, 0.22, 0), color: '#2e3134' },
    { g: B(0.06, 0.5, 0.05, -0.8, 0.7, -0.24), color: '#2e3134' }, { g: B(0.06, 0.5, 0.05, 0.8, 0.7, -0.24), color: '#2e3134' },
  ]);
  const bn = instanced(benchGeo, furnMat, F.benches, 3, placeYaw); if (bn) group.add(bn);
  // --- traffic lights cycling red / amber / green
  const sigGeo = coloredMerge([
    { g: B(0.12, 3.4, 0.12, 0, 1.7, 0), color: '#4a4f55' }, { g: B(0.32, 0.95, 0.24, 0, 3.0, 0.1), color: '#1d2023' },
    { g: new THREE.SphereGeometry(0.09, 8, 6).translate(0, 3.3, 0.23), color: '#3a0c0a', part: 2 },
    { g: new THREE.SphereGeometry(0.09, 8, 6).translate(0, 3.0, 0.23), color: '#3a2a06', part: 3 },
    { g: new THREE.SphereGeometry(0.09, 8, 6).translate(0, 2.7, 0.23), color: '#06301a', part: 4 },
  ]);
  const sigMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5 }); sigMat.name = 'signal';
  patch(sigMat, { uTime: U.uTime }, {
    vertHead: 'attribute float aPart; attribute vec4 aSig; varying float vPart; varying vec4 vSig;', beginVertex: 'vPart = aPart; vSig = aSig;',
    fragHead: 'varying float vPart; varying vec4 vSig;',
    // the same plan the cars obey (sim.js signalState): green from vSig.z to vSig.w of a cycle vSig.y long, then 3 s amber; red + amber 2 s before green
    emissive: `float tc = mod(uTime + vSig.x, vSig.y); float green = step(vSig.z, tc) * step(tc, vSig.w - 0.001), amb = step(vSig.w, tc) * step(tc, vSig.w + 3.);
      float un = mod(vSig.z - tc + vSig.y, vSig.y), ra = step(0.001, un) * step(un, 2.); float red = (1. - green) * (1. - amb), amber = max(amb, ra);
      if (vPart > 1.5 && vPart < 2.5) totalEmissiveRadiance += vec3(1., 0.08, 0.04) * 6. * red;
      if (vPart > 2.5 && vPart < 3.5) totalEmissiveRadiance += vec3(1., 0.6, 0.05) * 6. * amber;
      if (vPart > 3.5) totalEmissiveRadiance += vec3(0.1, 1., 0.4) * 6. * green;`,
  });
  const sigList = plan && plan.heads ? plan.heads : F.signals;          // one head at every stop line (sim.js signalPlan)
  const tl = instanced(sigGeo, sigMat, sigList, 3, placeYaw); reg(tl, sigList, 0.16, 45, 'pole'); if (tl) { const n = sigList.length / 3, a = plan && plan.head && plan.head.length === n * 4 ? plan.head : Float32Array.from({ length: n * 4 }, (_, i) => [0, 60, 0, 42][i % 4]); tl.geometry.setAttribute('aSig', new THREE.InstancedBufferAttribute(a, 4)); group.add(tl); }
  // playgrounds: a swing, a slide, a sandpit and a climbing frame on each, as far as they fit
  const zones = ((places && places.zones) || []).filter((z) => z.k === 0);
  if (zones.length) {
    const RB = (w, h, d, rx, rz, x, y, z) => new THREE.BoxGeometry(w, h, d).rotateX(rx).rotateZ(rz).translate(x, y, z), steel = '#5d646b', C = ['#c8372d', '#e0a61e', '#2f7fbf', '#3f9a4a'];
    const kit = [
      coloredMerge([RB(0.07, 2.4, 0.07, 0.24, 0, -1.5, 1.15, -0.28), RB(0.07, 2.4, 0.07, -0.24, 0, -1.5, 1.15, 0.28), RB(0.07, 2.4, 0.07, 0.24, 0, 1.5, 1.15, -0.28), RB(0.07, 2.4, 0.07, -0.24, 0, 1.5, 1.15, 0.28)].map((g) => ({ g, color: C[2] }))
        .concat([{ g: B(3.1, 0.08, 0.08, 0, 2.3, 0), color: C[2] }], [-0.7, 0.7].flatMap((x) => [{ g: B(0.02, 1.75, 0.02, x - 0.2, 1.42, 0), color: steel }, { g: B(0.02, 1.75, 0.02, x + 0.2, 1.42, 0), color: steel }, { g: B(0.46, 0.04, 0.18, x, 0.54, 0), color: '#2a2c2f' }]))),
      coloredMerge([{ g: B(1.1, 0.08, 1.1, 0, 1.5, 0), color: '#b98a4e' }].concat([[-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5], [0.5, 0.5]].map(([x, z]) => ({ g: B(0.09, 2.3, 0.09, x, 1.15, z), color: C[3] })),
        [{ g: RB(0.6, 0.05, 3.1, 0.52, 0, 0, 0.78, 1.85), color: C[0] }, { g: RB(0.05, 0.22, 3.1, 0.52, 0, -0.31, 0.86, 1.85), color: C[1] }, { g: RB(0.05, 0.22, 3.1, 0.52, 0, 0.31, 0.86, 1.85), color: C[1] }, { g: RB(0.5, 0.05, 1.7, -1.05, 0, 0, 0.75, -0.95), color: steel }, { g: B(1.1, 0.05, 0.05, 0, 2.25, -0.5), color: C[3] }, { g: B(1.1, 0.05, 0.05, 0, 2.25, 0.5), color: C[3] }])),
      coloredMerge([{ g: B(3.2, 0.06, 3.2, 0, 0.1, 0), color: '#d9c48f' }, { g: B(3.4, 0.28, 0.14, 0, 0.14, -1.63), color: '#9b7446' }, { g: B(3.4, 0.28, 0.14, 0, 0.14, 1.63), color: '#9b7446' }, { g: B(0.14, 0.28, 3.4, -1.63, 0.14, 0), color: '#9b7446' }, { g: B(0.14, 0.28, 3.4, 1.63, 0.14, 0), color: '#9b7446' }]),
      coloredMerge([[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([x, z], k) => ({ g: B(0.07, 2.1, 0.07, x, 1.05, z), color: C[k] }))
        .concat([0.7, 1.4, 2.08].flatMap((y, k) => [{ g: B(2.07, 0.06, 0.06, 0, y, -1), color: C[k] }, { g: B(2.07, 0.06, 0.06, 0, y, 1), color: C[(k + 1) % 4] }, { g: B(0.06, 0.06, 2.07, -1, y, 0), color: C[(k + 2) % 4] }, { g: B(0.06, 0.06, 2.07, 1, y, 0), color: C[(k + 3) % 4] }]), [{ g: B(0.06, 0.06, 2.07, 0, 2.08, 0), color: C[0] }, { g: B(2.07, 0.06, 0.06, 0, 2.08, 0), color: C[1] }])),
    ];
    const lists = kit.map(() => []), pin = (p, x, z) => { let c = false; for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) if ((p[i + 1] > z * 10) !== (p[j + 1] > z * 10) && x * 10 < (p[j] - p[i]) * (z * 10 - p[i + 1]) / (p[j + 1] - p[i + 1]) + p[i]) c = !c; return c; };
    for (const z of zones) {
      const a0 = (Math.abs(z.x * 7.3 + z.z * 3.1) % 6.283), spread = Math.min(4.2, 1.6 + Math.sqrt(z.a) * 0.16), order = [0, 1, 2, 3].map((k) => (k + Math.floor(Math.abs(z.x)) % 4) % 4); let put = 0;
      for (let k = 0; k < 4 && put < (z.a < 90 ? 2 : 4); k++) {
        const a = a0 + k * 1.571, x = z.x + Math.cos(a) * spread, zz = z.z + Math.sin(a) * spread;
        if (!pin(z.p, x, zz) || (inside && inside(x, zz))) continue;
        lists[order[k]].push(Math.round(x * 10), Math.round(zz * 10), Math.round((a0 + k * 0.9) * 1000)); put++;
      }
    }
    const pm = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.1 }); pm.name = 'playground';
    kit.forEach((g, k) => { const m = instanced(g, pm, lists[k], 3, placeYaw); if (m) group.add(m); });
  }
  // --- litter bins by every other bench
  const binGeo = coloredMerge([{ g: B(0.36, 0.62, 0.36, 0, 0.55, 0), color: '#3d4a3f' }, { g: B(0.42, 0.05, 0.42, 0, 0.88, 0), color: '#2a2d2e' }, { g: B(0.07, 0.3, 0.07, 0, 0.15, 0), color: '#2a2d2e' }]);
  const bins = []; for (let o = 0; o < F.benches.length; o += 6) { const a = F.benches[o + 2] / 1000; bins.push(F.benches[o] + Math.cos(a) * 14, F.benches[o + 1] - Math.sin(a) * 14, F.benches[o + 2]); }
  // ... and on the pavement by every other zebra crossing
  for (let o = 0, k = 0; o < F.crossings.length; o += 4, k++) { if (k % 2) continue; const x = F.crossings[o] / 10, z = F.crossings[o + 1] / 10, a = F.crossings[o + 2] / 1000, w = Math.max(4, F.crossings[o + 3] / 10), fx = Math.sin(a), fz = Math.cos(a), sd = k % 4 ? 1 : -1;
    const bx = x + fz * sd * (w / 2 + 1.5) + fx * 2.6, bz = z - fx * sd * (w / 2 + 1.5) + fz * 2.6; if ((inside && inside(bx, bz)) || onRoad(bx, bz, 0.3)) continue; bins.push(Math.round(bx * 10), Math.round(bz * 10), Math.round(a * 1000)); }
  const bm = instanced(binGeo, furnMat, bins, 3, placeYaw); if (bm) group.add(bm); reg(bm, bins, 0.3, 14, 'small', 0.24);
  // --- household bins in front of some family houses, and the big containers for sorted waste by the blocks of flats
  if (Bd && graph) {
    const hsh = (i, k) => { const v = Math.sin(i * 127.1 + k * 311.7) * 43758.5453; return v - Math.floor(v); }, col = new THREE.Color();
    const kerb = (cx, cz, R) => {            // the point at the edge of the nearest small street on the building's side, and the street's direction there
      let best = null, bd = R; for (const q of graph.edgesNear(cx, cz, R)) { if (q.type < 5) continue; const d = distEdge(q, cx, cz); if (d < bd) { bd = d; best = [q, distEdge.i, distEdge.t]; } } if (!best) return null;
      const [q, i, t] = best, pt = q.pts, ax = pt[i - 2], az = pt[i - 1], bx = pt[i] - ax, bz = pt[i + 1] - az, l = Math.hypot(bx, bz) || 1, px = ax + bx * t, pz = az + bz * t, d = Math.hypot(cx - px, cz - pz) || 1;
      return { px, pz, nx: (cx - px) / d, nz: (cz - pz) / d, tx: bx / l, tz: bz / l, hw: (q.w || 5) / 2, d };
    };
    const wheelie = coloredMerge([{ g: B(0.56, 0.86, 0.62, 0, 0.53, 0), color: '#ffffff' }, { g: B(0.6, 0.07, 0.7, 0, 0.99, 0.02), color: '#d8d8d8' }, { g: B(0.08, 0.2, 0.2, -0.24, 0.1, -0.26), color: '#111111' }, { g: B(0.08, 0.2, 0.2, 0.24, 0.1, -0.26), color: '#111111' }, { g: B(0.5, 0.05, 0.06, 0, 1.02, -0.36), color: '#bbbbbb' }]);
    const big = coloredMerge([{ g: B(1.3, 0.98, 1.02, 0, 0.72, 0), color: '#ffffff' }, { g: B(1.36, 0.1, 1.08, 0, 1.26, 0), color: '#e2e2e2' }, { g: B(1.1, 0.12, 0.9, 0, 1.36, 0), color: '#e2e2e2' }, ...[[-0.5, -0.38], [0.5, -0.38], [-0.5, 0.38], [0.5, 0.38]].map(([x, z]) => ({ g: B(0.1, 0.22, 0.14, x, 0.11, z), color: '#111111' }))]);
    const wl = [], wc = [], bl = [], bc = [], WC = ['#2a2c2e', '#2a2c2e', '#2a2c2e', '#5a4030', '#d6ae1a', '#2a5ea6'], BC = ['#dfb300', '#1f5fae', '#2f7d3a', '#3a3d40'];
    for (let i = 0; i < Bd.kind.length; i++) {
      const o = Bd.obb[i], cx = o[0] / 10, cz = o[1] / 10;
      if (Bd.kind[i] === 0 && hsh(i, 11) < 0.3) {
        const k = kerb(cx, cz, 34); if (!k || k.d < k.hw + 2.5) continue; const n = hsh(i, 12) < 0.35 ? 2 : 1, s0 = (hsh(i, 13) - 0.5) * 5;
        for (let j = 0; j < n; j++) { const x = k.px + k.nx * (k.hw + 0.75) + k.tx * (s0 + j * 0.72), z = k.pz + k.nz * (k.hw + 0.75) + k.tz * (s0 + j * 0.72); if ((inside && inside(x, z)) || onRoad(x, z, 0.25)) continue; wl.push(Math.round(x * 10), Math.round(z * 10), Math.round((Math.atan2(k.nx, k.nz) + Math.PI + (hsh(i, 14 + j) - 0.5) * 0.4) * 1000)); wc.push(WC[Math.floor(hsh(i, 16 + j) * WC.length)]); }
      } else if (Bd.kind[i] === 1 && Bd.h[i] >= 105 && hsh(i, 21) < 0.42) {
        const k = kerb(cx, cz, 48); if (!k || k.d < k.hw + 4) continue; const row = [];
        for (let j = 0; j < 4; j++) { const x = k.px + k.nx * (k.hw + 1.35) + k.tx * (j - 1.5) * 1.5, z = k.pz + k.nz * (k.hw + 1.35) + k.tz * (j - 1.5) * 1.5; if ((inside && inside(x, z)) || onRoad(x, z, 0.5)) break; row.push(x, z); }
        if (row.length < 8) continue; const yaw = Math.atan2(k.nx, k.nz) + Math.PI;
        for (let j = 0; j < 4; j++) { bl.push(Math.round(row[2 * j] * 10), Math.round(row[2 * j + 1] * 10), Math.round((yaw + (hsh(i, 23 + j) - 0.5) * 0.12) * 1000)); bc.push(BC[j]); }
      }
    }
    const binMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.05 }); binMat.name = 'bins';
    const tint = (mesh, cols) => { if (!mesh) return; cols.forEach((c, i) => mesh.setColorAt(i, col.set(c))); mesh.instanceColor.needsUpdate = true; group.add(mesh); };
    const wm = instanced(wheelie, binMat, wl, 3, placeYaw); tint(wm, wc); reg(wm, wl, 0.36, 16, 'small', 0.3);
    const cm = instanced(big, binMat, bl, 3, placeYaw); tint(cm, bc); reg(cm, bl, 0.78, 130, 'big');
    group.userData.bins = [bins.length / 3, wl.length / 3, bl.length / 3];
  }
  // --- priority signs where a smaller road meets a bigger one without lights ("give way" on the side road, "main road" on the other)
  if (graph) {
    const tri = (r, z, color) => ({ g: new THREE.CylinderGeometry(r, r, 0.02, 3).rotateX(Math.PI / 2).translate(0, 2.25, z), color });
    const pole = { g: B(0.06, 2.5, 0.06, 0, 1.25, 0), color: '#8d9296' };
    const giveGeo = coloredMerge([pole, tri(0.5, 0.045, '#c8201c'), tri(0.34, 0.06, '#f2f2ee'), { g: B(0.5, 0.5, 0.012, 0, 2.2, 0.035), color: '#9a9ea2' }]);
    const dia = (sz, z, color) => ({ g: new THREE.BoxGeometry(sz, sz, 0.02).rotateZ(Math.PI / 4).translate(0, 2.3, z), color });
    const mainGeo = coloredMerge([pole, dia(0.58, 0.03, '#9a9ea2'), dia(0.56, 0.045, '#f2f2ee'), dia(0.4, 0.06, '#f0bd1e')]);
    const inc = new Map(); for (const e of graph.edges) for (const nd of [e.a, e.b]) { let l = inc.get(nd); if (!l) inc.set(nd, l = []); l.push(e); }
    const give = [], main = [], lit = (x, z) => plan && plan.junctions && plan.junctions.some(J => Math.hypot(J.x - x, J.z - z) < J.r + 10);
    // a sign stands clear of every carriageway (a slip lane or a second road may run right beside its own), and two signs
    // never stand side by side: where a give-way sign and a main-road sign would meet, the give-way sign stays
    const cand = [];
    for (const [nd, l] of inc) {
      if (l.length < 3) continue; const x0 = graph.nx[nd], z0 = graph.nz[nd]; if (lit(x0, z0)) continue;
      let best = 99; for (const e of l) best = Math.min(best, e.type);
      const nBest = l.filter(e => e.type === best).length; if (nBest === l.length || nBest > 2) continue;      // equal roads: priority from the right, no signs
      for (const e of l) {
        const toB = e.b === nd; if (e.L < 16 || (e.oneway && !toB) || e.a === e.b) continue;
        const p = e.pts, n = p.length / 2, s = toB ? e.L - 7.5 : 7.5; let k = 1; while (k < n - 1 && e.cum[k] < s) k++;
        const t = (s - e.cum[k - 1]) / Math.max(1e-6, e.cum[k] - e.cum[k - 1]), X = p[2 * k - 2] + (p[2 * k] - p[2 * k - 2]) * t, Z = p[2 * k - 1] + (p[2 * k + 1] - p[2 * k - 1]) * t;
        let tx = p[2 * k] - p[2 * k - 2], tz = p[2 * k + 1] - p[2 * k - 1]; const tl = Math.hypot(tx, tz) || 1; tx /= tl; tz /= tl; if (!toB) { tx = -tx; tz = -tz; }
        let hw = (e.w || 6) / 2 + 1.0, px = 0, pz = 0, ok = false; for (let q = 0; q < 7 && !ok; q++, hw += 0.9) { px = X - tz * hw; pz = Z + tx * hw; ok = !onRoad(px, pz); }
        if (!ok || (inside && inside(px, pz))) continue;
        cand.push({ main: e.type === best, px, pz, yaw: Math.atan2(-tx, -tz) });
      }
    }
    { const kept = []; cand.sort((p, q) => (p.main ? 1 : 0) - (q.main ? 1 : 0));
      for (const c of cand) { if (kept.some((o) => Math.hypot(o.px - c.px, o.pz - c.pz) < 7)) continue; kept.push(c); (c.main ? main : give).push(Math.round(c.px * 10), Math.round(c.pz * 10), Math.round(c.yaw * 1000)); } }
    const gm = instanced(giveGeo, furnMat, give, 3, placeYaw); if (gm) group.add(gm);
    const mm = instanced(mainGeo, furnMat, main, 3, placeYaw); if (mm) group.add(mm);
    reg(gm, give, 0.14, 20, 'pole'); reg(mm, main, 0.14, 20, 'pole');
    group.userData.signs = [give.length / 3, main.length / 3];
  }
  return group;
}
