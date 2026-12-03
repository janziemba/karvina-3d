// Camera controls: fly (drone), map (orbit/pan), walk (street level), follow (car / birds).
import { G } from './terrain.js';
import * as THREE from 'three';

const UP = new THREE.Vector3(0, 1, 0);
const tmpV = new THREE.Vector3(), tmpV2 = new THREE.Vector3();
const ray = new THREE.Ray();
const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

export class Controls {
  constructor(camera, dom, heightAt) {
    this.camera = camera; this.dom = dom; this.heightAt = heightAt || (() => 0);
    this.mode = 'fly';
    this.yaw = 0; this.pitch = -0.35;
    this.keys = new Set();
    this.target = new THREE.Vector3(); this.dist = 900; this.az = 0; this.el = 0.75;
    this.follow = null; // {get: () => {pos: Vector3, yaw}}
    this.fDist = 14; this.fEl = 0.28; this.fAz = 0;
    this.anim = null;
    this.pointers = new Map(); this.drag = null;
    this.vel = new THREE.Vector3();
    // on foot: where the viewer's figure stands and faces, how far behind it the camera is (0 = through its eyes)
    this.wp = new THREE.Vector3(); this.wYaw = 0; this.wDist = 4.6; this.walk = { x: 0, y: 0, z: 0, yaw: 0, v: 0, run: false, show: false }; this.shake = 0;
    this.onChange = () => {};
    this.raycaster = new THREE.Raycaster();
    this.pickables = [];
    this._bind();
  }
  _bind() {
    const d = this.dom;
    d.addEventListener('contextmenu', e => e.preventDefault());
    d.addEventListener('pointerdown', e => this._down(e));
    window.addEventListener('pointermove', e => this._move(e));
    window.addEventListener('pointerup', e => this._up(e));
    window.addEventListener('pointercancel', e => this._up(e));
    d.addEventListener('wheel', e => { e.preventDefault(); this._wheel(e); }, { passive: false });
    d.addEventListener('dblclick', e => this._dbl(e));
    window.addEventListener('keydown', e => {
      if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT' || e.target.tagName === 'TEXTAREA')) return;
      const k = e.code; this.keys.add(k);
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(k)) e.preventDefault();
    });
    window.addEventListener('keyup', e => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
  }
  ndc(e) { const r = this.dom.getBoundingClientRect(); return new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1); }
  groundAt(e, y = 0) {
    this.raycaster.setFromCamera(this.ndc(e), this.camera);
    groundPlane.constant = -y;
    let hit = this.raycaster.ray.intersectPlane(groundPlane, new THREE.Vector3());
    // the ground is not level: aim again at the height found where the first guess landed
    for (let k = 0; k < 2 && hit; k++) { groundPlane.constant = -(y + G(hit.x, hit.z)); hit = this.raycaster.ray.intersectPlane(groundPlane, new THREE.Vector3()); }
    if (hit) hit.y = y;
    return hit;
  }
  pick(e) {
    this.raycaster.setFromCamera(this.ndc(e), this.camera);
    const hits = this.raycaster.intersectObjects(this.pickables, false);
    if (hits.length) return hits[0].point;
    return this.groundAt(e);
  }
  _down(e) {
    this.dom.focus?.();
    this.dom.setPointerCapture?.(e.pointerId);
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    this.anim = null;
    const right = e.button === 2 || e.ctrlKey || e.metaKey;
    const shift = e.shiftKey;
    if (this.pointers.size === 2) { this.drag = { type: 'pinch', ...this._pinchState() }; return; }
    if (this.mode === 'orbit') {
      if (right) this.drag = { type: 'rotate', x: e.clientX, y: e.clientY };
      else { const g = this.groundAt(e, this.target.y); this.drag = g ? { type: 'pan', start: g } : null; }
    } else if (this.mode === 'follow') {
      this.drag = { type: 'forbit', x: e.clientX, y: e.clientY };
    } else {
      this.drag = { type: right || shift ? 'strafe' : 'look', x: e.clientX, y: e.clientY };
    }
  }
  _pinchState() {
    const p = [...this.pointers.values()];
    const dx = p[1].x - p[0].x, dy = p[1].y - p[0].y;
    return { d: Math.hypot(dx, dy), a: Math.atan2(dy, dx), cy: (p[0].y + p[1].y) / 2 };
  }
  _move(e) {
    if (!this.pointers.has(e.pointerId)) return;
    const prev = this.pointers.get(e.pointerId);
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const D = this.drag; if (!D) return;
    if (D.type === 'pinch' && this.pointers.size === 2) {
      const s = this._pinchState();
      const zoom = D.d / Math.max(s.d, 1);
      if (this.mode === 'orbit') { this.dist = THREE.MathUtils.clamp(this.dist * zoom, 12, 12000); this.az -= (s.a - D.a); this.el = THREE.MathUtils.clamp(this.el + (s.cy - D.cy) * 0.004, 0.06, 1.55); }
      else if (this.mode === 'follow') this.fDist = THREE.MathUtils.clamp(this.fDist * zoom, 5, 200);
      else { this._forward((1 - zoom) * this._baseSpeed() * 1.5); this.yaw += (s.a - D.a); }
      Object.assign(D, s); return;
    }
    const dx = e.clientX - prev.x, dy = e.clientY - prev.y;
    if (D.type === 'look') { this.yaw -= dx * 0.0032; this.pitch = THREE.MathUtils.clamp(this.pitch - dy * 0.0032, -1.55, 1.45); }
    else if (D.type === 'strafe') {
      const s = this._baseSpeed() * 0.012;
      const r = tmpV.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
      this.camera.position.addScaledVector(r, -dx * s); this.camera.position.y += dy * s;
    } else if (D.type === 'rotate') { this.az -= dx * 0.005; this.el = THREE.MathUtils.clamp(this.el + dy * 0.004, 0.06, 1.55); }
    else if (D.type === 'forbit') { this.fAz -= dx * 0.006; this.fEl = THREE.MathUtils.clamp(this.fEl + dy * 0.004, -0.1, 1.4); }
    else if (D.type === 'pan') {
      this._applyOrbit();
      const g = this.groundAt(e, this.target.y);
      if (g) { this.target.add(tmpV.copy(D.start).sub(g)); this.target.y = 0; }
    }
  }
  _up(e) {
    this.pointers.delete(e.pointerId);
    if (this.pointers.size === 0) this.drag = null;
    else if (this.pointers.size === 1 && this.drag?.type === 'pinch') this.drag = null;
  }
  _wheel(e) {
    const delta = e.deltaY * (e.deltaMode === 1 ? 30 : 1);
    if (this.mode === 'orbit') {
      const g = this.groundAt(e, this.target.y);
      const f = Math.exp(delta * 0.0012);
      const nd = THREE.MathUtils.clamp(this.dist * f, 12, 12000);
      if (g && f < 1) this.target.lerp(g, 1 - nd / this.dist);
      this.dist = nd;
    } else if (this.mode === 'follow') this.fDist = THREE.MathUtils.clamp(this.fDist * Math.exp(delta * 0.001), 5, 200);
    else if (this.mode === 'walk') { const d = this.wDist < 0.6 ? (delta > 0 ? 1.6 : 0) : this.wDist * Math.exp(delta * 0.0012); this.wDist = d < 1.2 && delta < 0 ? 0 : THREE.MathUtils.clamp(d, 1.2, 16); }
    else this._forward(-delta * 0.004 * this._baseSpeed());
  }
  _dbl(e) {
    const p = this.pick(e); if (!p) return;
    if (this.mode === 'orbit') { this.animateOrbit(p.setY(0), Math.max(60, this.dist * 0.5), this.az, this.el, 1.2); }
    else if (this.mode === 'fly') {
      const from = this.camera.position.clone();
      const dir = tmpV2.copy(p).sub(from); const L = dir.length(); dir.normalize();
      const to = from.clone().addScaledVector(dir, L * 0.75);
      to.y = Math.max(to.y, p.y + 15);
      this.animateFly(to, this.yaw, this.pitch, 1.4);
    }
  }
  _baseSpeed() {
    const alt = Math.max(1, this.camera.position.y);
    return this.mode === 'walk' ? 1.5 : 14 * Math.pow(Math.max(1, alt / 22), 0.92);
  }
  _forward(d) {
    const f = this.forward(tmpV);
    this.camera.position.addScaledVector(f, d);
  }
  forward(out) { return out.set(-Math.sin(this.yaw) * Math.cos(this.pitch), Math.sin(this.pitch), -Math.cos(this.yaw) * Math.cos(this.pitch)); }
  // --- mode switching keeps the view as stable as possible
  setMode(m) {
    this.anim = null;
    if (m === this.mode) return;
    const cam = this.camera;
    if (m === 'orbit') {
      const f = this.forward(tmpV);
      let t;
      if (f.y < -0.05) t = cam.position.clone().addScaledVector(f, cam.position.y / -f.y);
      else t = cam.position.clone().addScaledVector(tmpV2.set(f.x, 0, f.z).normalize(), 400).setY(0);
      this.target.copy(t).setY(0);
      const v = cam.position.clone().sub(this.target);
      this.dist = THREE.MathUtils.clamp(v.length(), 12, 12000);
      this.el = THREE.MathUtils.clamp(Math.asin(v.y / this.dist), 0.06, 1.55);
      this.az = Math.atan2(v.x, v.z);
    } else if (this.mode === 'orbit') {
      const v = this.target.clone().sub(cam.position).normalize();
      this.yaw = Math.atan2(-v.x, -v.z); this.pitch = Math.asin(THREE.MathUtils.clamp(v.y, -1, 1));
    }
    if (m === 'walk') {
      cam.position.y = 1.7; this.pitch = Math.max(-0.35, Math.min(0.2, this.pitch));
      // move out of buildings
      if (this.heightAt(cam.position.x, cam.position.z) > 0) this._escapeBuilding();
      this.wp.set(cam.position.x, 0, cam.position.z); this.wYaw = this.yaw + Math.PI; this.vel.set(0, 0, 0);
    }
    if (m === 'follow') { this.fAz = 0; this.fEl = 0.28; this.fDist = 14; }
    if (this.mode === 'follow' && m === 'fly') { /* keep current camera pose */
      const v = this.forward(tmpV);
      const d = new THREE.Vector3(); cam.getWorldDirection(d);
      this.yaw = Math.atan2(-d.x, -d.z); this.pitch = Math.asin(d.y);
    }
    this.mode = m;
    this.onChange(m);
  }
  _escapeBuilding() {
    const c = this.camera.position;
    for (let r = 2; r < 200; r += 2) for (let a = 0; a < 8; a++) {
      const x = c.x + Math.cos(a * Math.PI / 4) * r, z = c.z + Math.sin(a * Math.PI / 4) * r;
      if (this.heightAt(x, z) <= 0) { c.x = x; c.z = z; return; }
    }
  }
  animateFly(pos, yaw, pitch, dur = 2) {
    this.anim = { type: 'fly', t: 0, dur, p0: this.camera.position.clone(), p1: pos.clone(), y0: this.yaw, y1: this.yaw + Math.atan2(Math.sin(yaw - this.yaw), Math.cos(yaw - this.yaw)), q0: this.pitch, q1: pitch };
  }
  animateOrbit(target, dist, az, el, dur = 2) {
    this.anim = { type: 'orbit', t: 0, dur, t0: this.target.clone(), t1: target.clone(), d0: this.dist, d1: dist, a0: this.az, a1: this.az + Math.atan2(Math.sin(az - this.az), Math.cos(az - this.az)), e0: this.el, e1: el };
  }
  _applyOrbit() {
    const c = this.camera;
    c.position.set(this.target.x + this.dist * Math.cos(this.el) * Math.sin(this.az), this.target.y + this.dist * Math.sin(this.el), this.target.z + this.dist * Math.cos(this.el) * Math.cos(this.az));
    c.lookAt(this.target);
  }
  focusPoint(out) {
    if (this.mode === 'orbit') return out.copy(this.target);
    if (this.mode === 'follow' && this.follow) { const f = this.follow.get(); if (f) return out.copy(f.pos).setY(0); }
    const c = this.camera.position; const f = this.forward(tmpV);
    const d = f.y < -0.08 ? Math.min(c.y / -f.y, 3000) : Math.min(600 + c.y * 2, 3000);
    return out.set(c.x + f.x * d * 0.6, 0, c.z + f.z * d * 0.6);
  }
  update(dt) {
    const cam = this.camera; const K = this.keys;
    if (this.mode !== 'walk') this.walk.show = false;
    if (this.anim) {
      const A = this.anim; A.t += dt; const t = Math.min(1, A.t / A.dur); const e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      if (A.type === 'fly') {
        cam.position.lerpVectors(A.p0, A.p1, e);
        const lift = Math.sin(Math.PI * e) * Math.min(400, A.p0.distanceTo(A.p1) * 0.25);
        cam.position.y += lift;
        this.yaw = A.y0 + (A.y1 - A.y0) * e; this.pitch = A.q0 + (A.q1 - A.q0) * e;
      } else {
        this.target.lerpVectors(A.t0, A.t1, e); this.dist = A.d0 + (A.d1 - A.d0) * e; this.az = A.a0 + (A.a1 - A.a0) * e; this.el = A.e0 + (A.e1 - A.e0) * e;
      }
      if (t >= 1) this.anim = null;
    }
    const fast = K.has('ShiftLeft') || K.has('ShiftRight') ? 4 : 1;
    const slow = K.has('AltLeft') || K.has('AltRight') ? 0.25 : 1;
    let mf = 0, ms = 0, mu = 0;
    if (K.has('KeyW') || K.has('ArrowUp')) mf += 1;
    if (K.has('KeyS') || K.has('ArrowDown')) mf -= 1;
    if (K.has('KeyD') || K.has('ArrowRight')) ms += 1;
    if (K.has('KeyA') || K.has('ArrowLeft')) ms -= 1;
    if (K.has('KeyE') || K.has('Space') || K.has('PageUp')) mu += 1;
    if (K.has('KeyQ') || K.has('KeyC') || K.has('PageDown')) mu -= 1;
    const turn = (K.has('KeyJ') ? 1 : 0) - (K.has('KeyL') ? 1 : 0);
    if (this.mode === 'fly') {
      const sp = this._baseSpeed() * fast * slow;
      const f = this.forward(tmpV);
      const r = tmpV2.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
      const want = new THREE.Vector3().addScaledVector(f, mf * sp).addScaledVector(r, ms * sp).addScaledVector(UP, mu * sp);
      this.vel.lerp(want, 1 - Math.exp(-dt * 6));
      cam.position.addScaledVector(this.vel, dt);
      this.yaw += turn * dt * 1.2;
      const floor = Math.max(1.2, this.heightAt(cam.position.x, cam.position.z) + 1.5);
      if (cam.position.y < floor) cam.position.y = floor;
      if (cam.position.y > 9000) cam.position.y = 9000;
      cam.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
    } else if (this.mode === 'walk') {
      // The viewer walks as a figure seen from behind: W A S D move it relative to where the camera looks, it turns to face
      // the way it goes, and the camera stays behind its shoulder (closer where a wall is in the way; the wheel changes the
      // distance, all the way in is the view through its eyes).
      const sp = (fast > 1 ? 5.5 : 1.5) * slow, P = this.wp;
      const fx = -Math.sin(this.yaw), fz = -Math.cos(this.yaw), rx = Math.cos(this.yaw), rz = -Math.sin(this.yaw);
      const want = new THREE.Vector3(fx * mf + rx * ms, 0, fz * mf + rz * ms);
      if (want.lengthSq() > 1) want.normalize();
      want.multiplyScalar(sp);
      this.vel.lerp(want, 1 - Math.exp(-dt * 8));
      const nx = P.x + this.vel.x * dt, nz = P.z + this.vel.z * dt;
      if (this.heightAt(nx, nz) <= 0) { P.x = nx; P.z = nz; }
      else if (this.heightAt(nx, P.z) <= 0) P.x = nx;
      else if (this.heightAt(P.x, nz) <= 0) P.z = nz;
      this.yaw += turn * dt * 1.5;
      const v = Math.hypot(this.vel.x, this.vel.z), first = this.wDist < 0.6;
      if (v > 0.25) { let d = Math.atan2(this.vel.x, this.vel.z) - this.wYaw; d = Math.atan2(Math.sin(d), Math.cos(d)); this.wYaw += d * (1 - Math.exp(-dt * 10)); }
      else if (first) this.wYaw = this.yaw + Math.PI;
      const bob = v > 0.3 ? Math.sin(performance.now() * 0.0095) * 0.025 : 0;
      if (first) cam.position.set(P.x, 1.7 + bob, P.z);
      else {
        const f = this.forward(tmpV), tx = P.x + rx * 0.38, ty = 1.62, tz = P.z + rz * 0.38; let k = 1;
        for (let t = 0.15; t <= 1.001; t += 0.085) { const x = tx - f.x * this.wDist * t, y = ty - f.y * this.wDist * t, z = tz - f.z * this.wDist * t; if (y < 0.35 || this.heightAt(x, z) > y - 0.2) { k = Math.max(0.1, t - 0.085); break; } }
        this.wK = this.wK === undefined ? k : (k < this.wK ? k : this.wK + (k - this.wK) * (1 - Math.exp(-dt * 4)));
        cam.position.set(tx - f.x * this.wDist * this.wK, Math.max(0.35, ty - f.y * this.wDist * this.wK), tz - f.z * this.wDist * this.wK);
      }
      cam.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
      const W = this.walk; W.x = P.x; W.z = P.z; W.yaw = this.wYaw; W.v = v; W.run = fast > 1; W.show = !first && (this.wK === undefined || this.wDist * this.wK > 0.9);
    } else if (this.mode === 'orbit') {
      const sp = this.dist * 0.9 * fast * slow;
      const fx = -Math.sin(this.az), fz = -Math.cos(this.az);
      this.target.x += (fx * mf + Math.cos(this.az) * ms) * sp * dt;
      this.target.z += (fz * mf - Math.sin(this.az) * ms) * sp * dt;
      this.dist = THREE.MathUtils.clamp(this.dist * Math.exp(-mu * dt * 1.2), 12, 12000);
      this.az += turn * dt;
      this._applyOrbit();
      const floor = this.heightAt(cam.position.x, cam.position.z) + 2;
      if (cam.position.y < floor) cam.position.y = floor;
    } else if (this.mode === 'follow' && this.follow) {
      const f = this.follow.get();
      if (f) {
        if (!this.follow.drive) { this.fDist = THREE.MathUtils.clamp(this.fDist * Math.exp(-mf * dt * 1.2), 5, 200); this.fAz += (ms) * dt * 1.2; }       // a car driven with W A S D keeps the keys for itself
        const a = f.yaw + Math.PI + this.fAz;
        const want = new THREE.Vector3(f.pos.x + Math.sin(a) * Math.cos(this.fEl) * this.fDist, f.pos.y + 1.6 + Math.sin(this.fEl) * this.fDist, f.pos.z + Math.cos(a) * Math.cos(this.fEl) * this.fDist);
        const floor = Math.max(1.0, this.heightAt(want.x, want.z) + 1.5);
        if (want.y < floor) want.y = floor;
        const k = 1 - Math.exp(-dt * (f.stiff || 5));
        if (cam.position.distanceTo(want) > 400) cam.position.copy(want); else cam.position.lerp(want, k);
        tmpV.copy(f.pos); tmpV.y += 1.4;
        cam.lookAt(tmpV);
      }
    }
    if (this.shake > 0.002) { const s = this.shake, t = performance.now() * 0.06; cam.position.x += Math.sin(t * 1.7) * s; cam.position.y += Math.abs(Math.sin(t * 2.3)) * s * 0.6; cam.position.z += Math.cos(t * 1.3) * s; this.shake *= Math.exp(-dt * 7); } else this.shake = 0;
  }
}
