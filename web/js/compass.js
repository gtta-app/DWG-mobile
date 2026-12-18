// Iránytű: merre néz a hátlapi kamera (a fotó iránya), földrajzi északtól, fokban, óramutató szerint.
// Natív Android: forgatásvektor-szenzor + pontos mágneses elhajlás (MainActivity).
// Böngésző: iOS webkitCompassHeading, Android Chrome deviceorientationabsolute.

const WINDS = ['É', 'ÉÉK', 'ÉK', 'KÉK', 'K', 'KDK', 'DK', 'DDK', 'D', 'DDNy', 'DNy', 'NyDNy', 'Ny', 'NyÉNy', 'ÉNy', 'ÉÉNy'];
/** Égtáj rövid neve (16 irány). */
export const windName = (h) => WINDS[Math.round((((h % 360) + 360) % 360) / 22.5) % 16];
export const fmtDir = (h) => `${Math.round(((h % 360) + 360) % 360)}° (${windName(h)})`;

/** Mágneses elhajlás közelítése Magyarországra (2025: Sopron ~5,0°, Budapest ~5,7°, Debrecen ~6,4°; évente ~+0,1°). */
export function approxDeclination(lat, lon) {
  const y = new Date().getFullYear() + new Date().getMonth() / 12;
  return 5.7 + 0.27 * ((Number.isFinite(lon) ? lon : 19) - 19) + 0.1 * (y - 2025.5);
}

/** A kamera (készülék -Z tengely) iránya az abszolút alpha/beta/gamma szögekből (W3C, Z-X'-Y''). */
export function cameraHeading(alpha, beta, gamma) {
  const r = Math.PI / 180;
  const cA = Math.cos(alpha * r), sA = Math.sin(alpha * r);
  const cB = Math.cos(beta * r), sB = Math.sin(beta * r);
  const cG = Math.cos(gamma * r), sG = Math.sin(gamma * r);
  const vx = -cA * sG - sA * sB * cG; // kelet
  const vy = -sA * sG + cA * sB * cG; // észak
  const vz = -cB * cG;                // fel
  const horiz = Math.hypot(vx, vy);
  const flat = horiz < 0.34;
  // laposan tartott telefonnál a készülék teteje: (-sA·cB, cA·cB)
  const h = flat ? Math.atan2(-sA * cB, cA * cB) / r : Math.atan2(vx, vy) / r;
  return { h: ((h % 360) + 360) % 360, flat, tilt: Math.round(Math.atan2(vz, horiz) / r) };
}

/** iOS 13+: az iránytű engedélyét felhasználói érintésből kell kérni. */
export const needsCompassPermission = () => {
  const D = globalThis.DeviceOrientationEvent;
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  return !!(ios && D && typeof D.requestPermission === 'function');
};
export async function compassPermission() {
  const D = globalThis.DeviceOrientationEvent;
  if (needsCompassPermission()) {
    try { return (await D.requestPermission()) === 'granted'; } catch (_) { return false; }
  }
  return true;
}

/**
 * Iránytű indítása. cb({ h, flat, tilt, src }) – h földrajzi északtól; cb(null), ha nincs iránytű.
 * getPos() → { lat, lon } a mágneses elhajláshoz (böngészőben). Visszaad: leállító függvény.
 */
export function startCompass(cb, getPos = () => null) {
  const nat = globalThis.AndroidBridge;
  if (nat && nat.compassStart) {
    window.__native.onCompass = (d) => cb(d ? { h: d.h, flat: d.flat, tilt: d.tilt, src: 'szenzor', acc: d.acc } : null);
    nat.compassStart();
    return () => { window.__native.onCompass = null; try { nat.compassStop(); } catch (_) {} };
  }
  let got = false;
  const decl = () => { const p = getPos() || {}; return approxDeclination(p.lat, p.lon); };
  const onIos = (e) => {
    if (typeof e.webkitCompassHeading !== 'number' || e.webkitCompassHeading < 0) return;
    got = true;
    // a webkitCompassHeading mágneses északtól mért, a készülék helyzetét figyelembe vevő irány
    const c = e.beta != null ? cameraHeading(0, e.beta, e.gamma || 0) : { flat: false, tilt: 0 };
    cb({ h: (((e.webkitCompassHeading + decl()) % 360) + 360) % 360, flat: c.flat, tilt: c.tilt, src: 'iránytű' });
  };
  const onAbs = (e) => {
    if (e.alpha == null || e.beta == null) return;
    got = true;
    // az alpha az óramutatóval ellentétes, mágneses északtól (Chrome)
    const c = cameraHeading(e.alpha, e.beta, e.gamma || 0);
    cb({ h: (((c.h + decl()) % 360) + 360) % 360, flat: c.flat, tilt: c.tilt, src: 'iránytű' });
  };
  const absName = 'ondeviceorientationabsolute' in window ? 'deviceorientationabsolute' : null;
  if (absName) window.addEventListener(absName, onAbs);
  window.addEventListener('deviceorientation', onIos);
  const t = setTimeout(() => { if (!got) cb(null); }, 2500);
  return () => {
    clearTimeout(t);
    if (absName) window.removeEventListener(absName, onAbs);
    window.removeEventListener('deviceorientation', onIos);
  };
}

/** Földrajzi irány (fok) → rajzi (rácsirány) szög radiánban, a vetület meridiánkonvergenciájával. */
export function gridAngle(fromWgs, lat, lon, h) {
  const r = Math.PI / 180, d = 1e-4;
  const p0 = fromWgs(lon, lat);
  const p1 = fromWgs(lon + d * Math.sin(h * r) / Math.cos(lat * r), lat + d * Math.cos(h * r));
  return Math.atan2(p1[1] - p0[1], p1[0] - p0[0]);
}

/** Kezdeti irány (fok, északtól) két WGS84 pont között. */
export function bearing(lat1, lon1, lat2, lon2) {
  const r = Math.PI / 180;
  const y = Math.sin((lon2 - lon1) * r) * Math.cos(lat2 * r);
  const x = Math.cos(lat1 * r) * Math.sin(lat2 * r) - Math.sin(lat1 * r) * Math.cos(lat2 * r) * Math.cos((lon2 - lon1) * r);
  return ((Math.atan2(y, x) / r) % 360 + 360) % 360;
}
