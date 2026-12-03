// Drawing of the simulated traffic, parked cars and people (instanced, one mesh per model).
import { terrainU } from './terrain.js';
import * as THREE from 'three';
import { ORDER } from './city.js';
import { vehicleCatalogue, vehicleMaterial, pickPaint, trailerGeo, planeGeo, propGeo } from './vehicles.js';
import { PEOPLE, personGeometry, peopleMaterial, peopleDepthMaterial, buildDog, PAL } from './people.js';
import { TrafficSim, CrowdSim } from './sim.js';

const Y = new THREE.Vector3(0, 1, 0), Z = new THREE.Vector3(0, 0, 1), XA = new THREE.Vector3(1, 0, 0), ONE = new THREE.Vector3(1, 1, 1);
const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), q2 = new THREE.Quaternion(), v3 = new THREE.Vector3(), s3 = new THREE.Vector3(), col = new THREE.Color();
const srgb = (hex) => { col.set(hex); return [col.r, col.g, col.b]; };

function instMesh(geo, mat, n, attrs, color = true) {
  const g = geo.clone();
  for (const [name, size] of attrs) { const a = new THREE.InstancedBufferAttribute(new Float32Array(n * size), size); a.setUsage(THREE.DynamicDrawUsage); g.setAttribute(name, a); }
  const mesh = new THREE.InstancedMesh(g, mat, n);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage); if (color) { mesh.setColorAt(0, col.set(0xffffff)); mesh.instanceColor.setUsage(THREE.DynamicDrawUsage); }
  mesh.castShadow = true; mesh.receiveShadow = true; mesh.frustumCulled = false; mesh.renderOrder = ORDER.world; mesh.count = 0; mesh.visible = false;
  return mesh;
}

// the dark patch a vehicle leaves on the ground under itself in any light
function contactShadows(n) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, -1, 1, 0, -1, 1, 0, 1, -1, 0, 1], 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute([-1, -1, 1, -1, 1, 1, -1, 1], 2)); g.setIndex([0, 2, 1, 0, 3, 2]);
  const mat = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { ...terrainU }, defines: { GROUND_LAYER: 1 },
    vertexShader: '#include <common>\n#include <logdepthbuf_pars_vertex>\nvarying vec2 vUv; void main(){ vUv = uv; vec4 tw = modelMatrix * instanceMatrix * vec4(position, 1.); tw.y += terrainH((modelMatrix * instanceMatrix * vec4(0., 0., 0., 1.)).xz) - terrainLift(); gl_Position = projectionMatrix * viewMatrix * tw;\n#include <logdepthbuf_vertex>\n}',
    fragmentShader: '#include <logdepthbuf_pars_fragment>\nvarying vec2 vUv; void main(){\n#include <logdepthbuf_fragment>\nvec2 a = abs(vUv); float e = (1. - smoothstep(0.6, 1., a.x)) * (1. - smoothstep(0.72, 1., a.y)); gl_FragColor = vec4(0., 0., 0., 0.6 * e * e); }' });
  const m = new THREE.InstancedMesh(g, mat, n); m.frustumCulled = false; m.renderOrder = ORDER.pools; m.count = 0; m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); return m;
}

