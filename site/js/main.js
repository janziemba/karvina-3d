import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { AOPass } from './ao.js';
import { buildBuildings, buildBuildingMesh, buildAreas, buildRoads, buildRails, buildTrees, buildLamps, buildStructures, dec, AREA_COUNT } from './city.js';
import { Environment, WEATHER, climateWeather, climateSnowCover, temperatureAt, applySeason } from './env.js';
import { utcToPrague, pragueToUtc, dayOfYear } from './astro.js';
import { Graph, Birds, Trains } from './life.js';
import { Traffic, Parked, People, LiveBuses, DepotBuses, Plane } from './actors.js';
import { LiveTransit } from './live.js';
import { activity, signalPlan, crossingAxes, estateZones, treeGrid, Props } from './sim.js';
import { Controls } from './controls.js';
import { Ortho } from './ortho.js';
import { foliageTexture, needleTexture, detailTexture } from './textures.js';
import { buildFurniture } from './furniture.js';
import { buildPhotoFacades } from './photos.js';
import { VEHICLE_MATS } from './vehicles.js';
import { buildDetails, buildFences } from './details.js';
import { buildGrass } from './grass.js';
import { buildGallery } from './gallery.js';
import { WaterLife } from './waterlife.js';
import { Wildlife } from './wildlife.js';
import { Sirens } from './sound.js';
import { Timetable, hhmm } from './transit.js';
import { buildBoundaries } from './boundary.js';
import { loadPanels } from './panels.js';
import { initTerrain, T, G as GY, setLift, setCloud, tessellate, terrainInfo } from './terrain.js';
import { loadPBR, loadWalls, wallUniforms, LAYERS } from './pbr.js';

const $ = (id) => document.getElementById(id);
const ldBar = $('ldBar'), ldStep = $('ldStep');
const step = (t, p) => { ldStep.textContent = t; if (p != null) ldBar.style.width = (p * 100).toFixed(1) + '%'; };
const frame = () => new Promise(r => requestAnimationFrame(() => r()));

// ---------------------------------------------------------------- persistent prefs (best effort)
const store = {
  get(k, d) { try { const v = localStorage.getItem('karvina3d.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('karvina3d.' + k, JSON.stringify(v)); } catch { } },
};

// ---------------------------------------------------------------- renderer / scene
const canvas = $('c');
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, logarithmicDepthBuffer: true, powerPreference: 'high-performance' });
} catch (e) {
  $('ldErr').textContent = 'V tomto prohlížeči není dostupné WebGL, takže 3D město nelze zobrazit.';
  throw e;
}
// a neutral curve keeps the aerial photo's own colours; the filmic one washed everything out to pastel
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.info.autoReset = false;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(60, 1, 0.3, 32000);
camera.position.set(-260, 260, 520);

const U = {
  uTime: { value: 0 }, uSnow: { value: 0 }, uWet: { value: 0 }, uNight: { value: 0 }, uLit: { value: 0 }, uLampOn: { value: 0 },
  uPool: { value: 0 }, uGreen: { value: 1 }, uDetail: { value: null }, uLeaf: { value: 1 },
  uTexD: { value: (() => { const t = new THREE.DataArrayTexture(new Uint8Array(4 * 12).fill(128), 1, 1, 12); t.needsUpdate = true; return t; })() },
  uTexN: { value: (() => { const t = new THREE.DataArrayTexture(new Uint8Array(4 * 12).fill(128), 1, 1, 12); t.needsUpdate = true; return t; })() },
  uTexAvg: { value: Array.from({ length: 12 }, () => new THREE.Color(0.2, 0.2, 0.2)) }, uTexOn: { value: 0 }, uAutumn: { value: 0 }, uLeafCol: { value: new THREE.Color('#4e7a2c') }, uBloom: { value: 0 }, uWind: { value: 0.2 },
  uPal: { value: Array.from({ length: AREA_COUNT }, () => new THREE.Color()) }, uSeason: { value: 0 },
  uIce: { value: 0 }, uRain: { value: 0 }, uSunVis: { value: 1 }, uAmb: { value: 1 },
  uSunDir: { value: new THREE.Vector3(0, 1, 0) }, uSunCol: { value: new THREE.Color() }, uSkyZen: { value: new THREE.Color() }, uSkyHor: { value: new THREE.Color() },
};

// ---------------------------------------------------------------- quality
const QUALITY = {
  low: { pr: 1, shadow: 0, bloom: false, treeNear: 300, treeFar: 2600, treeFrac: 0.55, cars: 0.6, peds: 0.5 },
  medium: { pr: 1.5, shadow: 2048, bloom: true, ao: true, treeNear: 550, treeFar: 4500, treeFrac: 0.85, cars: 0.85, peds: 0.8 },
  high: { pr: 2, shadow: 4096, bloom: true, ao: true, treeNear: 850, treeFar: 7000, treeFrac: 1, cars: 1, peds: 1 },
};
const isMobile = matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 820;
const S = {
  quality: store.get('quality2', isMobile ? 'low' : 'high'),
  timeScale: 1, paused: false,
  simUtc: Date.now(),
  weatherMode: 'auto', snowMode: 'auto', snowManual: 0,
  cars: store.get('cars', 1), peds: store.get('peds', 1), birds: store.get('birds', 1),
  trains: true, labels: store.get('labels', true), cityLine: store.get('cityLine', true), parts: store.get('parts', false), vlabels: store.get('vlabels', false), stats: false, live: store.get('live', true), realtime: true,
};

let composer, bloomPass, aoPass;
function applyQuality() {
  const q = QUALITY[S.quality];
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, q.pr));
  if (env) {
    env.shadowsOn = q.shadow > 0;
    if (q.shadow) { env.sun.shadow.mapSize.set(q.shadow, q.shadow); if (env.sun.shadow.map) { env.sun.shadow.map.dispose(); env.sun.shadow.map = null; } }
  }
  renderer.shadowMap.enabled = q.shadow > 0;
  scene.traverse(o => { if (o.material) { const m = Array.isArray(o.material) ? o.material : [o.material]; m.forEach(x => x.needsUpdate = true); } });
  resize();
  document.querySelectorAll('#quality .chip').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.q === S.quality)));
  store.set('quality2', S.quality);
  if (ortho) ortho.setQuality(S.quality);
  if (aoPass) aoPass.enabled = !!q.ao;
}
function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h; camera.updateProjectionMatrix();
  if (composer) { composer.setPixelRatio(renderer.getPixelRatio()); composer.setSize(w, h); }
}
window.addEventListener('resize', resize);

