// Időjárás a rajz helyén (Open-Meteo, kulcs nélkül, CC BY 4.0)

export const WEATHER_ATTRIB = 'Időjárási adatok: Open-Meteo.com (CC BY 4.0)';

export function weatherUrl(lat, lon) {
  const p = new URLSearchParams({
    latitude: lat.toFixed(4),
    longitude: lon.toFixed(4),
    current: 'temperature_2m,apparent_temperature,relative_humidity_2m,precipitation,weather_code,cloud_cover,wind_speed_10m,wind_direction_10m,wind_gusts_10m',
    hourly: 'temperature_2m,precipitation_probability,precipitation,weather_code,wind_speed_10m,wind_gusts_10m',
    daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,wind_speed_10m_max,wind_gusts_10m_max,sunrise,sunset',
    timezone: 'Europe/Budapest',
    forecast_days: '7',
    wind_speed_unit: 'ms',
  });
  return 'https://api.open-meteo.com/v1/forecast?' + p.toString();
}

// WMO időjáráskódok
const WMO = {
  0: ['Derült', '☀️'], 1: ['Túlnyomóan derült', '🌤️'], 2: ['Részben felhős', '⛅'], 3: ['Borult', '☁️'],
  45: ['Köd', '🌫️'], 48: ['Zúzmarás köd', '🌫️'],
  51: ['Gyenge szitálás', '🌦️'], 53: ['Szitálás', '🌦️'], 55: ['Erős szitálás', '🌧️'],
  56: ['Ónos szitálás', '🌧️'], 57: ['Erős ónos szitálás', '🌧️'],
  61: ['Gyenge eső', '🌦️'], 63: ['Eső', '🌧️'], 65: ['Erős eső', '🌧️'],
  66: ['Ónos eső', '🌧️'], 67: ['Erős ónos eső', '🌧️'],
  71: ['Gyenge havazás', '🌨️'], 73: ['Havazás', '🌨️'], 75: ['Erős havazás', '❄️'], 77: ['Hószemcse', '🌨️'],
  80: ['Gyenge zápor', '🌦️'], 81: ['Zápor', '🌧️'], 82: ['Heves zápor', '⛈️'],
  85: ['Hózápor', '🌨️'], 86: ['Erős hózápor', '❄️'],
  95: ['Zivatar', '⛈️'], 96: ['Zivatar jégesővel', '⛈️'], 99: ['Heves zivatar jégesővel', '⛈️'],
};
export function wmo(code) { return WMO[code] || ['Ismeretlen', '❔']; }

const DIRS = ['É', 'ÉÉK', 'ÉK', 'KÉK', 'K', 'KDK', 'DK', 'DDK', 'D', 'DDNy', 'DNy', 'NyDNy', 'Ny', 'NyÉNy', 'ÉNy', 'ÉÉNy'];
export function windDir(deg) { return Number.isFinite(deg) ? DIRS[Math.round(deg / 22.5) % 16] : ''; }

const DAYS = ['vasárnap', 'hétfő', 'kedd', 'szerda', 'csütörtök', 'péntek', 'szombat'];

