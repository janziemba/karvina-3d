// Model viewer: every vehicle, person and animal of the city on a turntable, one at a time or all in a row, so that a model
// can be judged (and complained about) on its own. It is a mode of the app, drawn with the same materials as the city.
import * as THREE from 'three';
import { vehicleCatalogue, vehicleMaterial, PAINT } from './vehicles.js';
import { PEOPLE, personGeometry, peopleMaterial, buildDog, PAL } from './people.js';
import { ORDER } from './city.js';
import { T, setLiftValue } from './terrain.js';

const col = new THREE.Color(), srgb = (hex) => { col.set(hex); return [col.r, col.g, col.b]; };
// Czech names of the models (the ids stay as they are in the code)
const CZ = { city: 'městský vůz', supermini: 'malý vůz', supermini5: 'malý vůz, pětidveřový', hatch: 'hatchback', hatchsport: 'sportovní hatchback', estate: 'kombi', liftback: 'liftback', liftestate: 'liftback kombi', sedan: 'sedan', sedanmid: 'sedan střední třídy', sedanlux: 'luxusní sedan', suvsmall: 'malé SUV', suv: 'SUV', suvlarge: 'velké SUV', suvcoupe: 'SUV kupé', mpv: 'MPV', kombivan: 'osobní dodávka', coupe: 'kupé', pickup: 'pick-up', oldsedan: 'starší sedan', oldhatch: 'starší hatchback', oldestate: 'starší kombi', ev: 'elektromobil', taxi: 'taxi', police: 'policie', van: 'dodávka', minibus: 'minibus', vanlarge: 'velká dodávka', ambulance: 'sanitka', truckbox: 'skříňový nákladní vůz', tipper: 'sklápěč', lorry: 'nákladní vůz', firetruck: 'hasiči', garbage: 'popeláři', bus: 'autobus', midibus: 'midibus', moto: 'motorka', scooter: 'skútr',
  man: 'muž', woman: 'žena', youngwoman: 'mladá žena', oldman: 'starší muž', oldwoman: 'starší žena', teen: 'dospívající', child: 'dítě', girl: 'dívka', boy: 'chlapec', toddler: 'batole', jogger: 'běžec', cyclist: 'cyklista', skater: 'skejťák', stroller: 'rodič s kočárkem', dogwalker: 'pejskař', dog: 'pes' };
const cz = (id) => { if (CZ[id]) return CZ[id]; const m = /^([a-z]+?)(\d*)$/.exec(id || ''); return m && CZ[m[1]] ? CZ[m[1]] + (m[2] ? ' ' + m[2] : '') : CZ[id] || id; };
const POSES = [['chůze', 0], ['stoj', 1], ['sed', 4], ['telefon', 11], ['běh', 2]];

