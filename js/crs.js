// Koordináta-rendszerek: rajz koordináta <-> WGS84 (hosszúság, szélesség, fokban).
import { eovToWgs, wgsToEov } from './proj.js';

const D2R = Math.PI / 180;

// ---- UTM (WGS84 / ETRS89 ellipszoid, Snyder-féle sorfejtés) ----
const A = 6378137.0, F = 1 / 298.257223563;
const E2 = F * (2 - F), EP2 = E2 / (1 - E2), K0 = 0.9996;
const M = (phi) => A * ((1 - E2 / 4 - 3 * E2 * E2 / 64 - 5 * E2 ** 3 / 256) * phi
  - (3 * E2 / 8 + 3 * E2 * E2 / 32 + 45 * E2 ** 3 / 1024) * Math.sin(2 * phi)
  + (15 * E2 * E2 / 256 + 45 * E2 ** 3 / 1024) * Math.sin(4 * phi)
  - (35 * E2 ** 3 / 3072) * Math.sin(6 * phi));

function utmFwd(lon, lat, zone) {
  const lon0 = (zone * 6 - 183) * D2R;
  const phi = lat * D2R, lam = lon * D2R;
  const N = A / Math.sqrt(1 - E2 * Math.sin(phi) ** 2);
  const T = Math.tan(phi) ** 2, C = EP2 * Math.cos(phi) ** 2, Aa = Math.cos(phi) * (lam - lon0);
  const x = K0 * N * (Aa + (1 - T + C) * Aa ** 3 / 6 + (5 - 18 * T + T * T + 72 * C - 58 * EP2) * Aa ** 5 / 120) + 500000;
  const y = K0 * (M(phi) + N * Math.tan(phi) * (Aa * Aa / 2 + (5 - T + 9 * C + 4 * C * C) * Aa ** 4 / 24 + (61 - 58 * T + T * T + 600 * C - 330 * EP2) * Aa ** 6 / 720));
  return [x, y];
}
function utmInv(x, y, zone) {
  const lon0 = (zone * 6 - 183) * D2R;
  const m = y / K0;
  const mu = m / (A * (1 - E2 / 4 - 3 * E2 * E2 / 64 - 5 * E2 ** 3 / 256));
  const e1 = (1 - Math.sqrt(1 - E2)) / (1 + Math.sqrt(1 - E2));
  const phi1 = mu + (3 * e1 / 2 - 27 * e1 ** 3 / 32) * Math.sin(2 * mu) + (21 * e1 * e1 / 16 - 55 * e1 ** 4 / 32) * Math.sin(4 * mu)
    + (151 * e1 ** 3 / 96) * Math.sin(6 * mu) + (1097 * e1 ** 4 / 512) * Math.sin(8 * mu);
  const N1 = A / Math.sqrt(1 - E2 * Math.sin(phi1) ** 2);
  const T1 = Math.tan(phi1) ** 2, C1 = EP2 * Math.cos(phi1) ** 2;
  const R1 = A * (1 - E2) / (1 - E2 * Math.sin(phi1) ** 2) ** 1.5;
  const Dd = (x - 500000) / (N1 * K0);
  const lat = phi1 - (N1 * Math.tan(phi1) / R1) * (Dd * Dd / 2 - (5 + 3 * T1 + 10 * C1 - 4 * C1 * C1 - 9 * EP2) * Dd ** 4 / 24
    + (61 + 90 * T1 + 298 * C1 + 45 * T1 * T1 - 252 * EP2 - 3 * C1 * C1) * Dd ** 6 / 720);
  const lon = lon0 + (Dd - (1 + 2 * T1 + C1) * Dd ** 3 / 6 + (5 - 2 * C1 + 28 * T1 - 3 * C1 * C1 + 8 * EP2 + 24 * T1 * T1) * Dd ** 5 / 120) / Math.cos(phi1);
  return [lon / D2R, lat / D2R];
}

// ---- Web Mercator (EPSG:3857) ----
const RM = 6378137.0;
const mercInv = (x, y) => [x / RM / D2R, (2 * Math.atan(Math.exp(y / RM)) - Math.PI / 2) / D2R];
const mercFwd = (lon, lat) => [lon * D2R * RM, Math.log(Math.tan(Math.PI / 4 + lat * D2R / 2)) * RM];