// ---------------------------------------------------------------- data loading
// binary data shipped inside a lossless greyscale PNG (bin2png.py): parse chunks, inflate, drop row filters
async function unwrapPng(buf) {
  const u8 = new Uint8Array(buf), dv = new DataView(buf); let p = 8, W = 0, H = 0; const idat = [];
  while (p < u8.length) {
    const len = dv.getUint32(p), type = String.fromCharCode(...u8.subarray(p + 4, p + 8));
    if (type === 'IHDR') { W = dv.getUint32(p + 8); H = dv.getUint32(p + 12); }
    else if (type === 'IDAT') idat.push(u8.subarray(p + 8, p + 8 + len));
    else if (type === 'IEND') break;
    p += 12 + len;
  }
  const raw = new Uint8Array(await new Response(new Blob(idat).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
  const out = new Uint8Array(W * H);
  for (let r = 0; r < H; r++) out.set(raw.subarray(r * (W + 1) + 1, (r + 1) * (W + 1)), r * W);
  const n = new DataView(out.buffer).getUint32(0, true);
  return out.slice(4, 4 + n).buffer;
}
async function loadJSON(name, onBytes) {
  const res = await fetch('data/' + name);
  if (!res.ok) throw new Error(`Could not load ${name} (${res.status})`);
  if (!res.body || !res.body.getReader) return res.json();
  const reader = res.body.getReader(); const chunks = []; let got = 0;
  for (;;) { const { done, value } = await reader.read(); if (done) break; chunks.push(value); got += value.length; onBytes(value.length); }
  const all = new Uint8Array(got); let o = 0; for (const c of chunks) { all.set(c, o); o += c.length; }
  return JSON.parse(new TextDecoder().decode(all));
}

let env, city = {}, traffic, peds, birds, trains, controls, meta, bIndex, bGrid, ortho, orthoOK = false;
const files = { 'meta.json': 0.02, 'buildings.json': 1.3, 'roads.json': 0.35, 'areas.json': 0.4, 'nature.json': 2.7, 'graphs.json': 0.65, 'furniture.json': 0.13 };
const totalMB = Object.values(files).reduce((a, b) => a + b, 0);

async function init() {
  resize();
  let loaded = 0;
  const onBytes = (n) => { loaded += n; step('Načítám mapová data', Math.min(0.45, loaded / (totalMB * 1e6) * 0.45)); };
  const tex = { foliage: foliageTexture(), needles: needleTexture(), detail: detailTexture() };
  U.uDetail.value = tex.detail;
  ortho = new Ortho(renderer, U, S.quality);
  const orthoReady = ortho.init();
  const pbrReady = loadPBR(U, S.quality === 'low' ? 512 : 1024);
  wallUniforms(U); const wallsReady = S.quality === 'low' ? null : loadWalls(U);
  const panels = loadPanels(U, Math.min(8, renderer.capabilities.getMaxAnisotropy()));          // photographed façades for the blocks of flats
  const placesReady = fetch('data/places.json').then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const transitReady = fetch('data/transit.json').then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const boundsReady = fetch('data/boundaries.json').then((r) => (r.ok ? r.json() : null)).catch(() => null);
  try { const r = await fetch('data/terrain.png'); initTerrain(r.ok ? await unwrapPng(await r.arrayBuffer()) : null); } catch { initTerrain(null); }
  const [m, B, R, A, N, G, F] = await Promise.all(Object.keys(files).map(f => loadJSON(f, onBytes)));
  meta = m; const places = await placesReady;
  step('Načítám letecké snímky', 0.46);
  orthoOK = await orthoReady;
  step('Připravuji textury povrchů', 0.465);
  city.pbr = await pbrReady;
  city.tex = tex;
  step('Rozkládám plochy a vodu', 0.47); await frame();
  city.areas = buildAreas(A, U, R.water, m.bounds);
  scene.add(city.areas.ground, city.areas.landMesh, city.areas.waterMesh);
  step('Dláždím ulice', 0.52); await frame();
  city.roads = buildRoads(R.roads, U);
  scene.add(city.roads.flatMesh, city.roads.bridgeMesh, city.roads.structMesh, city.roads.kerbMesh);
  city.rails = buildRails(R.rails, R.water, U);
  scene.add(city.rails.mesh, city.rails.bmesh, city.rails.smesh, city.rails.wmesh);
  step(`Stavím ${B.h.length.toLocaleString('cs')} budov`, 0.58); await frame();
  try {
    const r = await fetch('data/bmesh.png'); if (!r.ok) throw 0;
    city.b = buildBuildingMesh(await unwrapPng(await r.arrayBuffer()), U);
  } catch (err) { console.error('measured buildings failed', err); city.b = buildBuildings(B, U, p => ldBar.style.width = ((0.58 + p * 0.17) * 100) + '%'); }
  scene.add(city.b.group);
  bIndex = city.b.index; buildGrid();
  buildPhotoFacades(bIndex, city.b.group).then((g) => { if (g) { city.photos = g; scene.add(g); } });
  await panels.meta;                // the balconies go by the photographed façades
  if (city.b.walls) { const t0 = performance.now(); city.details = buildDetails(city.b.walls, city.b.roofAt, (x, z) => heightAt(x, z) > 0); scene.add(city.details); city.details.userData.ms = Math.round(performance.now() - t0); city.b.walls = null; }
  step(`Sázím ${(N.trees.length / 4).toLocaleString('cs')} stromů`, 0.77); await frame();
  city.trees = buildTrees(N.trees, U, city.tex);
  scene.add(city.trees.group);
  step('Rozsvěcuji pouliční lampy', 0.84); await frame();
  city.lamps = buildLamps(N.lamps, U);
  scene.add(city.lamps.mesh, city.lamps.pools);
  city.structures = buildStructures(N.structures, R.power, U);
  scene.add(city.structures);
  const shared = { inside: (x, z) => heightAt(x, z) > 0, ground: GY, places: places || undefined, bounds: m.bounds }, gDrive = new Graph(G.drive, 'drive');
  shared.plan = signalPlan(gDrive, F);
  const gWalk = new Graph(G.walk, 'walk');
  city.furniture = buildFurniture(F, U, shared.plan, places, shared.inside, gDrive, crossingAxes(F, gWalk), B); scene.add(city.furniture);
  // what the driven car can run into: tree trunks (they stop it), signs, lights and bins (they fall)
  try { shared.trees = treeGrid(N.trees); shared.props = new Props(); for (const k of city.furniture.userData.knock || []) shared.props.add(k); } catch (err) { console.error('props failed', err); }
  // flat layers (roads, markings, rail beds) get enough vertices to lie on the relief
  scene.traverse((o) => { if (o.isMesh && !o.isInstancedMesh && o.geometry.index && o.material && !o.material.isShaderMaterial && o.material.defines && o.material.defines.GROUND_LAYER && !(o.parent && o.parent.name === 'ground') && o !== city.areas.landMesh) o.geometry = tessellate(o.geometry, 7); });
  // the exact boundary of the city (shown) and the borders of its parts (hidden until asked for)
  { const BD = await boundsReady; if (BD) { bounds = buildBoundaries(BD); bounds.city.visible = S.cityLine; bounds.parts.visible = S.parts; scene.add(bounds.group); } }
  if (S.quality !== 'low') { city.grass = buildGrass(U, renderer, [city.roads.flatMesh, city.roads.kerbMesh, city.rails.mesh, city.areas.waterMesh, city.rails.wmesh], S.quality === 'high' ? 90000 : 45000); scene.add(city.grass.group); }
  city.parked = new Parked(F.parked, U, A.t.map((t, i) => (t === 5 || t === 6 || t === 27) ? dec(A.rings[i][0]) : null).filter(Boolean)); scene.add(city.parked.group);
  step('Pouštím dopravu, lidi a ptáky', 0.9); await frame();
  traffic = new Traffic(gDrive, U, 110, F, shared, 44, 12); scene.add(traffic.group);
  traffic.sim.setParking(city.parked);                              // cars drive into the parking places and out of them
  try { plane = new Plane(U); scene.add(plane.group); } catch (err) { console.error('plane failed', err); }
  // greens between the blocks of flats where children play out of school hours
  try { const ez = estateZones(B, shared.inside, gDrive); if (!shared.places) shared.places = { poi: [], zones: [] }; shared.places = { ...shared.places, zones: [...(shared.places.zones || []), ...ez] }; } catch (err) { console.error('estate greens failed', err); }
  peds = new People(gWalk, U, 320, F, shared); scene.add(peds.group);
  { const t0 = performance.now(); city.fences = buildFences(A.t, A.rings.map((r) => dec(r[0])), [gDrive, gWalk], shared.inside); scene.add(city.fences); city.fences.userData.ms = Math.round(performance.now() - t0); }
  liveBuses = new LiveBuses(U); scene.add(liveBuses.group);
  liveBounds = m.bounds;
  birds = new Birds(U, 700); scene.add(birds.mesh);
  try { waterlife = new WaterLife(city.areas.waterMesh, city.areas.waterRings); scene.add(waterlife.group); } catch (err) { console.error('water life failed', err); }
  try {
    const houses = []; for (let i = 0; i < B.kind.length; i++) if (B.kind[i] === 0) { const o = B.obb[i]; houses.push(o[0] / 10, o[1] / 10, Math.max(o[2], o[3]) / 10); }
    wildlife = new Wildlife(A, N.trees, gDrive, U, (x, z) => (waterlife && waterlife.waterAt(x, z) !== undefined) || shared.inside(x, z), city.trees, { houses, shared }); scene.add(wildlife.group); } catch (err) { console.error('wildlife failed', err); }
  trains = new Trains(new Graph(G.rail, 'rail'), U);
  Object.values(trains.meshes).forEach(x => scene.add(x));
  // buses and trains by the real timetable
  try { const td = await transitReady; if (td && td.trips && td.trips.length) { transit = new Timetable(td, gDrive, trains.g); transit.sim = traffic.sim; transit.inside = shared.inside; traffic.sim.tt = transit; transit.initDepot(); if (transit.depot && transit.depot.slots.length) { transit.depot.slots.sort((p, q) => Math.hypot(p.x - transit.depot.x, p.z - transit.depot.z) - Math.hypot(q.x - transit.depot.x, q.z - transit.depot.z)); depot = new DepotBuses(U, transit.depot.slots); scene.add(depot.group); } } } catch (err) { console.error('timetable failed', err); transit = null; if (traffic) traffic.sim.tt = null; }
  env = new Environment(scene, renderer, U);
  controls = new Controls(camera, canvas, heightAt);
  controls.pickables = city.b.group.children;
  controls.onChange = (m) => syncModeChips();
  setupComposer();
  applyQuality();
  setupUI(B, R, N);
  setupLabels();
  setupLive();
  window.__k = { T, G: GY, terrainInfo, sirens, get plane() { return plane; }, get driveCar() { return driveCar; }, get waterlife() { return waterlife; }, get wildlife() { return wildlife; }, get ortho() { return ortho; }, get live() { return live; }, get transit() { return transit; }, followTransit, followLive, setTime: (y, mo, d, h) => { S.simUtc = pragueToUtc(y, mo, d, h); S.realtime = false; }, get composer() { return composer; }, get bloomPass() { return bloomPass; }, get aoPass() { return aoPass; }, scene, camera, renderer, U, S, get env() { return env; }, controls, traffic, peds, birds, trains, city, setViewMode, setWeather, setSpeed, applyQuality };
  step('Hotovo', 1);
  // opening shot: glide in towards Masarykovo náměstí from high above
  camera.position.set(-1800, 1900, 2600);
  controls.yaw = -0.6; controls.pitch = -0.62;
  controls.animateFly(new THREE.Vector3(-260, 210, 430), -0.55, -0.36, 5.5);
  envFirst = true;
  requestAnimationFrame(loop);
  setTimeout(() => $('loader').classList.add('done'), 250);
  setTimeout(() => { $('hint').style.opacity = 0; }, 14000);
}

function setupComposer() {
  const rt = new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType, samples: 4 });
  rt.depthTexture = new THREE.DepthTexture(2, 2); rt.depthTexture.type = THREE.UnsignedIntType;
  composer = new EffectComposer(renderer, rt);
  composer.addPass(new RenderPass(scene, camera));
  aoPass = new AOPass(camera); aoPass.enabled = !!QUALITY[S.quality].ao;
  composer.addPass(aoPass);
  bloomPass = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.5, 0.55, 1.0);
  composer.addPass(bloomPass);
  composer.addPass(new OutputPass());
}