export function buildGallery(U, renderer, mainScene, extra = []) {
  const scene = new THREE.Scene(); scene.background = new THREE.Color(0x30353c);
  const cam = new THREE.PerspectiveCamera(32, 1, 0.1, 400);
  const sun = new THREE.DirectionalLight(0xfff4e2, 2.6); sun.position.set(6, 11, 7); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -14, right: 14, top: 14, bottom: -14, near: 1, far: 40 }); sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.03;
  scene.add(sun, sun.target, new THREE.HemisphereLight(0xcfe0ff, 0x5a5046, 1.1));
  const floorMat = new THREE.MeshStandardMaterial({ color: 0x6f7377, roughness: 0.92 }); floorMat.defines = { NO_TERRAIN: 1 };
  const floor = new THREE.Mesh(new THREE.CircleGeometry(60, 64).rotateX(-Math.PI / 2), floorMat); floor.receiveShadow = true; scene.add(floor);
  const stage = new THREE.Group(); scene.add(stage);

  // ---- what can be shown
  const vmat = vehicleMaterial(U, 'vehicle'), pmat = peopleMaterial(U);
  const inst = (geo, mat, attrs) => {
    const g = geo.clone(); for (const [n, s] of attrs) g.setAttribute(n, new THREE.InstancedBufferAttribute(new Float32Array(s), s));
    const m = new THREE.InstancedMesh(g, mat, 1); m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false; m.renderOrder = ORDER.world; return m;
  };
  const items = [];
  for (const m of vehicleCatalogue()) items.push({
    cat: 'Vozidla', name: m.id, size: m.len, paints: m.colors && m.colors.length ? m.colors : PAINT.map(p => p[0]),
    make() { const mesh = inst(m.geo(0), vmat, [['iV', 2]]); mesh.setColorAt(0, col.set(this.paints[0])); return mesh; },
    paint(mesh, k) { mesh.setColorAt(0, col.set(this.paints[k % this.paints.length])); mesh.instanceColor.needsUpdate = true; },
    tick(mesh, t, moving) { const a = mesh.geometry.attributes.iV; a.array[0] = moving ? t * 6 : 0; a.array[1] = 0; a.needsUpdate = true; },
  });
  const P_ATTR = [['iA', 4], ['iC1', 3], ['iC2', 3], ['iC3', 3], ['iC4', 3], ['iM', 4]];
  const look = (k, t) => { const P = PAL, pk = (a, o = 0) => a[(k * 7 + o * 3) % a.length]; return { top: srgb(pk(k % 2 ? P.winterTop : P.summerTop)), bot: srgb(pk(P.bottom, 1)), hair: srgb(t.old ? pk(P.grey, 2) : pk(P.hair, 2)), acc: srgb(pk(P.acc, 3)), dog: srgb(pk(P.dog, 4)), skin: (k % 5) * 0.07 }; };
  const person = (mesh, c, mode, ph) => { const A = mesh.geometry.attributes; A.iA.array.set([ph, mode, 0, 1]); A.iC1.array.set(c.top); A.iC2.array.set(c.bot); A.iC3.array.set(c.hair); A.iC4.array.set(c.acc); A.iM.array.set([c.skin, 0.3, 0, 0]); for (const [n] of P_ATTR) A[n].needsUpdate = true; };
  PEOPLE.forEach((t) => items.push({
    cat: 'Lidé', name: t.id, size: 2.2, paints: [0, 1, 2, 3, 4, 5, 6, 7], t, k: 0,
    make() { const mesh = inst(personGeometry(t, 0), pmat, P_ATTR); mesh.scale.setScalar(t.scale || 1); person(mesh, look(0, t), t.mode || 0, 0); return mesh; },
    paint(mesh, k) { this.k = k; },
    tick(mesh, time, moving, pose) { person(mesh, look(this.k, t), t.mode !== undefined && pose === 0 ? t.mode : pose, moving ? time * 1.6 : 0.6); },
  }));
  items.push({
    cat: 'Lidé', name: 'dog', size: 1.2, paints: [0, 1, 2, 3, 4], k: 0,
    make() { const mesh = inst(buildDog(1).geometry(), pmat, P_ATTR); return mesh; }, paint(mesh, k) { this.k = k; },
    tick(mesh, time, moving) { const c = look(this.k, {}); c.top = c.dog; person(mesh, c, 9, moving ? time * 2.2 : 0.3); },
  });
  for (const e of extra) items.push(e);

  // ---- panel
  const css = document.createElement('style');
  css.textContent = `#gal{position:fixed;inset:0;z-index:60;display:none;font:13px/1.35 system-ui,sans-serif;color:#e8ecef}
#gal .pad{position:absolute;inset:0;cursor:grab;touch-action:none}
#gal .side{position:absolute;left:12px;top:12px;bottom:12px;width:210px;background:rgba(18,22,27,.86);border-radius:12px;display:flex;flex-direction:column;overflow:hidden}
#gal h2{margin:0;padding:12px 14px 8px;font-size:15px;display:flex;justify-content:space-between;align-items:center}
#gal .x{background:none;border:0;color:inherit;font-size:20px;cursor:pointer;line-height:1}
#gal .cats{display:flex;gap:6px;padding:0 12px 8px;flex-wrap:wrap}
#gal .cats button,#gal .bar button{background:#2b323a;border:0;color:inherit;border-radius:8px;padding:5px 9px;cursor:pointer;font:inherit}
#gal .cats button[aria-pressed=true],#gal .list button[aria-pressed=true]{background:#3f7a63}
#gal .list{flex:1;overflow:auto;padding:0 8px 8px}
#gal .list button{display:block;width:100%;text-align:left;background:none;border:0;color:inherit;padding:6px 8px;border-radius:7px;cursor:pointer;font:inherit}
#gal .list button:hover{background:#2b323a}
#gal .bar{position:absolute;left:236px;bottom:14px;display:flex;gap:8px;flex-wrap:wrap;background:rgba(18,22,27,.86);padding:8px;border-radius:12px}
body.gal-on #labels,body.gal-on #liveLabels,body.gal-on #clock,body.gal-on #compass,body.gal-on #liveBox,body.gal-on #panel{display:none!important}
#gal .cap{position:absolute;left:236px;top:14px;background:rgba(18,22,27,.86);padding:8px 12px;border-radius:10px}`;
  document.head.appendChild(css);
  const root = document.createElement('div'); root.id = 'gal';
  root.innerHTML = '<div class="pad"></div><div class="side"><h2>Modely <button class="x" title="Zavřít (Esc)" aria-label="Zavřít prohlížeč modelů">×</button></h2><div class="cats"></div><div class="list"></div></div><div class="cap"></div><div class="bar"></div>';
  document.body.appendChild(root);
  const $ = (s) => root.querySelector(s), cats = [...new Set(items.map(i => i.cat))];
  const st = { active: false, cat: cats[0], i: 0, k: 0, pose: 0, spin: true, moving: true, all: false, yaw: 0.7, pitch: 0.22, dist: 9, t: 0, turn: 0 };
  let shown = [];
  const clear = () => { for (const s of shown) { stage.remove(s.mesh); s.mesh.geometry.dispose(); } shown = []; };
  const show = () => {
    clear(); const list = items.filter(i => i.cat === st.cat);
    if (st.all) {
      const veh = st.cat === 'Vozidla', gap = veh ? 0.9 : 0.5, rowW = veh ? 30 : 12, rowD = veh ? 9 : 2.6, rows = [[]]; let x = 0;
      for (const it of list) { const w = it.width || (veh ? 2.4 : 1.0); if (x + w > rowW && rows[rows.length - 1].length) { rows.push([]); x = 0; } rows[rows.length - 1].push([it, x + w / 2]); x += w + gap; }
      rows.forEach((row, r) => { const wRow = row[row.length - 1][1] + 1.2; for (const [it, cx] of row) { const mesh = it.make(); mesh.position.set(cx - wRow / 2, 0, (r - (rows.length - 1) / 2) * rowD); it.paint(mesh, st.k + shown.length); stage.add(mesh); shown.push({ it, mesh }); } });
      st.dist = Math.max(veh ? 46 : 16, rows.length * rowD * 1.6); st.pitch = Math.max(st.pitch, 0.42);
    }
    else { const it = list[Math.min(st.i, list.length - 1)], mesh = it.make(); it.paint(mesh, st.k); stage.add(mesh); shown.push({ it, mesh }); st.dist = Math.max(3.2, it.size * 2.1); }
    $('.cap').textContent = st.all ? st.cat + ': ' + list.length + ' modelů' : cz(shown[0].it.name) + '  ·  ' + (st.i + 1) + ' / ' + list.length;
    $('.list').querySelectorAll('button').forEach((b, k) => b.setAttribute('aria-pressed', !st.all && k === st.i));
  };
  const fill = () => {
    $('.cats').innerHTML = ''; for (const c of cats) { const b = document.createElement('button'); b.textContent = c; b.setAttribute('aria-pressed', c === st.cat); b.onclick = () => { st.cat = c; st.i = 0; fill(); show(); }; $('.cats').appendChild(b); }
    $('.list').innerHTML = ''; items.filter(i => i.cat === st.cat).forEach((it, k) => { const b = document.createElement('button'); b.textContent = cz(it.name); b.onclick = () => { st.i = k; st.all = false; show(); }; $('.list').appendChild(b); });
    $('.bar').innerHTML = ''; const add = (label, fn, title) => { const b = document.createElement('button'); b.textContent = label; if (title) b.title = title; b.onclick = () => { fn(); show(); }; $('.bar').appendChild(b); return b; };
    add('◀', () => { const n = items.filter(i => i.cat === st.cat).length; st.i = (st.i + n - 1) % n; st.all = false; }, 'Předchozí (←)');
    add('▶', () => { const n = items.filter(i => i.cat === st.cat).length; st.i = (st.i + 1) % n; st.all = false; }, 'Další (→)');
    add('Barva', () => { st.k++; }, 'Další lak nebo oblečení (C)');
    if (st.cat === 'Lidé') add('Póza: ' + POSES[st.pose][0], () => { st.pose = (st.pose + 1) % POSES.length; fill(); }, 'Další póza');
    add(st.moving ? 'Zastavit pohyb' : 'Rozpohybovat', () => { st.moving = !st.moving; fill(); });
    add(st.spin ? 'Neotáčet' : 'Otáčet', () => { st.spin = !st.spin; fill(); });
    add(st.all ? 'Po jednom' : 'Všechny vedle sebe', () => { st.all = !st.all; fill(); });
  };
  // ---- orbiting with the pointer
  const pad = $('.pad'); let drag = null;
  pad.addEventListener('pointerdown', (e) => { drag = [e.clientX, e.clientY]; pad.setPointerCapture(e.pointerId); pad.style.cursor = 'grabbing'; });
  pad.addEventListener('pointermove', (e) => { if (!drag) return; st.yaw -= (e.clientX - drag[0]) * 0.008; st.pitch = Math.max(-0.05, Math.min(1.45, st.pitch + (e.clientY - drag[1]) * 0.006)); drag = [e.clientX, e.clientY]; });
  pad.addEventListener('pointerup', () => { drag = null; pad.style.cursor = 'grab'; });
  pad.addEventListener('wheel', (e) => { e.preventDefault(); st.dist = Math.max(1.2, Math.min(80, st.dist * Math.exp(e.deltaY * 0.0012))); }, { passive: false });
  const key = (e) => {
    if (!st.active) return; const n = items.filter(i => i.cat === st.cat).length;
    if (e.key === 'Escape') api.close(); else if (e.key === 'ArrowRight') { st.i = (st.i + 1) % n; st.all = false; show(); } else if (e.key === 'ArrowLeft') { st.i = (st.i + n - 1) % n; st.all = false; show(); } else if (e.key === 'c' || e.key === 'C') { st.k++; show(); } else return;
    e.stopPropagation(); e.preventDefault();
  };
  window.addEventListener('keydown', key, true);
  $('.x').onclick = () => api.close();

  const api = {
    get active() { return st.active; }, state: st, items,
    open() { st.active = true; root.style.display = 'block'; document.body.classList.add('gal-on'); scene.environment = mainScene.environment; scene.environmentIntensity = 0.9; fill(); show(); },
    close() { st.active = false; root.style.display = 'none'; document.body.classList.remove('gal-on'); clear(); },
    toggle() { st.active ? api.close() : api.open(); },
    render(dt) {
      st.t += dt; if (st.spin && !drag) st.turn += dt * 0.35;
      // everything stands at the origin of the map: keep the ground there at height zero in the drawn frame
      const g0 = T(0, 0); setLiftValue(g0); floor.position.y = g0;
      stage.rotation.y = st.all ? 0 : st.turn;
      for (const s of shown) s.it.tick(s.mesh, st.t, st.moving, POSES[st.pose][1]);
      const h = st.all ? 1.0 : Math.min(1.6, shown.length ? shown[0].it.size * 0.3 : 1), cp = Math.cos(st.pitch);
      cam.position.set(Math.sin(st.yaw) * cp * st.dist, h + Math.sin(st.pitch) * st.dist, Math.cos(st.yaw) * cp * st.dist); cam.lookAt(0, h, 0);
      const s = renderer.getSize(new THREE.Vector2()); cam.aspect = s.x / s.y; cam.updateProjectionMatrix();
      renderer.setRenderTarget(null); renderer.render(scene, cam);
    },
  };
  return api;
}