function esc(s) { return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
const r1 = (v) => Number.isFinite(v) ? (Math.round(v * 10) / 10).toLocaleString('hu-HU') : '–';
const r0 = (v) => Number.isFinite(v) ? Math.round(v).toLocaleString('hu-HU') : '–';

/** Terepi figyelmeztetések (mérésre, munkavégzésre hatással lévő időjárás). */
function warnings(d) {
  const w = [];
  const c = d.current;
  if (c.wind_gusts_10m >= 15) w.push(`Erős széllökések (${r0(c.wind_gusts_10m)} m/s)`);
  if ([56, 57, 66, 67].includes(c.weather_code)) w.push('Ónos csapadék, csúszós felületek');
  if ([95, 96, 99].includes(c.weather_code)) w.push('Zivatar: villámveszély, a terepi mérést szüneteltesd');
  const h = d.hourly;
  const now = Date.now();
  for (let i = 0; i < h.time.length; i++) {
    const t = new Date(h.time[i]).getTime();
    if (t < now || t > now + 6 * 3600e3) continue;
    if ([95, 96, 99].includes(h.weather_code[i])) { w.push('Zivatar várható a következő 6 órában'); break; }
  }
  return [...new Set(w)];
}

export function weatherHtml(d, placeLabel) {
  const c = d.current;
  const [desc, ic] = wmo(c.weather_code);
  const warn = warnings(d);
  const now = Date.now();
  // következő 12 óra
  const h = d.hourly;
  let start = h.time.findIndex(t => new Date(t).getTime() > now - 3600e3);
  if (start < 0) start = 0;
  const hours = [];
  for (let i = start; i < Math.min(start + 12, h.time.length); i++) {
    hours.push(`<div class="wx-h"><div class="muted">${h.time[i].slice(11, 13)}h</div><div class="wx-ic">${wmo(h.weather_code[i])[1]}</div><div><b>${r0(h.temperature_2m[i])}°</b></div><div class="wx-p">${h.precipitation_probability[i] != null ? r0(h.precipitation_probability[i]) + '%' : ''}</div><div class="muted">${r0(h.wind_speed_10m[i])} m/s</div></div>`);
  }
  const dd = d.daily;
  const days = dd.time.map((t, i) => {
    const dt = new Date(t + 'T12:00');
    const name = i === 0 ? 'Ma' : i === 1 ? 'Holnap' : DAYS[dt.getDay()];
    return `<div class="wx-d"><span class="wx-dn">${name}<small>${t.slice(5).replace('-', '.')}.</small></span><span class="wx-ic">${wmo(dd.weather_code[i])[1]}</span><span><b>${r0(dd.temperature_2m_max[i])}°</b> / ${r0(dd.temperature_2m_min[i])}°</span><span class="wx-p">${r1(dd.precipitation_sum[i])} mm${dd.precipitation_probability_max[i] != null ? ' · ' + r0(dd.precipitation_probability_max[i]) + '%' : ''}</span><span class="muted">${r0(dd.wind_gusts_10m_max[i])} m/s</span></div>`;
  }).join('');
  return `
    <div class="muted">${esc(placeLabel)}</div>
    <div class="wx-now"><div class="wx-big">${ic}</div><div><div class="wx-t">${r1(c.temperature_2m)} °C</div><div>${esc(desc)} · hőérzet ${r1(c.apparent_temperature)} °C</div></div></div>
    ${warn.length ? `<div class="wx-warn">⚠️ ${warn.map(esc).join('<br>⚠️ ')}</div>` : ''}
    <div class="kv">
      <div>Szél</div><div>${r1(c.wind_speed_10m)} m/s ${windDir(c.wind_direction_10m)} (lökés ${r1(c.wind_gusts_10m)} m/s)</div>
      <div>Csapadék</div><div>${r1(c.precipitation)} mm (most)</div>
      <div>Páratartalom</div><div>${r0(c.relative_humidity_2m)}%</div>
      <div>Felhőzet</div><div>${r0(c.cloud_cover)}%</div>
      <div>Napkelte / -nyugta</div><div>${(dd.sunrise[0] || '').slice(11)} / ${(dd.sunset[0] || '').slice(11)}</div>
      <div>Frissítve</div><div>${esc((c.time || '').replace('T', ' '))}</div>
    </div>
    <p class="muted" style="margin:10px 0 4px">Következő órák</p>
    <div class="wx-hours">${hours.join('')}</div>
    <p class="muted" style="margin:12px 0 4px">7 napos előrejelzés</p>
    <div class="wx-days">${days}</div>
    <p class="muted" style="margin-top:10px">${WEATHER_ATTRIB}</p>`;
}
