// GNSSnet.hu (Lechner Tudásközpont – Kozmikus Geodéziai Obszervatórium) nyilvános adatai.
// Források: www.gnssnet.hu (NTRIP beállítások, karbantartások, kapcsolatok) és a casterek szabványos NTRIP forrástáblázata.

export const GNSSNET = {
  casters: [
    { host: 'ntrip1.gnssnet.hu', ip: '84.206.45.44', port: 2101, label: 'NTRIP1 (Budapest)' },
    { host: 'ntrip2.gnssnet.hu', ip: '37.220.132.38', port: 2101, label: 'NTRIP2 (Penc)' },
  ],
  // a www.gnssnet.hu „NTRIP beállítások” oldalán példaként említett korrekciótípusok
  exampleMounts: [
    ['SGO_PRS3.2', 'hálózati (pszeudo-referenciaállomás)'],
    ['SGO_FKP3.2', 'hálózati (FKP)'],
    ['SGO_RTK3.2', 'egybázisos – az állomások közelében, pl. ellenőrző méréshez'],
  ],
  phones: [
    ['GNSS Szolgáltató Központ', '+36 27 200 930', 'munkanap 7:30–16:00, péntek 7:30–13:30'],
    ['GNSS Szolgáltató Központ', '+36 27 200 931', ''],
    ['Ügyelet', '+36 30 867 2570', 'munkanap 16:00–19:00, péntek 13:30–19:00, szombat 8:00–16:00'],
  ],
  monitorUrl: 'https://monitor.gnssnet.hu/',
  maintenanceUrl: 'https://www.gnssnet.hu/index.php?r=site%2Fmaintenance',
  ntripHelpUrl: 'https://www.gnssnet.hu/index.php?r=site%2Fntripbeallitas',
  siteUrl: 'https://www.gnssnet.hu/',
};

/**
 * NTRIP forrástáblázat feldolgozása (STR rekordok).
 * STR;mountpoint;identifier;format;format-details;carrier;nav-system;network;country;lat;lon;nmea;solution;generator;compr;auth;fee;bitrate;misc
 */
export function parseSourcetable(text) {
  const streams = [];
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line.startsWith('STR;')) continue;
    const f = line.split(';');
    const lat = parseFloat(f[9]), lon = parseFloat(f[10]);
    streams.push({
      mount: f[1] || '',
      id: f[2] || '',
      format: f[3] || '',
      details: f[4] || '',
      carrier: f[5] || '',
      nav: f[6] || '',
      network: f[7] || '',
      country: f[8] || '',
      lat: Number.isFinite(lat) ? lat : null,
      lon: Number.isFinite(lon) ? lon : null,
      nmea: f[11] === '1',
      network_sol: f[12] === '1', // 0: egybázisos, 1: hálózati megoldás
      auth: f[15] || '',
      fee: f[16] || '',
      bitrate: parseInt(f[17], 10) || 0,
    });
  }
  return streams;
}

/** Egybázisos adatfolyamokból a referenciaállomások (azonos helyen lévők összevonva). */
export function stationsFrom(streams) {
  const map = new Map();
  for (const s of streams) {
    if (s.network_sol || s.lat == null || s.lon == null || (Math.abs(s.lat) < 1e-6 && Math.abs(s.lon) < 1e-6)) continue;
    const key = s.lat.toFixed(3) + ',' + s.lon.toFixed(3);
    let st = map.get(key);
    if (!st) { st = { name: s.id || s.mount, lat: s.lat, lon: s.lon, mounts: [], country: s.country }; map.set(key, st); }
    st.mounts.push(s.mount);
  }
  return [...map.values()];
}

export function distKm(lat1, lon1, lat2, lon2) {
  const R = 6371.0088, rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad, dLon = (lon2 - lon1) * rad;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}
export function bearing(lat1, lon1, lat2, lon2) {
  const rad = Math.PI / 180;
  const y = Math.sin((lon2 - lon1) * rad) * Math.cos(lat2 * rad);
  const x = Math.cos(lat1 * rad) * Math.sin(lat2 * rad) - Math.sin(lat1 * rad) * Math.cos(lat2 * rad) * Math.cos((lon2 - lon1) * rad);
  return (Math.atan2(y, x) / rad + 360) % 360;
}

/** A www.gnssnet.hu karbantartási oldalának „Tervezett karbantartások” része. */
export function parseMaintenance(html) {
  let t = String(html);
  const a = t.indexOf('Tervezett karbantart');
  if (a >= 0) t = t.slice(a);
  const b = t.indexOf('Régebbi karbantart');
  if (b >= 0) t = t.slice(0, b);
  t = t.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');
  const out = [];
  const re = /([A-Z0-9]{4})\s*\(\s*([^)]*?)\s*\)\s*(\d{4}-\d\d-\d\d \d\d:\d\d)\s*-\s*(\d{4}-\d\d-\d\d \d\d:\d\d)(?:.*?Bejelentés ideje:\s*(\d{4}-\d\d-\d\d \d\d:\d\d))?/g;
  let m;
  while ((m = re.exec(t))) out.push({ code: m[1], place: m[2], from: m[3], to: m[4], announced: m[5] || '' });
  return out;
}