// ---------------------------------------------------------------- moving traffic
export class Traffic {
  constructor(graph, U, max, F, shared, extraBus = 0, extraPark = 0) {
    this.U = U; this.models = vehicleCatalogue(); this.shared = shared;
    this.sim = new TrafficSim(graph, this.models, max, F, shared, extraBus, extraPark); this.cars = this.sim.cars; max = this.cars.length;
    const mat = vehicleMaterial(U, 'vehicle'), per = this.models.map(() => 0);
    for (const c of this.cars) per[c.mi]++;
    this.group = new THREE.Group(); this.group.name = 'traffic';
    this.meshes = this.models.map((m, i) => { if (!per[i]) return null; const mesh = instMesh(m.geo(0), mat, per[i], [['iV', 2]]); this.group.add(mesh); return mesh; });
    // the semi-trailers of the articulated lorries
    { let nt = 0; this.models.forEach((m, i) => { if (m.trailer) nt += per[i]; }); this.trailers = nt ? instMesh(trailerGeo(), mat, nt, [['iV', 2]]) : null; if (this.trailers) this.group.add(this.trailers); }
    // headlight pools on the road
    const bg = new THREE.BufferGeometry();
    bg.setAttribute('position', new THREE.Float32BufferAttribute([-0.8, 0.1, 0, 0.8, 0.1, 0, 4.5, 0.1, 24, -4.5, 0.1, 24], 3));
    bg.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2)); bg.setIndex([0, 2, 1, 0, 3, 2]);
    const bmat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uOn: U.uLampOn, uWet: U.uWet, ...terrainU }, defines: { GROUND_LAYER: 1 },
      vertexShader: '#include <common>\n#include <logdepthbuf_pars_vertex>\nvarying vec2 vUv; void main(){ vUv = uv; vec4 tw = modelMatrix * instanceMatrix * vec4(position, 1.); tw.y += terrainH((modelMatrix * instanceMatrix * vec4(0., 0., 0., 1.)).xz) - terrainLift(); gl_Position = projectionMatrix * viewMatrix * tw;\n#include <logdepthbuf_vertex>\n}',
      fragmentShader: '#include <logdepthbuf_pars_fragment>\nuniform float uOn, uWet; varying vec2 vUv; void main(){\n#include <logdepthbuf_fragment>\nfloat a = (1. - vUv.y) * (1. - vUv.y) * smoothstep(0., 0.3, vUv.x) * smoothstep(1., 0.7, vUv.x) * smoothstep(0., 0.08, vUv.y); gl_FragColor = vec4(vec3(1., 0.92, 0.75) * a * uOn * (0.1 + 0.16 * uWet), 1.); }',
    });
    this.beams = new THREE.InstancedMesh(bg, bmat, max); this.beams.frustumCulled = false; this.beams.renderOrder = ORDER.pools; this.beams.count = 0;
    this.beams.instanceMatrix.setUsage(THREE.DynamicDrawUsage); this.group.add(this.beams);
    this.under = contactShadows(max + 4); this.group.add(this.under);
    this.active = 0;
  }
  randomCar() { return this.sim.randomCar(); }
  update(dt, focus, cam, opts) {
    const sim = this.sim; sim.update(Math.min(dt, 0.1), focus, cam, opts); this.active = sim.active;
    const n = this.meshes.map(() => 0); let nb = 0, nu = 0, nt = 0; const lamps = this.U.uLampOn.value > 0.05;
    for (const c of sim.cars) {
      if (!c.live) continue;
      const mesh = this.meshes[c.mi], i = n[c.mi]++, model = this.models[c.mi], glen = model.glen || model.len;
      // heading, then nose up or down with the slope, then the lean (out of a bend, and with the ground across)
      q.setFromAxisAngle(Y, c.yaw); if (c.pit) q.multiply(q2.setFromAxisAngle(XA, -c.pit)); if (c.roll || c.bank) q.multiply(q2.setFromAxisAngle(Z, (c.roll || 0) - (c.bank || 0)));
      const sc = c.sc !== undefined && c.sc < 1 ? c.sc : 1;                  // (a bus turning round at a terminus shrinks away and comes back)
      m4.compose(v3.set(c.x, c.y + 0.015, c.z), q, sc < 1 ? s3.set(sc, sc, sc) : ONE); mesh.setMatrixAt(i, m4);
      if (sc === 1 && Math.abs(c.x - cam.x) + Math.abs(c.z - cam.z) < 380) { m4.compose(v3.set(c.x, c.y + 0.07, c.z), q, s3.set(model.wid * 0.5 + (c.cls === 'moto' ? 0.05 : 0.3), 1, glen * 0.5 + 0.32)); this.under.setMatrixAt(nu++, m4); }
      if (c.newColor || !c.paint) { c.paint = srgb(model.colors ? model.colors[Math.floor(Math.random() * model.colors.length)] : pickPaint(Math.random())); const k = 0.86 + Math.random() * 0.24, w = (Math.random() - 0.5) * 0.08; c.paint = [c.paint[0] * k * (1 + w), c.paint[1] * k, c.paint[2] * k * (1 - w)]; c.newColor = false; c.tarp = null; }      // no two cars quite the same shade
      mesh.instanceColor.array.set(c.paint, i * 3);
      const iv = mesh.geometry.attributes.iV.array; iv[i * 2] = c.dist; iv[i * 2 + 1] = c.brake + (c.em ? 2 : 0);
      if (model.trailer && this.trailers && c.tyaw !== undefined && nt < this.trailers.instanceMatrix.count) {
        // the trailer: from the fifth wheel (tkx, tkz) back along its own heading; its body has a colour of its own
        const T = this.trailers, k = nt++, tx = c.tkx - Math.sin(c.tyaw) * 3.85, tz = c.tkz - Math.cos(c.tyaw) * 3.85;
        if (!c.tarp) c.tarp = srgb(['#dfe2e4', '#2a5a9a', '#b8302a', '#e3e0d6', '#3a3f45', '#e0a020', '#2f7a4a', '#c8ccd0'][Math.floor(Math.random() * 8)]);
        m4.compose(v3.set(tx, c.y + 0.015, tz), q2.setFromAxisAngle(Y, c.tyaw), ONE); T.setMatrixAt(k, m4); T.instanceColor.array.set(c.tarp, k * 3);
        const tv = T.geometry.attributes.iV.array; tv[k * 2] = c.dist; tv[k * 2 + 1] = c.brake;
        if (Math.abs(tx - cam.x) + Math.abs(tz - cam.z) < 380) { m4.compose(v3.set(tx - Math.sin(c.tyaw) * 1.6, c.y + 0.07, tz - Math.cos(c.tyaw) * 1.6), q2, s3.set(1.6, 1, 7.1)); this.under.setMatrixAt(nu++, m4); }
      }
      if (lamps && sc === 1) { m4.compose(v3.set(c.x + Math.sin(c.yaw) * glen * 0.48, c.y + 0.02, c.z + Math.cos(c.yaw) * glen * 0.48), q.setFromAxisAngle(Y, c.yaw), c.cls === 'moto' ? s3.set(0.5, 1, 0.9) : ONE); this.beams.setMatrixAt(nb++, m4); }
    }
    this.meshes.forEach((mesh, k) => { if (!mesh) return; mesh.count = n[k]; mesh.visible = n[k] > 0; if (n[k]) { mesh.instanceMatrix.needsUpdate = true; mesh.instanceColor.needsUpdate = true; mesh.geometry.attributes.iV.needsUpdate = true; } });
    if (this.trailers) { const T = this.trailers; T.count = nt; T.visible = nt > 0; if (nt) { T.instanceMatrix.needsUpdate = true; T.instanceColor.needsUpdate = true; T.geometry.attributes.iV.needsUpdate = true; } }
    this.beams.count = nb; this.beams.visible = nb > 0; if (nb) this.beams.instanceMatrix.needsUpdate = true;
    this.under.count = nu; this.under.visible = nu > 0; if (nu) this.under.instanceMatrix.needsUpdate = true;
  }
}

