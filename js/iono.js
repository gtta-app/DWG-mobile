// Ionoszféra / geomágneses aktivitás (NOAA SWPC, nyilvános adatok).
// A Kp-index a GNSS mérést zavaró geomágneses viharok szabványos mérőszáma (0–9).

export const KP_URL = 'https://services.swpc.noaa.gov/products/noaa-planetary-k-index-forecast.json';
export const SCALES_URL = 'https://services.swpc.noaa.gov/products/noaa-scales.json';
export const IONO_ATTRIB = 'Forrás: NOAA Space Weather Prediction Center (planetáris Kp-index és előrejelzés)';

export function kpLevel(kp) {
  if (kp >= 7) return { cls: 'sev', g: 'G' + Math.min(5, Math.floor(kp) - 4), text: 'Erős geomágneses vihar', advice: 'A cm-es RTK megbízhatatlan lehet, gyakori fixvesztés. A pontos mérést érdemes elhalasztani.' };
  if (kp >= 6) return { cls: 'bad', g: 'G2', text: 'Közepes geomágneses vihar', advice: 'Gyakori fixvesztés és hosszabb inicializálás várható. Ellenőrző mérés mindenképp javasolt.' };
  if (kp >= 5) return { cls: 'warn', g: 'G1', text: 'Kis geomágneses vihar', advice: 'Az RTK fix lassabb lehet, a pontosság romolhat. Ellenőrző mérés javasolt.' };
  if (kp >= 4) return { cls: 'mid', g: '', text: 'Mérsékelten zavart', advice: 'Általában nincs érdemi hatás, ritkán lassabb fix.' };
  return { cls: 'ok', g: '', text: 'Nyugodt', advice: 'Nincs számottevő ionoszféra-hatás a mérésre.' };
}

const HU_DAYS = ['V', 'H', 'K', 'Sze', 'Cs', 'P', 'Szo'];

/** A Kp sorozatból (megfigyelt + előrejelzett) összefoglaló és HTML. */
export function ionoHtml(series, scales) {
  const rows = series.map(r => ({ t: new Date(r.time_tag + 'Z'), kp: +r.kp, obs: r.observed === 'observed' || r.observed === 'estimated' })).filter(r => Number.isFinite(r.kp));
  const now = Date.now();
  const past = rows.filter(r => r.obs && r.t.getTime() <= now);
  const cur = past.length ? past[past.length - 1] : rows[0];
  const next24 = rows.filter(r => r.t.getTime() > now && r.t.getTime() <= now + 24 * 3600e3);
  const max24 = next24.length ? Math.max(...next24.map(r => r.kp)) : null;
  const lv = kpLevel(cur ? cur.kp : 0);
  const lvF = max24 != null ? kpLevel(max24) : null;
  // oszlopdiagram: utolsó 24 óra + következő 48 óra (3 órás sávok)
  const win = rows.filter(r => r.t.getTime() >= now - 24 * 3600e3 && r.t.getTime() <= now + 48 * 3600e3);
  const bars = win.map(r => {
    const l = kpLevel(r.kp);
    const loc = new Date(r.t);
    const isNow = cur && r.t.getTime() === cur.t.getTime();
    return `<div class="kp-b ${r.obs ? '' : 'pred'} ${isNow ? 'now' : ''}" title="${loc.toLocaleString('hu-HU')} Kp ${r.kp.toFixed(1)}"><div class="kp-v">${r.kp.toFixed(0)}</div><div class="kp-bar ${l.cls}" style="height:${Math.max(3, r.kp / 9 * 60)}px"></div><div class="kp-t">${loc.getHours() === 0 || r === win[0] ? HU_DAYS[loc.getDay()] : String(loc.getHours()).padStart(2, '0')}</div></div>`;
  }).join('');
  let g = '';
  if (scales) {
    const d = (k) => scales[k] && scales[k].G ? scales[k].G.Scale : null;
    const days = ['1', '2', '3'].map(k => scales[k] ? `${(scales[k].DateStamp || '').slice(5).replace('-', '.')}.: G${d(k) ?? '?'}` : '').filter(Boolean);
    g = `<div class="muted">NOAA geomágneses vihar skála most: <b>G${d('0') ?? '?'}</b>${days.length ? ' · előrejelzés: ' + days.join(', ') : ''}</div>`;
  }
  return `
    <div class="iono-now ${lv.cls}"><div class="iono-kp">Kp ${cur ? cur.kp.toFixed(1) : '–'}</div><div><b>${lv.text}${lv.g ? ' (' + lv.g + ')' : ''}</b><br><span>${lv.advice}</span></div></div>
    ${lvF && max24 >= 5 ? `<div class="wx-warn">⚠️ A következő 24 órában ${lvF.text.toLowerCase()} várható (Kp max. ${max24.toFixed(1)}).</div>` : `<div class="muted">Következő 24 óra: Kp max. ${max24 != null ? max24.toFixed(1) : '–'} (${lvF ? lvF.text.toLowerCase() : '–'})</div>`}
    <div class="kp-chart">${bars}</div>
    <div class="muted" style="font-size:12px">Sötét oszlop: mért · halvány: előrejelzés · 3 órás sávok, helyi idő</div>
    ${g}
    <p class="muted" style="font-size:12px">A Kp-index az egész Földre vonatkozó geomágneses aktivitás. Magyarországon Kp 5 felett nő meg az ionoszféra-zavar RTK-ra gyakorolt hatása. A GNSSnet.hu saját, hálózati ionoszféra-mérését a GNSSnet Monitor mutatja. ${IONO_ATTRIB}.</p>`;
}
