// Sky, sun/moon light, fog, clouds, precipitation, seasons and climate-driven weather.
import * as THREE from 'three';
import { GLSL_NOISE, ORDER } from './city.js';
import { sunPosition, moonPosition, moonPhase, dirFromAltAz, utcToPrague, dayOfYear } from './astro.js';

export const LAT = 49.85415, LON = 18.54140;

export const WEATHER = {
  clear: { cloud: 0.04, rain: 0, snow: 0, fog: 0, wind: 0.12, storm: 0, label: 'Jasno' },
  fair: { cloud: 0.38, rain: 0, snow: 0, fog: 0, wind: 0.22, storm: 0, label: 'Polojasno' },
  cloudy: { cloud: 0.72, rain: 0, snow: 0, fog: 0, wind: 0.32, storm: 0, label: 'Oblačno' },
  overcast: { cloud: 1.0, rain: 0, snow: 0, fog: 0.15, wind: 0.28, storm: 0, label: 'Zataženo' },
  fog: { cloud: 0.9, rain: 0, snow: 0, fog: 1, wind: 0.04, storm: 0, label: 'Mlha' },
  rain: { cloud: 1.0, rain: 0.65, snow: 0, fog: 0.25, wind: 0.42, storm: 0, label: 'Déšť' },
  storm: { cloud: 1.0, rain: 1.0, snow: 0, fog: 0.3, wind: 0.95, storm: 1, label: 'Bouřka' },
  snow: { cloud: 1.0, rain: 0, snow: 0.7, fog: 0.3, wind: 0.25, storm: 0, label: 'Sněžení' },
  blizzard: { cloud: 1.0, rain: 0, snow: 1.0, fog: 0.6, wind: 0.85, storm: 0, label: 'Husté sněžení' },
};

// Karviná/Ostrava-area climate normals (approx.), month 0..11
const MEAN_T = [-1.6, -0.6, 3.2, 8.6, 13.6, 16.8, 18.7, 18.3, 13.9, 9.0, 4.0, 0.0];
const PROB = { // clear fair cloudy overcast fog rain storm snow
  w: [0.08, 0.12, 0.2, 0.3, 0.11, 0.05, 0, 0.14],
  m: [0.1, 0.2, 0.25, 0.2, 0.05, 0.12, 0, 0.08],
  a: [0.15, 0.27, 0.25, 0.12, 0.03, 0.15, 0.02, 0.01],
  s: [0.2, 0.32, 0.2, 0.08, 0.02, 0.09, 0.09, 0],
  sep: [0.2, 0.3, 0.2, 0.1, 0.07, 0.1, 0.03, 0],
  o: [0.12, 0.2, 0.22, 0.2, 0.12, 0.14, 0, 0],
  n: [0.06, 0.1, 0.2, 0.34, 0.16, 0.1, 0, 0.04],
};
const MONTH_PROB = [PROB.w, PROB.w, PROB.m, PROB.a, PROB.s, PROB.s, PROB.s, PROB.s, PROB.sep, PROB.o, PROB.n, PROB.w];
const KEYS = ['clear', 'fair', 'cloudy', 'overcast', 'fog', 'rain', 'storm', 'snow'];
function hashNum(n) { let x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); }
export function climateWeather(year, month, day, hours) {
  const slot = Math.floor(hours / 8); // three weather spells a day
  const base = Date.UTC(year, month, day) / 86400000;
  const pick = (d, s) => {
    const r = hashNum(d * 3 + s);
    const p = MONTH_PROB[new Date(d * 86400000).getUTCMonth()];
    let acc = 0; for (let i = 0; i < p.length; i++) { acc += p[i]; if (r < acc) return KEYS[i]; }
    return 'cloudy';
  };
  // spells persist: 60% chance the spell continues from previous slot
  let w = pick(base, slot);
  if (hashNum(base * 7 + slot) < 0.6 && slot > 0) w = pick(base, slot - 1);
  // a lot of rain in winter cold turns to snow and vice versa
  const t = temperatureAt(month, day, hours, w);
  if (w === 'rain' && t < 0.5) w = 'snow';
  if (w === 'snow' && t > 2.5) w = 'rain';
  if (w === 'storm' && t < 12) w = 'rain';
  return w;
}
export function temperatureAt(month, day, hours, w) {
  const m0 = MEAN_T[month], m1 = MEAN_T[(month + 1) % 12], mp = MEAN_T[(month + 11) % 12];
  const f = day / 31;
  let t = f < 0.5 ? mp + (m0 - mp) * (f + 0.5) : m0 + (m1 - m0) * (f - 0.5);
  const amp = (w === 'clear' || w === 'fair') ? 5.5 : (w === 'overcast' || w === 'fog' || w === 'rain' || w === 'snow') ? 2 : 3.5;
  t += amp * Math.cos((hours - 15) / 24 * Math.PI * 2);
  if (w === 'snow' || w === 'blizzard') t = Math.min(t, 0.5);
  return t;
}
// snow cover estimated from the last days of simulated weather
export function climateSnowCover(year, month, day) {
  let cover = 0;
  for (let k = 6; k >= 0; k--) {
    const d = new Date(Date.UTC(year, month, day - k));
    for (let s = 0; s < 3; s++) {
      const w = climateWeather(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), s * 8 + 4);
      const t = temperatureAt(d.getUTCMonth(), d.getUTCDate(), s * 8 + 12, w);
      if (w === 'snow' || w === 'blizzard') cover = Math.min(1, cover + 0.35);
      else if (t > 3) cover = Math.max(0, cover - 0.2 * (t - 2) / 4);
      else if (w === 'rain') cover = Math.max(0, cover - 0.25);
    }
  }
  return cover;
}