// ---------------------------------------------------------------- the airplane of the 'Letadlo' view
// A simple flying machine: the throttle sets the pull, drag grows with the square of the speed, the nose says where it goes
// as long as it flies faster than it stalls (about 85 km/h; slower, it sinks and drops its nose). Banking turns it. It can
// roll on its wheels, take off and land on any open ground; a hard or crooked landing, a house or a too steep descent ends
// the flight. Heights are above the ground under the plane.
const E3 = new THREE.Euler(), qP = new THREE.Quaternion(), vP = new THREE.Vector3();
export class Plane {
  constructor(U) {
    const mat = vehicleMaterial(U, 'vehicle');
    this.body = instMesh(planeGeo(), mat, 1, [['iV', 2]]); this.prop = instMesh(propGeo(), mat, 1, [['iV', 2]]); this.under = contactShadows(1);
    this.group = new THREE.Group(); this.group.name = 'plane'; this.group.add(this.body, this.prop, this.under); this.group.visible = false;
    for (const mesh of [this.body, this.prop]) { mesh.instanceColor.array.set(srgb('#f1f0ea'), 0); mesh.count = 1; mesh.visible = true; }
    this.VS = 24; this.reset(0, 260, Math.PI);
  }
  reset(x, z, yaw) { Object.assign(this, { x, z, y: 170, yaw, pitch: 0, roll: 0, v: 44, thr: 0.62, vy: 0, crashed: false, ground: false, spin: 0, dist: 0, why: '' }); }
  crash(why, floor = 0) { this.crashed = true; this.why = why; this.bang = Math.max(6, this.v * 0.5); this.v = 0; this.vy = 0; this.y = Math.max(this.y, floor); this.thr = 0; }
  // I: { pitch: +1 nose up .. -1 down, roll: +1 right .. -1 left, thr: +1 more .. -1 less, brake }
  update(dt, I, heightAt) {
    const g = 9.81, vs = this.VS, cl = (x, a, b) => Math.max(a, Math.min(b, x));
    if (!this.crashed) {
      const eff = cl(this.v / 26, 0.12, 1.25);
      this.thr = cl(this.thr + I.thr * 0.6 * dt, 0, 1);
      if (this.ground) {
        this.roll += -this.roll * (1 - Math.exp(-dt * 6)); this.yaw -= I.roll * 0.7 * Math.min(1, this.v / 6) * dt;
        const fly = this.v > vs * 1.03;
        this.pitch = cl(this.pitch + (fly ? Math.max(0, I.pitch) * 0.45 * dt : -this.pitch * 3 * dt), 0, 0.3);
        this.v += (this.thr * 5.2 - 0.0014 * this.v * this.v - (this.v > 0.05 ? (I.brake ? 6.5 : 0.35) : 0)) * dt; if (this.v < 0) this.v = 0;
        if (fly && this.pitch > 0.05) { this.ground = false; this.y = 0.06; }
      } else {
        this.roll = cl(this.roll + I.roll * 1.4 * eff * dt - (I.roll ? 0 : this.roll * 0.8 * dt), -1.05, 1.05);
        this.pitch = cl(this.pitch + I.pitch * 0.8 * eff * dt - (1 - Math.cos(this.roll)) * 0.2 * dt - (this.v < vs ? (1 - this.v / vs) * 0.9 * dt : 0) - (I.pitch ? 0 : this.pitch * 0.12 * dt), -1.2, 1.0);
        this.yaw -= g * Math.tan(this.roll) / Math.max(this.v, 16) * dt;
        this.v = Math.max(3, this.v + (this.thr * 5.2 - 0.0014 * this.v * this.v - g * Math.sin(this.pitch)) * dt);
        this.vy = this.v * Math.sin(this.pitch) - Math.max(0, 1 - (this.v / vs) ** 2) * 14; this.y += this.vy * dt;
      }
      const vh = this.v * (this.ground ? 1 : Math.cos(this.pitch)); this.x += Math.sin(this.yaw) * vh * dt; this.z += Math.cos(this.yaw) * vh * dt;
      if (this.ground) this.dist = (this.dist + this.v * dt) % 4096;
      const hb = heightAt(this.x, this.z);
      if (hb > 0 && this.y < hb + 0.5) this.crash('budova', hb);
      else if (!this.ground && this.y <= 0) { this.y = 0; if (this.vy < -5.5 || this.pitch < -0.2 || Math.abs(this.roll) > 0.45) this.crash('země'); else { this.ground = true; this.pitch = Math.max(0, this.pitch); } }
      this.spin += (8 + this.thr * 60) * dt;
    } else { this.pitch += (-0.22 - this.pitch) * (1 - Math.exp(-dt * 6)); this.roll += (0.2 - this.roll) * (1 - Math.exp(-dt * 6)); }
    E3.set(-this.pitch, this.yaw, this.roll, 'YXZ'); q.setFromEuler(E3);
    m4.compose(v3.set(this.x, this.y + 0.02, this.z), q, ONE); this.body.setMatrixAt(0, m4);
    vP.set(0, 1.22, 3.36).applyQuaternion(q); qP.setFromAxisAngle(Z, this.spin); q2.copy(q).multiply(qP);
    m4.compose(v3.set(this.x + vP.x, this.y + 0.02 + vP.y, this.z + vP.z), q2, ONE); this.prop.setMatrixAt(0, m4);
    for (const mesh of [this.body, this.prop]) { const iv = mesh.geometry.attributes.iV.array; iv[0] = this.dist; iv[1] = 0; mesh.geometry.attributes.iV.needsUpdate = true; mesh.instanceMatrix.needsUpdate = true; mesh.instanceColor.needsUpdate = true; }
    const lowY = this.y < 25; this.under.count = lowY ? 1 : 0; this.under.visible = lowY;
    if (lowY) { m4.compose(v3.set(this.x, 0.07, this.z), q.setFromAxisAngle(Y, this.yaw), s3.set(3.2 * (1 - this.y / 40), 1, 3.6 * (1 - this.y / 40))); this.under.setMatrixAt(0, m4); this.under.instanceMatrix.needsUpdate = true; }
  }
}

