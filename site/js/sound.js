// Sirens of the emergency vehicles, made in the browser (no recordings): each kind has its own signal, heard from the
// direction of the vehicle and louder as it comes closer. Sound may only start after the visitor has touched the page.
const KINDS = {
  // fire engine: slow two-tone horn; ambulance: quicker and higher two-tone; police: rising and falling wail
  firetruck: (t) => ((t % 1.5) < 0.75 ? 392 : 523),
  ambulance: (t) => ((t % 0.92) < 0.46 ? 660 : 880),
  police: (t) => 650 + 600 * (0.5 - 0.5 * Math.cos(t * Math.PI * 2 / 3.6)),
};
export class Sirens {
  constructor() {
    this.enabled = true; this.ctx = null; this.voices = new Map(); this.t = 0;
    const wake = () => { if (!this.ctx) { try { const AC = window.AudioContext || window.webkitAudioContext; this.ctx = new AC(); this.master = this.ctx.createGain(); this.master.gain.value = 0.5; this.master.connect(this.ctx.destination); } catch { this.ctx = null; } } else if (this.ctx.state === 'suspended') this.ctx.resume(); };
    window.addEventListener('pointerdown', wake, { passive: true }); window.addEventListener('keydown', wake);
  }
  voice(kind) {
    const c = this.ctx, osc = c.createOscillator(), osc2 = c.createOscillator(), mix = c.createGain(), band = c.createBiquadFilter(), gain = c.createGain(), pan = c.createStereoPanner ? c.createStereoPanner() : null;
    osc.type = 'sawtooth'; osc2.type = 'square'; mix.gain.value = 0.5; band.type = 'bandpass'; band.frequency.value = 900; band.Q.value = 0.7; gain.gain.value = 0;
    osc.connect(mix); osc2.connect(mix); mix.connect(band); band.connect(gain); if (pan) { gain.connect(pan); pan.connect(this.master); } else gain.connect(this.master);
    osc.start(); osc2.start(); return { kind, osc, osc2, gain, pan, band, seen: 0 };
  }
  // cars: the live vehicles of the traffic simulation; id(c): model name; cam: THREE camera
  update(dt, cars, id, cam, on) {
    if (!this.ctx || this.ctx.state !== 'running') return; this.t += dt; const now = this.ctx.currentTime, V = this.voices;
    const near = [];
    if (this.enabled && on) for (const c of cars) { if (!c.live || !c.siren || !c.em) continue; const d = Math.hypot(c.x - cam.position.x, c.z - cam.position.z, cam.position.y * 0.5); if (d < 420) near.push([d, c]); }
    near.sort((a, b) => a[0] - b[0]); near.length = Math.min(near.length, 3);
    const e = cam.matrixWorld.elements, rx = e[0], rz = e[2];
    for (const [d, c] of near) {
      const kind = KINDS[id(c)] ? id(c) : 'police'; let v = V.get(c); if (!v || v.kind !== kind) { if (v) this.drop(v); v = this.voice(kind); V.set(c, v); }
      v.seen = this.t;
      // the pitch shifts a little with the speed towards or away from the listener
      const ux = (c.x - cam.position.x) / (d || 1), uz = (c.z - cam.position.z) / (d || 1), vr = -(Math.sin(c.yaw) * ux + Math.cos(c.yaw) * uz) * (c.v || 0), f = KINDS[kind](this.t + (c.gT || 0)) * (1 + vr / 340);
      v.osc.frequency.setTargetAtTime(f, now, 0.012); v.osc2.frequency.setTargetAtTime(f * 1.005, now, 0.012); v.band.frequency.setTargetAtTime(f * 1.6, now, 0.05);
      const g = 0.5 * Math.pow(Math.max(0, 1 - d / 420), 2.2); v.gain.gain.setTargetAtTime(g, now, 0.08); if (v.pan) v.pan.pan.setTargetAtTime(Math.max(-1, Math.min(1, (ux * rx + uz * rz) * 0.9)), now, 0.08);
    }
    for (const [c, v] of V) if (v.seen !== this.t) { v.gain.gain.setTargetAtTime(0, now, 0.15); if (this.t - v.seen > 1.2) { this.drop(v); V.delete(c); } }
  }
  drop(v) { try { v.osc.stop(); v.osc2.stop(); v.gain.disconnect(); } catch { /* already gone */ } }
  // the thud of a crash: a short burst of noise through a low filter, louder for a harder blow (k: metres per second)
  thud(k) {
    const c = this.ctx; if (!c || c.state !== 'running' || !this.enabled) return;
    const n = Math.floor(c.sampleRate * 0.45), buf = c.createBuffer(1, n, c.sampleRate), d = buf.getChannelData(0); for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 2.4);
    const src = c.createBufferSource(), lp = c.createBiquadFilter(), g = c.createGain(); src.buffer = buf; lp.type = 'lowpass'; lp.frequency.value = 420 + Math.min(900, k * 60); g.gain.value = Math.min(0.9, 0.12 + k * 0.05);
    src.connect(lp); lp.connect(g); g.connect(this.master); src.start();
  }
}