// ---------------------------------------------------------------- seasonal vegetation
function ramp(x, a, b) { return Math.max(0, Math.min(1, (x - a) / (b - a))); }
export function seasonParams(doy) {
  const leaf = doy < 95 ? 0 : doy < 135 ? ramp(doy, 95, 135) : doy < 288 ? 1 : doy < 322 ? 1 - ramp(doy, 288, 322) : 0;
  const autumn = doy < 250 ? 0 : ramp(doy, 255, 300);
  const bloom = Math.max(0, 1 - Math.abs(doy - 120) / 16);
  const green = doy < 75 ? 0 : doy < 120 ? ramp(doy, 75, 120) : doy < 290 ? 1 : doy < 335 ? 1 - ramp(doy, 290, 335) : 0;
  return { leaf, autumn, bloom, green };
}
const SPRING = new THREE.Color('#86b54a'), SUMMER = new THREE.Color('#4e7a2c'), LATE = new THREE.Color('#5d7a30');
// [lush, dormant]
const PAL = [
  ['#6a8648', '#6c6d52'], ['#7a9a46', '#5e5844'], ['#78924c', '#7a7650'], ['#68904a', '#6f7350'], ['#2e4722', '#4a3f2f'],
  ['#7a7872', '#7a7872'], ['#82807c', '#82807c'], ['#6e665c', '#6e665c'], ['#5f8040', '#66684e'], ['#6d8a42', '#605a44'],
  ['#6a9040', '#6a6a4c'], ['#7a705e', '#7a705e'], ['#7b7658', '#6e6650'], ['#857a64', '#857a64'], ['#5a7040', '#5e5a42'],
  ['#5a7448', '#5a5c48'], ['#c2b28a', '#c2b28a'], ['#5e9042', '#66704c'], ['#62883e', '#646a4a'], ['#529040', '#5a7a44'],
  ['#9a8a6a', '#9a8a6a'], ['#48484a', '#48484a'], ['#7a7670', '#7a7670'], ['#3a5a6a', '#3a5a6a'], ['#6a6864', '#6a6864'],
  ['#a5553e', '#a5553e'], ['#4a8aa8', '#4a8aa8'], ['#6a864c', '#6a6c50'], ['#6c8446', '#6a684c'], ['#777777', '#777777'],
].map(([a, b]) => [new THREE.Color(a), new THREE.Color(b)]);
const FIELD = [[0, '#5a5640'], [80, '#6a6a44'], [110, '#7aa046'], [160, '#8aa84a'], [180, '#c7ad5e'], [215, '#cdb46a'], [235, '#b9a77a'], [260, '#6e5a42'], [300, '#6a6042'], [366, '#5a5640']].map(([d, c]) => [d, new THREE.Color(c)]);