// ---------------------------------------------------------------- building lookup (collision)
function buildGrid() {
  bGrid = new Map(); const C = 40;
  bIndex.forEach((b, i) => {
    for (let x = Math.floor(b.mnx / C); x <= Math.floor(b.mxx / C); x++) for (let z = Math.floor(b.mnz / C); z <= Math.floor(b.mxz / C); z++) {
      const k = x * 100000 + z; let l = bGrid.get(k); if (!l) bGrid.set(k, l = []); l.push(i);
    }
  });
}
function pip(r, x, z) {
  let inside = false; const n = r.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = r[2 * i], zi = r[2 * i + 1], xj = r[2 * j], zj = r[2 * j + 1];
    if (((zi > z) !== (zj > z)) && (x < (xj - xi) * (z - zi) / (zj - zi) + xi)) inside = !inside;
  }
  return inside;
}
function heightAt(x, z) {
  if (!bGrid) return 0;
  const l = bGrid.get(Math.floor(x / 40) * 100000 + Math.floor(z / 40)); if (!l) return 0;
  let h = 0;
  for (const i of l) { const b = bIndex[i]; if (x < b.mnx || x > b.mxx || z < b.mnz || z > b.mxz) continue; if (b.base < 2.5 && pip(b.r, x, z)) h = Math.max(h, b.top); }
  return h;
}

// ---------------------------------------------------------------- time helpers
function local() { return utcToPrague(S.simUtc); }
const DAYS = ['ne', 'po', 'út', 'st', 'čt', 'pá', 'so'];
const MONTHS = ['ledna', 'února', 'března', 'dubna', 'května', 'června', 'července', 'srpna', 'září', 'října', 'listopadu', 'prosince'];
function pad(n) { return String(n).padStart(2, '0'); }
function fmtTime(h) { const hh = Math.floor(h), mm = Math.floor((h - hh) * 60); return pad(hh) + ':' + pad(mm); }
function seasonName(doy) { return doy < 80 || doy >= 355 ? 'zima' : doy < 172 ? 'jaro' : doy < 266 ? 'léto' : 'podzim'; }