// ---------------------------------------------------------------- parked cars
export class Parked {
  constructor(list, U, workRings = []) {
    const models = vehicleCatalogue().filter(m => (m.cls === 'car' || m.cls === 'van') && !m.noPark && m.len <= 5.0);
    let tw = 0; for (const m of models) tw += m.w;
    const N = list.length / 4, C = 250; this.C = C; this.N = N; this.models = models;
    this.px = new Float32Array(N); this.pz = new Float32Array(N); this.yaw = new Float32Array(N); this.mi = new Uint8Array(N); this.paint = new Float32Array(N * 3);
    this.work = new Uint8Array(N); this.rank = new Float32Array(N); this.occ = { home: 1, work: 1 };
    // kind of each place (0 homes, 1 work, 2 shops), whether a car stands on it, the share taken and the turnover per kind (sim.js setParking)
    this.kind = this.work; this.on = new Uint8Array(N); this.tgt = [0.8, 0.6, 0.5]; this.turn = [1 / 5000, 1 / 5000, 1 / 1500]; this.dirty = false; this.started = false; this.px0 = 0; this.pz0 = 0;
    // places inside shop, office, factory and school grounds fill by day and empty at night; the rest belong to homes
    const WR = workRings.map((r) => { let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9; for (let i = 0; i < r.length; i += 2) { x0 = Math.min(x0, r[i]); x1 = Math.max(x1, r[i]); z0 = Math.min(z0, r[i + 1]); z1 = Math.max(z1, r[i + 1]); } return { r, x0, z0, x1, z1 }; });
    const inWork = (x, z) => { for (const { r, x0, z0, x1, z1 } of WR) { if (x < x0 || x > x1 || z < z0 || z > z1) continue; let c = false; for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) if ((r[i + 1] > z) !== (r[j + 1] > z) && x < (r[j] - r[i]) * (z - r[i + 1]) / (r[j + 1] - r[i + 1]) + r[i]) c = !c; if (c) return true; } return false; };
    this.cells = new Map(); const per = models.map(() => 0);
    const h = (n, k) => { const x = Math.sin(n * 12.9898 + k * 78.233) * 43758.5453; return x - Math.floor(x); };
    for (let i = 0; i < N; i++) {
      const x = list[i * 4] / 10, z = list[i * 4 + 1] / 10, hs = list[i * 4 + 3] + i * 7;
      let r = h(hs, 1) * tw, mi = 0; for (; mi < models.length - 1; mi++) { r -= models[mi].w; if (r <= 0) break; }
      const m = models[mi];
      const kd = Math.floor(list[i * 4 + 3] / 1000); this.work[i] = kd > 0 ? Math.min(2, kd) : inWork(x, z) ? 1 : 0; this.rank[i] = h(hs, 6);
      this.px[i] = x; this.pz[i] = z; this.yaw[i] = list[i * 4 + 2] / 1000 + (h(hs, 2) < 0.5 ? Math.PI : 0) + (h(hs, 3) - 0.5) * 0.05; this.mi[i] = mi; per[mi]++;
      this.paint.set(srgb(m.colors ? m.colors[Math.floor(h(hs, 4) * m.colors.length)] : pickPaint(h(hs, 4))), i * 3);
      const key = Math.floor(x / C) + ',' + Math.floor(z / C); let c = this.cells.get(key); if (!c) this.cells.set(key, c = { cx: (Math.floor(x / C) + 0.5) * C, cz: (Math.floor(z / C) + 0.5) * C, ids: [] }); c.ids.push(i);
    }
    const mat = vehicleMaterial(U, 'parked');
    this.group = new THREE.Group(); this.group.name = 'parked';
    this.far = models.map((m, i) => { const mesh = instMesh(m.geo(1), mat, Math.max(1, per[i]), [['iV', 2]]); mesh.geometry.attributes.iV.array.fill(-1); this.group.add(mesh); return mesh; });
    this.near = models.map((m, i) => { const mesh = instMesh(m.geo(0), mat, Math.max(1, Math.min(per[i], 260)), [['iV', 2]]); mesh.geometry.attributes.iV.array.fill(-1); this.group.add(mesh); return mesh; });
    this.under = contactShadows(1600); this.group.add(this.under);
    this.pm = models;
    this.last = new THREE.Vector3(1e9, 0, 0); this.lastR = 0;
  }
  // a car arrives at place i or leaves it (the traffic simulation drives it there and away)
  flip(i, on, mi = -1, paint = null, yaw = null) { this.on[i] = on ? 1 : 0; if (on) { if (mi >= 0) this.mi[i] = mi; if (paint) this.paint.set(paint, i * 3); if (yaw !== null) this.yaw[i] = yaw; } this.dirty = true; }
  // The share of places taken follows the hour. Out of sight the cars are simply there or not; close to the viewer nothing
  // appears or vanishes by itself: there the cars of the simulation drive in and out (sim.js parking).
  retarget(cam, occ) {
    const sh = occ.shop === undefined ? occ.work : occ.shop, first = !this.started; this.started = true;
    this.tgt[0] = occ.home; this.tgt[1] = occ.work; this.tgt[2] = sh;
    const a = occ.cars === undefined ? 0.6 : occ.cars; this.turn[0] = (0.05 + a) / 7000; this.turn[1] = (0.05 + a) / 7000; this.turn[2] = (0.08 + sh) / 1300;
    const nearR = cam.y > 260 ? 0 : 290; let ch = false;
    for (let i = 0; i < this.N; i++) { const want = this.rank[i] <= this.tgt[this.kind[i]] ? 1 : 0; if (want === this.on[i]) continue; if (!first && Math.abs(this.px[i] - cam.x) < nearR && Math.abs(this.pz[i] - cam.z) < nearR) continue; this.on[i] = want; ch = true; }
    if (ch) this.dirty = true;
  }
  update(cam, occ = null) {
    const R = cam.y > 900 ? 0 : 520 + cam.y * 0.6, nearR = 95;
    const changed = occ && (!this.started || Math.abs(occ.home - this.occ.home) > 0.004 || Math.abs(occ.work - this.occ.work) > 0.004 || Math.abs((occ.shop || 0) - (this.occ.shop || 0)) > 0.004 || Math.hypot(cam.x - this.px0, cam.z - this.pz0) > 60);
    if (changed) { this.occ = { home: occ.home, work: occ.work, shop: occ.shop }; this.px0 = cam.x; this.pz0 = cam.z; this.retarget(cam, occ); }
    if (!this.dirty && Math.hypot(cam.x - this.last.x, cam.z - this.last.z) < 18 && Math.abs(R - this.lastR) < 40) return;
    this.dirty = false; this.last.copy(cam); this.lastR = R;
    const nf = this.far.map(() => 0), nn = this.near.map(() => 0); let nu = 0;
    if (R > 0) for (const c of this.cells.values()) {
      if (Math.hypot(c.cx - cam.x, c.cz - cam.z) > R + this.C * 0.71) continue;
      for (const i of c.ids) {
        if (!this.on[i]) continue;                                      // this place is empty now
        const d = Math.hypot(this.px[i] - cam.x, this.pz[i] - cam.z); if (d > R) continue;
        const k = this.mi[i]; let mesh = this.far[k], cnt = nf;
        if (d < nearR && cam.y < 150 && nn[k] < this.near[k].instanceMatrix.count) { mesh = this.near[k]; cnt = nn; }
        const j = cnt[k]++;
        m4.compose(v3.set(this.px[i], 0.015, this.pz[i]), q.setFromAxisAngle(Y, this.yaw[i]), ONE); mesh.setMatrixAt(j, m4);
        if (d < 300 && nu < 1600) { m4.scale(s3.set(this.pm[k].wid * 0.5 + 0.3, 1, this.pm[k].len * 0.5 + 0.32)); m4.elements[13] = 0.07; this.under.setMatrixAt(nu++, m4); }
        mesh.instanceColor.array[j * 3] = this.paint[i * 3]; mesh.instanceColor.array[j * 3 + 1] = this.paint[i * 3 + 1]; mesh.instanceColor.array[j * 3 + 2] = this.paint[i * 3 + 2];
      }
    }
    const fin = (mesh, n) => { mesh.count = n; mesh.visible = n > 0; if (n) { mesh.instanceMatrix.needsUpdate = true; mesh.instanceColor.needsUpdate = true; } };
    this.far.forEach((m, k) => { fin(m, nf[k]); m.castShadow = cam.y < 400; }); this.near.forEach((m, k) => fin(m, nn[k]));
    this.under.count = nu; this.under.visible = nu > 0; if (nu) this.under.instanceMatrix.needsUpdate = true;
  }
}

