// AFL (aknafelvételi lap) űrlap: táblázatos adatbevitel, piszkozat, lap rajzolása / újrarajzolása.
import { emptyAfl, newDuct, drawAfl, nextOrigin, sheets, sheetAt, sheetEntities, aflReady, wallCompass, cornerName, wallSummary, WALLS, SHEET_W, SHEET_H } from './afl.js';
import { wgsToEov } from './proj.js';

const DIAMS = ['105', '110', '100', '90', '125', '63', '50', '40', '32'];
const JELEK = ['m', 'b', 'e', 'a', ''];
const LPE_D = ['32', '40', '25'];
const CAB_JEL = [['atmeno', 'átmenő'], ['kotes', 'kötés'], ['tartalek', 'tartalék']];
const DRAFT_KEY = 'aflDraft';

export function createAflUi(ctx) {
  const { S, R, openSheet, closeSheet, modal, toast, esc, beginOp, commitOp, fullRender, loadTemplate } = ctx;
  let data = null, target = null, wallTab = 'A';

  const saveDraft = () => { try { localStorage.setItem(DRAFT_KEY, JSON.stringify(data)); } catch (_) {} };
  const loadDraft = () => { try { const d = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null'); return d && d.walls ? d : null; } catch (_) { return null; } };
  const opt = (list, v) => list.map(x => Array.isArray(x)
    ? `<option value="${esc(x[0])}" ${String(v) === x[0] ? 'selected' : ''}>${esc(x[1])}</option>`
    : `<option value="${esc(x)}" ${String(v) === x ? 'selected' : ''}>${esc(x || '–')}</option>`).join('');
  const inp = (k, v, ph = '', extra = '') => `<input data-k="${k}" value="${esc(v ?? '')}" placeholder="${esc(ph)}" ${extra}>`;
  const numInp = (k, v, ph = '') => inp(k, v, ph, 'inputmode="decimal"');

  function setPath(k, v) {
    const parts = k.split('.');
    let o = data;
    for (let i = 0; i < parts.length - 1; i++) o = o[parts[i]];
    const last = parts[parts.length - 1];
    o[last] = (last === 'lpe') ? (+v || 0) : v;
  }

  function ductOptions() {
    const out = [];
    for (const w of WALLS) data.walls[w].ducts.forEach((d, i) => out.push([`${w}${i + 1}`, `${w}${i + 1} – Ø${d.d}${d.lpe ? ' + ' + d.lpe + ' LPE' : ''}`]));
    return out;
  }

  function wallHtml() {
    const w = wallTab, wall = data.walls[w];
    const comp = wallCompass(data.north, w);
    const rows = wall.ducts.map((d, i) => `
      <div class="afl-duct" data-i="${i}">
        <div class="afl-dl">
          <b class="afl-no">${i + 1}.</b>
          <select data-k="walls.${w}.ducts.${i}.d" title="Átmérő">${DIAMS.map(x => `<option value="${x}" ${d.d === x ? 'selected' : ''}>Ø${x}</option>`).join('')}${DIAMS.includes(d.d) ? '' : `<option selected>${esc(d.d)}</option>`}</select>
          <select data-k="walls.${w}.ducts.${i}.jel" title="Jel (pl. m, b, e)">${opt(JELEK, d.jel)}</select>
          <select data-k="walls.${w}.ducts.${i}.lpe" title="Alcsövek (LPE) száma">${[0, 1, 2, 3].map(n => `<option value="${n}" ${+d.lpe === n ? 'selected' : ''}>${n ? n + ' LPE' : 'nincs LPE'}</option>`).join('')}</select>
          ${d.lpe ? `<select data-k="walls.${w}.ducts.${i}.lpeD" title="LPE átmérő">${LPE_D.map(x => `<option value="${x}" ${d.lpeD === x ? 'selected' : ''}>Ø${x}</option>`).join('')}</select>` : ''}
          <button class="ib small afl-del" data-del="${i}" title="Cső törlése">×</button>
        </div>
        <div class="afl-dl">
          ${inp(`walls.${w}.ducts.${i}.kabel`, d.kabel, 'kábel a csőben (üres = nincs)')}
          ${inp(`walls.${w}.ducts.${i}.cel`, d.cel, 'felirat / cél (pl. 11.332-007)')}
        </div>
      </div>`).join('');
    const sum = wallSummary(wall).map(s => s.replace(/%%c/g, 'Ø')).join(' · ');
    return `
      <div class="row"><label>Irány (${comp})</label>${inp(`walls.${w}.irany`, wall.irany, 'szomszéd akna / CSONK')}</div>
      <div class="row"><label>Mérés kezdete</label>
        <select data-k="walls.${w}.from">
          <option value="L" ${wall.from !== 'R' ? 'selected' : ''}>bal sarok – ${cornerName(data.north, w, 'L')}</option>
          <option value="R" ${wall.from === 'R' ? 'selected' : ''}>jobb sarok – ${cornerName(data.north, w, 'R')}</option>
        </select></div>
      <p class="muted" style="margin:0 0 4px">Az aknában állva, a falra nézve. A vízszintes méret a saroktól, a mélység az akna tetejétől értendő.</p>
      <div class="row"><label>Saroktól (m)</label>${numInp(`walls.${w}.u1`, wall.u1, 'köteg eleje')}${numInp(`walls.${w}.u2`, wall.u2, 'köteg vége')}</div>
      <div class="row"><label>Mélység (m)</label>${numInp(`walls.${w}.d1`, wall.d1, 'köteg teteje')}${numInp(`walls.${w}.d2`, wall.d2, 'köteg alja')}</div>
      <div class="row"><label>Oszlopok / fal</label>${numInp(`walls.${w}.cols`, wall.cols, 'oszlop: auto')}${numInp(`walls.${w}.len`, wall.len, 'falhossz m: auto')}</div>
      <div class="afl-ducts">${rows || '<p class="muted">Ezen a falon nincs cső.</p>'}</div>
      <div class="btnrow" style="margin-top:6px">
        <button class="small" id="aflAdd1">+ cső</button>
        <button class="small" id="aflAdd4">+ 4 cső</button>
        ${wall.ducts.length ? '<button class="small" id="aflCopyKab">Kábel/felirat az összesre az 1. alapján</button>' : ''}
      </div>
      ${sum ? `<p class="muted">Összesítő a lapon: ${esc(sum)}</p>` : ''}
      <p class="muted">A számozás a legmélyebb sortól indul, a mérés kezdő sarkától. Azonos „felirat / cél” csöveket a rajz közös szaggatott keretbe teszi, mutatóvonallal.</p>`;
  }

  function cablesHtml() {
    const ducts = ductOptions();
    const rows = data.cables.map((c, i) => `
      <div class="afl-duct">
        <div class="afl-dl">
          ${inp(`cables.${i}.nev`, c.nev, 'kábel (pl. Fve 24x12B)')}
          <button class="ib small" data-cdel="${i}" title="Kábel törlése">×</button>
        </div>
        <div class="afl-dl">
          <select data-k="cables.${i}.from"><option value="">honnan…</option>${opt(ducts, c.from)}</select>
          <select data-k="cables.${i}.to"><option value="" ${!c.to ? 'selected' : ''}>– itt végződik</option>${opt(ducts, c.to)}</select>
          <select data-k="cables.${i}.jel">${opt(CAB_JEL, c.jel)}</select>
        </div>
      </div>`).join('');
    return `${rows || '<p class="muted">Nincs kábel a fenéken.</p>'}
      <div class="btnrow" style="margin-top:6px"><button class="small" id="aflAddCab">+ kábel</button></div>
      <p class="muted">A kábel a „honnan” csőből a fenéken át a „hová” csőbe fut. Kötés: csokornyakkendő jel, tartalék: hurok jel a fenéken.</p>`;
  }

  function formHtml() {
    const a = data.akna;
    return `
      <details open class="afl-sec"><summary>Lap adatai</summary>
        <div class="row"><label>Utca, házszám</label>${inp('cim', data.cim, 'Település, utca házszám')}</div>
        <div class="row"><label>Rajzszám</label>${inp('rajzsz', data.rajzsz)}</div>
        <div class="row"><label>Lapszám</label>${inp('lapsz', data.lapsz, 'pl. 5/11')}</div>
        <div class="row"><label>Szelvényszám</label>${inp('szelvsz', data.szelvsz)}</div>
        <div class="row"><label>Azonosító</label>${inp('sorsz', data.sorsz)}</div>
      </details>
      <details class="afl-sec"><summary>Akna adatai</summary>
        <div class="row"><label>Típusa</label>${inp('akna.tipus', a.tipus, 'pl. BK2, SZ2, A1')}</div>
        <div class="row"><label>Mérete (m)</label>${inp('akna.meret', a.meret, 'hossz x szél. x mély.')}</div>
        <div class="row"><label>Mélysége (m)</label>${numInp('akna.melyseg', a.melyseg)}</div>
        <div class="row"><label>Fedlap mérete</label>${inp('akna.fedlap', a.fedlap, 'pl. 1,01x0,86')}</div>
        <div class="row"><label>Terhelhetőség (t)</label>${inp('akna.teher', a.teher)}</div>
        <div class="row"><label>Építés éve</label>${numInp('akna.ev', a.ev)}</div>
        <div class="row"><label>EOV</label>${inp('akna.eov', a.eov, 'Y;X')}</div>
        <div class="row"><label>GPS</label>${inp('akna.gps', a.gps, 'szél.;hossz.')}</div>
        <div class="btnrow" style="margin-top:0"><button class="small" id="aflGps" data-icon="gps">Kitöltés a telefon GPS-éből</button></div>
        <p class="muted" style="margin:2px 0 6px">Tipp: előbb mérj GPS pontátlagolással (menü) – ha 15 percen belül volt átlagolás, annak eredményét írja be.</p>
      </details>
      <details open class="afl-sec"><summary>Tájolás</summary>
        <div class="row"><label>Északra néző fal</label>
          <div class="seg" id="aflNorth">${WALLS.map(w => `<button class="small ${data.north === w ? 'on' : ''}" data-north="${w}">${w}</button>`).join('')}</div></div>
        <p class="muted" id="aflCompass">${WALLS.map(w => `${w}: ${wallCompass(data.north, w)}`).join(' · ')} — a lapon az A fal van fent, a D jobbra, a B lent, a C balra.</p>
      </details>
      <details open class="afl-sec"><summary>Falak és csövek</summary>
        <div class="seg" id="aflWalls">${WALLS.map(w => `<button class="small ${wallTab === w ? 'on' : ''}" data-wall="${w}">${w} (${wallCompass(data.north, w)}) · ${data.walls[w].ducts.length}</button>`).join('')}</div>
        <div id="aflWall">${wallHtml()}</div>
      </details>
      <details class="afl-sec" ${data.cables.length ? 'open' : ''}><summary>Kábelek a fenéken (kötés, tartalék)</summary>
        <div id="aflCables">${cablesHtml()}</div>
      </details>
      <div class="btnrow">
        <button class="primary" id="aflDraw" data-icon="check">${target && target.sheet ? 'Lap újrarajzolása' : 'Lap rajzolása'}</button>
        <button id="aflReset">Üres űrlap</button>
      </div>
      <p class="muted">${target && target.sheet ? 'A lap tartalma újrarajzolódik; a lapra kézzel rajzolt elemek is törlődnek (visszavonható).' : 'Az új lap a rajzban lévő utolsó lap mellé kerül.'} Az adatok a lapba mentődnek, később a lapra koppintva szerkeszthetők (Menü → AFL lap).</p>`;
  }

  function mount(body) {
    const panel = body.closest('.sheet-panel'); if (panel) panel.classList.add('tall');
    const rerender = (part) => {
      if (part === 'wall') { body.querySelector('#aflWall').innerHTML = wallHtml(); body.querySelector('#aflWalls').innerHTML = WALLS.map(w => `<button class="small ${wallTab === w ? 'on' : ''}" data-wall="${w}">${w} (${wallCompass(data.north, w)}) · ${data.walls[w].ducts.length}</button>`).join(''); }
      if (part === 'wall' || part === 'cables') body.querySelector('#aflCables').innerHTML = cablesHtml();
      saveDraft();
    };
    body.addEventListener('input', (e) => {
      const k = e.target.dataset && e.target.dataset.k; if (!k) return;
      setPath(k, e.target.value); saveDraft();
    });
    body.addEventListener('change', (e) => {
      const k = e.target.dataset && e.target.dataset.k; if (!k) return;
      setPath(k, e.target.value);
      if (/\.(lpe|d)$/.test(k) || /\.from$/.test(k) && k.startsWith('walls')) rerender('wall'); else saveDraft();
    });
    body.addEventListener('click', async (e) => {
      const t = e.target.closest('button'); if (!t) return;
      const wall = data.walls[wallTab];
      if (t.dataset.wall) { wallTab = t.dataset.wall; rerender('wall'); return; }
      if (t.dataset.north) {
        data.north = t.dataset.north;
        body.querySelectorAll('#aflNorth button').forEach(b => b.classList.toggle('on', b.dataset.north === data.north));
        body.querySelector('#aflCompass').innerHTML = WALLS.map(w => `${w}: ${wallCompass(data.north, w)}`).join(' · ') + ' — a lapon az A fal van fent, a D jobbra, a B lent, a C balra.';
        rerender('wall'); return;
      }
      if (t.dataset.del != null) { wall.ducts.splice(+t.dataset.del, 1); rerender('wall'); return; }
      if (t.dataset.cdel != null) { data.cables.splice(+t.dataset.cdel, 1); rerender('cables'); return; }
      switch (t.id) {
        case 'aflAdd1': wall.ducts.push(newDuct(wall.ducts[wall.ducts.length - 1])); rerender('wall'); break;
        case 'aflAdd4': for (let i = 0; i < 4; i++) wall.ducts.push(newDuct(wall.ducts[wall.ducts.length - 1])); rerender('wall'); break;
        case 'aflCopyKab': { const f = wall.ducts[0]; for (const d of wall.ducts) { d.cel = f.cel; } rerender('wall'); toast('Az 1. cső felirata minden csőre átmásolva.'); break; }
        case 'aflAddCab': data.cables.push({ nev: '', from: '', to: '', jel: 'atmeno' }); rerender('cables'); break;
        case 'aflGps': fillGps(body); break;
        case 'aflReset': {
          const ok = await modal('Üres űrlap', '<p>Törlöd az űrlap minden adatát?</p>', [{ label: 'Mégse', value: null }, { label: 'Törlés', value: 1, danger: true }]);
          if (ok) { data = emptyAfl(); wallTab = 'A'; saveDraft(); openForm(); }
          break;
        }
        case 'aflDraw': draw(); break;
      }
    });
  }

  function fillGps(body) {
    const avg = ctx.lastGpsAvg && ctx.lastGpsAvg();
    if (avg) {
      const [x, y] = wgsToEov(avg.lon, avg.lat);
      data.akna.eov = `${x.toFixed(2)};${y.toFixed(2)}`;
      data.akna.gps = `${avg.lat.toFixed(7)};${avg.lon.toFixed(7)}`;
      body.querySelector('[data-k="akna.eov"]').value = data.akna.eov;
      body.querySelector('[data-k="akna.gps"]').value = data.akna.gps;
      saveDraft();
      toast(`Átlagolt pozíció rögzítve (${avg.n} mérés, szórás ${avg.spread.toFixed(2)} m)`, 3500);
      return;
    }
    if (!navigator.geolocation) { toast('Ezen az eszközön nincs helymeghatározás.'); return; }
    toast('Helymeghatározás…');
    navigator.geolocation.getCurrentPosition((p) => {
      const { latitude: lat, longitude: lon, accuracy } = p.coords;
      const [x, y] = wgsToEov(lon, lat);
      data.akna.eov = `${x.toFixed(2)};${y.toFixed(2)}`;
      data.akna.gps = `${lat.toFixed(7)};${lon.toFixed(7)}`;
      body.querySelector('[data-k="akna.eov"]').value = data.akna.eov;
      body.querySelector('[data-k="akna.gps"]').value = data.akna.gps;
      saveDraft();
      toast(`Pozíció rögzítve (±${Math.round(accuracy)} m)`);
    }, (err) => toast('Nem sikerült a helymeghatározás: ' + (err.message || err.code)), { enableHighAccuracy: true, timeout: 20000, maximumAge: 5000 });
  }

  function openForm() {
    openSheet(target && target.sheet ? `AFL lap szerkesztése – ${data.sorsz || data.cim || ''}` : 'AFL lap – aknafelvétel', formHtml(), mount);
  }

  function draw() {
    const dw = S.dw;
    if (!dw || !aflReady(dw)) { toast('A rajzban nincsenek meg az AFL sablon blokkjai.'); return; }
    const old = target && target.sheet ? sheetEntities(dw, target.sheet) : [];
    const [ox, oy] = target && target.sheet ? [target.sheet.x, target.sheet.y] : nextOrigin(dw);
    const op = beginOp(old, { label: 'AFL lap' });
    for (const e of old) e.deleted = true;
    let created;
    try { created = drawAfl(dw, JSON.parse(JSON.stringify(data)), ox, oy); }
    catch (err) { console.error(err); for (const e of old) e.deleted = false; toast('Hiba a rajzolásnál: ' + err.message); return; }
    R.update([...old, ...created]);
    commitOp(op, created);
    closeSheet();
    R.zoomTo([ox - 5, oy - 5, ox + SHEET_W + 5, oy + SHEET_H + 5], 0.02);
    fullRender();
    toast(target && target.sheet ? 'A lap újrarajzolva.' : 'Az AFL lap elkészült. Mentsd a rajzot!');
    target = { sheet: sheets(dw).find(s => Math.abs(s.x - ox) < 0.01 && Math.abs(s.y - oy) < 0.01) || null };
  }

  /** Menüpont: AFL lap. */
  async function start() {
    const dw = S.dw;
    if (!dw || !aflReady(dw)) {
      const r = await modal('AFL lap', `<p>${dw ? 'Ebben a rajzban nincs AFL sablon (kék keret, falak, csőjelek).' : 'Nincs megnyitott rajz.'}</p><p>Új AFL rajzot nyitok a beépített sablonból, és abba rajzolom a lapot.</p>`,
        [{ label: 'Mégse', value: null }, { label: 'Új AFL rajz', value: 'new', primary: true }]);
      if (r !== 'new') return;
      if (!(await loadTemplate())) return;
      target = null;
      data = loadDraft() || emptyAfl();
      openForm();
      return;
    }
    const all = sheets(dw);
    const editable = all.filter(s => s.data);
    // a nézet közepén lévő lap
    const c = R.view; const here = sheetAt(dw, c.cx, c.cy);
    const choices = [];
    if (here && here.data) choices.push({ label: `A látható lap szerkesztése (${esc(here.data.sorsz || here.data.cim || '')})`, value: 'here' });
    choices.push({ label: 'Új lap', value: 'new' });
    if (editable.length > (here && here.data ? 1 : 0)) choices.push({ label: 'Másik lap szerkesztése…', value: 'list' });
    const body = `<p>${all.length} AFL lap van a rajzban${editable.length ? `, ebből ${editable.length} szerkeszthető (ezzel az alkalmazással készült)` : ''}.</p>` +
      choices.map(ch => `<button class="choice" data-choice="${ch.value}">${ch.label}</button>`).join('');
    const r = await modal('AFL lap', body, [{ label: 'Mégse', value: null }]);
    wallTab = 'A';
    if (r === 'here') { target = { sheet: here }; data = migrate(here.data); openForm(); }
    else if (r === 'new') { target = null; data = loadDraft() || emptyAfl(); if (target === null && data.sorsz && all.some(s => s.data && s.data.sorsz === data.sorsz)) { data = JSON.parse(JSON.stringify(data)); } openForm(); }
    else if (r === 'list') {
      const pick = await modal('Melyik lap?', editable.map((s, i) => `<button class="choice" data-choice="${i}">${esc(s.data.sorsz || '?')} – ${esc(s.data.cim || '')}<small>${esc(s.data.lapsz || '')} ${esc(s.data.szelvsz || '')}</small></button>`).join(''), [{ label: 'Mégse', value: null }]);
      if (pick == null) return;
      const sh = editable[+pick];
      target = { sheet: sh }; data = migrate(sh.data); openForm();
    }
  }
  function migrate(d) { const e = emptyAfl(); const out = { ...e, ...d, akna: { ...e.akna, ...(d.akna || {}) }, walls: { ...e.walls, ...(d.walls || {}) } }; out.cables = d.cables || []; return JSON.parse(JSON.stringify(out)); }

  return { start };
}
