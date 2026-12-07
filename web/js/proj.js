// EOV (EPSG:23700, HD72 / Swiss oblique Mercator, GRS67) <-> WGS84, valamint Web Mercator csempe számítás.
// A vetület a PROJ "somerc" algoritmusa; datum: HD72 -> WGS84 3 paraméteres eltolás (EPSG:1677, ~1 m).

const D2R = Math.PI / 180, R2D = 180 / Math.PI;
const FORTPI = Math.PI / 4, HALFPI = Math.PI / 2;

// GRS67
const A67 = 6378160, F67 = 1 / 298.247167427;
const ES67 = 2 * F67 - F67 * F67, E67 = Math.sqrt(ES67);
// WGS84
const A84 = 6378137, F84 = 1 / 298.257223563;
const ES84 = 2 * F84 - F84 * F84;

const LAT0 = 47.14439372222222 * D2R, LON0 = 19.04857177777778 * D2R;
const K0 = 0.99993, X0 = 650000, Y0 = 200000;
const TOWGS = [52.17, -71.82, -14.9];

const hlf_e = 0.5 * E67;
const rone_es = 1 / (1 - ES67);
const cp0 = Math.cos(LAT0) ** 2;
const C = Math.sqrt(1 + ES67 * cp0 * cp0 * rone_es);
const sinphi0 = Math.sin(LAT0);
const sinp0 = sinphi0 / C;
const phip0 = Math.asin(sinp0);
const cosp0 = Math.cos(phip0);
const sp0 = sinphi0 * E67;
const K = Math.log(Math.tan(FORTPI + 0.5 * phip0)) - C * (Math.log(Math.tan(FORTPI + 0.5 * LAT0)) - hlf_e * Math.log((1 + sp0) / (1 - sp0)));
const kR = K0 * Math.sqrt(1 - ES67) / (1 - sp0 * sp0);
const asin = (v) => Math.asin(Math.max(-1, Math.min(1, v)));

function somercFwd(lam, phi) {
  const sp = E67 * Math.sin(phi);
  const phip = 2 * Math.atan(Math.exp(C * (Math.log(Math.tan(FORTPI + 0.5 * phi)) - hlf_e * Math.log((1 + sp) / (1 - sp))) + K)) - HALFPI;
  const lamp = C * lam;
  const cp = Math.cos(phip);
  const phipp = asin(cosp0 * Math.sin(phip) - sinp0 * cp * Math.cos(lamp));
  const lampp = asin(cp * Math.sin(lamp) / Math.cos(phipp));
  return [A67 * kR * lampp + X0, A67 * kR * Math.log(Math.tan(FORTPI + 0.5 * phipp)) + Y0];
}

function somercInv(x, y) {
  x = (x - X0) / A67; y = (y - Y0) / A67;
  const phipp = 2 * (Math.atan(Math.exp(y / kR)) - FORTPI);
  const lampp = x / kR;
  const cp = Math.cos(phipp);
  let phip = asin(cosp0 * Math.sin(phipp) + sinp0 * cp * Math.cos(lampp));
  const lamp = asin(cp * Math.sin(lampp) / Math.cos(phip));
  const con = (K - Math.log(Math.tan(FORTPI + 0.5 * phip))) / C;
  for (let i = 0; i < 8; i++) {
    const esp = E67 * Math.sin(phip);
    const delp = (con + Math.log(Math.tan(FORTPI + 0.5 * phip)) - hlf_e * Math.log((1 + esp) / (1 - esp))) * (1 - esp * esp) * Math.cos(phip) * rone_es;
    phip -= delp;
    if (Math.abs(delp) < 1e-12) break;
  }
  return [lamp / C, phip];
}

function geoToEcef(lam, phi, a, es) {
  const s = Math.sin(phi), c = Math.cos(phi);
  const N = a / Math.sqrt(1 - es * s * s);
  return [N * c * Math.cos(lam), N * c * Math.sin(lam), N * (1 - es) * s];
}
function ecefToGeo(x, y, z, a, es) {
  const p = Math.hypot(x, y);
  const lam = Math.atan2(y, x);
  let phi = Math.atan2(z, p * (1 - es));
  for (let i = 0; i < 6; i++) {
    const s = Math.sin(phi);
    const N = a / Math.sqrt(1 - es * s * s);
    phi = Math.atan2(z + es * N * s, p);
  }
  return [lam, phi];
}

/** EOV (x = keleti/Y, y = északi/X) -> [hosszúság, szélesség] fokban, WGS84. */
export function eovToWgs(x, y) {
  const [lamRel, phi] = somercInv(x, y);
  const e = geoToEcef(lamRel + LON0, phi, A67, ES67);
  const [lam, ph] = ecefToGeo(e[0] + TOWGS[0], e[1] + TOWGS[1], e[2] + TOWGS[2], A84, ES84);
  return [lam * R2D, ph * R2D];
}

/** WGS84 [hosszúság, szélesség] fok -> EOV [x (keleti), y (északi)]. */
export function wgsToEov(lon, lat) {
  const e = geoToEcef(lon * D2R, lat * D2R, A84, ES84);
  const [lam, phi] = ecefToGeo(e[0] - TOWGS[0], e[1] - TOWGS[1], e[2] - TOWGS[2], A67, ES67);
  return somercFwd(lam - LON0, phi);
}

/** Igaz, ha a befoglaló téglalap magyarországi EOV koordinátáknak tűnik. */
export function looksLikeEov(b) {
  if (!b) return false;
  const cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2;
  return cx > 380000 && cx < 960000 && cy > 30000 && cy < 380000;
}

// ---- Web Mercator csempék ----
export function lonLatToTile(lon, lat, z) {
  const n = 2 ** z;
  const x = (lon + 180) / 360 * n;
  const s = Math.sin(lat * D2R);
  const y = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n;
  return [x, y];
}
export function tileToLonLat(x, y, z) {
  const n = 2 ** z;
  const lon = x / n * 360 - 180;
  const lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * y / n))) * R2D;
  return [lon, lat];
}