// ---------------------------------------------------------------- people
const P_ATTR = [['iA', 4], ['iC1', 3], ['iC2', 3], ['iC3', 3], ['iC4', 3], ['iM', 4]];
export class People {
  constructor(graph, U, max, F, shared) {
    this.U = U; shared.PAL = PAL;
    this.sim = new CrowdSim(graph, PEOPLE, max, F, shared);
    const mat = peopleMaterial(U), dmat = peopleDepthMaterial(U), per = PEOPLE.map(() => 0); let dogs = 0;
    for (const p of this.sim.people) { per[p.ti]++; if (p.dog) dogs++; }
    this.group = new THREE.Group(); this.group.name = 'people';
    const mk = (t, lod, n) => { const mesh = instMesh(personGeometry(t, lod), mat, n, P_ATTR, false); mesh.customDepthMaterial = dmat; mesh.receiveShadow = false; this.group.add(mesh); return mesh; };
    this.meshes = PEOPLE.map((t, i) => per[i] ? mk(t, 1, per[i]) : null);
    this.near = PEOPLE.map((t, i) => per[i] ? mk(t, 0, Math.min(per[i], 24)) : null);     // detailed bodies close to the camera
    this.dogs = instMesh(buildDog(1).geometry(), mat, Math.max(1, dogs), P_ATTR, false); this.dogs.customDepthMaterial = dmat; this.dogs.receiveShadow = false; this.group.add(this.dogs);
    // leashes
    this.SEG = 5; const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(Math.max(1, dogs) * this.SEG * 6), 3).setUsage(THREE.DynamicDrawUsage));
    this.leash = new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: 0x1a1210 })); this.leash.frustumCulled = false; this.leash.renderOrder = ORDER.world; this.group.add(this.leash);
    // the figure of the viewer in the 'Chůze' view, seen from behind
    this.meMesh = mk(PEOPLE[0], 0, 1); this.me = { t: PEOPLE[0], ph: 0, col: null };
    this.under = contactShadows(400); this.under.material.fragmentShader = this.under.material.fragmentShader.replace('0.6 * e * e', '0.42 * (1. - smoothstep(0.25, 1., length(vUv)))'); this.group.add(this.under);
    this.active = 0;
  }
  write(mesh, i, x, y, z, yaw, sc, ph, mode, flags, amp, c, dogCol) {
    m4.compose(v3.set(x, y, z), q.setFromAxisAngle(Y, yaw), s3.set(sc, sc, sc)); mesh.setMatrixAt(i, m4);
    const A = mesh.geometry.attributes; A.iA.array.set([ph, mode, flags, amp], i * 4);
    A.iC1.array.set(dogCol || c.topC, i * 3); A.iC2.array.set(c.botC, i * 3); A.iC3.array.set(c.hairC, i * 3); A.iC4.array.set(c.accC, i * 3); A.iM.array.set([c.skin, c.shoe, c.tights, c.umbDark], i * 4);
  }
  update(dt, focus, cam, opts) {
    const sim = this.sim; sim.update(Math.min(dt, 0.1), focus, cam, opts); this.active = sim.active;
    const n = this.meshes.map(() => 0), nh = this.meshes.map(() => 0); let nd = 0, nu = 0; const L = this.leash.geometry.attributes.position.array, SEG = this.SEG, side = opts.leashSide || 1;
    for (const p of sim.people) {
      if (!p.live) continue;
      const t = p.t, c = p.col, sc = p.scale, hi = (p.x - cam.x) ** 2 + (p.z - cam.z) ** 2 + (cam.y - p.y) ** 2 < 900 && nh[p.ti] < this.near[p.ti].instanceMatrix.count;
      const mesh = hi ? this.near[p.ti] : this.meshes[p.ti], i = hi ? nh[p.ti]++ : n[p.ti]++;
      if (p.dirty) { c.topC = srgb(c.top); c.botC = srgb(c.bot); c.hairC = srgb(c.hair); c.accC = srgb(c.acc); c.dogC = srgb(c.dog); p.dirty = false; }
      const y = p.y + (p.mode === 4 ? -0.44 * sc : (t.yOff || 0) * sc);
      if (nu < 400 && Math.abs(p.x - cam.x) + Math.abs(p.z - cam.z) < 140) { m4.compose(v3.set(p.x, p.y + 0.05, p.z), q.identity(), s3.set(0.42 * sc, 1, 0.42 * sc)); this.under.setMatrixAt(nu++, m4); }
      this.write(mesh, i, p.x, y, p.z, p.yaw + (t.yawOff || 0), sc, p.ph, p.mode, p.flags, p.amp, c);
      if (p.dog) {
        const d = p.dog; this.write(this.dogs, nd, d.x, p.y, d.z, d.yaw, d.size, d.ph, 9, 0, d.amp, c, c.dogC);
        // leash from the hand to the collar with a little slack
        const sy = Math.sin(p.yaw), cy = Math.cos(p.yaw), hx = p.x + (cy * -0.27 * side + sy * 0.3) * sc, hz = p.z + (-sy * -0.27 * side + cy * 0.3) * sc, hy = p.y + 0.93 * sc;
        const kx = d.x + Math.sin(d.yaw) * 0.35 * d.size, kz = d.z + Math.cos(d.yaw) * 0.35 * d.size, ky = p.y + 0.5 * d.size, len = Math.hypot(kx - hx, kz - hz), sag = Math.max(0.02, 0.5 - len * 0.3);
        for (let s = 0; s < SEG; s++) for (let e = 0; e < 2; e++) { const u = (s + e) / SEG, o = (nd * SEG + s) * 6 + e * 3; L[o] = hx + (kx - hx) * u; L[o + 1] = hy + (ky - hy) * u - sag * 4 * u * (1 - u); L[o + 2] = hz + (kz - hz) * u; }
        nd++;
      }
    }
    const fin = (mesh, k) => { mesh.count = k; mesh.visible = k > 0; if (k) { mesh.instanceMatrix.needsUpdate = true; for (const [a] of P_ATTR) mesh.geometry.attributes[a].needsUpdate = true; } };
    { const w = opts.me, me = this.me;                                  // the viewer on foot
      if (w && w.show) {
        if (!me.col) { sim.dress(me, { temp: 14 }); const c = me.col; c.top = '#b3372c'; c.bot = '#2a3142'; c.hair = '#3a2a1e'; c.skin = 0.12; c.shoe = 0.2; c.topC = srgb(c.top); c.botC = srgb(c.bot); c.hairC = srgb(c.hair); c.accC = srgb(c.acc); me.flags = (me.flags | 3) & ~(7 * 32); }
        const run = w.run && w.v > 2.2, still = w.v < 0.15; me.ph += w.v * dt * (run ? 3.1 : 4.5);
        this.write(this.meMesh, 0, w.x, 0, w.z, w.yaw, 1, me.ph, still ? 1 : run ? 2 : 0, me.flags, still ? 0 : run ? 1 : Math.max(0.6, Math.min(1.15, w.v / 1.3)), me.col);
        if (nu < 400) { m4.compose(v3.set(w.x, 0.05, w.z), q.identity(), s3.set(0.42, 1, 0.42)); this.under.setMatrixAt(nu++, m4); }
        fin(this.meMesh, 1);
      } else fin(this.meMesh, 0); }
    this.meshes.forEach((mesh, k) => mesh && fin(mesh, n[k])); this.near.forEach((mesh, k) => mesh && fin(mesh, nh[k])); fin(this.dogs, nd);
    this.under.count = nu; this.under.visible = nu > 0; if (nu) this.under.instanceMatrix.needsUpdate = true;
    this.leash.geometry.setDrawRange(0, nd * SEG * 2); this.leash.visible = nd > 0; if (nd) this.leash.geometry.attributes.position.needsUpdate = true;
  }
}

