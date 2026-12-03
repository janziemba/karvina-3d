// Karviná 3D, real view: Google's photorealistic 3D city (Maps JavaScript API, Map3DElement)
// with simulated traffic, pedestrians, trains and birds on OpenStreetMap streets, plus
// time of day and weather drawn as light and precipitation layers over the photo.
import { Graph, chooseNext } from './life.js';
import { TrafficSim, CrowdSim, activity } from './sim.js';
import { LiveTransit } from './live.js';
import { PEOPLE, PAL } from './people.js';
import { sunPosition, pragueToUtc, utcToPrague } from './astro.js';
import { WEATHER, climateWeather, temperatureAt, climateSnowCover } from './env.js';

const LAT0 = 49.85415, LON0 = 18.54140, R = 6378137;
const KX = R * Math.cos(LAT0 * Math.PI / 180) * Math.PI / 180, KZ = R * Math.PI / 180;
const toLL = (x, z) => ({ lat: LAT0 - z / KZ, lng: LON0 + x / KX });
const toXZ = (lat, lng) => ({ x: (lng - LON0) * KX, z: -(lat - LAT0) * KZ });
const $ = (id) => document.getElementById(id);
const store = {
  get(k, d) { try { const v = localStorage.getItem('karvina3d.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('karvina3d.' + k, JSON.stringify(v)); } catch { } },
};
const msg = (t, ms = 6000) => { const m = $('msg'); m.textContent = t; m.style.display = 'block'; clearTimeout(msg.t); if (ms) msg.t = setTimeout(() => m.style.display = 'none', ms); };

const S = {
  simUtc: Date.now(), realtime: true, live: store.get('live', true), speed: store.get('rspeed', 1), weather: 'auto', snow: -0.05,
  cars: store.get('rcars3', 12), peds: store.get('rpeds', 30), birds: store.get('rbirds', true), trains: store.get('rtrains', true),
  labels: store.get('rlabels', false), view: 'free',
};

// ---------------------------------------------------------------- Google usage guard
// Every page load is one billable map load and every elevation batch one Elevation request.
// Both stay well inside Google's monthly free allowance (5,000+ each), so the bill stays at 0 Kč.
const LIMITS = { loads: 3000, elev: 3000 };
function usage() { const m = new Date().toISOString().slice(0, 7); let u = store.get('gusage', null); if (!u || u.m !== m) u = { m, loads: 0, elev: 0 }; return u; }
function bump(kind) { const u = usage(); u[kind]++; store.set('gusage', u); return u; }
function usageText() { const u = usage(); return `Google usage this month in this browser: ${u.loads} of ${LIMITS.loads} map loads, ${u.elev} of ${LIMITS.elev} elevation requests. The view stops calling Google at these limits, which are inside Google's free monthly allowance.`; }

// ---------------------------------------------------------------- Google Maps
function apiKey() { return (window.KARVINA_CONFIG && window.KARVINA_CONFIG.googleMapsKey) || store.get('gkey', ''); }
function askKey() {
  $('keyBox').style.display = 'block'; $('keyIn').focus();
  $('keySave').onclick = () => { const v = $('keyIn').value.trim(); if (v) { store.set('gkey', v); location.reload(); } };
  $('keyIn').onkeydown = (e) => { if (e.key === 'Enter') $('keySave').click(); };
}
$('forgetKey').onclick = (e) => { e.preventDefault(); store.set('gkey', ''); if (window.KARVINA_CONFIG) window.KARVINA_CONFIG.googleMapsKey = ''; askKey(); };
function loadMaps(key) {
  return new Promise((res, rej) => {
    window.__gmReady = res;
    window.gm_authFailure = () => msg('Google rejected the API key. Check that the Maps JavaScript API is enabled for it (Settings → Use a different API key).', 0);
    const s = document.createElement('script');
    s.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}&v=beta&loading=async&callback=__gmReady&language=cs&region=CZ`;
    s.onerror = () => rej(new Error('Could not reach Google Maps. Check the internet connection.'));
    document.head.appendChild(s);
  });
}

let map, Model3DElement;
const MODEL = (n) => `models/${n}.glb`;
function model(src, scale = 1, mode = 'CLAMP_TO_GROUND') {
  const m = new Model3DElement({ src: MODEL(src), position: { lat: LAT0, lng: LON0, altitude: 0 }, altitudeMode: mode, orientation: { heading: 0, tilt: 0, roll: 0 }, scale });
  return m;
}
function place(m, x, z, heading, alt = 0) {
  const ll = toLL(x, z);
  m.position = { lat: ll.lat, lng: ll.lng, altitude: alt };
  m.orientation = { heading: ((heading % 360) + 360) % 360, tilt: 0, roll: 0 };
}
const headingOf = (tx, tz) => Math.atan2(tx, -tz) * 180 / Math.PI;

// ---------------------------------------------------------------- simulation
let G = {}, META = null;
const o = {};
function advance(g, a, ds) {
  a.s += ds; let guard = 0;
  while (a.s > a.e.L && guard++ < 10) {
    a.s -= a.e.L;
    const n = chooseNext(g, a.e, a.dir);
    if (!n) { a.dir = -a.dir; a.s = 0; break; }
    a.e = n.e; a.dir = n.dir;
  }
}
function pickEdge(g, cx, cz, r, filter) {
  const es = g.edgesNear(cx, cz, r).filter(filter);
  if (!es.length) return null;
  const e = es[Math.floor(Math.random() * es.length)];
  return { e, dir: e.oneway ? 1 : (Math.random() < 0.5 ? 1 : -1), s: Math.random() * e.L };
}
function camXZ() { const c = map.center; return toXZ(c.lat, c.lng); }
function lifeRadius() { return Math.max(250, Math.min(1400, (map.range || 800) * 1.1)); }

const cars = [], peds = [], trains = [], birds = [];
// Cars and people run on the same simulation as the model view (routes, priorities, crossings, bus stops);
// every simulated actor that is alive gets one glTF model on the map.
let act = { cars: 0.6, people: 0.6 }, LIVE = null, liveAvail = false, liveOn = false, Marker3D = null, liveT = 0; const liveShown = new Map(), lo = {};
let TS = null, CS = null, MAN = null; const shared = { PAL }, MAXC = 40, MAXP = 80, focusP = { x: 0, y: 0, z: 0 }, camP = { x: 0, y: 0, z: 0 };
const pickOf = (a) => a[Math.floor(Math.random() * a.length)];
function initLife(F) {
  TS = new TrafficSim(G.drive, MAN.vehicles, MAXC, F, shared);
  CS = new CrowdSim(G.walk, MAN.people.map((m) => PEOPLE.find((t) => t.id === m.id)), MAXP, F, shared);      // the exported models, in their order
}
function show(a, src, scale = 1) { if (!a.m) a.m = model(src, scale); if (!a.shown) { map.append(a.m); a.shown = true; } }
function hide(a) { if (a.shown) { a.m.remove(); a.shown = false; } }
const hdg = (yaw) => Math.atan2(Math.sin(yaw), -Math.cos(yaw)) * 180 / Math.PI;
function stepCars(dt) {
  if (!TS) return;
  const { x, z } = camXZ(); focusP.x = camP.x = x; focusP.z = camP.z = z; camP.y = Math.max(70, lifeRadius() / 4 - 225);
  const L = utcToPrague(S.simUtc); act = activity(L.hours, new Date(Date.UTC(L.year, L.month, L.day)).getUTCDay());
  // the sliders set the daytime peak; the hour and the day of the week scale it down
  TS.update(dt, focusP, camP, { density: Math.min(1, S.cars * 1.5 / MAXC * act.cars), speedFactor: 1, time: performance.now() / 1000, moto: L.month > 2 && L.month < 10, noBus: liveOn });
  cars.length = 0;
  for (const c of TS.cars) {
    if (!c.live) { hide(c); continue; }
    show(c, c.src || (c.src = pickOf(MAN.vehicles[c.mi].files)));
    c.h = hdg(c.yaw); place(c.m, c.x, c.z, c.h); cars.push(c);
  }
}
function stepPeds(dt) {
  if (!CS) return;
  const near = (map.range || 800) < 900, L = utcToPrague(S.simUtc), temp = temperatureAt(L.month, L.day, L.hours, 'fair');
  camP.y = 400;
  CS.update(dt, focusP, camP, { density: near ? Math.min(1, S.peds * 1.5 / MAXP * act.people) : 0, temp, rain: 0, snow: 0, night: L.hours < 6 || L.hours > 21 ? 0.9 : 0, time: performance.now() / 1000, noSpots: true });
  peds.length = 0;
  for (const p of CS.people) {
    if (!p.live) { hide(p); if (p.dog) hide(p.dog); continue; }
    const cold = temp < 11 ? 'winter' : 'summer';
    if (p.season !== cold || p.dirty) { if (p.m) { hide(p); p.m = null; } p.season = cold; p.dirty = false; p.src = pickOf(MAN.people[p.ti][cold]); }
    show(p, p.src, p.scale / p.t.scale); place(p.m, p.x, p.z, hdg(p.yaw + (p.t.yawOff || 0))); peds.push(p);
    if (p.dog) { const d = p.dog; show(d, d.src || (d.src = pickOf(MAN.dogs)), d.size); place(d.m, d.x, d.z, hdg(d.yaw)); }
  }
}
function syncCars() { } function syncPeds() { }
// Real buses and passenger trains at their reported positions (see live.js); they replace the simulated ones
// while the clock runs in real time.
function dropLive(v) { hide(v); if (v.cars3) v.cars3.forEach(hide); if (v.mk) { v.mk.remove(); v.mk = null; } }
function stepLive(dt) {
  if (!LIVE) return;
  liveOn = liveAvail && S.live && S.realtime && S.speed === 1;
  if (liveAvail) { if (liveOn && !LIVE.enabled) LIVE.start(); else if (!liveOn && LIVE.enabled) LIVE.stop(); }
  if (!liveOn) { for (const v of liveShown.values()) dropLive(v); liveShown.clear(); }
  else {
    LIVE.update(dt);
    for (const v of LIVE.list) {
      liveShown.set(v.id, v);
      if (v.kind === 'bus') { show(v, 'v_bus_0'); place(v.m, v.x - Math.cos(v.yaw) * 1.6, v.z + Math.sin(v.yaw) * 1.6, hdg(v.yaw)); }
      else { v.cars3 = v.cars3 || [{}, {}, {}]; v.cars3.forEach((c, k) => { LIVE.trailAt(v, k * 26.2 + 12.7, lo); show(c, 'train'); place(c.m, lo.x, lo.z, hdg(lo.yaw)); }); }
    }
    for (const [id, v] of liveShown) if (!LIVE.v.has(id)) { dropLive(v); liveShown.delete(id); }
  }
  // labels and the status line, twice a second
  if (performance.now() - liveT < 500) return; liveT = performance.now();
  if (liveOn && Marker3D) for (const v of liveShown.values()) {
    const t = LiveTransit.text(v), ll = toLL(v.x, v.z);
    try {
      if (!v.mk) { v.mk = new Marker3D({ position: { lat: ll.lat, lng: ll.lng, altitude: 9 }, altitudeMode: 'RELATIVE_TO_GROUND', extruded: true, label: t.head }); map.append(v.mk); }
      v.mk.position = { lat: ll.lat, lng: ll.lng, altitude: 9 }; const text = `${t.head} → ${t.dest}${t.late}`; if (v.mk.label !== text) v.mk.label = text;
    } catch { Marker3D = null; }
  }
  if ($('lifeNote')) $('lifeNote').textContent = `${cars.length} car${cars.length === 1 ? '' : 's'} · ${peds.length} ${peds.length === 1 ? 'person' : 'people'} nearby · ${act.cars < 0.12 ? 'night, streets nearly empty' : act.cars < 0.35 ? 'quiet' : act.cars < 0.75 ? 'normal traffic' : 'rush hour'}`;
  const el = $('liveNote'); if (!el) return;
  const nb = LIVE.list.filter((v) => v.kind === 'bus').length, nt = LIVE.list.length - nb;
  el.textContent = !liveAvail ? 'Live buses and trains need the new launcher: close its Terminal window and open "Start Karviná 3D" again.' : !S.live ? 'Live transport off' : !liveOn ? 'Live transport paused: press Now for real time' : !LIVE.ok ? 'Live transport: no answer, retrying' : `● Live: ${nb} bus${nb === 1 ? '' : 'es'}, ${nt} train${nt === 1 ? '' : 's'} (ODIS ${LIVE.stamp})`;
  el.classList.toggle('on', liveOn && LIVE.ok);
}
// trains: a locomotive leaves a trail that the following cars ride on
function makeTrain() {
  const passenger = !liveOn && Math.random() < 0.65;
  const parts = passenger ? ['train', 'train'] : ['loco', 'wagon', 'wagon', 'wagon', 'wagon', 'wagon', 'wagon'];
  const len = passenger ? [25.6, 25.6] : [17.2, 13.8, 13.8, 13.8, 13.8, 13.8, 13.8];
  const a = pickEdge(G.rail, 0, 0, 6000, (e) => e.L > 200); if (!a) return null;
  const t = { ...a, v: passenger ? 19 : 14, parts: parts.map((p) => model(p, 1)), len, trail: [] };
  t.parts.forEach((m) => map.append(m));
  return t;
}
function stepTrains(dt) {
  if (liveOn) for (let i = trains.length - 1; i >= 0; i--) if (trains[i].parts.length === 2) trains.splice(i, 1)[0].parts.forEach((m) => m.remove());
  const want = S.trains ? (liveOn ? Math.min(1, trains.length + 1) : 2) : 0;
  while (trains.length < want) { const t = makeTrain(); if (!t) break; trains.push(t); }
  while (trains.length > want) trains.pop().parts.forEach((m) => m.remove());
  for (const t of trains) {
    advance(G.rail, t, t.v * dt); G.rail.sample(t.e, t.s, t.dir, o);
    const last = t.trail[t.trail.length - 1];
    if (!last || Math.hypot(o.x - last.x, o.z - last.z) > 1) t.trail.push({ x: o.x, z: o.z });
    if (t.trail.length > 400) t.trail.splice(0, t.trail.length - 400);
    let need = 0, idx = t.trail.length - 1, acc = 0;
    t.parts.forEach((m, k) => {
      need += k === 0 ? t.len[0] / 2 : (t.len[k - 1] + t.len[k]) / 2 + 0.8;
      while (idx > 0 && acc + Math.hypot(t.trail[idx].x - t.trail[idx - 1].x, t.trail[idx].z - t.trail[idx - 1].z) < need) { acc += Math.hypot(t.trail[idx].x - t.trail[idx - 1].x, t.trail[idx].z - t.trail[idx - 1].z); idx--; }
      const p = t.trail[Math.max(0, idx)], q = t.trail[Math.max(0, idx - 1)] || p;
      const front = k === 0 ? o : p;
      const hx = k === 0 ? o.tx : p.x - q.x, hz = k === 0 ? o.tz : p.z - q.z;
      place(m, k === 0 ? o.x : front.x, k === 0 ? o.z : front.z, headingOf(hx, hz));
    });
  }
}
// birds: a few flocks circling over the area in view
function stepBirds(dt, day) {
  const want = S.birds && day > 0.2 && wx.storm < 0.5 ? 3 : 0;
  const { x: cx, z: cz } = camXZ();
  while (birds.length < want) {
    const f = { cx: cx + (Math.random() - 0.5) * 600, cz: cz + (Math.random() - 0.5) * 600, r: 40 + Math.random() * 80, alt: 30 + Math.random() * 40, w: (Math.random() < 0.5 ? -1 : 1) * (0.25 + Math.random() * 0.2), a: Math.random() * 6.28, m: [] };
    const n = 5 + Math.floor(Math.random() * 6);
    for (let i = 0; i < n; i++) { const m = model('bird', 1.6, 'RELATIVE_TO_GROUND'); f.m.push({ m, dx: (Math.random() - 0.5) * 14, dz: (Math.random() - 0.5) * 14, dy: (Math.random() - 0.5) * 6 }); map.append(m); }
    birds.push(f);
  }
  while (birds.length > want) birds.pop().m.forEach((b) => b.m.remove());
  for (const f of birds) {
    f.a += f.w * dt;
    const dx = cx - f.cx, dz = cz - f.cz, d = Math.hypot(dx, dz);
    if (d > 500) { f.cx += dx / d * 8 * dt; f.cz += dz / d * 8 * dt; }
    const x = f.cx + Math.cos(f.a) * f.r, z = f.cz + Math.sin(f.a) * f.r;
    const h = headingOf(-Math.sin(f.a) * Math.sign(f.w), Math.cos(f.a) * Math.sign(f.w));
    for (const b of f.m) place(b.m, x + b.dx, z + b.dz, h, f.alt + b.dy + Math.sin(f.a * 3 + b.dx) * 1.5);
  }
}

// ---------------------------------------------------------------- light and weather layers
const wx = { cloud: 0, rain: 0, snow: 0, fog: 0, storm: 0, wind: 0.2 };
let wxKey = 'fair', snowCover = 0, flashT = 0;
function prague() { return utcToPrague(S.simUtc); }
function updateWeather(dt) {
  const t = prague();
  wxKey = S.weather === 'auto' ? climateWeather(t.year, t.month, t.day, t.hours) : S.weather;
  const target = WEATHER[wxKey];
  const k = 1 - Math.exp(-dt * 0.8);
  for (const p of ['cloud', 'rain', 'snow', 'fog', 'storm', 'wind']) wx[p] += (target[p] - wx[p]) * k;
  snowCover = S.snow >= 0 ? S.snow : climateSnowCover(t.year, t.month, t.day);
}
const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
function updateLight(dt) {
  const sun = sunPosition(S.simUtc, LAT0, LON0); const alt = sun.alt * 180 / Math.PI;
  const night = smooth(3, -9, alt);
  const golden = smooth(-5, 2, alt) * (1 - smooth(7, 18, alt)) * (1 - wx.cloud * 0.5);
  $('night').style.opacity = (night * 0.86 + wx.cloud * 0.08 * (1 - night)).toFixed(3);
  $('golden').style.opacity = golden.toFixed(3);
  $('grey').style.opacity = Math.min(1, wx.cloud * 0.9 + wx.rain * 0.3).toFixed(3);
  $('fog').style.opacity = Math.min(0.8, wx.fog * 0.62 + wx.rain * 0.1 + wx.snow * 0.14).toFixed(3);
  $('frost').style.opacity = (snowCover * 0.75).toFixed(3);
  if (wx.storm > 0.5) { flashT -= dt; if (flashT < -6 - Math.random() * 10) flashT = 0.25; } else flashT = -1;
  $('flash').style.opacity = flashT > 0 ? (0.55 * (flashT / 0.25)).toFixed(3) : '0';
  return 1 - night;
}
// rain streaks and snowflakes in screen space
const cv = $('precip'), cx2 = cv.getContext('2d'); let drops = [];
function resizeCanvas() { cv.width = innerWidth * Math.min(2, devicePixelRatio || 1); cv.height = innerHeight * Math.min(2, devicePixelRatio || 1); }
addEventListener('resize', resizeCanvas); resizeCanvas();
function drawPrecip(dt) {
  const W = cv.width, H = cv.height; cx2.clearRect(0, 0, W, H);
  const rain = wx.rain, snow = wx.snow; const n = Math.floor((rain * 900 + snow * 700) * (W * H) / (1920 * 1080));
  while (drops.length < n) drops.push({ x: Math.random() * W, y: Math.random() * H, z: 0.3 + Math.random() * 0.7, s: Math.random() });
  drops.length = Math.min(drops.length, n);
  if (!n) return;
  const wind = wx.wind * (snow > rain ? 60 : 160);
  cx2.lineCap = 'round';
  for (const d of drops) {
    if (snow > rain) {
      d.y += (40 + 60 * d.z) * dt * (H / 900); d.x += (wind * 0.4 + Math.sin(d.y * 0.01 + d.s * 9) * 20) * dt;
      cx2.fillStyle = `rgba(255,255,255,${0.5 + 0.4 * d.z})`; cx2.beginPath(); cx2.arc(d.x, d.y, 1 + 2.4 * d.z, 0, 6.283); cx2.fill();
    } else {
      const vy = (900 + 900 * d.z) * (H / 900), vx = wind * d.z; d.y += vy * dt; d.x += vx * dt;
      cx2.strokeStyle = `rgba(210,220,235,${0.18 + 0.3 * d.z})`; cx2.lineWidth = 0.8 + 1.2 * d.z;
      cx2.beginPath(); cx2.moveTo(d.x, d.y); cx2.lineTo(d.x - vx * 0.025, d.y - vy * 0.025); cx2.stroke();
    }
    if (d.y > H + 20) { d.y = -20; d.x = Math.random() * W; }
    if (d.x > W + 20) d.x = -20; else if (d.x < -20) d.x = W + 20;
  }
}

// ---------------------------------------------------------------- ground elevation (Google Elevation service, cached on a 40 m grid)
const elev = new Map(); let ES = null, elevBusy = false;
const cellKey = (x, z) => Math.round(x / 40) + ',' + Math.round(z / 40);
const groundAt = (x, z) => elev.get(cellKey(x, z));
async function prefetchElev(points) {
  if (elevBusy || !ES || usage().elev >= LIMITS.elev) return;
  const seen = new Set(); const need = [];
  for (const p of points) { const k = cellKey(p.x, p.z); if (!elev.has(k) && !seen.has(k)) { seen.add(k); need.push(p); } }
  if (!need.length) return;
  elevBusy = true; bump('elev');
  try { const r = await ES.getElevationForLocations({ locations: need.map((p) => toLL(Math.round(p.x / 40) * 40, Math.round(p.z / 40) * 40)) }); r.results.forEach((res, i) => elev.set(cellKey(need[i].x, need[i].z), res.elevation)); }
  catch { ES = null; }
  elevBusy = false;
}
function routeAhead(g, a, step, n) {
  const t = { e: a.e, dir: a.dir, s: a.s }; const out = [];
  for (let i = 0; i < n; i++) { g.sample(t.e, Math.min(t.s, t.e.L), t.dir, o); out.push({ x: o.x, z: o.z }); advance(g, t, step); }
  return out;
}

function routeAheadCar(c, step, n) { const out = []; for (let i = 0; i < n; i++) { TS.sampleAt(c, i * step, o); out.push({ x: o.x, z: o.z }); } return out; }

// ---------------------------------------------------------------- camera modes
let followT = null, camAlt = 235, elevT = 0;
function setView(v) {
  S.view = v;
  document.querySelectorAll('#views .chip').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === v)));
  $('follow').style.display = v === 'car' || v === 'train' ? 'block' : 'none';
  if (v === 'car') { followT = (TS && TS.randomCar()) || null; $('follow').textContent = followT ? 'Riding along · press Esc for free camera' : 'No cars nearby'; }
  if (v === 'train') { followT = trains[0] || null; $('follow').textContent = followT ? 'Following a train · press Esc for free camera' : 'No train running'; }
  if (v === 'free') { followT = null; }
  if (map && map.center) camAlt = map.center.altitude || camAlt;
}
let camH = 0;
function updateCamera(dt) {
  const follow = (g, x, z, h, ka, up, tilt, range, dh) => {
    elevT -= dt; if (elevT <= 0) { elevT = 1; const pts = followT.route ? routeAheadCar(followT, 40, 20) : routeAhead(g, followT, 40, 20); if (!elev.has(cellKey(pts[0].x, pts[0].z)) || !elev.has(cellKey(pts[4].x, pts[4].z))) prefetchElev(pts); }
    const ga = groundAt(x, z); if (ga !== undefined) camAlt += (ga + up - camAlt) * (1 - Math.exp(-dt * 2));
    camH += (((h - camH + 540) % 360) - 180) * (1 - Math.exp(-dt * ka));
    const ll = toLL(x, z);
    map.center = { lat: ll.lat, lng: ll.lng, altitude: camAlt }; map.heading = camH + dh; map.tilt = tilt; map.range = range;
  };
  if (S.view === 'car' && followT) follow(G.drive, followT.x, followT.z, followT.h, 3, 1.5, 68, 60, 0);
  else if (S.view === 'train' && followT) {
    G.rail.sample(followT.e, followT.s, followT.dir, o);
    follow(G.rail, o.x, o.z, headingOf(o.tx, o.tz), 2, 3, 66, 150, 25);
  } else if (S.view === 'tour') {
    map.heading = (map.heading + dt * 4) % 360;
  }
}

// ---------------------------------------------------------------- HUD and settings
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
let hudT = 0;
function updateHud(dt) {
  hudT -= dt; if (hudT > 0) return; hudT = 0.25;
  const t = prague(); const hh = Math.floor(t.hours), mm = Math.floor((t.hours - hh) * 60);
  $('clock').textContent = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
  const dow = new Date(Date.UTC(t.year, t.month, t.day)).toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'UTC' });
  $('date').textContent = `${dow} ${t.day} ${MONTHS[t.month]} ${t.year}`;
  const temp = temperatureAt(t.month, t.day, t.hours, wxKey);
  $('wx').textContent = `${WEATHER[wxKey].label} · ${Math.round(temp)} °C${S.weather === 'auto' ? ' (typical)' : ''}`;
  if (META) {
    const { x, z } = camXZ(); let best = null, bd = 1e18;
    for (const p of META.places) { if (p.p === 'locality') continue; const d = (p.x - x) ** 2 + (p.z - z) ** 2; if (d < bd) { bd = d; best = p; } }
    $('place').textContent = best ? best.n : '';
  }
  $('hudnote').textContent = S.speed === 0 ? 'time paused' : (S.speed === 1 ? 'real time' : `${S.speed}× faster`);
  if (!document.activeElement || document.activeElement.id !== 'tHour') { $('tHour').value = t.hours.toFixed(2); }
  $('tHourO').textContent = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
  const ds = `${t.year}-${String(t.month + 1).padStart(2, '0')}-${String(t.day).padStart(2, '0')}`;
  if (document.activeElement !== $('tDate')) $('tDate').value = ds;
  $('bPlay').textContent = S.speed === 0 ? '▶' : '❚❚';
}
function setSpeed(s) { if (s !== 1) S.realtime = false; if (s !== 0) S.lastSpeed = s; S.speed = s; store.set('rspeed', s); document.querySelectorAll('#speeds .chip[data-s]').forEach((b) => b.setAttribute('aria-pressed', String(+b.dataset.s === s))); }
function setWeather(k) { S.weather = k; document.querySelectorAll('#wxChips .chip').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.w === k))); }
function bindUIStatic() { $('bModel').onclick = () => { location.href = 'index.html'; }; $('bSettings').onclick = () => $('panel').classList.toggle('open'); }
function bindUI() {
  const showUsage = () => { const u = $('usage'); if (u) u.textContent = usageText(); }; showUsage(); setInterval(showUsage, 5000);
  $('bSettings').onclick = () => $('panel').classList.toggle('open');
  $('bPlay').onclick = () => setSpeed(S.speed === 0 ? (S.lastSpeed || 1) : 0);
  $('bModel').onclick = () => { location.href = 'index.html'; };
  document.querySelectorAll('#views .chip').forEach((b) => b.onclick = () => setView(b.dataset.v));
  document.querySelectorAll('#speeds .chip[data-s]').forEach((b) => b.onclick = () => setSpeed(+b.dataset.s));
  $('bNow').onclick = () => { S.simUtc = Date.now(); setSpeed(1); S.realtime = true; };
  if ($('liveNote')) $('liveNote').onclick = () => { if (!liveAvail) return; if (!S.live || !liveOn) { S.live = true; $('bNow').click(); } else S.live = false; store.set('live', S.live); liveT = 0; };
  $('tHour').oninput = () => { const t = prague(); S.simUtc = pragueToUtc(t.year, t.month, t.day, +$('tHour').value); S.realtime = false; };
  $('tDate').onchange = () => { const v = $('tDate').value; if (!v) return; const [y, m, d] = v.split('-').map(Number); S.simUtc = pragueToUtc(y, m - 1, d, prague().hours); S.realtime = false; };
  const wk = ['auto', 'clear', 'fair', 'cloudy', 'fog', 'rain', 'storm', 'snow', 'blizzard'];
  $('wxChips').innerHTML = wk.map((k) => `<button class="chip" data-w="${k}">${k === 'auto' ? 'Typical for the date' : WEATHER[k].label}</button>`).join('');
  document.querySelectorAll('#wxChips .chip').forEach((b) => b.onclick = () => setWeather(b.dataset.w));
  setWeather('auto');
  const sl = (id, key, fmt) => { const el = $(id); el.value = S[key]; $(id + 'O').textContent = fmt(S[key]); el.oninput = () => { S[key] = +el.value; $(id + 'O').textContent = fmt(S[key]); store.set(key === 'cars' ? 'rcars3' : 'r' + key, S[key]); }; };
  sl('nCars', 'cars', String); sl('nPeds', 'peds', String);
  $('snowS').value = S.snow; $('snowO').textContent = 'auto';
  $('snowS').oninput = () => { S.snow = +$('snowS').value; $('snowO').textContent = S.snow < 0 ? 'auto' : Math.round(S.snow * 100) + '%'; };
  const tog = (id, key, fn) => { const b = $(id); b.setAttribute('aria-pressed', String(S[key])); b.onclick = () => { S[key] = !S[key]; store.set('r' + key, S[key]); b.setAttribute('aria-pressed', String(S[key])); fn && fn(); }; };
  tog('tBirds', 'birds'); tog('tTrains', 'trains'); tog('tLabels', 'labels', () => { map.mode = S.labels ? 'HYBRID' : 'SATELLITE'; });
  const GO = [['Masarykovo nám.', 49.8545, 18.5418, 700, 60, 20], ['Zámek Fryštát', 49.8522, 18.5395, 450, 62, 160], ['Lázně Darkov', 49.8452, 18.5405, 1100, 60, 200], ['Nové Město', 49.8601, 18.5440, 900, 62, 10], ['Hranice', 49.8660, 18.5545, 1000, 60, 330], ['Mizerov', 49.8565, 18.5615, 1000, 60, 60], ['Kostel sv. Petra', 49.8478, 18.4985, 350, 62, 30]];
  $('goto').innerHTML = GO.map((g, i) => `<button class="chip" data-g="${i}">${g[0]}</button>`).join('');
  document.querySelectorAll('#goto .chip').forEach((b) => b.onclick = () => { const g = GO[+b.dataset.g]; setView('free'); map.flyCameraTo({ endCamera: { center: { lat: g[1], lng: g[2], altitude: 230 }, range: g[3], tilt: g[4], heading: g[5] }, durationMillis: 3500 }); });
  addEventListener('keydown', (e) => {
    if (e.target && (e.target.tagName === 'INPUT')) return;
    if (e.key === 'Escape') setView('free');
    else if (e.key === 'm' || e.key === 'M') $('panel').classList.toggle('open');
    else if (e.key === 'p' || e.key === 'P') $('bPlay').click();
    else if (e.key === 'c' || e.key === 'C') setView('car');
    else if (e.key === 't' || e.key === 'T') setView('train');
  });
  setSpeed(S.speed);
}

// ---------------------------------------------------------------- start
async function start() {
  const key = apiKey();
  if (!key) { askKey(); return; }
  if (usage().loads >= LIMITS.loads) { msg(`This month's ${LIMITS.loads} Google map loads are used up, so the real view stays off until the 1st to keep it free. The 3D model view (◇) still works.`, 0); bindUIStatic(); return; }
  bump('loads');
  try { await loadMaps(key); } catch (e) { msg(e.message, 0); return; }
  ({ Model3DElement } = await google.maps.importLibrary('maps3d'));
  try { Marker3D = (await google.maps.importLibrary('maps3d')).Marker3DElement || null; } catch { Marker3D = null; }
  const { Map3DElement } = await google.maps.importLibrary('maps3d');
  try { const { ElevationService } = await google.maps.importLibrary('elevation'); ES = new ElevationService(); } catch { ES = null; }
  map = new Map3DElement({ center: { lat: 49.8540, lng: 18.5418, altitude: 230 }, range: 1300, tilt: 62, heading: 25, mode: S.labels ? 'HYBRID' : 'SATELLITE' });
  $('mapHost').append(map);
  bindUI();
  const J = (u) => fetch(u).then((r) => r.json());
  const [graphs, meta, F, man] = await Promise.all([J('data/graphs.json'), J('data/meta.json'), J('data/furniture.json'), J('models/manifest.json')]);
  MAN = man;
  META = meta;
  G = { drive: new Graph(graphs.drive, 'drive'), walk: new Graph(graphs.walk, 'walk'), rail: new Graph(graphs.rail, 'rail') };
  initLife(F);
  LIVE = new LiveTransit({ drive: G.drive, rail: G.rail, bounds: meta.bounds });
  LIVE.probe().then((ok) => { liveAvail = ok; });
  let last = performance.now(), syncT = 0, acc = 0, frame = 0, every = 1, cost = 0;
  const loop = (now) => {
    const dt = Math.min(0.1, (now - last) / 1000); last = now;
    if (S.realtime && S.speed === 1) S.simUtc = Date.now(); else S.simUtc += dt * 1000 * S.speed;
    stepLive(dt);
    updateWeather(dt); const day = updateLight(dt); drawPrecip(dt);
    syncT -= dt; if (syncT <= 0) { syncT = 1; syncCars(); syncPeds(); }
    acc += dt; frame++;
    if (frame % every === 0) { const t0 = performance.now(); stepCars(acc); stepPeds(acc); stepTrains(acc); stepBirds(acc, day); acc = 0; const ms = performance.now() - t0; cost = cost * 0.9 + ms * 0.1; every = cost > 10 ? Math.min(4, every + 1) : (cost < 4 && every > 1 ? every - 1 : every); }
    updateCamera(dt); updateHud(dt);
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
  window.__real = { map, S, cars, peds, trains, birds, setView, setWeather, setSpeed, get live() { return LIVE; }, liveShown };
}
start();