export const CRS = {
  eov: { name: 'EOV (EPSG:23700)', toWgs: eovToWgs, fromWgs: wgsToEov,
    range: [380000, 30000, 960000, 380000] },
  utm34: { name: 'UTM 34N – ETRS89 / WGS84 (EPSG:25834 / 32634)', toWgs: (x, y) => utmInv(x, y, 34), fromWgs: (lo, la) => utmFwd(lo, la, 34),
    range: [150000, 5000000, 900000, 5450000] },
  utm33: { name: 'UTM 33N – ETRS89 / WGS84 (EPSG:25833 / 32633)', toWgs: (x, y) => utmInv(x, y, 33), fromWgs: (lo, la) => utmFwd(lo, la, 33),
    range: [150000, 5000000, 1100000, 5450000] },
  wgs84: { name: 'WGS84 földrajzi (fok, EPSG:4326)', toWgs: (x, y) => [x, y], fromWgs: (lo, la) => [lo, la],
    range: [-180, -85, 180, 85] },
  webmerc: { name: 'Web Mercator (EPSG:3857)', toWgs: mercInv, fromWgs: mercFwd,
    range: [-20037508, -20037508, 20037508, 20037508] },
};
export const CRS_ORDER = ['eov', 'utm34', 'utm33', 'wgs84', 'webmerc'];

/** A modelltér elemeinek középpontjai (papírtér nélkül), legfeljebb n darab mintával. */
function centers(dw, n = 3000) {
  const out = [];
  const ents = dw.entities;
  const step = Math.max(1, Math.floor(ents.length / n));
  for (let i = 0; i < ents.length; i += step) {
    const e = ents[i];
    if (e.deleted || !e.geo || e.geo.paper || !e.geo.bbox) continue;
    const b = e.geo.bbox;
    out.push([(b[0] + b[2]) / 2, (b[1] + b[3]) / 2]);
  }
  return out;
}
const inR = (p, r) => p[0] >= r[0] && p[0] <= r[2] && p[1] >= r[1] && p[1] <= r[3];

/**
 * Automatikus felismerés: melyik rendszer tartományába esik az elemek többsége
 * (magyarországi / közép-európai értéktartományokkal). null, ha egyik sem.
 */
export function detectCrs(dw) {
  const pts = centers(dw);
  if (!pts.length) return null;
  const frac = (r) => pts.filter(p => inR(p, r)).length / pts.length;
  // szűkebb, Kárpát-medencei tartományok a felismeréshez
  const cand = [
    ['eov', CRS.eov.range],
    ['wgs84', [13, 44, 26, 50]],
    ['utm', [150000, 5000000, 1100000, 5450000]],
    ['webmerc', [1400000, 5450000, 2900000, 6450000]],
  ];
  let best = null, bf = 0;
  for (const [k, r] of cand) { const f = frac(r); if (f > bf) { bf = f; best = k; } }
  if (!best || bf < 0.5) return null;
  if (best === 'utm') {
    // Zónaválasztás: Magyarország nagy része a 34-es zónában van; 33N-ben a nyugati országrész x > ~620 km
    const xs = pts.filter(p => inR(p, cand[2][1])).map(p => p[0]).sort((a, b) => a - b);
    const med = xs[Math.floor(xs.length / 2)];
    return med > 620000 ? 'utm33' : 'utm34';
  }
  return best;
}

/** Az éppen használt rendszer (a rajzhoz kiválasztott vagy felismert). */
export const geo = { key: null, toWgs: null, fromWgs: null };
export function setGeo(key) {
  const c = key && CRS[key];
  geo.key = c ? key : null;
  geo.toWgs = c ? c.toWgs : null;
  geo.fromWgs = c ? c.fromWgs : null;
}

/** Két WGS84 pont távolsága méterben. */
export function groundDist(a, b) {
  const R = 6371008.8;
  const dLat = (b[1] - a[1]) * D2R, dLon = (b[0] - a[0]) * D2R;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * D2R) * Math.cos(b[1] * D2R) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}