// ---------------------------------------------------------------- UI
let curWeatherName = 'cloudy', curTemp = 5, climateSnow = 0, lastDayKey = '', lastSlot = -1;
function setupUI(B, R, N) {
  const panel = $('panel');
  const togglePanel = (open) => { const o = open ?? !panel.classList.contains('open'); panel.classList.toggle('open', o); $('bPanel').setAttribute('aria-expanded', String(o)); };
  $('bPanel').onclick = () => togglePanel();
  const help = $('help');
  const toggleHelp = (open) => help.classList.toggle('open', open ?? !help.classList.contains('open'));
  $('bModels').onclick = () => { if (!gallery) gallery = buildGallery(U, renderer, scene, [...(waterlife ? waterlife.galleryItems() : []), ...(wildlife ? wildlife.galleryItems() : [])]); gallery.toggle(); };
  $('bSound').onclick = () => { sirens.enabled = !sirens.enabled; $('bSound').setAttribute('aria-pressed', String(sirens.enabled)); $('bSound').style.opacity = sirens.enabled ? '' : '0.45'; };
  $('bHelp').onclick = () => toggleHelp(); $('bHelpClose').onclick = () => { toggleHelp(false); canvas.focus(); };
  if (!store.get('seenHelp', false)) { setTimeout(() => toggleHelp(true), 6200); store.set('seenHelp', true); }
  $('compass').onclick = () => {
    if (controls.mode === 'orbit') controls.animateOrbit(controls.target, controls.dist, 0, controls.el, 1);
    else if (controls.mode === 'fly' || controls.mode === 'walk') controls.animateFly(camera.position, 0, controls.pitch, 1);
  };
  // modes
  document.querySelectorAll('#modes .chip').forEach(b => b.onclick = () => setViewMode(b.dataset.mode));
  // go to
  const sel = $('goto');
  const gotos = buildGotos();
  sel.innerHTML = '';
  const o0 = document.createElement('option'); o0.textContent = 'Vyberte místo…'; o0.value = ''; sel.appendChild(o0);
  gotos.forEach((g, i) => { const o = document.createElement('option'); o.value = String(i); o.textContent = g.n; sel.appendChild(o); });
  sel.onchange = () => { const g = gotos[+sel.value]; if (g) flyToPlace(g); sel.value = ''; canvas.focus(); };
  // time
  const tod = $('tod');
  tod.oninput = () => { const L = local(); S.simUtc = pragueToUtc(L.year, L.month, L.day, +tod.value); S.realtime = false; };
  $('date').onchange = () => { const v = $('date').value; if (!v) return; const [y, mo, d] = v.split('-').map(Number); const L = local(); S.simUtc = pragueToUtc(y, mo - 1, d, L.hours); S.realtime = false; };
  document.querySelectorAll('#speeds .chip').forEach(b => b.onclick = () => setSpeed(+b.dataset.speed));
  $('bNow').onclick = () => { S.simUtc = Date.now(); setSpeed(1); S.realtime = true; };
  $('bPlay').onclick = () => setSpeed(S.paused ? (S.lastScale || 1) : 0);
  // weather chips
  const wbox = $('weathers');
  const addChip = (key, label) => { const b = document.createElement('button'); b.className = 'chip'; b.dataset.w = key; b.textContent = label; b.onclick = () => setWeather(key); wbox.appendChild(b); };
  addChip('auto', 'Automaticky (podnebí)');
  for (const [k, w] of Object.entries(WEATHER)) addChip(k, w.label);
  // snow
  $('snow').oninput = () => { S.snowMode = 'manual'; S.snowManual = +$('snow').value; $('snowV').textContent = Math.round(S.snowManual * 100) + '%'; };
  $('bSnowAuto').onclick = () => { S.snowMode = 'auto'; $('snowV').textContent = 'auto'; };
  // life
  const bindRange = (id, key, fmt = v => Math.round(v * 100) + '%') => { const el = $(id); el.value = S[key]; $(id + 'V').textContent = fmt(S[key]); el.oninput = () => { S[key] = +el.value; $(id + 'V').textContent = fmt(S[key]); store.set(key, S[key]); }; };
  bindRange('cars', 'cars'); bindRange('peds', 'peds'); bindRange('birds', 'birds');
  const toggleChip = (id, key, after) => { const b = $(id); b.setAttribute('aria-pressed', String(S[key])); b.onclick = () => { S[key] = !S[key]; b.setAttribute('aria-pressed', String(S[key])); store.set(key, S[key]); after && after(); }; };
  toggleChip('bTrains', 'trains', () => Object.values(trains.meshes).forEach(m => m.visible = S.trains));
  toggleChip('bLabels', 'labels', () => { $('labels').style.display = S.labels ? '' : 'none'; });
  toggleChip('bCityLine', 'cityLine', () => { if (bounds) bounds.city.visible = S.cityLine; });
  toggleChip('bParts', 'parts', () => { if (bounds) bounds.parts.visible = S.parts; });
  toggleChip('bVLabels', 'vlabels', () => {});
  toggleChip('bStats', 'stats', () => { $('stats').style.display = S.stats ? 'block' : 'none'; });
  $('labels').style.display = S.labels ? '' : 'none';
  document.querySelectorAll('#quality .chip').forEach(b => b.onclick = () => { S.quality = b.dataset.q; applyQuality(); });
  // about text
  let roadKm = 0; for (const l of city.roads.lines) { const p = l.pts; for (let i = 2; i < p.length; i += 2) roadKm += Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]); }
  const ts = meta.osm_timestamp ? new Date(meta.osm_timestamp) : null;
  $('about').textContent = `${B.h.length.toLocaleString('cs')} budov, ${Math.round(roadKm / 1000)} km ulic a cest, ${(N.trees.length / 4).toLocaleString('cs')} stromů a ${(N.lamps.length / 3).toLocaleString('cs')} pouličních lamp uvnitř hranice města Karviné.` + (ts ? ` Data OpenStreetMap k ${ts.getUTCDate()}. ${MONTHS[ts.getUTCMonth()]} ${ts.getUTCFullYear()}.` : '') + (bounds ? ` Hranice podle registru RÚIAN (${bounds.date.slice(8, 10).replace(/^0/, '')}. ${MONTHS[+bounds.date.slice(5, 7) - 1]} ${bounds.date.slice(0, 4)}).` : '') + (orthoOK ? ' Střechy a zem pokrývá letecký snímek ČÚZK (Ortofoto ČR).' : '') + (city.pbr ? ' Povrchy a listy zblízka jsou CC0 skeny z ambientCG.' : '');
  $('pSub').textContent = 'Živý 3D model · Moravskoslezský kraj';
  // keyboard shortcuts
  window.addEventListener('keydown', (e) => {
    if (e.target && ['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName)) return;
    if (e.metaKey || e.ctrlKey) return;
    const k = e.key.toLowerCase();
    const modes = ['fly', 'orbit', 'walk', 'car', 'train', 'birds', 'plane'];
    if (k >= '1' && k <= '7') setViewMode(modes[+k - 1]);
    else if (k === 'h' || k === '?') toggleHelp();
    else if (k === 'p') $('bPlay').click();
    else if (k === 'n') $('bNow').click();
    else if (k === 'escape') { toggleHelp(false); togglePanel(false); }
    else if (e.code === 'BracketRight') setSpeed(nextSpeed(1));
    else if (e.code === 'BracketLeft') setSpeed(nextSpeed(-1));
    else if (k === 'm') togglePanel();
  });
  setSpeed(1); setWeather('auto');
}
const SPEEDS = [0, 1, 60, 600, 3600];
function nextSpeed(d) { const i = SPEEDS.indexOf(S.paused ? 0 : S.timeScale); return SPEEDS[Math.max(0, Math.min(SPEEDS.length - 1, (i < 0 ? 1 : i) + d))]; }
function setSpeed(v) {
  if (v !== 1) S.realtime = false;
  if (v === 0) { if (!S.paused) S.lastScale = S.timeScale; S.paused = true; }
  else { S.paused = false; S.timeScale = v; }
  document.querySelectorAll('#speeds .chip').forEach(b => b.setAttribute('aria-pressed', String(+b.dataset.speed === (S.paused ? 0 : S.timeScale))));
  $('playIcon').setAttribute('d', S.paused ? 'M8 5v14l11-7z' : 'M7 5h4v14H7zM13 5h4v14h-4z');
}
function setWeather(key) {
  S.weatherMode = key === 'auto' ? 'auto' : 'manual';
  if (key !== 'auto') { curWeatherName = key; env.setWeather(key, false); }
  else lastSlot = -1;
  document.querySelectorAll('#weathers .chip').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.w === key)));
}
function syncModeChips() {
  const m = viewMode;
  document.querySelectorAll('#modes .chip').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.mode === m)));
  $('hint').textContent = { fly: 'Tažením se rozhlížíte · WASD let · Shift rychleji · H nápověda', orbit: 'Tažením posun · Pravým tlačítkem otáčení · Kolečkem přiblížení', walk: 'WASD chůze · Shift běh · Tažením se rozhlížíte · Kolečkem odstup kamery', car: 'Vezete se · W A S D převezmete řízení · Tažením se rozhlížíte · Kolečkem vzdálenost', plane: 'S nahoru · W dolů · A D náklon · E Q plyn · mezerník brzdy · R nový start', train: 'Vezete se · Tažením se rozhlížíte · Kolečkem vzdálenost', birds: 'Letíte s hejnem · Tažením se rozhlížíte' }[m] || '';
}
let viewMode = 'fly';
const followPos = new THREE.Vector3();
let driveCar = null;                         // the car of the 'Jízda autem' view: it drives itself until W A S D take it over
let plane = null, lastCrash = null, spShown = '';   // the airplane of the 'Letadlo' view; the last crash felt; what the speed display says
function dropDrive() { if (driveCar) { if (driveCar.manual) traffic.sim.release(driveCar); driveCar.followed = false; driveCar = null; } }
function setViewMode(m) {
  { const ae = document.activeElement; if (ae && ae.tagName === 'BUTTON' && ae.blur) ae.blur(); }      // (so that the space bar brakes instead of pressing the button again)
  const before = viewMode === 'car' ? driveCar : null;
  dropDrive();
  if (m === 'plane' && !plane) return;
  if (plane) plane.group.visible = m === 'plane';
  if (m === 'car') {
    // a car near the centre of the town (choosing the view again takes another one)
    const car = traffic.sim.carNear(0, 0, before); if (!car) return; driveCar = car;
    controls.follow = { drive: true, get: () => car.live ? { pos: followPos.set(car.x, car.y + 0.6, car.z), yaw: car.yaw, stiff: car.manual ? 9 : 6 } : null };
    controls.setMode('follow'); controls.fDist = 12; controls.fEl = 0.22;
  } else if (m === 'plane') {
    plane.reset(0, 260, Math.PI);                    // in the air south of the square, heading north over it
    controls.follow = { drive: true, get: () => ({ pos: followPos.set(plane.x, plane.y + 0.6, plane.z), yaw: plane.yaw, stiff: 5 }) };
    controls.setMode('follow'); controls.fDist = 24; controls.fEl = 0.2;
  } else if (m === 'train') {
    const tv = transit && transit.on && !liveOn ? transit.list.filter((v) => v.kind === 'train').sort((p, q) => Math.hypot(p.x - camera.position.x, p.z - camera.position.z) - Math.hypot(q.x - camera.position.x, q.z - camera.position.z))[0] : null;
    if (tv) { followTransit(tv.id); return; }
    const tr = (transit && transit.on && trains.trains.find((t) => t.kind === 'freight' && t.shown)) || trains.trains[0]; if (!tr) return;
    const a = new THREE.Vector3(), b = new THREE.Vector3();
    controls.follow = { get: () => { trains.at(tr.route, tr.s, a); trains.at(tr.route, tr.s - tr.dir * 10, b); return { pos: followPos.copy(a).setY(a.y + 2.5), yaw: Math.atan2(a.x - b.x, a.z - b.z), stiff: 4 }; } };
    controls.setMode('follow'); controls.fDist = 45; controls.fEl = 0.3;
  } else if (m === 'birds') {
    let f = birds.randomFlock();
    if (!f) { birds.update(0.01, controls.focusPoint(new THREE.Vector3()), { month: local().month, hour: local().hours, nightF: 0, rain: 0, count: 60 }); f = birds.randomFlock(); }
    if (!f) return;
    controls.follow = { get: () => ({ pos: followPos.set(f.x, f.y, f.z), yaw: Math.PI / 2 - f.head, stiff: 2.5 }) };
    controls.setMode('follow'); controls.fDist = 28; controls.fEl = 0.18;
  } else controls.setMode(m);
  viewMode = m; syncModeChips();
}
function buildGotos() {
  const out = [{ n: 'Masarykovo náměstí (Fryštát)', x: 0, z: 0, d: 260 }];
  const find = (list, re) => list.find(p => re.test(p.n));
  const P = meta.pois, L = meta.landmarks, PL = meta.places;
  const add = (label, item, d = 320) => { if (item) out.push({ n: label, x: item.x, z: item.z, d }); };
  add('Zámek Fryštát', find(P, /Zámek v Karviné/i) || find(L, /zámek Fryštát/i), 220);
  add('Šikmý kostel sv. Petra z Alkantary', find(P, /Petra z Alkantary/i), 200);
  add('Sady Bedřicha Smetany (zámecký park)', find(P, /sady Bedřicha Smetany/i), 420);
  add('Lázně Darkov', find(PL, /^Lázně Darkov$/), 450);
  add('Lázeňský park', find(P, /^Lázeňský park$/), 380);
  add('Karvinské moře', find(P, /Karvinské moře/i), 600);
  add('Městský stadion', find(P, /Městský stadion/i), 300);
  add('Městský dům kultury', find(P, /Městský dům kultury/i), 260);
  for (const nm of ['Nové Město', 'Mizerov', 'Hranice', 'Ráj', 'Staré Město', 'Doly', 'Darkov', 'Louky', 'Fryštát']) add(nm, find(PL, new RegExp('^' + nm + '$')), 700);
  return out;
}
function flyToPlace(g) {
  const t = new THREE.Vector3(g.x, 0, g.z);
  if (viewMode !== 'fly' && viewMode !== 'orbit') setViewMode('fly');
  if (controls.mode === 'orbit') { controls.animateOrbit(t, g.d * 1.6, controls.az, 0.6, 3); return; }
  const yaw = controls.yaw;
  const back = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
  const pos = t.clone().addScaledVector(back, g.d * 1.2); pos.y = g.d * 0.7;
  const dir = t.clone().sub(pos); const pitch = Math.atan2(dir.y, Math.hypot(dir.x, dir.z));
  controls.animateFly(pos, yaw, pitch, 3.2);
}

