// The boundary of the city and the borders between its parts, drawn on the ground as ribbons that keep their width on screen.
// Data: data/boundaries.json (boundary_build.py, from the RÚIAN register).
import * as THREE from 'three';
import { patch, ORDER } from './city.js';

const dec = (r) => { const o = new Float32Array(r.length); let x = 0, z = 0; for (let i = 0; i < r.length; i += 2) { x += r[i]; z += r[i + 1]; o[i] = x / 10; o[i + 1] = z / 10; } return o; };

function ribbon(lines, name, color, bw, wMul, dashed) {
  const pos = [], aN = [], idx = [];
  for (const raw of lines) {
    const p = dec(raw), n = p.length / 2, q = [];
    // a point every 14 m at most, so that the ribbon follows the relief
    for (let i = 0; i < n - 1; i++) { const x0 = p[2 * i], z0 = p[2 * i + 1], x1 = p[2 * i + 2], z1 = p[2 * i + 3], m = Math.max(1, Math.ceil(Math.hypot(x1 - x0, z1 - z0) / 14)); for (let k = 0; k < m; k++) q.push(x0 + (x1 - x0) * k / m, z0 + (z1 - z0) * k / m); }
    q.push(p[2 * n - 2], p[2 * n - 1]);
    const m = q.length / 2, v0 = pos.length / 3, ring = Math.hypot(q[0] - q[2 * m - 2], q[1] - q[2 * m - 1]) < 0.2; let d = 0;
    for (let i = 0; i < m; i++) {
      const a = i > 0 ? i - 1 : ring ? m - 2 : 0, b = i < m - 1 ? i + 1 : ring ? 1 : m - 1; let tx = q[2 * b] - q[2 * a], tz = q[2 * b + 1] - q[2 * a + 1]; const l = Math.hypot(tx, tz) || 1; tx /= l; tz /= l;
      if (i) d += Math.hypot(q[2 * i] - q[2 * i - 2], q[2 * i + 1] - q[2 * i - 1]);
      for (const s of [-1, 1]) { pos.push(q[2 * i], 0.5, q[2 * i + 1]); aN.push(-tz * s, tx * s, d, s); }
      if (i) { const k = v0 + 2 * i; idx.push(k - 2, k - 1, k, k - 1, k + 1, k); }
    }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('aN', new THREE.Float32BufferAttribute(aN, 4)); g.setIndex(idx);
  const m = new THREE.MeshBasicMaterial({ color, transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false, toneMapped: false }); m.defines = { GROUND_LAYER: 1 }; m.name = name;
  patch(m, { uBW: bw }, {
    vertHead: 'attribute vec4 aN; varying vec3 vB;', beginVertex: `float bw = clamp(distance(cameraPosition, (modelMatrix * vec4(transformed, 1.0)).xyz) * uBW, 0.7, 60.0) * ${wMul.toFixed(2)}; transformed.xz += aN.xy * bw; vB = vec3(aN.w, aN.z, 0.0);`, fragHead: 'varying vec3 vB;',
    color: dashed
      ? 'float e = abs(vB.x); diffuseColor.rgb = mix(vec3(0.02, 0.1, 0.14), diffuseColor.rgb, 1.0 - smoothstep(0.5, 0.72, e)); diffuseColor.a *= (1.0 - smoothstep(0.88, 1.0, e)) * 0.9 * smoothstep(0.0, 0.05, 0.6 - fract(vB.y / 28.0)) * smoothstep(0.0, 0.05, fract(vB.y / 28.0));'
      : 'float e = abs(vB.x); diffuseColor.rgb = mix(vec3(0.16, 0.09, 0.0), diffuseColor.rgb, 1.0 - smoothstep(0.52, 0.72, e)); diffuseColor.a *= (1.0 - smoothstep(0.88, 1.0, e)) * 0.94;',
  });
  const mesh = new THREE.Mesh(g, m); mesh.renderOrder = ORDER.roads + 3; mesh.frustumCulled = false; mesh.name = name; return mesh;
}

export function buildBoundaries(B) {
  const bw = { value: 0.0031 }, group = new THREE.Group(); group.name = 'boundaries';
  const city = ribbon(B.city, 'cityLine', 0xffd247, bw, 1, false), parts = ribbon(B.inner, 'partLines', 0x8fe6ff, bw, 0.7, true);
  group.add(parts, city);
  // width of the lines: a few pixels from any distance (bw: metres of half-width per metre of distance)
  return { group, city, parts, list: B.parts, src: B.src, date: B.date, update(h) { bw.value = 0.0031 * 760 / Math.max(300, h); } };
}
