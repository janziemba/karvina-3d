// Screen-space ambient occlusion from the scene's logarithmic depth buffer.
// Darkens creases: building bases, corners, under eaves and balconies, around tree trunks and cars.
import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

const VERT = /* glsl */`varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }`;
const DEPTH = /* glsl */`
uniform sampler2D tDepth; uniform float uFar; uniform vec2 uTan;
float viewW(vec2 uv){ float d = texture2D(tDepth, uv).r; return pow(uFar + 1., d) - 1.; }
vec3 viewPos(vec2 uv, float w){ return vec3((uv * 2. - 1.) * uTan * w, -w); }
`;

const AO_FRAG = /* glsl */`
${DEPTH}
uniform vec2 uRes; uniform float uRadius;
varying vec2 vUv;
void main(){
  vec2 px = 1. / uRes;
  vec2 uv = (floor(vUv * uRes) + 0.5) * px;   // exact full-res texel centre, so position and depth agree
  float d = texture2D(tDepth, uv).r;
  if (d > 0.99999) { gl_FragColor = vec4(1.); return; }
  float w = pow(uFar + 1., d) - 1.;
  if (w > 2500.) { gl_FragColor = vec4(1.); return; }
  vec3 P = viewPos(uv, w);
  vec3 Pr = viewPos(uv + vec2(px.x, 0.), viewW(uv + vec2(px.x, 0.))), Pl = viewPos(uv - vec2(px.x, 0.), viewW(uv - vec2(px.x, 0.)));
  vec3 Pu = viewPos(uv + vec2(0., px.y), viewW(uv + vec2(0., px.y))), Pd = viewPos(uv - vec2(0., px.y), viewW(uv - vec2(0., px.y)));
  vec3 dx = abs(Pr.z - P.z) < abs(P.z - Pl.z) ? Pr - P : P - Pl;
  vec3 dy = abs(Pu.z - P.z) < abs(P.z - Pd.z) ? Pu - P : P - Pd;
  vec3 N = normalize(cross(dx, dy));
  if (dot(N, P) > 0.) N = -N;
  float rnd = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  vec3 T = normalize(abs(N.y) < 0.9 ? cross(N, vec3(0., 1., 0.)) : cross(N, vec3(1., 0., 0.)));
  vec3 B = cross(N, T);
  float a0 = rnd * 6.2831853;
  float R = uRadius * clamp(w * 0.012, 1., 8.);
  float occ = 0.;
  const int K = 12;
  for (int i = 0; i < K; i++) {
    float fi = (float(i) + 0.5) / float(K);
    float ang = a0 + float(i) * 2.39996323;
    float ct = sqrt(1. - fi), st = sqrt(fi);              // cosine-weighted hemisphere
    vec3 dir = (T * cos(ang) + B * sin(ang)) * st + N * ct;
    float sc = mix(0.12, 1., fract(fi * 7.31 + rnd));
    vec3 S = P + dir * R * sc * sc;
    vec2 suv = (S.xy / -S.z) / uTan * 0.5 + 0.5;
    if (suv.x < 0. || suv.x > 1. || suv.y < 0. || suv.y > 1.) continue;
    suv = (floor(suv * uRes) + 0.5) * px;
    float sw = viewW(suv);
    // the surface seen at the sample's pixel, compared with the plane through P: only real bumps occlude
    vec3 Q = viewPos(suv, sw);
    float above = dot(Q - P, N);
    float range = smoothstep(0., 1., R / max(length(Q - P), 1e-3));
    occ += step(sw, -S.z - 0.03 * R) * step(0.06 * R + 0.002 * w, above) * range;
  }
  float ao = 1. - occ / float(K);
  gl_FragColor = vec4(ao, 0., 0., 1.);
}`;

const COMP_FRAG = /* glsl */`
${DEPTH}
uniform sampler2D tDiffuse, tAO; uniform vec2 uAoTexel; uniform float uStrength;
varying vec2 vUv;
void main(){
  vec4 col = texture2D(tDiffuse, vUv);
  float w0 = viewW(vUv);
  float ao = 0., ws = 0.;
  for (int y = 0; y < 3; y++) for (int x = 0; x < 3; x++) {
    vec2 o = vec2(float(x) - 1., float(y) - 1.) * uAoTexel * 1.25;
    float wz = viewW(vUv + o);
    float wt = 1. / (1. + abs(wz - w0) / (0.02 * w0 + 0.05));
    ao += texture2D(tAO, vUv + o).r * wt; ws += wt;
  }
  ao = ao / max(ws, 1e-4);
  ao = mix(ao, 1., smoothstep(700., 2500., w0));
  col.rgb *= mix(1., ao, uStrength);
  gl_FragColor = col;
}`;

export class AOPass extends Pass {
  constructor(camera) {
    super();
    this.camera = camera; this.needsSwap = true; this.strength = 0.9;
    this.aoRT = new THREE.WebGLRenderTarget(2, 2, { type: THREE.UnsignedByteType, depthBuffer: false });
    const common = { tDepth: { value: null }, uFar: { value: camera.far }, uTan: { value: new THREE.Vector2(1, 1) } };
    this.aoMat = new THREE.ShaderMaterial({ uniforms: { ...common, uRes: { value: new THREE.Vector2(2, 2) }, uRadius: { value: 2.0 } }, vertexShader: VERT, fragmentShader: AO_FRAG, depthTest: false, depthWrite: false });
    this.compMat = new THREE.ShaderMaterial({ uniforms: { ...common, tDiffuse: { value: null }, tAO: { value: null }, uAoTexel: { value: new THREE.Vector2() }, uStrength: { value: 0.75 } }, vertexShader: VERT, fragmentShader: COMP_FRAG, depthTest: false, depthWrite: false });
    this.q1 = new FullScreenQuad(this.aoMat); this.q2 = new FullScreenQuad(this.compMat);
  }
  setSize(w, h) {
    this.aoRT.setSize(Math.max(1, Math.ceil(w / 2)), Math.max(1, Math.ceil(h / 2)));
    this.aoMat.uniforms.uRes.value.set(w, h);
    this.compMat.uniforms.uAoTexel.value.set(1 / Math.max(1, Math.ceil(w / 2)), 1 / Math.max(1, Math.ceil(h / 2)));
  }
  render(renderer, writeBuffer, readBuffer) {
    const depth = readBuffer.depthTexture;
    const cam = this.camera;
    const ty = Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2);
    for (const m of [this.aoMat, this.compMat]) {
      m.uniforms.tDepth.value = depth; m.uniforms.uFar.value = cam.far; m.uniforms.uTan.value.set(ty * cam.aspect, ty);
    }
    renderer.setRenderTarget(this.aoRT); this.q1.render(renderer);
    this.compMat.uniforms.tDiffuse.value = readBuffer.texture; this.compMat.uniforms.tAO.value = this.aoRT.texture;
    this.compMat.uniforms.uStrength.value = this.strength;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    this.q2.render(renderer);
  }
  dispose() { this.aoRT.dispose(); this.aoMat.dispose(); this.compMat.dispose(); this.q1.dispose(); this.q2.dispose(); }
}