// ---------------------------------------------------------------- live public transport
let transit = null, depot = null, bounds = null;
let live = null, liveBuses = null, liveOn = false, liveAvail = false, liveBounds = null, liveEls = new Map(), liveT = 0, liveMsg = '', liveOpen = false;
const liveV = new THREE.Vector3();
async function setupLive() {
  $('liveBox').style.display = transit ? '' : 'none';
  $('liveChip').onclick = () => { liveOpen = !liveOpen; liveT = 0; };
  $('liveList').onclick = (e) => {
    const row = e.target.closest('[data-id]');
    if (row) followAny(row.dataset.id);
    else if (e.target.closest('.loff')) { S.live = false; liveOpen = false; store.set('live', false); liveT = 0; }
    else if (e.target.closest('.lon')) { $('bNow').click(); S.live = true; store.set('live', true); liveT = 0; }
  };
  // only the copy on your own computer can show live vehicles: the published page may not contact other servers
  if (!/^(localhost|127\.0\.0\.1)$/.test(location.hostname)) return;
  live = new LiveTransit({ drive: traffic.sim.g, rail: trains.g, bounds: liveBounds });
  liveAvail = await live.probe();
  liveMsg = liveAvail ? '' : 'Živé polohy autobusů a vlaků potřebují nový spouštěč: zavřete jeho okno Terminálu a otevřete znovu „Start Karviná 3D“.';
  $('liveBox').style.display = '';
}
// ride along with a bus or train of the timetable
function followTransit(id) {
  const v = transit && transit.list.find((x) => x.id === id); if (!v) return;
  if (v.kind === 'train') controls.follow = { get: () => { const tr = transit.on && transit.trains.find((x) => x.id === id); return tr && tr.shown ? { pos: followPos.set(tr.x, tr.y + 2.5, tr.z), yaw: tr.yaw, stiff: 4 } : null; } };
  else { const car = v.car; controls.follow = { get: () => car.live && car.plan ? { pos: followPos.set(car.x, car.y + 1.2, car.z), yaw: car.yaw, stiff: 5 } : null }; }
  dropDrive();
  viewMode = v.kind === 'train' ? 'train' : 'car'; controls.setMode('follow'); controls.fDist = v.kind === 'train' ? 55 : 22; controls.fEl = 0.3;
}
function followAny(id) { if (liveOn) followLive(id); else followTransit(id); }
function followLive(id) {
  const v = live && live.v.get(id); if (!v) return;
  const train = v.kind === 'train';
  controls.follow = { get: () => live.v.has(id) ? { pos: followPos.set(v.x, v.y + (train ? 2.5 : 1.2), v.z), yaw: v.yaw, stiff: 4 } : null };
  dropDrive();
  viewMode = 'car'; controls.setMode('follow'); controls.fDist = train ? 55 : 22; controls.fEl = 0.3;
}
function updateLive() {
  if (!live && !transit) return;
  // the vehicles shown: the live ones, otherwise those of the timetable
  const tt = !liveOn && transit && transit.on, list = liveOn ? live.list : tt ? transit.list : [], text = (v) => liveOn ? LiveTransit.text(v) : v.text;
  const box = $('liveLabels'), W = innerWidth, H = innerHeight, seen = new Set();
  if (S.vlabels) for (const v of list) {
    if (v.kind === 'train' && !S.trains) continue;
    liveV.set(v.x, v.y + (v.kind === 'train' ? 6 : 4.6) + GY(v.x, v.z), v.z); const d = liveV.distanceTo(camera.position); if (d > 3500) continue;
    liveV.project(camera); if (liveV.z > 1 || liveV.z < -1 || Math.abs(liveV.x) > 1.05 || Math.abs(liveV.y) > 1.05) continue;
    let el = liveEls.get(v.id);
    if (!el) { el = document.createElement('div'); el.className = 'lv ' + v.kind; el.dataset.id = v.id; el.innerHTML = '<b></b><span></span>'; el.onclick = () => followAny(v.id); box.appendChild(el); liveEls.set(v.id, el); }
    const t = text(v); el.firstChild.textContent = t.head; el.lastChild.textContent = d < 700 ? ` → ${t.dest}${t.late ? ' ·' + t.late : ''}` : ''; el.classList.toggle('late', !!t.lateBad);
    el.style.transform = `translate(-50%,-100%) translate(${((liveV.x + 1) / 2 * W).toFixed(1)}px,${((1 - liveV.y) / 2 * H).toFixed(1)}px)`; seen.add(v.id);
  }
  for (const [id, el] of liveEls) if (!seen.has(id)) { el.remove(); liveEls.delete(id); }
  // the chip and the list, a few times a second
  if (performance.now() - liveT < 500) return; liveT = performance.now();
  const chip = $('liveChip'), nb = list.filter(v => v.kind === 'bus').length, nt = list.length - nb, plural = (n, a, b, c) => n === 1 ? a : n >= 2 && n <= 4 ? b : c, count = `${nb} ${plural(nb, 'autobus', 'autobusy', 'autobusů')} · ${nt} ${plural(nt, 'vlak', 'vlaky', 'vlaků')}`, arrow = liveOpen ? '▾' : '▸';
  chip.classList.toggle('on', liveOn && live.ok);
  chip.title = liveOn ? 'Živé polohy autobusů a vlaků z veřejné mapy vozidel ODIS' : 'Autobusy a vlaky jezdí podle skutečného jízdního řádu (CIS JŘ)';
  chip.textContent = liveOn ? (!live.ok ? 'Živá doprava: bez odpovědi, zkouším znovu' : `● Živě · ${count} · ${live.stamp} ${arrow}`) : tt ? `Jízdní řád ${hhmm(transit.clock)} · ${count} ${arrow}` : 'Veřejná doprava: vypnuto';
  $('liveNote').textContent = liveOn && live.err ? live.err : (liveOpen && live && !liveAvail ? liveMsg : '');
  const el = $('liveList');
  if (liveOpen) {
    const rows = [...list].sort((a, b) => (a.kind < b.kind ? 1 : a.kind > b.kind ? -1 : 0) || String(text(a).head).localeCompare(String(text(b).head), 'cs', { numeric: true }));
    el.innerHTML = '';
    for (const v of rows) { const t = text(v), r = document.createElement('button'); r.className = 'lrow' + (t.lateBad ? ' late' : ''); r.dataset.id = v.id; const b = document.createElement('b'); b.textContent = t.head; const sp = document.createElement('span'); sp.textContent = ` → ${t.dest}${t.late ? ' ·' + t.late : ''}`; r.append(b, sp); if (t.next) { const nx = document.createElement('i'); nx.textContent = ' · ' + t.next; r.appendChild(nx); } el.appendChild(r); }
    if (!rows.length) { const r = document.createElement('div'); r.className = 'lrow'; r.style.cursor = 'default'; r.textContent = liveOn ? 'Právě se nehlásí žádné vozidlo' : 'V této části města teď nejede žádný autobus ani vlak'; el.appendChild(r); }
    if (liveOn) { const off = document.createElement('button'); off.className = 'lrow loff'; off.textContent = 'Zpět na jízdní řád'; el.appendChild(off); }
    else if (live && liveAvail) { const on = document.createElement('button'); on.className = 'lrow loff lon'; on.textContent = 'Zobrazit živé polohy (nastaví čas na teď)'; el.appendChild(on); }
  } else el.innerHTML = '';
}