export function applySeason(U, doy) {
  const s = seasonParams(doy);
  U.uLeaf.value = s.leaf; U.uAutumn.value = s.autumn; U.uBloom.value = s.bloom; if (U.uGreen) U.uGreen.value = s.green;
  const lc = U.uLeafCol.value;
  if (doy < 160) lc.copy(SPRING).lerp(SUMMER, ramp(doy, 120, 160)); else lc.copy(SUMMER).lerp(LATE, ramp(doy, 200, 250));
  for (let i = 0; i < PAL.length; i++) U.uPal.value[i].copy(PAL[i][1]).lerp(PAL[i][0], s.green);
  // farmland follows crop calendar
  for (let k = 0; k < FIELD.length - 1; k++) if (doy >= FIELD[k][0] && doy < FIELD[k + 1][0]) {
    U.uPal.value[1].copy(FIELD[k][1]).lerp(FIELD[k + 1][1], ramp(doy, FIELD[k][0], FIELD[k + 1][0]));
  }
  return s;
}

// ---------------------------------------------------------------- sky colour keys by sun altitude (deg)
const SKY_KEYS = [
  [-18, '#020409', '#05080f', '#000000'],
  [-12, '#040916', '#0b1226', '#120c18'],
  [-7, '#0a1530', '#2a2a48', '#4a2a2c'],
  [-3, '#16264c', '#7a4a4c', '#c0563a'],
  [0, '#24407a', '#d07a56', '#ff7a3a'],
  [3, '#30548f', '#e6a274', '#ff9a50'],
  [7, '#3a64a8', '#e6c4a2', '#ffc080'],
  [14, '#3b6db6', '#c4d4e4', '#fff0d8'],
  [30, '#3367bc', '#b2cae6', '#ffffff'],
  [70, '#2a5ebb', '#a6c4ea', '#ffffff'],
].map(([a, z, h, g]) => [a, new THREE.Color(z), new THREE.Color(h), new THREE.Color(g)]);
function skyKey(alt, out) {
  let i = 0; while (i < SKY_KEYS.length - 2 && alt > SKY_KEYS[i + 1][0]) i++;
  const a = SKY_KEYS[i], b = SKY_KEYS[i + 1];
  const t = Math.max(0, Math.min(1, (alt - a[0]) / (b[0] - a[0])));
  out.zen.copy(a[1]).lerp(b[1], t); out.hor.copy(a[2]).lerp(b[2], t); out.glow.copy(a[3]).lerp(b[3], t);
}

