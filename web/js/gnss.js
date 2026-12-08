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

// ---------------- GNSSnet.hu Monitor (nyilvános, bejelentkezés nélküli nézet adatai) ----------------
const MONITOR_API = 'https://monitor.gnssnet.hu/api/trpc/';
const MONITOR_SERVER = 3; // a Monitor nyilvános nézetének alapértelmezett szervere

function trpcUrl(path, input) {
  return MONITOR_API + path + '?input=' + encodeURIComponent(JSON.stringify({ json: input }));
}
export function trpcData(text) {
  const j = JSON.parse(text);
  if (j.error) throw new Error((j.error.json && j.error.json.message) || 'Monitor hiba');
  return j.result.data.json;
}
export function monitorStationsUrl() { return trpcUrl('stationStates.user.get', { serverId: MONITOR_SERVER }); }

// A Monitor oldal a Luxon "yyyy-MM-ddTHH" formátumával küldi az időt (T = helyi idő ÓÓ:pp, itt UTC);
// a szerver ugyanígy értelmezi, ezért pontosan ezt a formát állítjuk elő.
function monitorTime(d) {
  const p = (n) => String(n).padStart(2, '0');
  const hh = p(d.getUTCHours());
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}${hh}:${p(d.getUTCMinutes())}${hh}`;
}
export function monitorIonoUrl(hours = 6) {
  const end = new Date(), start = new Date(end.getTime() - hours * 3600e3);
  return trpcUrl('iono.get', { serverId: MONITOR_SERVER, start: monitorTime(start), end: monitorTime(end) });
}

/** Ionoszféra RMS minősítése a Monitor küszöbei szerint (méter). */
export function ionoLevel(v) {
  if (v == null || !Number.isFinite(v)) return { cls: 'bad', text: 'nincs adat' };
  if (v <= 0.03) return { cls: 'ok', text: 'kedvező' };
  if (v < 0.05) return { cls: 'warn', text: 'mérsékelt zavar' };
  return { cls: 'bad', text: 'erős zavar' };
}

/** Kiugró értékek szűrése (ahogy a Monitor grafikonja is teszi). */
function cleanIono(rows) {
  const out = [];
  for (let i = 0; i < rows.length; i++) {
    const n = rows[i], nx = rows[i + 1];
    if (n.rmsIono <= 9e-4 || n.rmsIono > 1) continue;
    if (nx && Math.abs(nx.rmsIono - n.rmsIono) > 0.005) continue;
    out.push(n);
  }
  return out;
}

function sparkline(vals, w = 260, h = 46) {
  if (vals.length < 2) return '';
  const max = Math.max(0.06, ...vals), min = 0;
  const pts = vals.map((v, i) => `${(i / (vals.length - 1) * w).toFixed(1)},${(h - (v - min) / (max - min) * h).toFixed(1)}`).join(' ');
  const y = (v) => (h - v / max * h).toFixed(1);
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">
    <rect x="0" y="0" width="${w}" height="${y(0.05)}" fill="rgba(255,93,93,.12)"/>
    <rect x="0" y="${y(0.05)}" width="${w}" height="${(y(0.03) - y(0.05)).toFixed(1)}" fill="rgba(255,160,60,.12)"/>
    <polyline points="${pts}" fill="none" stroke="#7cc4ff" stroke-width="1.6"/></svg>`;
}

export function monitorIonoHtml(rows) {
  const nets = [1, 2].map(id => {
    const r = cleanIono(rows.filter(x => x.networkId === id).sort((a, b) => a.timestamp < b.timestamp ? -1 : 1));
    const last = r[r.length - 1];
    const fresh = last && Date.now() - new Date(last.timestamp).getTime() < 20 * 60e3;
    const v = last ? last.rmsIono : null;
    const lv = fresh ? ionoLevel(v) : { cls: 'bad', text: last ? 'nem friss adat' : 'nincs adat' };
    const mx = r.length ? Math.max(...r.map(x => x.rmsIono)) : null;
    return `<div class="iono-net"><div class="iono-now ${lv.cls}"><div class="iono-kp">${v != null ? v.toFixed(3) + ' m' : '–'}</div><div><b>NET${id}: ${lv.text}</b><br><small>${last ? 'mérve: ' + new Date(last.timestamp).toLocaleTimeString('hu-HU', { hour: '2-digit', minute: '2-digit' }) : ''}${mx != null ? ' · 6 órás max.: ' + mx.toFixed(3) + ' m' : ''}</small></div></div>${sparkline(r.map(x => x.rmsIono))}</div>`;
  }).join('');
  return `${nets}<div class="muted" style="font-size:12px">A GNSSnet.hu hálózati ionoszféra-modelljének RMS hibája (utolsó 6 óra). Monitor szerinti minősítés: ≤ 0,03 m kedvező · 0,03–0,05 m mérsékelt · ≥ 0,05 m erős zavar – ilyenkor a hálózati RTK fix nehezebb, pontatlanabb lehet.</div>`;
}

/** A Monitor állomásai (a *_RTK nevűek felhasználói oldali ellenőrző pontok, nem referenciaállomások). */
export function monitorStations(rows) {
  return rows.filter(r => Number.isFinite(r.latitude) && Number.isFinite(r.longitude) && !/RTK/.test(r.stationName)).map(r => ({
    name: r.stationName, lat: r.latitude, lon: r.longitude, online: !!r.isOnline, mounts: [],
    sats: { GPS: [r.gpsFixed, r.gpsTracked], GLO: [r.gloFixed, r.gloTracked], GAL: [r.galFixed, r.galTracked], BDS: [r.bdsFixed, r.bdsTracked] },
    since: r.timeElapsed || '',
  }));
}