// ---------------------------------------------------------------- labels
let labelEls = [];
function setupLabels() {
  const box = $('labels');
  const bnd = dec(meta.boundary);
  const inCity = (x, z) => pipFlat(bnd, x, z);
  const items = [];
  for (const p of meta.places) if (['suburb', 'quarter', 'neighbourhood', 'village', 'hamlet'].includes(p.p) && inCity(p.x, p.z)) items.push({ n: p.n, x: p.x, z: p.z, y: 60, big: true });
  if (bounds) for (const p of bounds.list) items.push({ n: p.n, x: p.c[0], z: p.c[1], y: 70, big: true, part: true });
  const seen = new Set();
  const notable = (p) => p.c ? !['memorial', 'hotel'].includes(p.c) : (p.k === 6 || /zámek|kostel|kaple|nádraží|divadlo|muzeum|stadion|radnice|magistrát|nemocnice|kino|dům kultury/i.test(p.n));
  for (const p of [...meta.pois, ...meta.landmarks]) {
    if (!p.n || seen.has(p.n) || p.n.length > 46) continue;
    if (!notable(p)) continue;
    seen.add(p.n); items.push({ n: p.n, x: p.x, z: p.z, y: (p.h || 8) + 6, big: false });
  }
  for (const it of items) {
    const el = document.createElement('div'); el.className = 'lbl ' + (it.big ? 'big' : 'poi'); el.textContent = it.n; el.style.display = 'none';
    box.appendChild(el); it.el = el; it.v = new THREE.Vector3(it.x, it.y, it.z);
  }
  labelEls = items;
}
function pipFlat(r, x, z) { return pip(r, x, z); }
const lv = new THREE.Vector3();
function updateLabels() {
  if (!S.labels) return;
  const w = window.innerWidth, h = window.innerHeight; const alt = camera.position.y;
  // nearest few landmarks only, district names from higher up
  const cand = [];
  for (const it of labelEls) {
    const d = camera.position.distanceTo(it.v);
    const ok = it.part ? (S.parts && alt > 90 && d < 16000) : it.big ? (!S.parts && alt > 150 && d < 9000) : (d < 900 && d > 30);
    it.d = d;
    if (ok) cand.push(it);
  }
  const pois = cand.filter(i => !i.big).sort((a, b) => a.d - b.d).slice(0, 9);
  const vis = new Set([...cand.filter(i => i.big), ...pois]);
  const placed = [];
  const order = [...labelEls].sort((a, b) => (b.big - a.big) || (a.d - b.d));
  for (const it of order) {
    let show = vis.has(it);
    if (show) {
      lv.copy(it.v); lv.y += GY(lv.x, lv.z); lv.project(camera);
      const x = (lv.x * 0.5 + 0.5) * w, y = (-lv.y * 0.5 + 0.5) * h;
      const hw = it.n.length * (it.big ? 6.5 : 3.7) + 6, top = y - (it.big ? 26 : 20);
      if (lv.z > 1 || lv.x < -1.05 || lv.x > 1.05 || lv.y < -1.05 || lv.y > 1.05) show = false;
      else if (placed.some(r => x - hw < r[2] && x + hw > r[0] && top < r[3] && y > r[1])) show = false;
      else {
        placed.push([x - hw, top, x + hw, y]);
        it.el.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px) translate(-50%,-100%)`;
        it.el.style.opacity = it.big ? Math.min(1, (alt - 150) / 150) : Math.min(1, (900 - it.d) / 300);
      }
    }
    if (show !== it.shown) { it.el.style.display = show ? '' : 'none'; it.shown = show; }
  }
}

// ---------------------------------------------------------------- per-frame
let last = performance.now(), envFirst = false, fpsAcc = 0, fpsN = 0, hudT = 0;
const focus = new THREE.Vector3();
let act = { cars: 0.6, people: 0.6, home: 0.8, work: 0.6, shop: 0.5 };
function updateNear() {
  const c = camera.position;
  city.parked.update(c, act);
  const wm = city.structures.userData.wireMat; if (wm) wm.opacity = 0.75 * Math.max(0, Math.min(1, (700 - c.y) / 500));
}
function updateTrees() {
  const q = QUALITY[S.quality]; const c = camera.position;
  const leafy = U.uLeaf.value > 0.35;
  for (const ch of city.trees.chunks) {
    const d = Math.hypot(ch.cx - c.x, ch.cz - c.z) - 700;
    const near = d < q.treeNear, far = !near && d < q.treeFar;
    const n = Math.floor(ch.n * (near ? q.treeFrac : q.treeFrac * 0.8));
    ch.lods[0].visible = near; ch.lods[1].visible = far;
    ch.lods[0].count = n; ch.lods[1].count = n;
    ch.lods[0].castShadow = near && (ch.fam === 1 || leafy || ch.fam === 2);
  }
}
function placeName(x, z) {
  let best = null, bd = 1e12;
  for (const p of meta.places) { if (!['suburb', 'quarter', 'neighbourhood', 'village'].includes(p.p)) continue; const d = (p.x - x) ** 2 + (p.z - z) ** 2; if (d < bd) { bd = d; best = p; } }
  return best && bd < 3500 * 3500 ? best.n : 'Karviná';
}
const sirens = new Sirens();
let gallery = null, galT = 0, waterlife = null, wildlife = null; const cloudOff = [0, 0];
function loop(now) {
  requestAnimationFrame(loop);
  if (gallery && gallery.active) { if (traffic) sirens.update(0.016, [], () => '', camera, false); gallery.render(Math.min(0.1, (now - galT) / 1000 || 0.016)); galT = now; return; }
  galT = now;
  let dt = Math.min(0.1, (now - last) / 1000); last = now;
  if (S.realtime && !S.paused && S.timeScale === 1) S.simUtc = Date.now();      // the clock stays on the real time until it is changed by hand
  else if (!S.paused) S.simUtc += dt * 1000 * S.timeScale;
  U.uTime.value += dt;
  const L = local();
  const dayKey = `${L.year}-${L.month}-${L.day}`;
  if (dayKey !== lastDayKey) {
    lastDayKey = dayKey;
    applySeason(U, dayOfYear(L.year, L.month, L.day));
    climateSnow = climateSnowCover(L.year, L.month, L.day);
    $('date').value = `${L.year}-${pad(L.month + 1)}-${pad(L.day)}`;
    $('seasonTxt').textContent = seasonName(dayOfYear(L.year, L.month, L.day));
  }
  const slot = Math.floor(L.hours / 8) + L.day * 3;
  if (S.weatherMode === 'auto' && slot !== lastSlot) {
    lastSlot = slot;
    curWeatherName = climateWeather(L.year, L.month, L.day, L.hours);
    env.setWeather(curWeatherName, envFirst);
  }
  curTemp = temperatureAt(L.month, L.day, L.hours, curWeatherName);
  if (plane && viewMode === 'plane') {
    const K = controls.keys, tag = document.activeElement && document.activeElement.tagName, typing = tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA', on = (...c) => !typing && c.some((k) => K.has(k));
    if (on('KeyR')) { plane.reset(plane.x, plane.z, plane.yaw); K.delete('KeyR'); }
    // S or ↓ pulls the nose up, W or ↑ pushes it down; A D bank; E (or +) more throttle, Q (or −) less. (No Ctrl or Shift:
    // with W they would close the browser tab or open a new window.)
    plane.update(dt, { thr: (on('KeyE', 'Equal', 'NumpadAdd') ? 1 : 0) - (on('KeyQ', 'Minus', 'NumpadSubtract') ? 1 : 0), pitch: (on('KeyS', 'ArrowDown') ? 1 : 0) - (on('KeyW', 'ArrowUp') ? 1 : 0), roll: (on('KeyD', 'ArrowRight') ? 1 : 0) - (on('KeyA', 'ArrowLeft') ? 1 : 0), brake: on('Space') }, heightAt);
    if (plane.bang) { controls.shake = Math.min(0.9, plane.bang * 0.03); sirens.thud(plane.bang); plane.bang = 0; }
  }
  controls.update(dt);
  controls.focusPoint(focus);
  ortho.update(focus, camera.position.y);
  // dynamic near plane for depth precision
  const alt = Math.max(0.5, camera.position.y - heightAt(camera.position.x, camera.position.z) * 0);
  camera.near = THREE.MathUtils.clamp(alt * 0.01, 0.1, 4); camera.updateProjectionMatrix();
  env.update(dt, S.simUtc, camera, {
    timeScale: S.paused ? 0 : S.timeScale, snowMode: S.snowMode, snowManual: S.snowManual, climateSnow,
    temp: curTemp, localHours: L.hours, focus, fogScale: 1, exposure: 1, envScale: 1,
  });
  envFirst = false;
  const wday = new Date(Date.UTC(L.year, L.month, L.day)).getUTCDay();
  act = activity(L.hours, wday);
  const w = env.w; const q = QUALITY[S.quality];
  setLift(camera.position); if (city.grass) city.grass.update(camera.position); if (city.areas) city.areas.ground.userData.update(camera.position);
  if (city.details) city.details.userData.update(camera.position);
  if (city.fences) city.fences.userData.update(camera.position);
  for (const vm of VEHICLE_MATS) { if (scene.environment && vm.envMap !== scene.environment) { const first = !vm.envMap; vm.envMap = scene.environment; if (first) vm.needsUpdate = true; } vm.envMapIntensity = scene.environmentIntensity * 1.7; }
  const weatherCars = 1 - 0.25 * w.snow - 0.1 * w.rain;
  if (transit) { transit.on = !liveOn; transit.update(dt, S.simUtc + L.offset * 3600000, S.paused ? 0 : S.timeScale, focus, camera.position, U.uTime.value, { buses: !liveOn }); }
  if (driveCar) {                               // W A S D (or the arrows) drive the car of the 'Jízda autem' view
    const car = driveCar, K = controls.keys, tag = document.activeElement && document.activeElement.tagName, typing = tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA';
    if (!car.live || viewMode !== 'car') { if (car.manual) traffic.sim.release(car); driveCar = null; }
    else if (!typing) {
      const t = (K.has('KeyW') || K.has('ArrowUp') ? 1 : 0) - (K.has('KeyS') || K.has('ArrowDown') ? 1 : 0), st = (K.has('KeyD') || K.has('ArrowRight') ? 1 : 0) - (K.has('KeyA') || K.has('ArrowLeft') ? 1 : 0);
      if (!car.manual && (t || st) && !car.plan && !car.man) { traffic.sim.takeOver(car); controls.fAz = 0; }
      if (car.manual) { car.input.t = t; car.input.s = st; car.input.hb = K.has('Space') ? 1 : 0; if (K.has('KeyR')) traffic.sim.release(car); }
    }
  }
  traffic.update(dt, focus, camera.position, { density: S.cars * q.cars * act.cars * weatherCars, speedFactor: 1 - 0.35 * U.uSnow.value - 0.1 * w.rain, time: U.uTime.value, moto: curTemp > 7 && U.uSnow.value < 0.05 && w.rain < 0.6, noBus: liveOn, walker: viewMode === 'walk' && controls.walk.show ? controls.walk : null });
  { const cr = traffic.sim.shared.crash; if (cr && cr !== lastCrash) { lastCrash = cr; controls.shake = Math.min(0.5, cr.k * 0.035); sirens.thud(cr.k); } }
  const pplWeather = (1 - 0.55 * w.rain - 0.6 * w.storm) * (curTemp < -5 ? 0.6 : 1);
  peds.update(dt, focus, camera.position, { density: S.peds * q.peds * act.people * pplWeather, temp: curTemp, rain: w.rain, snow: U.uSnow.value, night: env.info.nightF, time: U.uTime.value, hours: L.hours, wday, month: L.month, busy: act.people, me: viewMode === 'walk' ? controls.walk : null });
  if (waterlife) waterlife.update(dt, camera.position, { nightF: env.info.nightF });
  if (wildlife) wildlife.update(dt, camera.position, { nightF: env.info.nightF, rain: w.rain, month: L.month });
  if (traffic) sirens.update(dt, traffic.sim.cars, (c) => traffic.sim.models[c.mi].id, camera, !S.paused);
  { const cr = S.paused ? 0 : Math.min(S.timeScale, 60); cloudOff[0] += dt * cr * (3 + 14 * w.wind); cloudOff[1] += dt * cr * (1.5 + 6 * w.wind); } setCloud(cloudOff[0] % 1e5, cloudOff[1] % 1e5, w.cloud);
  birds.update(dt, focus, { month: L.month, hour: L.hours, nightF: env.info.nightF, rain: w.rain, count: Math.round(160 * S.birds) });
  liveOn = !!(live && liveAvail && S.live && ((S.realtime && !S.paused && S.timeScale === 1) || window.__liveForce));
  if (live && liveAvail) { if (liveOn && !live.enabled) live.start(); else if (!liveOn && live.enabled) live.stop(); }
  if (liveOn) live.update(dt);
  liveBuses.update(live ? live.list : [], liveOn);
  if (depot) depot.update(transit.depot.parked === undefined ? transit.depot.slots.length : transit.depot.parked);
  if (S.trains) trains.update(dt, liveOn ? live : null, transit && transit.on ? transit : null);
  updateLive();
  updateTrees();
  updateNear();
  // bloom tuning: strong at night, subtle in daylight
  if (bloomPass) {
    const nf = env.info.nightF;
    bloomPass.strength = 0.12 + 0.55 * nf; bloomPass.threshold = 2.6 - 1.75 * nf; bloomPass.radius = 0.5;
  }
  renderer.info.reset();
  { // the speed of the car or the plane, in large figures above the hint
    let txt = '', extra = '', warn = false;
    if (viewMode === 'car' && driveCar && driveCar.live) txt = String(Math.round(Math.abs(driveCar.v) * 3.6));
    else if (viewMode === 'plane' && plane) { txt = String(Math.round(plane.v * 3.6)); warn = !plane.ground && !plane.crashed && plane.v < plane.VS * 1.12; extra = warn ? 'PÁDOVÁ RYCHLOST' : `výška ${Math.round(plane.y)} m · plyn ${Math.round(plane.thr * 100)} %`; }
    const key = txt + '|' + extra; if (key !== spShown) { spShown = key; $('speedo').hidden = !txt; $('spV').textContent = txt; const el = $('spX'); el.textContent = extra; el.className = warn ? 'warn' : ''; }
  }
  if (QUALITY[S.quality].bloom) composer.render(); else renderer.render(scene, camera);
  if (bounds) bounds.update(window.innerHeight);
  updateLabels();
  // HUD (4x per second)
  hudT -= dt; fpsAcc += dt; fpsN++;
  if (hudT <= 0) {
    hudT = 0.25;
    $('hTime').textContent = fmtTime(L.hours);
    $('hDate').textContent = `${DAYS[new Date(Date.UTC(L.year, L.month, L.day)).getUTCDay()]} ${L.day}. ${MONTHS[L.month]} ${L.year} · ${seasonName(dayOfYear(L.year, L.month, L.day))}`;
    const wl = S.weatherMode === 'auto' ? WEATHER[curWeatherName].label : WEATHER[curWeatherName].label;
    $('hWeather').textContent = `${wl} · ${Math.round(curTemp)} °C${S.weatherMode === 'auto' ? ' (obvykle)' : ''}`;
    $('hPlace').textContent = placeName(focus.x, focus.z);
    const altTxt = viewMode === 'walk' ? 'V úrovni ulice' : `Výška ${Math.round(camera.position.y)} m`;
    $('hAlt').textContent = altTxt + (S.paused ? ' · čas stojí' : S.timeScale > 1 ? ` · čas ×${S.timeScale}` : '');
    const busy = act.cars < 0.12 ? 'noc, ulice skoro prázdné' : act.cars < 0.35 ? 'klid' : act.cars < 0.75 ? 'běžný provoz' : 'špička';
    $('hLife').textContent = `${traffic.active} aut · ${peds.active} lidí v okolí · ${busy}`;
    if (driveCar && viewMode === 'car') $('hint').textContent = driveCar.manual ? 'Řídíte · W plyn · S brzda a zpátečka · A D volant · mezerník ruční brzda · R jede zase samo' : 'Vezete se · W A S D převezmete řízení · Tažením se rozhlížíte · Kolečkem vzdálenost';
    if (plane && viewMode === 'plane') $('hint').textContent = plane.crashed ? `Havárie (${plane.why}) · R nový start` : plane.ground ? 'Na zemi · E plyn · při 90 km/h přitáhněte S · A D zatáčení · mezerník brzdy' : 'S nahoru · W dolů · A D náklon · E Q plyn · mezerník brzdy · R nový start';
    if (document.activeElement !== $('tod')) $('tod').value = L.hours.toFixed(2);
    $('todV').textContent = fmtTime(L.hours);
    if (S.snowMode === 'auto') $('snow').value = env.snowCover.toFixed(2);
    const d = new THREE.Vector3(); camera.getWorldDirection(d);
    $('needle').setAttribute('transform', `rotate(${(Math.atan2(d.x, -d.z) * -180 / Math.PI).toFixed(1)})`);
    if (S.stats) { const info = renderer.info; $('stats').textContent = `${Math.round(fpsN / fpsAcc)} fps · ${info.render.calls} vykreslení · ${(info.render.triangles / 1e6).toFixed(2)} mil. trojúhelníků · ${traffic.active} aut · ${peds.active} lidí · ${birds.count} ptáků`; }
    fpsAcc = 0; fpsN = 0;
  }
}

init().catch(err => { console.error(err); $('ldErr').textContent = 'Při stavbě města se něco pokazilo: ' + (err && err.message ? err.message : err); });