// ---------------------------------------------------------------- live buses (real positions from the ODIS map)
const CARRIER = [[/arriva/i, '#39b3c2'], [/DPO|Dopravní podnik Ostrava/i, '#1d5fa6'], [/MDPO/i, '#c8a21c'], [/Transdev|ČSAD|CSAD/i, '#ecece8']];
export class LiveBuses {
  constructor(U, max = 48) {
    const bus = vehicleCatalogue().find((m) => m.id === 'bus');
    this.mesh = instMesh(bus.geo(0), vehicleMaterial(U, 'vehicle'), max, [['iV', 2]]); this.max = max;
    this.group = new THREE.Group(); this.group.name = 'liveBuses'; this.group.add(this.mesh);
  }
  update(list, on) {
    let n = 0; const mesh = this.mesh, iv = mesh.geometry.attributes.iV.array;
    if (on) for (const v of list) {
      if (v.kind !== 'bus' || n >= this.max) continue;
      const s = Math.sin(v.yaw), c = Math.cos(v.yaw);                         // drawn in the right-hand lane
      m4.compose(v3.set(v.x - c * 1.6, v.y + 0.015, v.z + s * 1.6), q.setFromAxisAngle(Y, v.yaw), ONE); mesh.setMatrixAt(n, m4);
      if (!v.paint) { const hit = CARRIER.find(([re]) => re.test(v.carrier)); v.paint = srgb(hit ? hit[1] : '#ecece8'); }
      mesh.instanceColor.array.set(v.paint, n * 3); iv[n * 2] = v.dist; iv[n * 2 + 1] = v.speed < 0.3 ? 1 : 0; n++;
    }
    mesh.count = n; mesh.visible = n > 0; if (n) { mesh.instanceMatrix.needsUpdate = true; mesh.instanceColor.needsUpdate = true; mesh.geometry.attributes.iV.needsUpdate = true; }
  }
}