// ---------------------------------------------------------------- sky dome
function makeSky(U) {
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false,
    uniforms: {
      uSunDir: U.uSunDir, uMoonDir: { value: new THREE.Vector3(0, 1, 0) }, uMoonPhase: { value: 0.5 },
      uZen: U.uSkyZen, uHor: U.uSkyHor, uGlow: { value: new THREE.Color() }, uCloud: { value: 0 }, uCloudCol: { value: new THREE.Color() },
      uCloudDark: { value: new THREE.Color() }, uWindOff: { value: new THREE.Vector2() }, uStars: { value: 0 }, uSunVis: U.uSunVis, uTime: U.uTime,
      uFlash: { value: 0 }, uGround: { value: new THREE.Color() }, uMoonVis: { value: 0 },
    },
    vertexShader: `varying vec3 vDir; void main(){ vDir = position; vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.); gl_Position = p.xyww; }`,
    fragmentShader: /* glsl */`
      uniform vec3 uSunDir, uMoonDir, uZen, uHor, uGlow, uCloudCol, uCloudDark, uGround; uniform vec2 uWindOff;
      uniform float uMoonPhase, uCloud, uStars, uSunVis, uTime, uFlash, uMoonVis;
      varying vec3 vDir;
      ${GLSL_NOISE}
      float fbm5(vec2 p){ float s=0., a=.5; for(int i=0;i<5;i++){ s+=a*vnoise(p); p=p*2.07+11.3; a*=.5; } return s; }
      void main(){
        vec3 d = normalize(vDir);
        float h = max(d.y, 0.);
        vec3 col = mix(uHor, uZen, pow(h, 0.42));
        float cs = dot(d, uSunDir);
        vec2 dh = normalize(d.xz + 1e-5), sh = normalize(uSunDir.xz + 1e-5);
        float azm = max(dot(dh, sh), 0.);
        float band = exp(-h * 9.) * pow(azm, 2.5);
        col += uGlow * (band * 0.55 + pow(max(cs, 0.), 6.) * 0.35 + pow(max(cs, 0.), 60.) * 0.6) * (1. - 0.85 * uCloud);
        // stars
        if (uStars > 0.01) {
          vec3 q = d * 220.; vec3 cell = floor(q); vec3 f = fract(q) - 0.5;
          float r = hash13(cell);
          float star = step(0.9965, r) * smoothstep(0.22, 0.0, length(f));
          float tw = 0.7 + 0.3 * sin(uTime * (2. + r * 5.) + r * 100.);
          col += vec3(0.9, 0.93, 1.0) * star * tw * uStars * (1. - uCloud) * smoothstep(0.0, 0.25, d.y) * (0.5 + 2. * fract(r * 1000.));
        }
        // moon
        float mc = dot(d, uMoonDir);
        if (mc > 0.9995 && uMoonVis > 0.) {
          vec3 right = normalize(cross(uMoonDir, vec3(0., 1., 0.)) + 1e-5); vec3 up = cross(right, uMoonDir);
          vec2 uv = vec2(dot(d, right), dot(d, up)) / 0.0105;
          float rr = length(uv);
          if (rr < 1.) {
            vec3 N = vec3(uv, sqrt(1. - rr * rr));
            float a = uMoonPhase * 6.28318;
            vec3 L = vec3(sin(a), 0., -cos(a));
            float lit = smoothstep(-0.05, 0.1, dot(N, L));
            float mare = 0.8 + 0.2 * vnoise(uv * 3.5 + 4.);
            col += vec3(0.95, 0.93, 0.86) * (0.03 + lit * mare * 1.4) * uMoonVis * (1. - uCloud * 0.9);
          }
        }
        // sun disc
        col += vec3(1.0, 0.95, 0.85) * smoothstep(0.99985, 0.99995, cs) * 18. * uSunVis * (1. - uCloud);
        // clouds
        if (d.y > 0.) {
          vec2 p = d.xz / (d.y + 0.06) * 0.9 + uWindOff;
          float n = fbm5(p * 0.85);
          float n2 = vnoise(p * 5.);
          float cov = uCloud;
          float dens = smoothstep(1.02 - cov * 1.02, 1.22 - cov * 0.92, n + 0.12 * cov);
          dens *= smoothstep(0.0, 0.09, d.y);
          float lightSide = pow(max(cs, 0.), 3.);
          vec3 cc = mix(uCloudDark, uCloudCol, clamp(0.45 + 0.6 * (n - 0.45) + 0.3 * lightSide, 0., 1.)) * (0.9 + 0.2 * n2);
          cc += uGlow * band * 0.6 * (1. - cov);
          col = mix(col, cc, dens * (0.6 + 0.4 * cov));
        }
        // below horizon blends to ground haze
        col = mix(col, uGround, smoothstep(0.0, -0.08, d.y));
        col += vec3(0.75, 0.8, 1.0) * uFlash;
        gl_FragColor = vec4(col, 1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), mat);
  mesh.scale.setScalar(15000);
  mesh.renderOrder = ORDER.sky; mesh.frustumCulled = false;
  return mesh;
}

// ---------------------------------------------------------------- precipitation
function makeRain(U) {
  const N = 16000;
  const off = new Float32Array(N * 2 * 3), end = new Float32Array(N * 2);
  for (let i = 0; i < N; i++) {
    const x = Math.random(), y = Math.random(), z = Math.random();
    off.set([x, y, z, x, y, z], i * 6); end[i * 2] = 0; end[i * 2 + 1] = 1;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(off, 3));
  g.setAttribute('aEnd', new THREE.BufferAttribute(end, 1));
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, fog: false,
    uniforms: { uCam: { value: new THREE.Vector3() }, uTime: U.uTime, uWindV: { value: new THREE.Vector3() }, uLight: { value: 1 }, uBox: { value: new THREE.Vector3(90, 60, 90) } },
    vertexShader: `#include <common>
      #include <logdepthbuf_pars_vertex>
      uniform vec3 uCam, uWindV, uBox; uniform float uTime; attribute float aEnd; varying float vA;
      void main(){ vec3 vel = vec3(uWindV.x, -9.0, uWindV.z);
        vec3 p = position * uBox + vel * uTime;
        vec3 lo = uCam - uBox * 0.5; p = lo + mod(p - lo, uBox);
        p -= vel * 0.035 * aEnd;
        float dist = length(p - uCam); vA = (1. - smoothstep(20., 45., dist)) * (0.5 + 0.5 * aEnd);
        gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.);
        #include <logdepthbuf_vertex>
        }`,
    fragmentShader: `#include <logdepthbuf_pars_fragment>
      uniform float uLight; varying float vA; void main(){
      #include <logdepthbuf_fragment>
      gl_FragColor = vec4(vec3(0.75, 0.8, 0.88) * uLight, vA * 0.35);
      #include <colorspace_fragment>
      }`,
  });
  const ls = new THREE.LineSegments(g, mat); ls.frustumCulled = false; ls.renderOrder = 50;
  ls.userData.N = N;
  return ls;
}
function makeSnow(U) {
  const N = 14000;
  const off = new Float32Array(N * 3), ph = new Float32Array(N);
  for (let i = 0; i < N; i++) { off[i * 3] = Math.random(); off[i * 3 + 1] = Math.random(); off[i * 3 + 2] = Math.random(); ph[i] = Math.random() * 6.28; }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(off, 3));
  g.setAttribute('aPh', new THREE.BufferAttribute(ph, 1));
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, fog: false,
    uniforms: { uCam: { value: new THREE.Vector3() }, uTime: U.uTime, uWindV: { value: new THREE.Vector3() }, uLight: { value: 1 }, uBox: { value: new THREE.Vector3(70, 45, 70) }, uScale: { value: 400 } },
    vertexShader: `#include <common>
      #include <logdepthbuf_pars_vertex>
      uniform vec3 uCam, uWindV, uBox; uniform float uTime, uScale; attribute float aPh; varying float vA;
      void main(){ vec3 vel = vec3(uWindV.x * 0.6, -1.1 - 0.4 * fract(aPh * 7.), uWindV.z * 0.6);
        vec3 p = position * uBox + vel * uTime + vec3(sin(uTime * 0.7 + aPh) * 0.6, 0., cos(uTime * 0.6 + aPh * 1.3) * 0.6);
        vec3 lo = uCam - uBox * 0.5; p = lo + mod(p - lo, uBox);
        vec4 mv = viewMatrix * vec4(p, 1.);
        float dist = -mv.z; vA = 1. - smoothstep(18., 34., length(p - uCam));
        gl_PointSize = clamp(uScale * (0.05 + 0.04 * fract(aPh * 13.)) / max(dist, 0.5), 1., 24.);
        gl_Position = projectionMatrix * mv;
        #include <logdepthbuf_vertex>
        }`,
    fragmentShader: `#include <logdepthbuf_pars_fragment>
      uniform float uLight; varying float vA; void main(){
      #include <logdepthbuf_fragment>
      float d = length(gl_PointCoord - 0.5); float a = smoothstep(0.5, 0.15, d) * vA; gl_FragColor = vec4(vec3(1.) * uLight, a * 0.9);
      #include <colorspace_fragment>
      }`,
  });
  const pts = new THREE.Points(g, mat); pts.frustumCulled = false; pts.renderOrder = 51;
  pts.userData.N = N;
  return pts;
}

// ---------------------------------------------------------------- Environment controller
export class Environment {
  constructor(scene, renderer, U) {
    this.scene = scene; this.renderer = renderer; this.U = U;
    this.sky = makeSky(U); scene.add(this.sky);
    this.sun = new THREE.DirectionalLight(0xffffff, 3);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(4096, 4096);
    this.sun.shadow.bias = -0.0004; this.sun.shadow.normalBias = 0.6;
    this.sun.shadow.camera.near = 1; this.sun.shadow.camera.far = 6000;
    scene.add(this.sun); scene.add(this.sun.target);
    this.hemi = new THREE.HemisphereLight(0xbcd4ff, 0x4a5a3a, 1); scene.add(this.hemi);
    this.fog = new THREE.FogExp2(0xaabbcc, 0.0001); scene.fog = this.fog;
    this.rain = makeRain(U); scene.add(this.rain);
    this.snow = makeSnow(U); scene.add(this.snow);
    this.w = { cloud: 0.3, rain: 0, snow: 0, fog: 0, wind: 0.2, storm: 0 };
    this.target = { ...WEATHER.fair };
    this.wet = 0; this.snowCover = 0; this.flash = 0; this.nextFlash = 5; this.windOff = new THREE.Vector2();
    this.sk = { zen: new THREE.Color(), hor: new THREE.Color(), glow: new THREE.Color() };
    this.tmp = new THREE.Vector3(); this.moonDir = new THREE.Vector3();
    this.shadowRange = 400; this.shadowsOn = true;
    // image-based lighting from the current sky (reflections on glass, cars, wet streets)
    this.pmrem = new THREE.PMREMGenerator(renderer);
    const su = this.sky.material.uniforms;
    this.envGround = new THREE.Color();
    const envMat = new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, depthTest: false,
      uniforms: { ...su, uGround: { value: this.envGround }, uStars: { value: 0 }, uFlash: { value: 0 } },
      vertexShader: this.sky.material.vertexShader, fragmentShader: this.sky.material.fragmentShader });
    this.envScene = new THREE.Scene();
    this.envScene.add(new THREE.Mesh(new THREE.SphereGeometry(50, 32, 16), envMat));
    this.envRT = null; this.envKey = null; this.envTimer = 0;
    this.info = {};
  }
  setWeather(name, instant) {
    this.target = { ...WEATHER[name] }; this.targetName = name;
    if (instant) { Object.assign(this.w, this.target); this.wet = this.target.rain > 0 ? 0.85 : 0; }
  }
  update(dt, simUtc, camera, opts) {
    const U = this.U, w = this.w, T = this.target;
    // ---- weather smoothing
    const k = 1 - Math.exp(-dt * 0.35);
    for (const key of ['cloud', 'rain', 'snow', 'fog', 'wind', 'storm']) w[key] += (T[key] - w[key]) * k;
    const simDt = dt * Math.max(1, Math.min(opts.timeScale, 600));
    if (w.rain > 0.05) this.wet = Math.min(1, this.wet + w.rain * dt * 0.08);
    else this.wet = Math.max(0, this.wet - simDt * 0.00012 * (1 + 2 * (1 - w.cloud)));
    // snow cover
    let snowTarget = opts.snowMode === 'auto' ? opts.climateSnow : opts.snowManual;
    if (opts.snowMode === 'auto' && w.snow > 0.2) snowTarget = Math.max(snowTarget, 0.55 + 0.4 * w.snow);
    if (opts.snowMode === 'auto' && opts.temp > 4) snowTarget = Math.min(snowTarget, 0.1);
    this.snowCover += (snowTarget - this.snowCover) * (1 - Math.exp(-dt * (opts.snowMode === 'auto' ? 0.08 : 1.5)));
    U.uSnow.value = this.snowCover;
    U.uWet.value = Math.min(1, this.wet * (1 - this.snowCover * 0.7));
    U.uRain.value = w.rain; U.uWind.value = w.wind;
    U.uIce.value = Math.max(0, Math.min(1, (-opts.temp - 0.5) / 4)) * (this.snowCover > 0.2 || opts.temp < -2 ? 1 : 0.3);

    // ---- sun & moon
    const sp = sunPosition(simUtc, LAT, LON);
    const sunDir = dirFromAltAz(sp.alt, sp.az, U.uSunDir.value);
    const altDeg = sp.alt * 180 / Math.PI;
    const mp = moonPosition(simUtc, LAT, LON);
    dirFromAltAz(mp.alt, mp.az, this.moonDir);
    const phase = moonPhase(simUtc);
    const illum = 0.5 * (1 - Math.cos(phase * Math.PI * 2));
    skyKey(altDeg, this.sk);
    const cloud = w.cloud, oc = Math.pow(cloud, 1.6);
    const dayF = Math.max(0, Math.min(1, (altDeg + 4) / 14));
    const nightF = 1 - Math.max(0, Math.min(1, (altDeg + 9) / 12));
    // overcast colours
    const ocDay = new THREE.Color().setRGB(0.42, 0.45, 0.49).multiplyScalar(0.25 + 0.75 * dayF).multiplyScalar(1 - 0.45 * w.storm - 0.15 * w.rain);
    const ocNight = new THREE.Color().setRGB(0.028, 0.022, 0.02);
    const oCol = ocNight.clone().lerp(ocDay, Math.max(dayF, 0.04));
    U.uSkyZen.value.copy(this.sk.zen).lerp(oCol.clone().multiplyScalar(0.85), oc);
    U.uSkyHor.value.copy(this.sk.hor).lerp(oCol, oc);
    // light pollution glow under clouds at night
    if (nightF > 0) U.uSkyHor.value.add(new THREE.Color(0.05, 0.03, 0.018).multiplyScalar(nightF * (0.3 + cloud)));
    const sm = this.sky.material.uniforms;
    sm.uGlow.value.copy(this.sk.glow).multiplyScalar(1 - 0.8 * oc);
    sm.uCloud.value = cloud;
    const cloudLit = new THREE.Color(1, 1, 1).lerp(this.sk.glow.clone().multiplyScalar(1.1), altDeg < 8 ? 0.6 : 0.15).multiplyScalar(0.12 + 0.95 * dayF);
    sm.uCloudCol.value.copy(cloudLit).lerp(oCol.clone().multiplyScalar(1.25), oc * 0.8);
    sm.uCloudDark.value.copy(sm.uCloudCol.value).multiplyScalar(0.55 - 0.2 * w.storm);
    if (nightF > 0.5) { sm.uCloudCol.value.add(new THREE.Color(0.04, 0.028, 0.02).multiplyScalar(nightF)); }
    this.windOff.x += dt * (0.004 + 0.02 * w.wind); this.windOff.y += dt * (0.002 + 0.008 * w.wind);
    sm.uWindOff.value.copy(this.windOff);
    sm.uStars.value = Math.max(0, Math.min(1, (-altDeg - 5) / 8));
    sm.uMoonDir.value.copy(this.moonDir); sm.uMoonPhase.value = phase;
    sm.uMoonVis.value = this.moonDir.y > -0.02 ? 1 : 0;
    U.uSunVis.value = Math.max(0, Math.min(1, (altDeg + 0.5) / 3)) * (1 - oc * 0.95);

    // ---- lightning
    if (w.storm > 0.5) {
      this.nextFlash -= dt;
      if (this.nextFlash < 0) { this.flash = 1; this.nextFlash = 3 + Math.random() * 12; }
    }
    this.flash = Math.max(0, this.flash - dt * 3.5);
    const fl = this.flash > 0.6 ? this.flash : this.flash * (Math.random() > 0.5 ? 1 : 0.2);
    sm.uFlash.value = fl * 0.8;

    // ---- ground haze colour
    const fogCol = U.uSkyHor.value.clone().multiplyScalar(0.92);
    sm.uGround.value.copy(fogCol);
    this.fog.color.copy(fogCol);
    const altK = 1 / (1 + Math.max(0, camera.position.y - 40) / 220);
    const fogDen = 0.00006 + 0.00009 * cloud + (0.0003 * w.rain + 0.0011 * w.snow + 0.0026 * Math.pow(w.fog, 1.5)) * altK;
    this.fog.density = fogDen * opts.fogScale;

    // ---- direct light: sun by day, moon by night
    const sunUp = Math.max(0, Math.min(1, (altDeg + 1) / 6));
    const sunCol = new THREE.Color(1, 0.98, 0.94);
    if (altDeg < 25) sunCol.lerp(new THREE.Color(1, 0.62, 0.32), Math.pow(1 - Math.max(0, altDeg) / 25, 2.2));
    let lightDir, lightCol, lightI;
    if (sunUp > 0.001) {
      lightDir = sunDir; lightCol = sunCol; lightI = 2.8 * sunUp * (1 - 0.86 * oc) * (1 - 0.5 * w.fog);
    } else {
      lightDir = this.moonDir.y > 0.05 ? this.moonDir : this.tmp.set(0.3, 1, 0.2).normalize();
      lightCol = new THREE.Color(0.62, 0.72, 1.0);
      lightI = (this.moonDir.y > 0.05 ? 0.22 * illum : 0.0) * (1 - 0.9 * oc);
    }
    U.uSunCol.value.copy(lightCol).multiplyScalar(lightI / 3);
    this.sun.color.copy(lightCol); this.sun.intensity = lightI;
    if (this.sun.shadow) this.sun.shadow.intensity = 0.84;      // shade is lit by the sky and by everything around it, never black
    // hemisphere fill
    const hemiI = 0.14 + 1.08 * dayF * (1 - 0.2 * oc) + fl * 2.5;
    this.hemi.intensity = hemiI;
    this.hemi.color.copy(U.uSkyZen.value).lerp(U.uSkyHor.value, 0.5).lerp(new THREE.Color(1, 1, 1), 0.5 * dayF);
    if (nightF > 0.3) this.hemi.color.lerp(new THREE.Color(0.35, 0.4, 0.6), 0.5);
    // light bounced off sunlit ground and walls: without it every shaded wall turns sky-blue
    this.hemi.groundColor.set(this.snowCover > 0.4 ? 0x9a9ea6 : 0x6f6857).multiplyScalar((0.45 + 0.55 * dayF) * (1 + 0.5 * dayF * (1 - oc)));
    U.uAmb.value = 0.15 + 0.85 * dayF;
    U.uNight.value = nightF;
    U.uLampOn.value = Math.max(0, Math.min(1, (-altDeg + 2) / 6)) + (w.fog > 0.6 || w.storm > 0.5 ? 0.4 * dayF : 0);
    U.uLampOn.value = Math.min(1, U.uLampOn.value);
    U.uPool.value = U.uLampOn.value * Math.max(0, Math.min(1, (nightF - 0.15) / 0.6));
    // fraction of lit windows by local hour
    const h = opts.localHours;
    let lit = 0;
    if (h >= 16 || h < 1) lit = 0.55 - 0.1 * Math.max(0, h - 21) * (h >= 16 ? 1 : 0);
    if (h >= 22 && h < 24) lit = 0.45 - 0.1 * (h - 22);
    if (h < 5) lit = h < 1 ? 0.25 : 0.08;
    if (h >= 5 && h < 8) lit = 0.35;
    if (h >= 8 && h < 16) lit = 0.12;
    U.uLit.value = lit * Math.max(nightF, 0.25 * oc + 0.1);
    // exposure
    // the neutral curve does not lift dim scenes by itself: open up as the sun gets low, more again at night
    const lowSun = 1 - Math.max(0, Math.min(1, (altDeg - 2) / 20));
    this.renderer.toneMappingExposure = (1.0 + 0.85 * lowSun * (1 - nightF) + 1.25 * nightF + 0.3 * oc * dayF) * opts.exposure;

    // ---- shadow camera follows the view
    const cam = camera.position;
    const tgt = opts.focus;
    const range = THREE.MathUtils.clamp(Math.max(cam.y * 1.3, cam.distanceTo(tgt) * 0.75), 70, 1400);
    this.shadowRange = range;
    const sc = this.sun.shadow.camera;
    sc.left = -range; sc.right = range; sc.top = range; sc.bottom = -range;
    sc.updateProjectionMatrix();
    const texel = (2 * range) / this.sun.shadow.mapSize.x;
    const fx = Math.round(tgt.x / texel) * texel, fz = Math.round(tgt.z / texel) * texel;
    this.sun.target.position.set(fx, 0, fz);
    this.sun.position.set(fx + lightDir.x * 3000, lightDir.y * 3000, fz + lightDir.z * 3000);
    this.sun.castShadow = this.shadowsOn && lightI > 0.05 && lightDir.y > 0.03;

    // ---- sky follows camera
    this.sky.position.copy(cam);

    // ---- precipitation
    const rl = 0.25 + 0.75 * dayF;
    const ru = this.rain.material.uniforms; ru.uCam.value.copy(cam); ru.uLight.value = rl + fl;
    const wv = new THREE.Vector3(Math.cos(this.windOff.x * 9) * 4 * w.wind, 0, Math.sin(this.windOff.y * 9) * 4 * w.wind);
    ru.uWindV.value.copy(wv);
    this.rain.geometry.setDrawRange(0, Math.floor(this.rain.userData.N * Math.min(1, w.rain * 1.1)) * 2);
    this.rain.visible = w.rain > 0.02 && cam.y < 400;
    const su = this.snow.material.uniforms; su.uCam.value.copy(cam); su.uLight.value = 0.35 + 0.65 * dayF; su.uWindV.value.copy(wv).multiplyScalar(2);
    su.uScale.value = this.renderer.domElement.height * 0.5;
    this.snow.geometry.setDrawRange(0, Math.floor(this.snow.userData.N * Math.min(1, w.snow * 1.1)));
    this.snow.visible = w.snow > 0.02 && cam.y < 400;

    // refresh the environment map when the sky changed noticeably
    this.envTimer -= dt;
    const key = [altDeg, cloud, w.storm];
    const changed = !this.envKey || Math.abs(key[0] - this.envKey[0]) > 0.6 || Math.abs(key[1] - this.envKey[1]) > 0.05 || Math.abs(key[2] - this.envKey[2]) > 0.2;
    if ((changed && this.envTimer <= 0) || !this.envRT) {
      this.envTimer = 0.5; this.envKey = key;
      this.envGround.copy(fogCol).multiplyScalar(0.3);
      const rt = this.pmrem.fromScene(this.envScene, 0, 0.1, 200);
      if (this.envRT) this.envRT.dispose();
      this.envRT = rt; this.scene.environment = rt.texture;
    }
    this.scene.environmentIntensity = 0.55 * opts.envScale;

    this.info = { altDeg, nightF, dayF, cloud, illum, phase };
  }
}
