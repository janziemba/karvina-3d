// Streams the ČÚZK aerial photo (Ortofoto ČR, CC BY 4.0) onto ground and roofs.
// Up to four cascades follow the camera, each a toroidal 4 x 4 grid of 1024 px cells in one
// 4096 px render target: x = 128 m cells (0.125 m/px, built-up core only), h = 256 m cells (0.25 m/px),
// m = 512 m cells (0.5 m/px), c = 1024 m cells (1 m/px). A small overview covers the whole town.
import * as THREE from 'three';

const LEVELS = [
  { key: 'x', S: 128, maxAlt: 170 },
  { key: 'h', S: 256, maxAlt: 450 },
  { key: 'm', S: 512, maxAlt: 1600 },
  { key: 'c', S: 1024, maxAlt: 1e9 },
];

export const ORTHO_GLSL = /* glsl */`
// expects uniforms declared by patch(): uOrthoH/M/C (sampler2D), uOrthoWinH/M/C (vec4), uOrthoSlotH/M/C[16], uOrthoLow, uOrthoLowRect, uOrthoOn
vec3 srgb2lin(vec3 c){ return pow(max(c, vec3(0.)), vec3(2.2)); }
float orthoSlotOk(float slots[16], int si){ float ok = 0.; for (int k = 0; k < 16; k++) { if (k == si) ok = slots[k]; } return ok; }
bool orthoLevel(sampler2D tex, vec4 win, float slots[16], vec2 xz, inout vec4 res){
  if (win.w < 0.5) return false;
  vec2 rel = (xz - win.xy) / win.z;
  if (rel.x < 0. || rel.y < 0. || rel.x >= 1. || rel.y >= 1.) return false;
  vec2 tuv = xz / win.z; vec2 f = fract(tuv);
  ivec2 s = ivec2(floor(f * 4.));
  if (orthoSlotOk(slots, s.y * 4 + s.x) < 0.5) return false;
#ifdef ORTHO_VERTEX
  vec4 o = textureLod(tex, f, 0.0);
#else
  vec4 o = textureGrad(tex, f, dFdx(tuv), dFdy(tuv));
#endif
  if (o.a < 0.5) return false;
  // fade towards the window border so cascades blend instead of showing a seam
  vec2 e = min(rel, 1. - rel); float edge = smoothstep(0.0, 0.06, min(e.x, e.y));
  res = vec4(mix(res.rgb, srgb2lin(o.rgb), res.a > 0. ? edge : 1.), 1.);
  return edge > 0.999;
}
vec4 orthoSample(vec2 xz){
  if (uOrthoOn < 0.5) return vec4(0.);
  vec4 res = vec4(0.);
  vec2 luv = (xz - uOrthoLowRect.xy) / uOrthoLowRect.zw;
  if (luv.x >= 0. && luv.y >= 0. && luv.x <= 1. && luv.y <= 1.) {
    vec4 o = texture2D(uOrthoLow, luv);
    vec2 e = min(luv, 1. - luv) * uOrthoLowRect.zw;
    res = vec4(srgb2lin(o.rgb), smoothstep(0., 300., min(e.x, e.y)) * smoothstep(0.5, 1., o.a));
  }
  orthoLevel(uOrthoC, uOrthoWinC, uOrthoSlotC, xz, res);
  orthoLevel(uOrthoM, uOrthoWinM, uOrthoSlotM, xz, res);
  orthoLevel(uOrthoH, uOrthoWinH, uOrthoSlotH, xz, res);
  orthoLevel(uOrthoX, uOrthoWinX, uOrthoSlotX, xz, res);
  return res;
}
// The photo was flown in summer: re-grade vegetation for the current season.
float photoVeg(vec3 c){ return smoothstep(0.0, 0.025, c.g - max(c.r, c.b) * 0.97); }
vec3 gradePhoto(vec3 c, float green, float autumn, float leaf){
  float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float veg = photoVeg(c);
  float l2 = mix(lum, 0.1, 0.5);                           // no leafy crowns in the cold months: lift their dark tops to open ground
  vec3 dormant = vec3(l2 * 1.3, l2 * 1.13, l2 * 0.76);
  vec3 au = vec3(lum * 1.7, lum * 1.1, lum * 0.4);
  vec3 v = mix(c, au, autumn * leaf * 0.65);
  v = mix(v, dormant, (1. - green) * 0.8);
  return mix(c, v, veg);
}
`;