// ---------------------------------------------------------------- buses standing in the depot yard
export class DepotBuses {
  constructor(U, slots) {
    const cat = vehicleCatalogue(), bus = cat.find((m) => m.id === 'bus'), mat = vehicleMaterial(U, 'parked');
    this.mesh = instMesh(bus.geo(0), mat, slots.length, [['iV', 2]]); this.n = -1; this.slots = slots;
    this.group = new THREE.Group(); this.group.name = 'depot'; this.group.add(this.mesh);
    const iv = this.mesh.geometry.attributes.iV.array, cols = bus.colors || ['#ecece8'];
    // filled from the middle of the yard outwards, so that the buses that are out leave gaps at its edges
    slots.forEach((s, i) => {
      m4.compose(v3.set(s.x, 0.015, s.z), q.setFromAxisAngle(Y, s.yaw), ONE); this.mesh.setMatrixAt(i, m4);
      const p = srgb(cols[i % cols.length]), k = 0.9 + ((i * 37) % 11) / 60; this.mesh.instanceColor.array.set([p[0] * k, p[1] * k, p[2] * k], i * 3); iv[i * 2] = 0; iv[i * 2 + 1] = -1;
    });
    this.mesh.instanceMatrix.needsUpdate = true; this.mesh.instanceColor.needsUpdate = true; this.mesh.geometry.attributes.iV.needsUpdate = true;
  }
  update(n) { n = Math.max(0, Math.min(this.slots.length, n | 0)); if (n !== this.n) { this.n = n; this.mesh.count = n; this.mesh.visible = n > 0; } }
}
