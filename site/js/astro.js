// Sun and moon positions (after SunCalc, BSD) and Prague local time helpers.
const RAD = Math.PI / 180;
const DAY_MS = 86400000, J1970 = 2440588, J2000 = 2451545;
const E = RAD * 23.4397;

const toDays = (ms) => ms / DAY_MS - 0.5 + J1970 - J2000;
const rightAscension = (l, b) => Math.atan2(Math.sin(l) * Math.cos(E) - Math.tan(b) * Math.sin(E), Math.cos(l));
const declination = (l, b) => Math.asin(Math.sin(b) * Math.cos(E) + Math.cos(b) * Math.sin(E) * Math.sin(l));
const siderealTime = (d, lw) => RAD * (280.16 + 360.9856235 * d) - lw;
const azimuth = (H, phi, dec) => Math.atan2(Math.sin(H), Math.cos(H) * Math.sin(phi) - Math.tan(dec) * Math.cos(phi));
const altitude = (H, phi, dec) => Math.asin(Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(H));

function sunCoords(d) {
  const M = RAD * (357.5291 + 0.98560028 * d);
  const C = RAD * (1.9148 * Math.sin(M) + 0.02 * Math.sin(2 * M) + 0.0003 * Math.sin(3 * M));
  const L = M + C + RAD * 102.9372 + Math.PI;
  return { dec: declination(L, 0), ra: rightAscension(L, 0) };
}

function moonCoords(d) {
  const L = RAD * (218.316 + 13.176396 * d);
  const M = RAD * (134.963 + 13.064993 * d);
  const F = RAD * (93.272 + 13.22935 * d);
  const l = L + RAD * 6.289 * Math.sin(M);
  const b = RAD * 5.128 * Math.sin(F);
  return { ra: rightAscension(l, b), dec: declination(l, b) };
}

// Returns {alt, az} in radians; az measured from south towards west.
export function sunPosition(ms, lat, lon) {
  const lw = RAD * -lon, phi = RAD * lat, d = toDays(ms);
  const c = sunCoords(d);
  const H = siderealTime(d, lw) - c.ra;
  return { alt: altitude(H, phi, c.dec), az: azimuth(H, phi, c.dec) };
}

export function moonPosition(ms, lat, lon) {
  const lw = RAD * -lon, phi = RAD * lat, d = toDays(ms);
  const c = moonCoords(d);
  const H = siderealTime(d, lw) - c.ra;
  return { alt: altitude(H, phi, c.dec), az: azimuth(H, phi, c.dec) };
}

// 0 = new moon, 0.5 = full moon
export function moonPhase(ms) {
  const synodic = 29.530588853;
  const ref = Date.UTC(2000, 0, 6, 18, 14) / DAY_MS;
  let p = ((ms / DAY_MS - ref) / synodic) % 1;
  if (p < 0) p += 1;
  return p;
}

// Convert alt/az (SunCalc convention) into a Three.js direction (x east, y up, z south).
export function dirFromAltAz(alt, az, out) {
  const c = Math.cos(alt);
  out.set(-Math.sin(az) * c, Math.sin(alt), Math.cos(az) * c);
  return out;
}

// Europe/Prague: CET (UTC+1), CEST (UTC+2) from last Sunday of March 01:00 UTC to last Sunday of October 01:00 UTC.
function lastSunday(year, month) { // month 0-based
  const d = new Date(Date.UTC(year, month + 1, 0, 1, 0, 0));
  d.setUTCDate(d.getUTCDate() - d.getUTCDay());
  return d.getTime();
}
export function pragueOffsetHours(utcMs) {
  const y = new Date(utcMs).getUTCFullYear();
  return (utcMs >= lastSunday(y, 2) && utcMs < lastSunday(y, 9)) ? 2 : 1;
}
// Local Prague wall-clock fields -> UTC ms
export function pragueToUtc(year, month, day, hours) {
  const guess = Date.UTC(year, month, day) + hours * 3600000;
  let off = pragueOffsetHours(guess - 3600000);
  return guess - off * 3600000;
}
export function utcToPrague(utcMs) {
  const off = pragueOffsetHours(utcMs);
  const d = new Date(utcMs + off * 3600000);
  return {
    year: d.getUTCFullYear(), month: d.getUTCMonth(), day: d.getUTCDate(),
    hours: d.getUTCHours() + d.getUTCMinutes() / 60 + d.getUTCSeconds() / 3600,
    offset: off,
  };
}
export function dayOfYear(year, month, day) {
  return Math.round((Date.UTC(year, month, day) - Date.UTC(year, 0, 1)) / DAY_MS) + 1;
}
