// CORRIGO (Infobex Kft.) – magyarországi magán RTK/VRS korrekciós hálózat nyilvános adatai.
// Állomások és hírek: www.corrigo.hu (Strapi API), ionoszféra I95 index: portal.corrigo.hu.

export const CORRIGO = {
  siteUrl: 'https://www.corrigo.hu/',
  networkUrl: 'https://www.corrigo.hu/network',
  newsUrl: 'https://www.corrigo.hu/news',
  infoUrl: 'https://www.corrigo.hu/services',
  portalUrl: 'https://portal.corrigo.hu/',
  stationsApi: 'https://www.corrigo.hu/api/stations/',
  articlesApi: 'https://www.corrigo.hu/api/articles?populate=*&sort=date:desc',
  i95Api: 'https://portal.corrigo.hu/api/v1/network/i95',
  stationUrl: (code) => `https://www.corrigo.hu/network/stations/${encodeURIComponent(code)}`,
  articleUrl: (id) => `https://www.corrigo.hu/articles/${encodeURIComponent(id)}`,
  phone: '+36 79 523 168',
  email: 'info@corrigo.hu',
  address: '6500 Baja, Szegedi út 121.',
  // a corrigo.hu „mountpoint-ok a CORRIGO-ban” leírása szerint
  formats: [
    ['Autoswitch', 'RTCM 3.1 – GPS + GLONASS, fáziskorrekció és antennaadatok'],
    ['Autoswitch MSM', 'RTCM 3.2 MSM – GPS + GLONASS + Galileo + BeiDou'],
    ['CMR+', 'Trimble CMR+ – GPS, GLONASS, Galileo, BeiDou'],
  ],
  crs: 'ETRS89',
};

/** "46° 28' 1.78190\" N" → tizedfok. */
function dms(s) {
  const m = /(-?\d+(?:[.,]\d+)?)\s*°\s*(\d+(?:[.,]\d+)?)?\s*'?\s*(\d+(?:[.,]\d+)?)?\s*"?\s*([NSEW])?/i.exec(s);
  if (!m) return NaN;
  const n = (v) => (v ? parseFloat(v.replace(',', '.')) : 0);
  let v = Math.abs(n(m[1])) + n(m[2]) / 60 + n(m[3]) / 3600;
  if (n(m[1]) < 0 || /[SW]/i.test(m[4] || '')) v = -v;
  return v;
}

/** A www.corrigo.hu /api/stations/ válaszából egységes állomáslista ({ name, code, lat, lon, ... }). */
export function corrigoStations(json) {
  const arr = (json && json.data) || [];
  const out = [];
  for (const s of arr) {
    const parts = String(s.posWgs || '').split(';');
    let lat = NaN, lon = NaN, h = NaN;
    // a címkék (λ/φ) a forrásban fel vannak cserélve, ezért az égtáj betűje alapján döntünk
    for (const p of parts) {
      const v = p.replace(/^[^=]*=/, '');
      if (/N|S/.test(v) && /°/.test(v)) lat = dms(v);
      else if (/E|W/.test(v) && /°/.test(v)) lon = dms(v);
      else if (/^h=/.test(p.trim())) h = parseFloat(v.replace(',', '.'));
    }
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const eov = {};
    for (const p of String(s.posEov || '').split(';')) { const [k, v] = p.split('='); if (k && v) eov[k.trim()] = parseFloat(v.replace(',', '.')); }
    out.push({
      net: 'corrigo', name: s.stationCode || s.town, code: s.stationCode || '', town: s.town || '', lat, lon, h,
      eovY: eov.Y, eovX: eov.X, receiver: [s.receiverManufacturer, s.receiverName].filter(Boolean).join(' '),
      antenna: s.antennaName || '', since: s.installationDate || '', place: (s.detailedLocation || '').replace(/\s+/g, ' ').trim(),
      mounts: [],
    });
  }
  return out;
}

/** Hírek: a legutóbbi néhány cikk. */
export function corrigoNews(json, n = 4) {
  const arr = (json && json.data) || [];
  return arr.slice(0, n).map(a => ({ id: a.documentId || a.id, title: a.title || '', summary: a.summary || '', date: a.date || (a.publishedAt || '').slice(0, 10), type: a.type }));
}

/** I95 ionoszféra-index szintje a CORRIGO leírása szerint. */
export function i95Level(v) {
  if (v <= 2) return { cls: 'ok', text: 'Nyugodt ionoszféra', advice: 'Kis elektrontartalom, a mérést nem zavarja az ionoszféra.' };
  if (v <= 4) return { cls: 'mid', text: 'Nagy elektrontartalom', advice: 'Nagy elektrontartalom, de anomália nincs – általában nincs érdemi hatás.' };
  if (v <= 8) return { cls: 'warn', text: 'Magas elektrontartalom', advice: 'Anomáliákra kell számítani: lassabb fix, romló pontosság. Ellenőrző mérés javasolt.' };
  return { cls: 'bad', text: 'Erősen zavart ionoszféra', advice: 'Gyakori fixvesztés várható, a cm-es mérést érdemes elhalasztani.' };
}

/** Az óránkénti I95 sorozat ([{t, v}]) megjelenítése. */
export function i95Html(rows) {
  const r = (rows || []).map(x => ({ t: new Date(x.t), v: +x.v })).filter(x => Number.isFinite(x.v)).sort((a, b) => a.t - b.t).slice(-24);
  if (!r.length) return '<p class="muted">Nincs I95 adat.</p>';
  const cur = r[r.length - 1];
  const max = Math.max(...r.map(x => x.v));
  const lv = i95Level(cur.v);
  const bars = r.map((x, i) => {
    const l = i95Level(x.v);
    return `<div class="kp-b ${i === r.length - 1 ? 'now' : ''}" title="${x.t.toLocaleString('hu-HU')} I95 ${x.v.toFixed(2)}"><div class="kp-v">${x.v < 10 ? x.v.toFixed(1) : Math.round(x.v)}</div><div class="kp-bar ${l.cls}" style="height:${Math.max(3, Math.min(x.v, 10) / 10 * 60)}px"></div><div class="kp-t">${String(x.t.getHours()).padStart(2, '0')}</div></div>`;
  }).join('');
  const age = Math.round((Date.now() - cur.t.getTime()) / 60000);
  return `
    <div class="iono-now ${lv.cls}"><div class="iono-kp">I95 ${cur.v.toFixed(1)}</div><div><b>${lv.text}</b><br><span>${lv.advice}</span></div></div>
    <div class="muted">Utolsó 24 óra maximuma: ${max.toFixed(1)} · frissítve ${age < 90 ? age + ' perce' : cur.t.toLocaleString('hu-HU')}</div>
    <div class="kp-chart">${bars}</div>
    <p class="muted" style="font-size:12px">Az I95 index a CORRIGO hálózat óránkénti ionoszféra-mutatója: ≤ 2 nyugodt, ≤ 4 nagy elektrontartalom anomália nélkül, ≤ 10 anomáliákra kell számítani. Forrás: CORRIGO (Infobex Kft.).</p>`;
}