export function orthoUniformNames() {
  return ['uOrthoX', 'uOrthoH', 'uOrthoM', 'uOrthoC', 'uOrthoWinX', 'uOrthoWinH', 'uOrthoWinM', 'uOrthoWinC', 'uOrthoSlotX', 'uOrthoSlotH', 'uOrthoSlotM', 'uOrthoSlotC', 'uOrthoLow', 'uOrthoLowRect', 'uOrthoOn'];
}

export class Ortho {
  constructor(renderer, U, quality = 'high') {
    this.renderer = renderer; this.U = U; this.N = 4;
    const max = renderer.capabilities.maxTextureSize;
    this.px = max >= 4096 ? 1024 : 512;
    this.levels = LEVELS.map(l => ({ ...l, rt: null, slots: Array(16).fill(null), win: null, queue: [], loading: new Map(), available: new Set(), enabled: true }));
    const placeholder = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1); placeholder.needsUpdate = true;
    for (const l of this.levels) {
      const K = l.key.toUpperCase();
      U['uOrtho' + K] = { value: placeholder };
      U['uOrthoWin' + K] = { value: new THREE.Vector4(0, 0, 1, 0) };
      U['uOrthoSlot' + K] = { value: Array(16).fill(0) };
    }
    U.uOrthoLow = { value: placeholder };
    U.uOrthoLowRect = { value: new THREE.Vector4(0, 0, 1, 1) };
    U.uOrthoOn = { value: 0 };
    this.quadScene = new THREE.Scene();
    this.quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.quadMat = new THREE.ShaderMaterial({
      uniforms: { map: { value: null } }, depthTest: false, depthWrite: false,
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }',
      fragmentShader: 'uniform sampler2D map; varying vec2 vUv; void main(){ gl_FragColor = texture2D(map, vUv); }',
    });
    const q = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.quadMat); q.frustumCulled = false; this.quadScene.add(q);
    this.setQuality(quality);
  }
  setQuality(q) {
    this.quality = q;
    // low: 1 m/px only; medium: + 0.5 m/px; high: + 0.25 m/px and, where the copy has it, 0.125 m/px
    const on = { low: ['c'], medium: ['c', 'm'], high: ['c', 'm', 'h', 'x'] }[q] || ['c', 'm', 'h', 'x'];
    for (const l of this.levels) {
      l.enabled = on.includes(l.key);
      if (l.enabled && !l.rt && (l.key !== 'x' || l.available.size)) this.makeRT(l);       // the sharpest level only where the copy has its cells
      if (l.key === 'x' && !l.available.size) l.enabled = false;
      if (!l.enabled) { this.U['uOrthoWin' + l.key.toUpperCase()].value.w = 0; l.win = null; }
    }
  }
  makeRT(l) {
    l.rt = new THREE.WebGLRenderTarget(this.px * this.N, this.px * this.N, {
      depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter,
      wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping,
    });
    l.rt.texture.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    this.U['uOrtho' + l.key.toUpperCase()].value = l.rt.texture;
  }
  async init() {
    try {
      const res = await fetch('ortho/index.json'); if (!res.ok) return false;
      this.index = await res.json();
      const lv = this.index.levels || { c: this.index.chunks };
      for (const l of this.levels) for (const [i, j] of (lv[l.key] || [])) l.available.add(i + '_' + j);
      this.setQuality(this.quality);
      const ov = this.index.overview;
      const bm = await this.bitmap('ortho/' + ov.file);
      const t = new THREE.Texture(bm); t.flipY = false; t.colorSpace = THREE.NoColorSpace; t.generateMipmaps = true;
      t.minFilter = THREE.LinearMipmapLinearFilter; t.anisotropy = 4; t.needsUpdate = true;
      this.U.uOrthoLow.value = t;
      this.U.uOrthoLowRect.value.set(ov.i0 * 1024, ov.j0 * 1024, ov.cols * 1024, ov.rows * 1024);
      this.U.uOrthoOn.value = 1;
      return true;
    } catch (e) { console.warn('aerial photo unavailable', e); return false; }
  }
  async bitmap(url) {
    const r = await fetch(url); if (!r.ok) throw new Error(url + ' ' + r.status);
    return createImageBitmap(await r.blob(), { imageOrientation: 'none', premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  }
  update(focus, camY) {
    if (!this.index) return;
    let busy = 0; for (const l of this.levels) busy += l.loading.size;
    for (const l of this.levels) {
      if (!l.enabled) continue;
      const K = l.key.toUpperCase(), S = l.S, N = this.N;
      const W = this.U['uOrthoWin' + K].value, slotsU = this.U['uOrthoSlot' + K].value;
      if (camY > l.maxAlt) { continue; }
      const w = l.win;
      if (!w || focus.x < (w.i0 + 1) * S - S * 0.2 || focus.x > (w.i0 + 3) * S + S * 0.2 || focus.z < (w.j0 + 1) * S - S * 0.2 || focus.z > (w.j0 + 3) * S + S * 0.2) {
        const i0 = Math.floor(focus.x / S) - 1, j0 = Math.floor(focus.z / S) - 1;
        l.win = { i0, j0 }; W.set(i0 * S, j0 * S, S * N, 1);
        const want = [];
        for (let a = 0; a < N; a++) for (let b = 0; b < N; b++) {
          const ci = i0 + a, cj = j0 + b, slot = (((cj % N) + N) % N) * N + (((ci % N) + N) % N), key = ci + '_' + cj;
          if (l.slots[slot] !== key) { l.slots[slot] = null; slotsU[slot] = 0; if (l.available.has(key)) want.push({ ci, cj, slot, key, d: Math.hypot((ci + 0.5) * S - focus.x, (cj + 0.5) * S - focus.z) }); }
        }
        want.sort((p, q) => p.d - q.d); l.queue = want;
      }
    }
    // coarse cells first, so there is always something to show while the sharp ones stream in
    for (let li = this.levels.length - 1; li >= 0; li--) {
      const l = this.levels[li]; if (!l.enabled || !l.win) continue;
      const N = this.N, slotsU = this.U['uOrthoSlot' + l.key.toUpperCase()].value;
      while (l.queue.length && busy < 5) {
        const job = l.queue.shift(); if (l.loading.has(job.slot)) continue;
        l.loading.set(job.slot, job.key); busy++;
        this.bitmap(`ortho/${l.key}_${job.ci}_${job.cj}.webp`).then(bm => {
          l.loading.delete(job.slot);
          if (!l.win || job.ci < l.win.i0 || job.ci >= l.win.i0 + N || job.cj < l.win.j0 || job.cj >= l.win.j0 + N) { bm.close?.(); return; }
          this.blit(l, bm, job.slot); l.slots[job.slot] = job.key; slotsU[job.slot] = 1;
        }).catch(() => l.loading.delete(job.slot));
      }
    }
  }
  blit(l, bm, slot) {
    const t = new THREE.Texture(bm); t.flipY = false; t.colorSpace = THREE.NoColorSpace; t.generateMipmaps = false; t.minFilter = THREE.LinearFilter; t.needsUpdate = true;
    this.quadMat.uniforms.map.value = t;
    const r = this.renderer; const prevRT = r.getRenderTarget(); const prevAuto = r.autoClear;
    const sx = slot % this.N, sy = Math.floor(slot / this.N);
    l.rt.viewport.set(sx * this.px, sy * this.px, this.px, this.px);
    l.rt.scissor.set(sx * this.px, sy * this.px, this.px, this.px); l.rt.scissorTest = true;
    r.autoClear = false; r.setRenderTarget(l.rt); r.render(this.quadScene, this.quadCam);
    r.setRenderTarget(prevRT); r.autoClear = prevAuto;
    l.rt.scissorTest = false; l.rt.viewport.set(0, 0, this.px * this.N, this.px * this.N);
    t.dispose(); bm.close?.();
  }
}
