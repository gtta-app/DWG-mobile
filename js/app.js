// DWG Mobile – fő alkalmazás
import { decodeDxfBytes, parseDxf, writeDxf, encodeText, isBinaryDxf, isDwg, NEW_DRAWING_DXF, getStr } from './dxf.js';
import { Drawing, entType, rawAci, K_TEXT, textWidth } from './model.js';
import { Renderer } from './render.js';
import {
  transformEntity, moveMatrix, rotateMatrix, snapshot, restore, cloneEntity, setLayer, setColor,
  textOf, setText, attributes, grips, MOVABLE, COPYABLE,
} from './edit.js';
import { aciToRgb, rgbCss, COMMON_COLORS } from './aci.js';
import { polygonArea, polylineLength } from './geom.js';
import { applyIcons, icon } from './icons.js';
import { Basemap, SOURCES, viewCenterWgs } from './basemap.js';
import { CRS, CRS_ORDER, detectCrs, geo, setGeo } from './crs.js';
import { buildKml, buildPhotoKml, addPhotosToKml, zipStore } from './kml.js';
import { createAflUi } from './aflui.js';
import { ensureAppId } from './afl.js';
import { wgsToEov } from './proj.js';
import { listRecent, putRecent, getRecentBytes, delRecent, clearRecentAll, putPhoto, listPhotos, getPhoto, delPhoto } from './store.js';
import { weatherUrl, weatherHtml } from './weather.js';
import { KP_URL, SCALES_URL, ionoHtml } from './iono.js';
import { GNSSNET, parseSourcetable, stationsFrom, parseMaintenance, distKm, bearing, trpcData, monitorStationsUrl, monitorIonoUrl, monitorIonoHtml, monitorStations } from './gnss.js';
import { startCompass, compassPermission, needsCompassPermission, fmtDir, gridAngle, bearing as photoBearing } from './compass.js';
import { addImages } from './dwgimages.js';
import { isJpeg, readExif, buildExif, replaceExif, photoName, stampImage, compactJpeg, jpegSize } from './photo.js';
import { CORRIGO, corrigoStations, corrigoNews, i95Html } from './corrigo.js';
import { APP_VERSION, APP_VERSION_CODE, UPDATE_REPO, UPDATE_BRANCH } from './version.js';

const $ = (s) => document.querySelector(s);
const native = window.AndroidBridge || null;
const IS_PWA = !native;
const IS_IOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

// ---------------- állapot ----------------
const S = {
  dw: null,
  file: null, // { name, format: 'dxf'|'dwg', encoding, dwgVersion, canOverwrite }
  dirty: false,
  undo: [], redo: [],
  tool: null,
  toolName: 'select',
  snap: true, ortho: false, multi: false,
  cursorOffset: 0,
  measureMarks: null,
  settings: { light: false, cursorOffset: 0, loupe: true, textHeight: 0, photoSource: 'esri', photoOpacity: 0.85, googleKey: '', lastUpdateCheck: 0 },
};
try { Object.assign(S.settings, JSON.parse(localStorage.getItem('cadSettings') || '{}')); } catch (_) {}
// 1.5.0: a pont pontosan az ujj alá kerül (korábban 70 px-lel fölé) – egyszeri átállítás
if (!S.settings.touchV2) { S.settings.cursorOffset = 0; S.settings.touchV2 = true; try { localStorage.setItem('cadSettings', JSON.stringify(S.settings)); } catch (_) {} }
S.cursorOffset = S.settings.cursorOffset;

const R = new Renderer($('#cv'), $('#ov'));
const BM = new Basemap(() => scheduleTileRender());
BM.setSource(S.settings.photoSource);
BM.opacity = S.settings.photoOpacity;
BM.googleKey = S.settings.googleKey;
R.underlay = (ctx) => BM.draw(ctx, R);
let tileTimer = 0;
function scheduleTileRender() {
  if (tileTimer) return;
  tileTimer = setTimeout(() => { tileTimer = 0; if (!gesture) fullRender(); }, 120);
}
R.light = !!S.settings.light;
document.body.classList.toggle('light', R.light);

// ---------------- segédek ----------------
function saveSettings() { localStorage.setItem('cadSettings', JSON.stringify(S.settings)); }

let toastTimer = 0;
function toast(msg, ms = 2600) {
  const t = $('#toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, ms);
}
function busy(msg) { $('#busyText').textContent = msg || 'Kérlek várj…'; $('#busy').hidden = !msg; }
function fmt(v, d = 3) { return Number.isFinite(v) ? (Math.round(v * 10 ** d) / 10 ** d).toLocaleString('hu-HU', { maximumFractionDigits: d }) : '–'; }
function fmtC(v) { return Number.isFinite(v) ? v.toFixed(3) : '–'; }
function esc(s) { return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
const nextFrame = () => new Promise(r => requestAnimationFrame(() => setTimeout(r, 0)));

const TYPE_HU = {
  LINE: 'Vonal', LWPOLYLINE: 'Vonallánc', POLYLINE: 'Vonallánc (régi)', CIRCLE: 'Kör', ARC: 'Ív', ELLIPSE: 'Ellipszis',
  SPLINE: 'Spline', TEXT: 'Szöveg', MTEXT: 'Többsoros szöveg', INSERT: 'Blokk', POINT: 'Pont', HATCH: 'Sraffozás',
  DIMENSION: 'Méretezés', SOLID: 'Kitöltött felület', TRACE: 'Sáv', '3DFACE': '3D lap', LEADER: 'Mutatóvonal',
  MLEADER: 'Többszörös mutató', MULTILEADER: 'Többszörös mutató', XLINE: 'Szerkesztővonal', RAY: 'Sugár', IMAGE: 'Kép', WIPEOUT: 'Takarás',
};

// ---------------- modális ablakok ----------------
function modal(title, bodyHtml, buttons) {
  return new Promise(resolve => {
    $('#modalTitle').textContent = title;
    $('#modalBody').innerHTML = bodyHtml;
    const bw = $('#modalButtons');
    bw.innerHTML = '';
    for (const b of buttons) {
      const el = document.createElement('button');
      el.textContent = b.label;
      if (b.primary) el.className = 'primary';
      if (b.danger) el.className = 'danger';
      el.onclick = () => { close(b.value); };
      bw.appendChild(el);
    }
    const m = $('#modal');
    m.hidden = false;
    S.modalClose = () => close(undefined);
    function close(v) { m.hidden = true; S.modalClose = null; resolve(v); }
    const first = m.querySelector('input,textarea');
    if (first) setTimeout(() => { first.focus(); if (first.select) first.select(); }, 50);
    m.querySelectorAll('[data-choice]').forEach(el => el.addEventListener('click', () => close(el.dataset.choice)));
  });
}
async function confirmBox(title, msg, okLabel = 'Igen') {
  const r = await modal(title, `<p>${msg}</p>`, [{ label: 'Mégse', value: false }, { label: okLabel, value: true, primary: true }]);
  return !!r;
}
async function promptBox(title, label, def = '', multiline = false) {
  const field = multiline ? `<textarea id="pbox">${esc(def)}</textarea>` : `<input id="pbox" style="width:100%" value="${esc(def)}">`;
  const r = await modal(title, `<p class="muted">${label}</p>${field}`, [{ label: 'Mégse', value: null }, { label: 'OK', value: 'ok', primary: true }]);
  if (r !== 'ok') return null;
  return $('#pbox') ? $('#pbox').value : null;
}

// ---------------- alsó panel ----------------
function openSheet(title, html, onMount) {
  $('#sheetTitle').textContent = title;
  $('#sheetBody').innerHTML = html;
  $('#sheet').hidden = false;
  applyIcons($('#sheetBody'));
  S.sheetName = title;
  if (onMount) onMount($('#sheetBody'));
}
function closeSheet() { $('#sheet').hidden = true; S.sheetName = null; const p = $('#sheet .sheet-panel'); if (p) p.classList.remove('tall'); }
$('#sheetClose').onclick = closeSheet;
$('#sheet').addEventListener('pointerdown', (e) => { if (e.target.id === 'sheet') closeSheet(); });

// ---------------- rajz betöltése ----------------
const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
let wid = 0;
const wpending = new Map();
worker.onmessage = (e) => { const p = wpending.get(e.data.id); if (p) { wpending.delete(e.data.id); p(e.data); } };
worker.onerror = (e) => { for (const [, p] of wpending) p({ ok: false, error: e.message || 'Worker hiba' }); wpending.clear(); };
function work(msg, transfer) {
  return new Promise(res => { const id = ++wid; wpending.set(id, res); worker.postMessage({ ...msg, id }, transfer || []); });
}

async function loadBytes(bytes, name, extra = {}) {
  if (!(await guardDirty())) return;
  busy('Rajz beolvasása…');
  await nextFrame();
  try {
    let text, encoding = 'utf-8', format = 'dxf', dwgVersion = null, engine = null;
    if (isDwg(bytes)) {
      format = 'dwg';
      busy('DWG átalakítása…');
      const r = await work({ cmd: 'dwg2dxf', bytes }, []);
      if (!r.ok) throw new Error('A DWG fájl nem olvasható: ' + r.error);
      engine = r.engine;
      if (r.text != null) { text = r.text; dwgVersion = r.version; }
      else { const d = decodeDxfBytes(new Uint8Array(r.bytes)); text = d.text; }
      const m = /\$ACADVER\s*\r?\n\s*1\s*\r?\n\s*(AC\d+)/.exec(text.slice(0, 5000));
      if (m) { dwgVersion = dwgVersion || m[1]; }
      const d2 = /\$DWGCODEPAGE\s*\r?\n\s*3\s*\r?\n\s*(\S+)/.exec(text.slice(0, 20000));
      encoding = 'utf-8';
      if (dwgVersion && dwgVersion < 'AC1021' && d2) {
        const cp = d2[1].toUpperCase();
        encoding = cp.startsWith('ANSI_') ? 'windows-' + cp.slice(5) : 'windows-1252';
      }
    } else if (isBinaryDxf(bytes)) {
      busy('Bináris DXF átalakítása…');
      const r = await work({ cmd: 'bindxf2dxf', bytes });
      if (!r.ok) throw new Error('A bináris DXF nem olvasható: ' + r.error);
      text = r.text;
    } else {
      const d = decodeDxfBytes(bytes);
      text = d.text; encoding = d.encoding;
      if (!/\bSECTION\b/.test(text.slice(0, 2000)) && !/\bEOF\b/.test(text.slice(-200))) {
        throw new Error('Ez nem DXF vagy DWG fájl.');
      }
    }
    busy('Rajz feldolgozása…');
    await nextFrame();
    const doc = parseDxf(text);
    const dw = new Drawing(doc, {});
    setDrawing(dw, { name, format, encoding, dwgVersion, engine, canOverwrite: !!extra.canOverwrite });
    const n = dw.entities.length;
    toast(`${name} – ${n.toLocaleString('hu-HU')} elem${engine && engine !== 'acad-ts' ? ' (' + engine + ')' : ''}`);
  } catch (e) {
    console.error(e);
    busy(null);
    await modal('Hiba a megnyitáskor', `<p>${esc(e.message || e)}</p>`, [{ label: 'OK', value: 1, primary: true }]);
  } finally {
    busy(null);
  }
}

function setDrawing(dw, file) {
  S.dw = dw;
  S.file = file;
  S.undo = []; S.redo = [];
  S.dirty = false;
  S.measureMarks = null;
  $('#result').hidden = true;
  $('#welcome').hidden = true;
  R.setDrawing(dw);
  R.resize();
  R.zoomExtents();
  resolveCrs();
  if (BM.enabled && !drawingIsEov()) setPhoto(false, true);
  if (S.gps) gpsStop();
  setTool('select');
  updateTitle();
  updateUndoButtons();
  updateSelection();
  R.render();
}

function updateTitle() {
  $('#fileName').textContent = S.file ? S.file.name : 'Nincs megnyitott rajz';
  $('#dirty').hidden = !S.dirty;
  if (native && native.setDirty) native.setDirty(!!S.dirty);
}

async function guardDirty() {
  if (!S.dirty) return true;
  return confirmBox('Nem mentett módosítások', 'A rajz módosításai nincsenek elmentve. Biztosan folytatod mentés nélkül?', 'Folytatás');
}

async function newDrawing() {
  if (!(await guardDirty())) return;
  S.dirty = false;
  const doc = parseDxf(NEW_DRAWING_DXF);
  const dw = new Drawing(doc, {});
  setDrawing(dw, { name: 'uj_rajz.dxf', format: 'dxf', encoding: 'windows-1250', canOverwrite: false, isNew: true });
  R.zoomTo([0, 0, 100, 100]);
  R.render();
}

// Fájl megnyitása
function openFile() {
  if (native) { native.openFile(); return; }
  const fi = $('#fileInput');
  fi.value = '';
  fi.click();
}
$('#fileInput').addEventListener('change', async () => {
  const f = $('#fileInput').files[0];
  if (!f) return;
  const buf = new Uint8Array(await f.arrayBuffer());
  $('#fileInput').value = '';
  await loadBytes(buf, f.name, { canOverwrite: false });
  if (IS_PWA && S.file && S.file.name === f.name) putRecent(f.name, buf).then(renderRecent).catch(() => {});
});

// Natív híd visszahívásai
window.__native = {
  async onFileOpened(token, name, writable) {
    busy('Fájl beolvasása…');
    try {
      const resp = await fetch('/__file/' + encodeURIComponent(token));
      if (!resp.ok) throw new Error('HTTP ' + resp.status);
      const buf = new Uint8Array(await resp.arrayBuffer());
      busy(null);
      await loadBytes(buf, name || 'rajz', { canOverwrite: !!writable });
    } catch (e) {
      busy(null);
      modal('Hiba', `<p>A fájl nem olvasható: ${esc(e.message)}</p>`, [{ label: 'OK', value: 1 }]);
    }
  },
  onSaved(ok, name, msg) {
    busy(null);
    if (ok) {
      if (S.pendingSave) {
        const ps = S.pendingSave;
        if (ps.markClean) { S.dirty = false; }
        if (name && ps.rename) { S.file.name = name; S.file.format = ps.format; S.file.canOverwrite = true; S.file.isNew = false; if (ps.format === 'dwg') S.file.dwgVersion = ps.version; }
        updateTitle();
      }
      toast('Mentve: ' + (name || ''));
    } else if (msg !== 'cancel') {
      modal('Mentési hiba', `<p>${esc(msg || 'Ismeretlen hiba')}</p>`, [{ label: 'OK', value: 1 }]);
    }
    S.pendingSave = null;
  },
  onBack() {
    if (!$('#modal').hidden) { if (S.modalClose) S.modalClose(); return true; }
    if (!$('#busy').hidden) return true;
    if (!$('#drawer').hidden) { $('#drawer').hidden = true; return true; }
    if (!$('#sheet').hidden) { closeSheet(); return true; }
    if (S.toolName !== 'select') { setTool('select'); return true; }
    if (R.selected.size) { clearSelection(); return true; }
    if (S.dirty) {
      confirmBox('Kilépés', 'A módosítások nincsenek elmentve. Kilépsz mentés nélkül?', 'Kilépés').then(ok => { if (ok && native) native.exitApp(); });
      return true;
    }
    return false;
  },
};

// ---------------- mentés ----------------
function b64FromBytes(bytes) {
  let s = '';
  const CH = 0x8000;
  for (let i = 0; i < bytes.length; i += CH) s += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
  return btoa(s);
}

function deliver(bytes, name, mime, mode) {
  if (native) {
    native.saveBegin();
    const CH = 3 * 256 * 1024; // 768 KB nyers adat darabonként
    for (let i = 0; i < bytes.length; i += CH) native.saveChunk(b64FromBytes(bytes.subarray(i, i + CH)));
    native.saveCommit(mode, name, mime);
    return;
  }
  webDeliver(bytes, name, mime, /\.(dxf|dwg)$/i.test(name) ? 'save' : 'file').then((ok) => {
    if (ok) window.__native.onSaved(true, name, '');
    else window.__native.onSaved(false, name, 'cancel');
  });
}

function downloadBytes(bytes, name, mime) {
  const blob = new Blob([bytes], { type: mime });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

/**
 * Webes (PWA) mentés: iPhone-on a megosztó lap („Mentés a Fájlokba”, AirDrop, e-mail…),
 * máshol letöltés. A megosztáshoz friss érintés kell, ezért egy gombbal indítjuk.
 */
async function webDeliver(bytes, name, mime, kind) {
  busy(null);
  // a mentett rajz bekerül a legutóbbiak közé (a webes változatban csak így nyitható újra)
  if (kind === 'save' && IS_PWA) putRecent(name, bytes).then(renderRecent).catch(() => {});
  let file = null;
  try { file = new File([bytes], name, { type: mime || 'application/octet-stream' }); } catch (_) {}
  const canShare = !!(file && navigator.canShare && navigator.canShare({ files: [file] }));
  if (!canShare) { downloadBytes(bytes, name, mime); return true; }
  const r = await modal(kind === 'save' ? 'Mentés' : 'Fájl kész', `<p><b>${esc(name)}</b> (${(bytes.length / 1024).toLocaleString('hu-HU', { maximumFractionDigits: 0 })} kB)</p>
    <p class="muted">${kind === 'photo' ? (IS_IOS ? 'A megosztás lapon válaszd a <b>„Kép mentése”</b> lehetőséget: így a Fotók alkalmazásban a térképen is a helyén lesz.' : 'Válaszd ki, hova kerüljön a kép.') : IS_IOS ? 'A megosztás lapon válaszd a <b>„Mentés a Fájlokba”</b> lehetőséget (vagy küldd el e-mailben, AirDrop-pal, Google Earth-be…).' : 'Válaszd ki, hova kerüljön a fájl.'}</p>`,
  [{ label: 'Mégse', value: null }, ...(IS_IOS ? [] : [{ label: 'Letöltés', value: 'dl' }]), { label: IS_IOS ? 'Mentés / megosztás' : 'Megosztás', value: 'share', primary: true }]);
  if (r === 'dl') { downloadBytes(bytes, name, mime); return true; }
  if (r !== 'share') return false;
  try { await navigator.share({ files: [file], title: name }); return true; }
  catch (e) {
    if (e && e.name === 'AbortError') return false;
    downloadBytes(bytes, name, mime); return true;
  }
}

function dxfBytes() {
  S.dw.prepareSave();
  const text = writeDxf(S.dw.doc);
  return encodeText(text, S.file.encoding || 'utf-8');
}

function baseName() { return (S.file.name || 'rajz').replace(/\.(dxf|dwg)$/i, ''); }

const DWG_VERSIONS = [
  ['AC1032', 'AutoCAD 2018–2025'], ['AC1027', 'AutoCAD 2013–2017'], ['AC1024', 'AutoCAD 2010–2012'],
  ['AC1021', 'AutoCAD 2007–2009'], ['AC1018', 'AutoCAD 2004–2006'], ['AC1015', 'AutoCAD 2000–2002'],
];

async function saveDxf(mode) {
  busy('DXF mentése…'); await nextFrame();
  try {
    const bytes = dxfBytes();
    const name = mode === 'overwrite' ? S.file.name : baseName() + '.dxf';
    S.pendingSave = { markClean: true, rename: true, format: 'dxf' };
    deliver(bytes, name, 'application/dxf', mode);
  } catch (e) { busy(null); modal('Mentési hiba', `<p>${esc(e.message)}</p>`, [{ label: 'OK', value: 1 }]); }
}

async function saveDwg(mode, version) {
  busy('DWG készítése…'); await nextFrame();
  try {
    const bytes = dxfBytes();
    const r = await work({ cmd: 'dxf2dwg', bytes, version }, [bytes.buffer]);
    if (!r.ok) throw new Error('DWG írási hiba: ' + r.error);
    const name = mode === 'overwrite' ? S.file.name : baseName() + '.dwg';
    S.pendingSave = { markClean: true, rename: true, format: 'dwg', version };
    deliver(new Uint8Array(r.bytes), name, 'application/acad', mode);
    if (r.skipped && r.skipped.length) {
      const by = {};
      for (const k of r.skipped) by[k.type] = (by[k.type] || 0) + 1;
      const list = Object.entries(by).map(([t, n]) => `${n} db ${TYPE_HU[t.toUpperCase()] || t}`).join(', ');
      modal('DWG mentés – figyelmeztetés', `<p>A DWG elkészült, de ${r.skipped.length} elemet a DWG-író nem tudott kiírni, ezek kimaradtak belőle: <b>${esc(list)}</b>.</p><p class="muted">A DXF mentés minden elemet megtart. Ha ezek az elemek fontosak, mentsd DXF-be is.</p>`, [{ label: 'OK', value: 1 }]);
    }
  } catch (e) { busy(null); modal('Mentési hiba', `<p>${esc(e.message)}</p>`, [{ label: 'OK', value: 1 }]); }
}

function defaultDwgVersion() {
  const v = (S.file && S.file.dwgVersion) || (S.dw && S.dw.version) || 'AC1027';
  if (DWG_VERSIONS.some(x => x[0] === v)) return v;
  return v < 'AC1015' ? 'AC1015' : 'AC1032';
}

async function saveQuick() {
  if (!S.dw) return;
  if (S.file.canOverwrite && !S.file.isNew) {
    if (S.file.format === 'dwg') return saveDwg('overwrite', defaultDwgVersion());
    return saveDxf('overwrite');
  }
  return saveAs();
}

async function saveAs() {
  if (!S.dw) return;
  const dv = defaultDwgVersion();
  const opts = DWG_VERSIONS.map(([v, l]) => `<option value="${v}" ${v === dv ? 'selected' : ''}>${l} (${v})</option>`).join('');
  const r = await modal('Mentés másként', `
    <button class="choice" data-choice="dxf">DXF fájlként<small>Veszteségmentes: a rajz minden adata megmarad. Ajánlott.</small></button>
    <button class="choice" data-choice="dwg">DWG fájlként<small>Átalakítás DXF-ből – összetett objektumok egyszerűsödhetnek.</small></button>
    ${photoNamesInDrawing().length ? `<button class="choice" data-choice="dwgfoto">DWG + fotók (ZIP) – számítógépre<small>${photoNamesInDrawing().length} fotó képként a rajzban, a fotópontok mellett; a képfájlok a rajz mellett. Kicsomagolás után az AutoCAD/BricsCAD a helyükön mutatja.</small></button>` : ''}
    <div class="row"><label>DWG verzió</label><select id="dwgVer">${opts}</select></div>`,
  [{ label: 'Mégse', value: null }]);
  if (r === 'dxf') return saveDxf('saveas');
  if (r === 'dwg') return saveDwg('saveas', (document.getElementById('dwgVer') || {}).value || dv);
  if (r === 'dwgfoto') return savePhotoPackage('dwg', (document.getElementById('dwgVer') || {}).value || dv);
}

/** A rajzban lévő fotópontok fotóinak neve (egyedi). */
function photoNamesInDrawing() {
  if (!S.dw) return [];
  const set = new Set();
  for (const e of S.dw.entities) if (!e.deleted && e.geo && e.geo.type === 'POINT') { const n = photoRefOf(e); if (n) set.add(n); }
  return [...set];
}

/**
 * DWG (vagy DXF) + fotók egy ZIP-ben, számítógépre: a fotók IMAGE elemként a fotópontok mellett,
 * a képfájlok a rajz mellett (az AutoCAD a rajz mappájában keresi őket – mint az eTransmit csomag).
 */
async function savePhotoPackage(format, version) {
  busy('Fotók összegyűjtése…'); await nextFrame();
  try {
    const th = defaultTextHeight();
    const items = [], files = [], missing = [];
    for (const name of photoNamesInDrawing()) {
      const pt = S.dw.entities.find(e => !e.deleted && e.geo && e.geo.type === 'POINT' && photoRefOf(e) === name);
      let jpeg = null;
      try { const rec = await getPhoto(name); if (rec && rec.img) jpeg = new Uint8Array(await rec.img.arrayBuffer()); } catch (_) {}
      if (!jpeg) { const emb = embeddedPhoto(name); if (emb && emb.jpeg) jpeg = emb.jpeg; }
      if (!jpeg) { missing.push(name); continue; }
      // a CAD programok nem forgatnak EXIF szerint: álló helyzetű képet újrakódolunk
      if ((readExif(jpeg).orientation || 1) > 1) jpeg = await stampImage(new Blob([jpeg]), null, 1600, 0.85);
      const sz = jpegSize(jpeg); if (!sz) { missing.push(name); continue; }
      const px = parseFloat(getStr(pt.raw, 10, '0')), py = parseFloat(getStr(pt.raw, 20, '0'));
      const te = S.dw.entities.find(e => !e.deleted && e.geo && e.geo.type === 'TEXT' && photoRefOf(e) === name);
      const lh = te ? parseFloat(getStr(te.raw, 40, String(th))) || th : th;
      const W = lh * 8, H = W * sz[1] / sz[0]; // a kép a felirathoz méretezve
      const lay = photoLayout(photoGridAngle(name), lh, te ? labelWidth(getStr(te.raw, 1, ''), lh) : 0, W, H);
      items.push({ file: name, x: px + lay.ix, y: py + lay.iy, wPx: sz[0], hPx: sz[1], width: W, layer: 'FOTO_KEP' });
      files.push({ name, data: jpeg });
    }
    if (!items.length) { busy(null); return modal('DWG + fotók', '<p>A rajz fotóinak képe nincs meg ezen az eszközön, és a rajzba sincs beágyazva.</p>', [{ label: 'OK', value: 1 }]); }
    // a képek csak a csomagba kerülő másolatba kerülnek, a megnyitott rajz nem változik
    S.dw.prepareSave();
    const tmp = new Drawing(parseDxf(writeDxf(S.dw.doc)), {});
    addImages(tmp, items);
    tmp.prepareSave();
    let data = encodeText(writeDxf(tmp.doc), S.file.encoding || 'utf-8'), ext = '.dxf';
    if (format === 'dwg') {
      busy('DWG készítése…');
      const r = await work({ cmd: 'dxf2dwg', bytes: data, version }, [data.buffer]);
      if (!r.ok) throw new Error('DWG írási hiba: ' + r.error);
      data = new Uint8Array(r.bytes); ext = '.dwg';
    }
    const base = baseName();
    const readme = `${base}${ext} – DWG Mobile fotócsomag\r\n\r\nCsomagold ki egy mappába (a rajz és a képek egy helyen maradjanak), majd nyisd meg a ${base}${ext} fájlt.\r\nA fotók a FOTO_KEP rétegen, a fotópontok mellett látszanak (AutoCAD: a képeket a rajz mappájában keresi).\r\nA fotópontra Ctrl+kattintva a Google Térkép a fotó helyén nyílik meg.\r\n\r\nFotók: ${files.length} db${missing.length ? `; kép nélkül: ${missing.join(', ')}` : ''}\r\n`;
    const zip = zipStore([{ name: base + ext, data }, ...files, { name: 'OLVASS_EL.txt', data: new TextEncoder().encode(readme) }]);
    busy(null);
    S.pendingSave = null;
    deliver(zip, base + '_fotokkal.zip', 'application/zip', 'export');
    if (missing.length) toast(`${missing.length} fotó képe nem található – ezek kimaradtak`, 3000);
  } catch (e) { busy(null); modal('Mentési hiba', `<p>${esc(e.message || e)}</p>`, [{ label: 'OK', value: 1 }]); }
}

// ---------------- visszavonás ----------------
function beginOp(ents, opts = {}) {
  return { label: opts.label || '', items: ents.map(e => ({ ent: e, before: snapshot(e) })), tablesBefore: opts.tables ? S.dw.tables.pairs.map(p => p.slice()) : null, blockEnts: [] };
}
function commitOp(op, extraEnts = []) {
  for (const e of extraEnts) if (!op.items.some(it => it.ent === e)) op.items.push({ ent: e, before: null });
  for (const it of op.items) it.after = snapshot(it.ent);
  if (op.tablesBefore) op.tablesAfter = S.dw.tables.pairs.map(p => p.slice());
  S.undo.push(op);
  if (S.undo.length > 200) S.undo.shift();
  S.redo = [];
  S.dirty = true;
  updateTitle();
  updateUndoButtons();
}
function applyTables(pairsCopy) {
  S.dw.tables.pairs = pairsCopy.map(p => p.slice());
  S.dw.layers.clear();
  S.dw.readTables();
}
function refreshEnts(ents) {
  const dw = S.dw;
  let blocksChanged = false;
  for (const e of ents) if (!dw.entities.includes(e)) blocksChanged = true;
  if (blocksChanged) {
    dw.blockCache.clear();
    for (const e of dw.entities) if (entType(e) === 'DIMENSION') dw.derive(e);
  }
  for (const e of ents) if (dw.entities.includes(e)) dw.derive(e);
  R.update(dw.entities.filter(e => ents.includes(e) || (blocksChanged && entType(e) === 'DIMENSION')));
}
function undoRedo(isUndo) {
  const st = isUndo ? S.undo : S.redo;
  const op = st.pop();
  if (!op) return;
  for (const it of op.items) {
    const snap = isUndo ? it.before : it.after;
    if (snap) restore(it.ent, snap);
    else it.ent.deleted = true; // új entitás visszavonása
  }
  const t = isUndo ? op.tablesBefore : op.tablesAfter;
  if (t) applyTables(t);
  (isUndo ? S.redo : S.undo).push(op);
  refreshEnts(op.items.map(i => i.ent));
  for (const e of [...R.selected]) if (e.deleted) R.selected.delete(e);
  S.dirty = true;
  updateTitle(); updateUndoButtons(); updateSelection();
  R.render();
  toast((isUndo ? 'Visszavonva' : 'Újra') + (op.label ? ': ' + op.label : ''), 1400);
}
function updateUndoButtons() {
  $('#btnUndo').disabled = !S.undo.length;
  $('#btnRedo').disabled = !S.redo.length;
}

// ---------------- kijelölés ----------------
function clearSelection() { R.selected.clear(); updateSelection(); R.renderOverlay(); }
function updateSelection() {
  const n = R.selected.size;
  $('#selbar').hidden = !n || S.toolName !== 'select';
  $('#toolbar').hidden = n > 0 && S.toolName === 'select';
  $('#selCount').textContent = n + ' kijelölve';
  updateGrips();
}
function updateGrips() {
  S.grips = [];
  if (R.selected.size === 1 && S.toolName === 'select') {
    const e = [...R.selected][0];
    S.grips = grips(e);
  }
}

// ---------------- eszközök ----------------
function lastPt(tool) { return tool.pts.length ? tool.pts[tool.pts.length - 1] : null; }

function defaultTextHeight() {
  if (S.settings.textHeight > 0) return S.settings.textHeight;
  const h = 18 / R.view.s;
  const p = Math.pow(10, Math.floor(Math.log10(h)));
  return Math.round(h / p) * p;
}

// ezeknél az eszközöknél egy húzás = kezdőpont + végpont (nem kell külön kezdőpontot megadni)
const DRAG_TOOLS = new Set(['line', 'pline', 'rect', 'circle', 'measure', 'area']);

const TOOLS = {
  select: null,
  line: () => ({
    pts: [], prompt() { return this.pts.length ? 'Következő pont (Kész a befejezéshez):' : 'Húzd az ujjad a vonalhoz (vagy koppints a pontokra):'; },
    onPoint(p) {
      const l = lastPt(this);
      if (l) {
        const op = beginOp([]);
        const e = S.dw.makeLine(l[0], l[1], p[0], p[1]);
        R.update([e]); commitOp(op, [e]); R.render();
      }
      this.pts.push(p);
    },
    preview(ctx, cur) { rubber(ctx, lastPt(this), cur); },
    canClose: () => false,
  }),
  pline: () => ({
    pts: [], closable: true, prompt() { return this.pts.length < 2 ? (this.pts.length ? 'Következő pont:' : 'Húzd az ujjad, vagy koppints a pontokra:') : 'Következő pont (Kész / Zár):'; },
    onPoint(p) { this.pts.push(p); },
    preview(ctx, cur) { drawPts(ctx, this.pts, false); rubber(ctx, lastPt(this), cur); },
    finish(closed) {
      if (this.pts.length < 2) return;
      const op = beginOp([]);
      const e = S.dw.makePolyline(this.pts.flat(), !!closed);
      R.update([e]); commitOp(op, [e]); R.render();
      this.pts = [];
    },
  }),
  rect: () => ({
    pts: [], prompt() { return this.pts.length ? 'Szemközti sarok:' : 'Húzd az ujjad sarokból sarokba:'; },
    onPoint(p) {
      if (!this.pts.length) { this.pts.push(p); return; }
      const a = this.pts[0];
      const op = beginOp([]);
      const e = S.dw.makePolyline([a[0], a[1], p[0], a[1], p[0], p[1], a[0], p[1]], true);
      R.update([e]); commitOp(op, [e]); R.render();
      this.pts = [];
    },
    preview(ctx, cur) {
      if (!this.pts.length || !cur) return;
      const a = this.pts[0];
      drawPts(ctx, [a, [cur[0], a[1]], cur, [a[0], cur[1]]], true);
    },
  }),
  circle: () => ({
    pts: [], prompt() { return this.pts.length ? 'Sugár (pont vagy szám):' : 'Húzd az ujjad a középpontból:'; },
    onPoint(p) {
      if (!this.pts.length) { this.pts.push(p); return; }
      const c = this.pts[0];
      this.make(Math.hypot(p[0] - c[0], p[1] - c[1]));
    },
    make(r) {
      const c = this.pts[0];
      if (!(r > 0)) return;
      const op = beginOp([]);
      const e = S.dw.makeCircle(c[0], c[1], r);
      R.update([e]); commitOp(op, [e]); R.render();
      this.pts = [];
    },
    onNumber(v) { if (this.pts.length) { this.make(v); return true; } return false; },
    preview(ctx, cur) {
      if (!this.pts.length || !cur) return;
      const c = this.pts[0];
      const [sx, sy] = R.toScreen(c[0], c[1]);
      ctx.beginPath(); ctx.arc(sx, sy, Math.hypot(cur[0] - c[0], cur[1] - c[1]) * R.view.s, 0, Math.PI * 2); ctx.stroke();
      rubber(ctx, c, cur);
    },
  }),
  arc: () => ({
    pts: [], prompt() { return ['Ív kezdőpontja:', 'Ív egy közbenső pontja:', 'Ív végpontja:'][this.pts.length]; },
    onPoint(p) {
      this.pts.push(p);
      if (this.pts.length < 3) return;
      const a = arc3(...this.pts);
      this.pts = [];
      if (!a) { toast('A három pont egy egyenesre esik.'); return; }
      const op = beginOp([]);
      const e = S.dw.makeArc(a.cx, a.cy, a.r, a.a0 * 180 / Math.PI, a.a1 * 180 / Math.PI);
      R.update([e]); commitOp(op, [e]); R.render();
    },
    preview(ctx, cur) {
      if (this.pts.length === 1) rubber(ctx, this.pts[0], cur);
      if (this.pts.length === 2 && cur) {
        const a = arc3(this.pts[0], this.pts[1], cur);
        if (a) {
          const [sx, sy] = R.toScreen(a.cx, a.cy);
          ctx.beginPath(); ctx.arc(sx, sy, a.r * R.view.s, -a.a0, -a.a1, true); ctx.stroke();
        }
      }
    },
  }),
  text: () => ({
    pts: [], prompt() { return 'Szöveg helye (bal alsó pont):'; },
    async onPoint(p) {
      const h0 = defaultTextHeight();
      const r = await modal('Új szöveg', `
        <div class="row"><label>Szöveg</label><input id="tTxt" value=""></div>
        <div class="row"><label>Magasság</label><input id="tH" type="number" step="any" value="${h0}"></div>
        <div class="row"><label>Elforgatás (°)</label><input id="tR" type="number" step="any" value="0"></div>`,
      [{ label: 'Mégse', value: null }, { label: 'Létrehozás', value: 'ok', primary: true }]);
      if (r !== 'ok') return;
      const txt = $('#tTxt').value, h = parseFloat($('#tH').value), rot = parseFloat($('#tR').value) || 0;
      if (!txt.trim() || !(h > 0)) return;
      S.settings.textHeight = h; saveSettings();
      const op = beginOp([]);
      const e = S.dw.makeText(p[0], p[1], h, txt, rot);
      R.update([e]); commitOp(op, [e]); R.render();
    },
    preview() {},
  }),
  sketch: () => ({
    pts: [], stroke: null, finishOnSwitch: false,
    prompt() { return S.penSeen ? 'Rajzolj szabadkézzel a ceruzával (ujjal mozgatás/nagyítás)' : 'Rajzolj szabadkézzel (ceruzával vagy ujjal)'; },
    onPoint() {},
    preview(ctx) {
      const st = this.stroke; if (!st || st.length < 2) return;
      ctx.beginPath();
      st.forEach((p, i) => { const [x, y] = R.toScreen(p[0], p[1]); if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); });
      ctx.lineWidth = 2; ctx.stroke();
    },
    commit() {
      const st = this.stroke; this.stroke = null;
      if (!st || st.length < 2) return;
      let len = 0; for (let i = 1; i < st.length; i++) len += Math.hypot(st[i][0] - st[i - 1][0], st[i][1] - st[i - 1][1]);
      if (len * R.view.s < 4) return; // csak koppintás volt
      const pts = simplifyPath(st, 1.0 / R.view.s);
      const op = beginOp([]);
      const e = S.dw.makePolyline(pts.flat(), false);
      R.update([e]); commitOp(op, [e]); R.render();
    },
  }),
  // pont: koppintásra az ujj alá kerül, utána kérdés: jó helyen van-e (Igen / Áthelyezem / Törlés)
  point: () => ({
    pts: [], pending: null, moving: false, finishOnSwitch: true,
    prompt() {
      if (this.pending) return this.moving ? 'Koppints a pont új helyére' : 'Jó helyen van a pont? (máshová koppintva áthelyezed)';
      return 'Koppints a pont helyére · pontos célzás: nyomd hosszan és húzd';
    },
    onPoint(p) {
      if (this.pending && !this.pending.deleted) { movePointEnt(this.pending, p); this.moving = false; askPoint(this); return; }
      const op = beginOp([]);
      S.dw.pointSizeHint = defaultTextHeight() * 0.6;
      const e = S.dw.makePoint(p[0], p[1]);
      R.update([e]); commitOp(op, [e]); R.render();
      this.pending = e; this.moving = false;
      askPoint(this);
    },
    finish() { closePtAsk(this); },
    preview(ctx) {
      const e = this.pending; if (!e || e.deleted) return;
      const [sx, sy] = R.toScreen(parseFloat(getStr(e.raw, 10, '0')), parseFloat(getStr(e.raw, 20, '0')));
      ctx.save();
      ctx.strokeStyle = '#ffd36a'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(sx, sy, 16, 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(sx - 26, sy); ctx.lineTo(sx - 6, sy); ctx.moveTo(sx + 6, sy); ctx.lineTo(sx + 26, sy);
      ctx.moveTo(sx, sy - 26); ctx.lineTo(sx, sy - 6); ctx.moveTo(sx, sy + 6); ctx.lineTo(sx, sy + 26); ctx.stroke();
      ctx.fillStyle = '#ffd36a'; ctx.beginPath(); ctx.arc(sx, sy, 3, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    },
  }),
  measure: () => ({
    pts: [], prompt() { return this.pts.length ? 'Mérés végpontja:' : 'Mérés kezdőpontja:'; },
    onPoint(p) {
      if (!this.pts.length) { this.pts.push(p); return; }
      const a = this.pts[0];
      const dx = p[0] - a[0], dy = p[1] - a[1];
      const d = Math.hypot(dx, dy);
      let ang = Math.atan2(dy, dx) * 180 / Math.PI; if (ang < 0) ang += 360;
      S.measureMarks = { pts: [a, p], closed: false };
      showResult(`Távolság: <b>${fmt(d)}</b><br>ΔX: ${fmt(dx)} · ΔY: ${fmt(dy)}<br>Szög: ${fmt(ang, 2)}°`);
      this.pts = [];
    },
    preview(ctx, cur) { rubber(ctx, lastPt(this), cur, true); },
  }),
  area: () => ({
    pts: [], closable: false, prompt() { return this.pts.length < 3 ? 'Terület sarokpontja:' : 'Következő pont (Kész = számítás):'; },
    onPoint(p) { this.pts.push(p); },
    preview(ctx, cur) {
      const pts = cur ? [...this.pts, cur] : this.pts;
      drawPts(ctx, pts, pts.length > 2, true);
    },
    finish() {
      if (this.pts.length < 3) { toast('Legalább 3 pont kell.'); return; }
      const flat = this.pts.flat();
      const a = Math.abs(polygonArea(flat)), per = polylineLength(flat, true);
      S.measureMarks = { pts: this.pts.slice(), closed: true };
      showResult(`Terület: <b>${fmt(a)}</b> m²<br>Kerület: ${fmt(per)}<br>${this.pts.length} pont`);
      this.pts = [];
    },
  }),
  move: () => editTool('move'),
  copy: () => editTool('copy'),
  rotate: () => editTool('rotate'),
};

function editTool(kind) {
  const sel = [...R.selected];
  const allowed = kind === 'copy' ? COPYABLE : MOVABLE;
  const ents = sel.filter(e => allowed.has(entType(e)));
  const skipped = sel.length - ents.length;
  if (skipped) toast(`${skipped} elem nem ${kind === 'copy' ? 'másolható' : 'mozgatható'} (pl. összetett objektum) – kihagyva.`);
  return {
    pts: [], ents,
    prompt() {
      if (kind === 'rotate') return this.pts.length ? 'Elforgatás szöge (pont vagy fok):' : 'Forgatás középpontja:';
      return this.pts.length ? (kind === 'copy' ? 'Cél pont (többször is, Kész a végén):' : 'Cél pont:') : 'Bázispont:';
    },
    onPoint(p) {
      if (!this.pts.length) { this.pts.push(p); return; }
      const b = this.pts[0];
      if (kind === 'rotate') { this.doRotate(Math.atan2(p[1] - b[1], p[0] - b[0])); return; }
      this.doMove(p[0] - b[0], p[1] - b[1]);
    },
    onNumber(v) {
      if (kind === 'rotate' && this.pts.length) { this.doRotate(v * Math.PI / 180); return true; }
      return false;
    },
    doMove(dx, dy) {
      if (!this.ents.length) return;
      let targets = this.ents;
      const op = beginOp(kind === 'copy' ? [] : withDimBlocks(targets), { label: kind === 'copy' ? 'másolás' : 'mozgatás' });
      const extra = [];
      if (kind === 'copy') targets = targets.map(e => { const c = cloneEntity(S.dw, e); extra.push(c); return c; });
      const M = moveMatrix(dx, dy);
      for (const e of targets) transformEntity(S.dw, e, M, 0);
      refreshEnts([...targets, ...op.items.map(i => i.ent)]);
      commitOp(op, extra);
      R.render();
      if (kind === 'move') { setTool('select'); updateSelection(); R.renderOverlay(); }
      else toast('Másolat elkészült. Újabb cél vagy Kész.', 1500);
    },
    doRotate(a) {
      if (!this.ents.length) return;
      const b = this.pts[0];
      const op = beginOp(withDimBlocks(this.ents), { label: 'forgatás' });
      const M = rotateMatrix(b[0], b[1], a);
      for (const e of this.ents) transformEntity(S.dw, e, M, a);
      refreshEnts(op.items.map(i => i.ent));
      commitOp(op);
      R.render();
      setTool('select'); updateSelection(); R.renderOverlay();
    },
    preview(ctx, cur) {
      if (!this.pts.length || !cur) return;
      const b = this.pts[0];
      rubber(ctx, b, cur);
      const [bx, by] = R.toScreen(b[0], b[1]);
      const [cx, cy] = R.toScreen(cur[0], cur[1]);
      ctx.save();
      ctx.globalAlpha = 0.65;
      ctx.strokeStyle = '#ffb84d';
      if (kind === 'rotate') {
        ctx.translate(bx, by);
        ctx.rotate(-Math.atan2(cur[1] - b[1], cur[0] - b[0]));
        ctx.translate(-bx, -by);
      } else {
        ctx.translate(cx - bx, cy - by);
      }
      let n = 0;
      for (const e of this.ents) { if (n++ > 400) break; R.strokeEntity(ctx, e); }
      ctx.restore();
    },
  };
}

// Méretezésnél a hozzá tartozó (névtelen) blokk entitásai is változnak: ezek is kerüljenek a visszavonásba.
function withDimBlocks(ents) {
  const out = ents.slice();
  for (const e of ents) {
    if (entType(e) !== 'DIMENSION') continue;
    const n = getStr(e.raw, 2, '');
    const b = n.startsWith('*') ? S.dw.getBlock(n) : null;
    if (b) for (const be of b.entities) if (!out.includes(be)) out.push(be);
  }
  return out;
}

function arc3(p1, p2, p3) {
  const [x1, y1] = p1, [x2, y2] = p2, [x3, y3] = p3;
  const d = 2 * (x1 * (y2 - y3) + x2 * (y3 - y1) + x3 * (y1 - y2));
  if (Math.abs(d) < 1e-12) return null;
  const ux = ((x1 * x1 + y1 * y1) * (y2 - y3) + (x2 * x2 + y2 * y2) * (y3 - y1) + (x3 * x3 + y3 * y3) * (y1 - y2)) / d;
  const uy = ((x1 * x1 + y1 * y1) * (x3 - x2) + (x2 * x2 + y2 * y2) * (x1 - x3) + (x3 * x3 + y3 * y3) * (x2 - x1)) / d;
  const r = Math.hypot(x1 - ux, y1 - uy);
  let a1 = Math.atan2(y1 - uy, x1 - ux), a2 = Math.atan2(y2 - uy, x2 - ux), a3 = Math.atan2(y3 - uy, x3 - ux);
  const norm = (x) => { while (x < 0) x += Math.PI * 2; while (x >= Math.PI * 2) x -= Math.PI * 2; return x; };
  // CCW irányban a1 -> a3, ha a2 közte van; különben fordítva
  const ccw = norm(a2 - a1) < norm(a3 - a1);
  return ccw ? { cx: ux, cy: uy, r, a0: a1, a1: a1 + norm(a3 - a1) } : { cx: ux, cy: uy, r, a0: a3, a1: a3 + norm(a1 - a3) };
}

function rubber(ctx, a, b, dims) {
  if (!a || !b) return;
  const [x1, y1] = R.toScreen(a[0], a[1]), [x2, y2] = R.toScreen(b[0], b[1]);
  ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
  const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
  ctx.save();
  ctx.fillStyle = '#ffd36a';
  ctx.font = '13px sans-serif';
  ctx.fillText(fmt(d, 2), (x1 + x2) / 2 + 8, (y1 + y2) / 2 - 8);
  ctx.restore();
}
function drawPts(ctx, pts, closed, fill) {
  if (pts.length < 2) return;
  ctx.beginPath();
  pts.forEach((p, i) => { const [x, y] = R.toScreen(p[0], p[1]); if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); });
  if (closed) ctx.closePath();
  if (fill) { ctx.save(); ctx.fillStyle = 'rgba(61,155,255,.18)'; ctx.fill(); ctx.restore(); }
  ctx.stroke();
}

function showResult(html) {
  $('#resultText').innerHTML = html;
  $('#result').hidden = false;
  R.renderOverlay();
}
$('#resultClose').onclick = () => { $('#result').hidden = true; S.measureMarks = null; R.renderOverlay(); };

function setTool(name) {
  if (S.tool && S.tool.finishOnSwitch) S.tool.finish();
  if (name !== 'select' && !S.dw) { toast('Előbb nyiss meg vagy hozz létre egy rajzot.'); return; }
  if ((name === 'move' || name === 'copy' || name === 'rotate') && !R.selected.size) { toast('Előbb jelölj ki elemeket.'); return; }
  S.toolName = name;
  S.tool = TOOLS[name] ? TOOLS[name]() : null;
  S.cursor = null;
  document.querySelectorAll('#toolbar [data-tool]').forEach(b => b.classList.toggle('on', b.dataset.tool === name));
  const cb = $('#cmdbar');
  cb.hidden = !S.tool;
  if (S.tool) {
    $('#cmdPrompt').textContent = S.tool.prompt();
    $('#cmdInput').value = '';
    $('#cmdClose').hidden = !S.tool.closable;
    $('#cmdDone').hidden = !(S.tool.finish || name === 'line' || name === 'copy');
  }
  if (name !== 'move' && name !== 'copy' && name !== 'rotate' && name !== 'select') { R.selected.clear(); }
  updateSelection();
  R.renderOverlay();
}

function movePointEnt(e, p) {
  const op = beginOp([e], { label: 'pont áthelyezése' });
  const r6 = (v) => String(Math.round(v * 1e6) / 1e6);
  const ix = e.raw.findIndex(q => q[0] === 10), iy = e.raw.findIndex(q => q[0] === 20);
  if (ix >= 0) e.raw[ix] = [10, r6(p[0])];
  if (iy >= 0) e.raw[iy] = [20, r6(p[1])];
  refreshEnts([e]); commitOp(op); R.render();
}
function askPoint(t) {
  const e = t.pending;
  const x = parseFloat(getStr(e.raw, 10, '0')), y = parseFloat(getStr(e.raw, 20, '0'));
  R.selected.clear(); R.selected.add(e);
  $('#ptAskTxt').textContent = `Pont: X ${fmtC(x)}  Y ${fmtC(y)}`;
  $('#ptAsk').hidden = false; $('#cmdMain').hidden = true;
  $('#ptMove').classList.toggle('primary', t.moving);
  $('#cmdPrompt').textContent = t.prompt();
  R.renderOverlay();
}
function closePtAsk(t) {
  $('#ptAsk').hidden = true; $('#cmdMain').hidden = false;
  if (t && t.pending) R.selected.delete(t.pending);
  if (t) { t.pending = null; t.moving = false; }
  if (S.tool === t) $('#cmdPrompt').textContent = t.prompt();
  R.renderOverlay();
}
$('#ptYes').onclick = () => { const t = S.tool; if (!t || !t.pending) return closePtAsk(null); closePtAsk(t); toast('Pont rögzítve', 1200); };
$('#ptMove').onclick = () => { const t = S.tool; if (!t || !t.pending) return; t.moving = true; askPoint(t); toast('Koppints a pont új helyére', 1800); };
$('#ptDel').onclick = () => {
  const t = S.tool; if (!t || !t.pending) return closePtAsk(null);
  const e = t.pending;
  const op = beginOp([e], { label: 'pont törlése' });
  e.deleted = true; R.update([e]); commitOp(op); fullRender();
  closePtAsk(t); toast('Pont törölve', 1200);
};

function toolPoint(p) {
  const t = S.tool;
  if (!t) return;
  t.onPoint(p);
  if (S.tool === t) $('#cmdPrompt').textContent = t.prompt();
  R.renderOverlay();
}

$('#cmdDone').onclick = () => {
  const t = S.tool;
  if (t && t.finish) t.finish(false);
  if (S.toolName === 'area' || S.toolName === 'pline') { if (S.tool) $('#cmdPrompt').textContent = S.tool.prompt(); R.renderOverlay(); return; }
  setTool('select');
};
$('#cmdClose').onclick = () => { if (S.tool && S.tool.finish) S.tool.finish(true); if (S.tool) $('#cmdPrompt').textContent = S.tool.prompt(); R.renderOverlay(); };
$('#cmdCancel').onclick = () => { setTool('select'); };

function parseCoord(str) {
  const s = str.trim().replace(/\s+/g, '');
  if (!s) return null;
  const t = S.tool;
  const last = t ? lastPt(t) : null;
  let m;
  if ((m = /^@(-?[\d.]+)<(-?[\d.]+)$/.exec(s.replace(/,(?=\d+<)/, '.')))) {
    if (!last) return { err: 'Nincs előző pont a relatív megadáshoz.' };
    const d = parseFloat(m[1]), a = parseFloat(m[2]) * Math.PI / 180;
    return { p: [last[0] + d * Math.cos(a), last[1] + d * Math.sin(a)] };
  }
  if ((m = /^(@?)(-?[\d.]+)[,;](-?[\d.]+)$/.exec(s))) {
    const x = parseFloat(m[2]), y = parseFloat(m[3]);
    if (m[1]) { if (!last) return { err: 'Nincs előző pont a relatív megadáshoz.' }; return { p: [last[0] + x, last[1] + y] }; }
    return { p: [x, y] };
  }
  if ((m = /^-?[\d.]+$/.exec(s.replace(',', '.')))) {
    const v = parseFloat(s.replace(',', '.'));
    if (t && t.onNumber && t.onNumber(v)) return { done: true };
    if (last && S.cursor) {
      const a = Math.atan2(S.cursor[1] - last[1], S.cursor[0] - last[0]);
      return { p: [last[0] + v * Math.cos(a), last[1] + v * Math.sin(a)] };
    }
  }
  return { err: 'Érvénytelen bevitel. Példák: 100,200 · @10,0 · @25<45' };
}
function submitCmd() {
  const r = parseCoord($('#cmdInput').value);
  if (!r) return;
  if (r.err) { toast(r.err); return; }
  $('#cmdInput').value = '';
  if (r.p) toolPoint(r.p);
  else if (S.tool) { $('#cmdPrompt').textContent = S.tool.prompt(); R.renderOverlay(); }
}
$('#cmdEnter').onclick = submitCmd;
$('#cmdInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); submitCmd(); } });

// ---------------- overlay rajzolás ----------------
R.overlayDraw = (ctx) => {
  drawGnssStations(ctx);
  drawGps(ctx);
  // mérési jelölők
  if (S.measureMarks) {
    ctx.save(); ctx.strokeStyle = '#ffd36a'; ctx.lineWidth = 2;
    drawPts(ctx, S.measureMarks.pts, S.measureMarks.closed, S.measureMarks.closed);
    for (const p of S.measureMarks.pts) { const [x, y] = R.toScreen(p[0], p[1]); ctx.strokeRect(x - 4, y - 4, 8, 8); }
    ctx.restore();
  }
  // fogópontok
  if (S.grips && S.grips.length && S.toolName === 'select' && S.grips.length < 2000) {
    ctx.save();
    for (const g of S.grips) {
      const [x, y] = R.toScreen(g.x, g.y);
      ctx.fillStyle = g.kind === 'move' ? '#3ccf7a' : '#3d9bff';
      ctx.fillRect(x - 6, y - 6, 12, 12);
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 1; ctx.strokeRect(x - 6, y - 6, 12, 12);
    }
    ctx.restore();
  }
  // ablakos kijelölés
  if (S.window) {
    const w = S.window;
    ctx.save();
    const inside = w.x1 >= w.x0;
    ctx.strokeStyle = inside ? '#3d9bff' : '#3ccf7a';
    ctx.fillStyle = inside ? 'rgba(61,155,255,.12)' : 'rgba(60,207,122,.12)';
    if (!inside) ctx.setLineDash([6, 4]);
    ctx.lineWidth = 1.5;
    const x = Math.min(w.x0, w.x1), y = Math.min(w.y0, w.y1);
    ctx.fillRect(x, y, Math.abs(w.x1 - w.x0), Math.abs(w.y1 - w.y0));
    ctx.strokeRect(x, y, Math.abs(w.x1 - w.x0), Math.abs(w.y1 - w.y0));
    ctx.restore();
  }
  // eszköz előnézet
  const cur = S.cursor;
  if (S.tool) {
    ctx.save();
    ctx.strokeStyle = '#ffb84d'; ctx.lineWidth = 1.5;
    S.tool.preview(ctx, cur && cur.w);
    ctx.restore();
  }
  if (S.gripDrag && cur) {
    ctx.save(); ctx.strokeStyle = '#ffb84d'; ctx.lineWidth = 1.5;
    rubber(ctx, [S.gripDrag.g.x, S.gripDrag.g.y], cur.w);
    ctx.restore();
  }
  // célkereszt
  if (cur && (S.tool || S.gripDrag)) {
    const [x, y] = R.toScreen(cur.w[0], cur.w[1]);
    ctx.save();
    ctx.strokeStyle = R.light ? '#000' : '#fff';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x - 22, y); ctx.lineTo(x - 5, y); ctx.moveTo(x + 5, y); ctx.lineTo(x + 22, y);
    ctx.moveTo(x, y - 22); ctx.lineTo(x, y - 5); ctx.moveTo(x, y + 5); ctx.lineTo(x, y + 22);
    ctx.stroke();
    if (cur.snapped) { ctx.strokeStyle = '#3ccf7a'; ctx.lineWidth = 2; ctx.strokeRect(x - 7, y - 7, 14, 14); }
    if (cur.finger) {
      ctx.globalAlpha = 0.35; ctx.strokeStyle = '#ffffff';
      ctx.beginPath(); ctx.arc(cur.finger[0], cur.finger[1], 18, 0, Math.PI * 2); ctx.stroke();
    }
    ctx.restore();
    // nagyító: az ujj alatti rész kinagyítva az ujj fölött, hogy látszódjon, hova kerül a pont
    if (cur.touch && !cur.finger && S.settings.loupe !== false) drawLoupe(ctx, x, y, cur.snapped);
  }
};
function drawLoupe(ctx, x, y, snapped) {
  const r = 56, z = 2, dpr = R.dpr;
  let lx = x, ly = y - r - 46;
  if (ly - r < 4) { ly = y + r + 46; }
  lx = Math.min(Math.max(lx, r + 4), R.W - r - 4);
  ctx.save();
  ctx.beginPath(); ctx.arc(lx, ly, r, 0, Math.PI * 2); ctx.closePath();
  ctx.fillStyle = R.light ? '#fff' : '#1b1e23'; ctx.fill();
  ctx.clip();
  const src = r / z; // forrás fél-méret CSS px-ben
  try {
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(R.canvas, (x - src) * dpr, (y - src) * dpr, 2 * src * dpr, 2 * src * dpr, lx - r, ly - r, 2 * r, 2 * r);
    // a gumiszál és a jelölések az overlay vásznon vannak: azok is látsszanak a nagyítóban
    ctx.drawImage(R.overlay, (x - src) * dpr, (y - src) * dpr, 2 * src * dpr, 2 * src * dpr, lx - r, ly - r, 2 * r, 2 * r);
  } catch (_) {}
  ctx.strokeStyle = '#ff4d4d'; ctx.lineWidth = 1.2;
  ctx.beginPath(); ctx.moveTo(lx - 14, ly); ctx.lineTo(lx + 14, ly); ctx.moveTo(lx, ly - 14); ctx.lineTo(lx, ly + 14); ctx.stroke();
  if (snapped) { ctx.strokeStyle = '#3ccf7a'; ctx.lineWidth = 2; ctx.strokeRect(lx - 8, ly - 8, 16, 16); }
  ctx.restore();
  ctx.save();
  ctx.beginPath(); ctx.arc(lx, ly, r, 0, Math.PI * 2);
  ctx.strokeStyle = '#3d9bff'; ctx.lineWidth = 2.5; ctx.stroke();
  ctx.restore();
}

// ---------------- gesztusok ----------------
const stage = $('#stage');
/** Douglas–Peucker egyszerűsítés (tol: világ-egységben). */
function simplifyPath(pts, tol) {
  if (pts.length < 3) return pts.slice();
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, ay] = pts[a], [bx, by] = pts[b];
    const dx = bx - ax, dy = by - ay, L = Math.hypot(dx, dy) || 1e-12;
    let md = -1, mi = -1;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs((pts[i][0] - ax) * dy - (pts[i][1] - ay) * dx) / L;
      if (d > md) { md = d; mi = i; }
    }
    if (md > tol) { keep[mi] = 1; stack.push([a, mi], [mi, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}
// ---- ceruza (Apple Pencil, S Pen és más aktív tollak) ----
// Ceruzás módban a ceruza rajzol/jelöl ki, az ujj csak mozgat és nagyít (tenyérkizárás).
function penModeOn() {
  const m = S.settings.penMode || 'auto';
  return m === 'on' || (m === 'auto' && !!S.penSeen);
}
function notePen() {
  if (S.penSeen) return;
  S.penSeen = true;
  if ((S.settings.penMode || 'auto') === 'auto') toast('Ceruza észlelve: a ceruza rajzol, az ujj mozgat és nagyít.', 3500);
  if (S.tool) $('#cmdPrompt').textContent = S.tool.prompt();
}
const ptrs = new Map();
let gesture = null; // { kind: 'pan'|'pinch'|'pending'|'aim'|'window'|'grip', ... }
let lpTimer = 0;
let renderQueued = false;
let renderedView = null;

function requestRender() {
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => {
    renderQueued = false;
    const live = gesture && (gesture.kind === 'pan' || gesture.kind === 'pinch');
    if (live && R.lastRenderMs > 28 && renderedView) R.previewTransform(renderedView);
    else { R.render(); renderedView = { ...R.view }; }
    showCoords();
  });
}
function fullRender() { R.render(); renderedView = { ...R.view }; showCoords(); }

function localXY(e) { const r = stage.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }

function aimAt(sx, sy, finger, pointerType) {
  const off = pointerType === 'touch' ? S.cursorOffset : 0;
  const ay = sy - off;
  let w = R.toWorld(sx, ay);
  let snapped = false;
  const t = S.tool;
  if (S.snap && S.dw) {
    const tol = 22 / R.view.s;
    const sp = R.snapPoint(w[0], w[1], tol);
    let best = sp;
    // saját eszközpontok (pl. vonallánc zárása)
    if (t && t.pts) for (const p of t.pts) if (Math.hypot(p[0] - w[0], p[1] - w[1]) < tol && (!best || Math.hypot(p[0] - w[0], p[1] - w[1]) < Math.hypot(best[0] - w[0], best[1] - w[1]))) best = p;
    if (best) { w = best.slice(); snapped = true; }
  }
  const last = t ? lastPt(t) : (S.gripDrag ? [S.gripDrag.g.x, S.gripDrag.g.y] : null);
  if (S.ortho && last && !snapped) {
    if (Math.abs(w[0] - last[0]) > Math.abs(w[1] - last[1])) w = [w[0], last[1]]; else w = [last[0], w[1]];
  }
  S.cursor = { w, snapped, finger: off ? [sx, sy] : null, touch: pointerType === 'touch' ? [sx, sy] : null };
}

function showCoords() {
  const c = S.cursor && S.cursor.w;
  const el = $('#coords');
  if (!S.dw) { el.textContent = ''; return; }
  if (c) el.textContent = `X ${fmtC(c[0])}  Y ${fmtC(c[1])}`;
  else { const w = R.toWorld(R.W / 2, R.H / 2); el.textContent = `X ${fmtC(w[0])}  Y ${fmtC(w[1])}  ·  1px = ${fmt(1 / R.view.s, 4)}`; }
}

stage.addEventListener('pointerdown', (e) => {
  if (!S.dw) return;
  const pen = e.pointerType === 'pen';
  if (pen) notePen();
  const penMode = penModeOn();
  // tenyérkizárás: amíg a ceruza a kijelzőn van, az érintéseket figyelmen kívül hagyjuk
  if (penMode && e.pointerType === 'touch' && [...ptrs.values()].some(p => p.pen)) return;
  if (pen && ptrs.size) {
    // a ceruza átveszi az irányítást a (tenyér)érintésektől
    for (const id of ptrs.keys()) { try { stage.releasePointerCapture(id); } catch (_) {} }
    ptrs.clear(); gesture = null; S.window = null;
  }
  stage.setPointerCapture(e.pointerId);
  const [x, y] = localXY(e);
  ptrs.set(e.pointerId, { x, y, sx: x, sy: y, pen });
  clearTimeout(lpTimer);
  if (ptrs.size === 2) {
    const [a, b] = [...ptrs.values()];
    gesture = { kind: 'pinch', d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, m0: [(a.x + b.x) / 2, (a.y + b.y) / 2], v0: { ...R.view } };
    gesture.w0 = R.toWorld(gesture.m0[0], gesture.m0[1]);
    S.cursor = null; S.window = null; S.gripDrag = null;
    R.renderOverlay();
    return;
  }
  if (ptrs.size > 2) return;
  if (e.pointerType === 'mouse' && e.button !== 0) { gesture = { kind: 'pan', last: [x, y] }; return; }
  // ceruzás módban az egy ujj csak mozgat
  if (penMode && e.pointerType === 'touch') { gesture = { kind: 'pan', last: [x, y] }; return; }
  if (pen && (e.button === 5 || (e.buttons & 32))) {
    // a ceruza radír vége: amin áthúzod, az törlődik
    gesture = { kind: 'erase', hits: new Set() };
    eraseAt(x, y, gesture.hits);
    return;
  }
  if (pen && (e.buttons & 2)) { gesture = { kind: 'pan', last: [x, y] }; return; } // oldalgomb + húzás: mozgatás
  if (S.toolName === 'sketch' && S.tool) {
    S.cursor = null;
    gesture = { kind: 'sketch' };
    S.tool.stroke = [R.toWorld(x, y)];
    R.renderOverlay();
    return;
  }
  if (S.tool) {
    gesture = { kind: 'aim', pt: e.pointerType, sx: x, sy: y, moved: false };
    aimAt(x, y, true, S.toolName === 'point' && e.pointerType === 'touch' ? 'tap' : e.pointerType);
    gesture.start = S.cursor && S.cursor.w;
    R.renderOverlay(); showCoords();
    return;
  }
  // fogópont?
  if (S.grips && S.grips.length) {
    let best = null, bd = 26;
    for (const g of S.grips) { const [gx, gy] = R.toScreen(g.x, g.y); const d = Math.hypot(gx - x, gy - y); if (d < bd) { bd = d; best = g; } }
    if (best) {
      S.gripDrag = { g: best };
      gesture = { kind: 'grip', pt: e.pointerType };
      aimAt(x, y, true, e.pointerType);
      R.renderOverlay();
      return;
    }
  }
  gesture = { kind: 'pending', x, y, last: [x, y], t: Date.now(), pt: e.pointerType };
  if (pen) return; // ceruzával a húzás azonnal ablakos kijelölés (lásd pointermove), nincs hosszú nyomás
  lpTimer = setTimeout(() => {
    if (gesture && gesture.kind === 'pending') {
      gesture = { kind: 'window', pt: e.pointerType };
      S.window = { x0: x, y0: y, x1: x, y1: y };
      if (navigator.vibrate) navigator.vibrate(20);
      R.renderOverlay();
    }
  }, 480);
});

stage.addEventListener('pointermove', (e) => {
  const [x, y] = localXY(e);
  const p = ptrs.get(e.pointerId);
  if (!p) {
    // egér / ceruza lebegtetés: célkereszt és illesztés előnézet az eszközöknél
    if ((e.pointerType === 'mouse' || e.pointerType === 'pen') && S.tool && S.dw && S.toolName !== 'sketch' && S.toolName !== 'select') {
      if (e.pointerType === 'pen') notePen();
      aimAt(x, y, false, e.pointerType); S.cursor.hover = true; R.renderOverlay(); showCoords();
    }
    return;
  }
  p.x = x; p.y = y;
  if (!gesture) return;
  switch (gesture.kind) {
    case 'sketch': {
      const t = S.tool; if (!t || !t.stroke) break;
      const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
      const r = stage.getBoundingClientRect();
      for (const ce of (evs.length ? evs : [e])) {
        const w = R.toWorld(ce.clientX - r.left, ce.clientY - r.top);
        const l = t.stroke[t.stroke.length - 1];
        if (Math.hypot(w[0] - l[0], w[1] - l[1]) * R.view.s >= 1) t.stroke.push(w);
      }
      R.renderOverlay();
      break;
    }
    case 'erase':
      eraseAt(x, y, gesture.hits);
      break;
    case 'pinch': {
      if (ptrs.size < 2) return;
      const [a, b] = [...ptrs.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y) || 1;
      const m = [(a.x + b.x) / 2, (a.y + b.y) / 2];
      const s = Math.min(Math.max(gesture.v0.s * d / gesture.d0, 1e-9), 1e9);
      R.view.s = s;
      // a kezdeti középponti világpont kerüljön az aktuális középpontba
      R.view.cx = gesture.w0[0] - (m[0] - R.W / 2) / s;
      R.view.cy = gesture.w0[1] + (m[1] - R.H / 2) / s;
      requestRender();
      break;
    }
    case 'pending': {
      if (gesture.pt === 'pen' && Math.hypot(x - gesture.x, y - gesture.y) > 6) {
        // ceruzás húzás üres helyen: ablakos kijelölés (balról jobbra: teljesen benne, jobbról balra: metsző)
        S.window = { x0: gesture.x, y0: gesture.y, x1: x, y1: y };
        gesture = { kind: 'window', pt: 'pen' };
        R.renderOverlay();
        break;
      }
      if (Math.hypot(x - gesture.x, y - gesture.y) > 8) {
        clearTimeout(lpTimer);
        gesture = { kind: 'pan', last: gesture.last };
        if (S.gps && S.gps.follow) { S.gps.follow = false; updateGpsBtn(); }
      } else break;
    }
    // falls through
    case 'pan': {
      const dx = x - gesture.last[0], dy = y - gesture.last[1];
      gesture.last = [x, y];
      R.view.cx -= dx / R.view.s;
      R.view.cy += dy / R.view.s;
      requestRender();
      break;
    }
    case 'aim':
      // húzással rajzolás: ahol az ujj leért, az a kezdőpont, ahol felemeled, az a végpont
      if (!gesture.moved && Math.hypot(x - gesture.sx, y - gesture.sy) > 14) {
        gesture.moved = true;
        const t = S.tool;
        if (t && DRAG_TOOLS.has(S.toolName) && t.pts && gesture.start) {
          // vonalnál: ha a húzás nem az előző végpontnál indul, új, különálló vonal kezdődik
          if (S.toolName === 'line' && t.pts.length) {
            const l = t.pts[t.pts.length - 1];
            if (Math.hypot(l[0] - gesture.start[0], l[1] - gesture.start[1]) * R.view.s > 24) t.pts = [];
          }
          if (!t.pts.length) toolPoint(gesture.start);
        }
      }
      // falls through
    case 'grip':
      aimAt(x, y, true, gesture.pt);
      R.renderOverlay(); showCoords();
      break;
    case 'window':
      S.window.x1 = x; S.window.y1 = y;
      R.renderOverlay();
      break;
  }
});

function endPointer(e, cancelled) {
  const had = ptrs.has(e.pointerId);
  ptrs.delete(e.pointerId);
  clearTimeout(lpTimer);
  if (!had || !gesture) return;
  const g = gesture;
  if (g.kind === 'pinch') {
    if (ptrs.size === 0) { gesture = null; fullRender(); }
    else gesture = { kind: 'dead' };
    return;
  }
  if (ptrs.size > 0) return;
  gesture = null;
  if (cancelled) { S.window = null; S.gripDrag = null; if (g.kind === 'sketch' && S.tool) S.tool.stroke = null; if (g.kind === 'erase') clearEraseMarks(g.hits); fullRender(); return; }
  const [x, y] = localXY(e);
  switch (g.kind) {
    case 'sketch': if (S.tool && S.tool.commit) S.tool.commit(); R.renderOverlay(); break;
    case 'erase': {
      const ents = [...g.hits];
      clearEraseMarks(g.hits);
      if (ents.length) { R.selected.clear(); for (const en of ents) R.selected.add(en); deleteSelected(); }
      break;
    }
    case 'pan': fullRender(); break;
    case 'pending': handleTap(x, y); break;
    case 'aim':
      // pont: rövid koppintásnál pontosan az ujj alá (eltolt célkereszt nélkül)
      if (S.toolName === 'point' && !g.moved && g.pt === 'touch') aimAt(x, y, true, 'tap');
      if (S.cursor) { const w = S.cursor.w; S.cursor = null; toolPoint(w); }
      showCoords();
      break;
    case 'grip': {
      const gd = S.gripDrag; S.gripDrag = null;
      if (gd && S.cursor) applyGrip(gd.g, S.cursor.w);
      S.cursor = null;
      R.renderOverlay(); showCoords();
      break;
    }
    case 'window': {
      const w = S.window; S.window = null;
      if (w && Math.abs(w.x1 - w.x0) > 4 && Math.abs(w.y1 - w.y0) > 4) {
        const [ax, ay] = R.toWorld(Math.min(w.x0, w.x1), Math.max(w.y0, w.y1));
        const [bx, by] = R.toWorld(Math.max(w.x0, w.x1), Math.min(w.y0, w.y1));
        const found = R.pickWindow([ax, ay, bx, by], w.x1 >= w.x0);
        if (!S.multi) R.selected.clear();
        for (const f of found) R.selected.add(f);
        updateSelection();
      }
      R.renderOverlay();
      break;
    }
  }
}
stage.addEventListener('pointerup', (e) => endPointer(e, false));
stage.addEventListener('pointerleave', (e) => {
  if ((e.pointerType === 'pen' || e.pointerType === 'mouse') && !ptrs.has(e.pointerId) && S.cursor && S.cursor.hover) { S.cursor = null; R.renderOverlay(); showCoords(); }
});
function eraseAt(x, y, hits) {
  const [wx, wy] = R.toWorld(x, y);
  const hit = R.pick(wx, wy, 10 / R.view.s);
  if (hit && !hits.has(hit)) { hits.add(hit); R.selected.add(hit); R.renderOverlay(); }
}
function clearEraseMarks(hits) { for (const h of hits) R.selected.delete(h); }
stage.addEventListener('pointercancel', (e) => endPointer(e, true));

stage.addEventListener('wheel', (e) => {
  if (!S.dw) return;
  e.preventDefault();
  const [x, y] = localXY(e);
  const w = R.toWorld(x, y);
  const k = Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0018));
  R.view.s = Math.min(Math.max(R.view.s * k, 1e-9), 1e9);
  R.view.cx = w[0] - (x - R.W / 2) / R.view.s;
  R.view.cy = w[1] + (y - R.H / 2) / R.view.s;
  clearTimeout(S.wheelT);
  gesture = gesture || { kind: 'pan', last: [x, y], wheel: true };
  requestRender();
  S.wheelT = setTimeout(() => { if (gesture && gesture.wheel) gesture = null; fullRender(); }, 140);
}, { passive: false });

function handleTap(x, y) {
  const [wx, wy] = R.toWorld(x, y);
  if (S.pickOnce) { const f = S.pickOnce; S.pickOnce = null; f(wx, wy); return; }
  const hit = R.pick(wx, wy, 14 / R.view.s);
  // fotópont: koppintásra megnyílik a kép
  const ph = hit && !S.multi ? photoRefOf(hit) : null;
  if (ph) { R.selected.clear(); updateSelection(); R.renderOverlay(); openDrawingPhoto(ph); return; }
  if (!S.multi) {
    R.selected.clear();
    if (hit) R.selected.add(hit);
  } else if (hit) {
    if (R.selected.has(hit)) R.selected.delete(hit); else R.selected.add(hit);
  }
  updateSelection();
  R.renderOverlay();
  if (hit && !S.multi) quickInfo(hit);
}

function quickInfo(e) {
  const g = e.geo;
  const t = TYPE_HU[g.type] || g.type;
  let extra = '';
  if (g.type === 'INSERT') extra = ' · ' + getStr(e.raw, 2, '');
  toast(`${t} · réteg: ${g.layer}${extra}`, 1800);
}

function applyGrip(g, w) {
  const e = [...R.selected][0];
  if (!e) return;
  const op = beginOp(withDimBlocks([e]), { label: 'fogópont' });
  if (g.set) g.set(w[0], w[1]);
  else transformEntity(S.dw, e, moveMatrix(w[0] - g.x, w[1] - g.y), 0);
  refreshEnts(op.items.map(i => i.ent));
  commitOp(op);
  updateGrips();
  fullRender();
}

// ---------------- kijelölés műveletei ----------------
function deleteSelected() {
  const ents = [...R.selected];
  if (!ents.length) return;
  const op = beginOp(ents, { label: 'törlés' });
  for (const e of ents) e.deleted = true;
  R.update(ents);
  commitOp(op);
  R.selected.clear();
  updateSelection();
  fullRender();
  toast(`${ents.length} elem törölve`);
}

function zoomSelection() {
  let b = null;
  for (const e of R.selected) {
    const eb = e.geo.bbox; if (!eb) continue;
    b = b ? [Math.min(b[0], eb[0]), Math.min(b[1], eb[1]), Math.max(b[2], eb[2]), Math.max(b[3], eb[3])] : eb.slice();
  }
  if (!b) return;
  const pad = Math.max(b[2] - b[0], b[3] - b[1]) * 0.5 + 1e-6;
  R.zoomTo([b[0] - pad, b[1] - pad, b[2] + pad, b[3] + pad], 0);
  fullRender();
}

$('#selbar').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  switch (b.dataset.act) {
    case 'props': showProps(); break;
    case 'move': setTool('move'); break;
    case 'copy': setTool('copy'); break;
    case 'rotate': setTool('rotate'); break;
    case 'delete': deleteSelected(); break;
    case 'zoomsel': zoomSelection(); break;
    case 'nav': navigateTo(); break;
    case 'clearsel': clearSelection(); break;
  }
});

// ---------------- tulajdonságok ----------------
function colorSwatchHtml(aci) {
  if (aci === 256) return 'ByLayer';
  if (aci === 0) return 'ByBlock';
  return `<span class="sw" style="display:inline-block;vertical-align:middle;width:16px;height:16px;background:${rgbCss(aciToRgb(aci), false)}"></span> ${aci}`;
}

function geomInfo(e) {
  const g = e.geo, raw = e.raw;
  const rows = [];
  const num = (c) => { const v = raw.find(p => p[0] === c); return v ? parseFloat(v[1]) : NaN; };
  switch (g.type) {
    case 'LINE': {
      const dx = num(11) - num(10), dy = num(21) - num(20);
      rows.push(['Kezdőpont', `${fmtC(num(10))}, ${fmtC(num(20))}`], ['Végpont', `${fmtC(num(11))}, ${fmtC(num(21))}`], ['Hossz', fmt(Math.hypot(dx, dy))]);
      break;
    }
    case 'CIRCLE': rows.push(['Középpont', `${fmtC(num(10))}, ${fmtC(num(20))}`], ['Sugár', fmt(num(40))], ['Kerület', fmt(2 * Math.PI * num(40))], ['Terület', fmt(Math.PI * num(40) ** 2)]); break;
    case 'ARC': rows.push(['Középpont', `${fmtC(num(10))}, ${fmtC(num(20))}`], ['Sugár', fmt(num(40))], ['Szögek', `${fmt(num(50), 2)}° → ${fmt(num(51), 2)}°`]); break;
    case 'LWPOLYLINE': case 'POLYLINE': {
      const pr = g.prims.find(p => p.k === 0);
      if (pr) {
        rows.push(['Csúcsok', String(g.snaps.length / 2)], ['Hossz', fmt(polylineLength(pr.p, pr.cl))]);
        if (pr.cl) rows.push(['Terület', fmt(Math.abs(polygonArea(pr.p)))]);
      }
      break;
    }
    case 'INSERT': rows.push(['Blokk', esc(getStr(raw, 2))], ['Beszúrási pont', `${fmtC(num(10))}, ${fmtC(num(20))}`], ['Elforgatás', fmt(Number.isFinite(num(50)) ? num(50) : 0, 2) + '°']); break;
    case 'TEXT': case 'MTEXT': rows.push(['Hely', `${fmtC(num(10))}, ${fmtC(num(20))}`], ['Magasság', fmt(num(40))]); break;
    case 'POINT': rows.push(['Hely', `${fmtC(num(10))}, ${fmtC(num(20))}`]); break;
  }
  return rows;
}

function layerOptions(sel) {
  return [...S.dw.layers.keys()].sort((a, b) => a.localeCompare(b, 'hu')).map(n => `<option ${n === sel ? 'selected' : ''}>${esc(n)}</option>`).join('');
}

function showProps() {
  const ents = [...R.selected];
  if (!ents.length) return;
  const one = ents.length === 1 ? ents[0] : null;
  const layersSame = ents.every(e => e.geo.layer === ents[0].geo.layer);
  const aci0 = rawAci(ents[0].raw);
  const colorSame = ents.every(e => rawAci(e.raw) === aci0);
  let html = '';
  if (one) {
    const g = one.geo;
    html += `<div class="kv"><div>Típus</div><div>${esc(TYPE_HU[g.type] || g.type)} <span class="muted">(${g.type})</span></div>
      <div>Azonosító</div><div>${esc(g.handle || '–')}</div><div>Szín</div><div>${colorSwatchHtml(aci0)}</div>
      ${geomInfo(one).map(([k, v]) => `<div>${k}</div><div>${v}</div>`).join('')}</div>`;
  } else {
    const types = {};
    for (const e of ents) types[e.geo.type] = (types[e.geo.type] || 0) + 1;
    html += `<p>${ents.length} elem: ${Object.entries(types).map(([t, n]) => `${esc(TYPE_HU[t] || t)} ×${n}`).join(', ')}</p>`;
  }
  html += `<div class="row"><label>Réteg</label><select id="pLayer">${layersSame ? '' : '<option value="" selected>(vegyes)</option>'}${layerOptions(layersSame ? ents[0].geo.layer : null)}</select></div>`;
  html += `<div class="row"><label>Szín</label><select id="pColor">
     ${colorSame ? '' : '<option value="" selected>(vegyes)</option>'}
     <option value="256" ${colorSame && aci0 === 256 ? 'selected' : ''}>ByLayer (réteg szerint)</option>
     <option value="0" ${colorSame && aci0 === 0 ? 'selected' : ''}>ByBlock</option>
     ${Array.from({ length: 255 }, (_, i) => i + 1).map(i => `<option value="${i}" ${colorSame && aci0 === i ? 'selected' : ''}>${i}</option>`).join('')}
   </select></div>
   <div class="palette" id="pPal">${COMMON_COLORS.map(c => `<div class="sw" data-c="${c}" style="background:${rgbCss(aciToRgb(c), false)}"></div>`).join('')}</div>`;
  const txt = one ? textOf(one) : null;
  if (txt !== null) html += `<div class="row" style="display:block"><label>Szöveg</label><textarea id="pText">${esc(entType(one) === 'MTEXT' ? txt.replace(/\\P/g, '\n') : txt)}</textarea></div>`;
  const atts = one ? attributes(one) : [];
  if (atts.length) {
    html += '<p class="muted">Attribútumok</p>' + atts.map((a, i) => `<div class="row"><label>${esc(a.tag)}</label><input data-att="${i}" value="${esc(a.value)}"></div>`).join('');
  }
  html += `<div class="btnrow"><button class="primary" id="pApply">Alkalmaz</button><button id="pCancel">Bezár</button></div>`;
  openSheet(one ? 'Tulajdonságok' : 'Tulajdonságok (' + ents.length + ')', html, (body) => {
    body.querySelector('#pPal').addEventListener('click', (ev) => {
      const sw = ev.target.closest('[data-c]'); if (!sw) return;
      body.querySelector('#pColor').value = sw.dataset.c;
      body.querySelectorAll('#pPal .sw').forEach(x => x.classList.toggle('sel', x === sw));
    });
    body.querySelector('#pCancel').onclick = closeSheet;
    body.querySelector('#pApply').onclick = () => {
      const lay = body.querySelector('#pLayer').value;
      let col = body.querySelector('#pColor').value;
      if (colorSame && col === String(aci0)) col = '';
      const op = beginOp(ents, { label: 'tulajdonság' });
      for (const e of ents) {
        if (lay && lay !== e.geo.layer) setLayer(e, lay);
        if (col !== '') setColor(e, parseInt(col, 10));
      }
      if (one && txt !== null) {
        const nt = body.querySelector('#pText').value;
        const cur = entType(one) === 'MTEXT' ? txt.replace(/\\P/g, '\n') : txt;
        if (nt !== cur) setText(one, nt);
      }
      if (atts.length) {
        body.querySelectorAll('[data-att]').forEach(inp => {
          const a = atts[parseInt(inp.dataset.att, 10)];
          if (inp.value !== a.value) {
            const p = a.raw.find(q => q[0] === 1);
            if (p) p[1] = inp.value; else a.raw.push([1, inp.value]);
          }
        });
      }
      refreshEnts(ents);
      commitOp(op);
      fullRender();
      closeSheet();
      toast('Módosítva');
    };
  });
}

// ---------------- rétegek ----------------
function showLayers() {
  if (!S.dw) return;
  const dw = S.dw;
  // újrarajzoláskor maradjon meg a szűrés és a görgetési pozíció
  const keepScroll = S.sheetName && S.sheetName.startsWith('Rétegek') ? $('#sheetBody').scrollTop : 0;
  if (!(S.sheetName && S.sheetName.startsWith('Rétegek'))) S.layerFilter = '';
  const lf = (S.layerFilter || '').toLowerCase();
  const match = (n) => !lf || n.toLowerCase().includes(lf);
  const counts = new Map();
  for (const e of dw.entities) if (!e.deleted) counts.set(e.geo.layer, (counts.get(e.geo.layer) || 0) + 1);
  const names = [...dw.layers.keys()].sort((a, b) => a.localeCompare(b, 'hu'));
  const html = `
    <div class="btnrow" style="margin:0 0 8px">
      <button class="small" id="lAllOn">Mind be</button><button class="small" id="lAllOff">Mind ki</button>
      <button class="small primary" id="lNew">Új réteg</button>
      <input id="lFilter" placeholder="Szűrés…" style="flex:1;min-width:100px" value="${esc(S.layerFilter || '')}">
    </div>
    <div id="lList">${names.map(n => {
      const L = dw.layers.get(n);
      const vis = !L.off && !L.frozen;
      return `<div class="layer ${n === dw.currentLayer ? 'cur' : ''} ${vis ? '' : 'hidden'}" data-n="${esc(n)}"${match(n) ? '' : ' hidden'}>
        <button class="ib small" data-a="vis">${icon(vis ? 'eye' : 'eyeoff')}</button>
        <span class="sw" data-a="color" style="background:${rgbCss(L.rgb, false)}"></span>
        <span class="nm" data-a="cur">${esc(n)}<small>${counts.get(n) || 0}${L.frozen ? ' · fagyasztva' : ''}</small></span>
        <button class="small" data-a="only">Csak ez</button>
      </div>`;
    }).join('')}</div>
    <p class="muted">Koppints a névre az aktuális réteg beállításához (az új elemek erre kerülnek).</p>`;
  openSheet('Rétegek (' + names.length + ')', html, (body) => {
    const list = body.querySelector('#lList');
    const tableOp = (label, fn) => {
      const op = beginOp([], { tables: true, label });
      fn();
      commitOp(op);
      fullRender();
    };
    list.addEventListener('click', async (ev) => {
      const row = ev.target.closest('.layer'); if (!row) return;
      const a = ev.target.closest('[data-a]'); if (!a) return;
      const n = row.dataset.n;
      const L = dw.layers.get(n);
      if (a.dataset.a === 'vis') {
        tableOp('réteg láthatóság', () => dw.setLayerVisible(n, L.off || L.frozen));
        showLayers();
      } else if (a.dataset.a === 'only') {
        tableOp('réteg izolálás', () => { for (const k of dw.layers.keys()) dw.setLayerVisible(k, k === n); });
        showLayers();
      } else if (a.dataset.a === 'cur') {
        dw.currentLayer = n;
        if (!L.off && !L.frozen) { /* ok */ } else tableOp('réteg be', () => dw.setLayerVisible(n, true));
        showLayers();
        toast('Aktuális réteg: ' + n, 1500);
      } else if (a.dataset.a === 'color') {
        const c = await pickColor(L.aci);
        if (c != null) { tableOp('réteg szín', () => dw.setLayerColor(n, c)); showLayers(); }
      }
    });
    // szűrés közben a „Mind be/ki” csak a szűrt rétegekre vonatkozik
    const filtered = () => [...dw.layers.keys()].filter(k => { const q = (S.layerFilter || '').toLowerCase(); return !q || k.toLowerCase().includes(q); });
    body.querySelector('#lAllOn').onclick = () => { tableOp('rétegek be', () => { for (const k of filtered()) dw.setLayerVisible(k, true); }); showLayers(); };
    body.querySelector('#lAllOff').onclick = () => { tableOp('rétegek ki', () => { for (const k of filtered()) if (k !== dw.currentLayer) dw.setLayerVisible(k, false); }); showLayers(); };
    body.scrollTop = keepScroll;
    body.querySelector('#lNew').onclick = async () => {
      const name = await promptBox('Új réteg', 'Az új réteg neve:', '');
      if (!name || !name.trim()) return;
      const nm = name.trim();
      if (/[<>/\\":;?*|=`]/.test(nm)) { toast('A név nem tartalmazhat speciális karaktereket.'); return; }
      if (!dw.layers.has(nm)) tableOp('új réteg', () => dw.ensureLayer(nm, 7));
      dw.currentLayer = nm;
      showLayers();
    };
    const f = body.querySelector('#lFilter');
    f.addEventListener('input', () => {
      S.layerFilter = f.value;
      const q = f.value.toLowerCase();
      list.querySelectorAll('.layer').forEach(r => { r.hidden = q && !r.dataset.n.toLowerCase().includes(q); });
    });
  });
}

async function pickColor(cur) {
  const r = await modal('Szín választása', `<div class="palette" id="cpPal">${Array.from({ length: 255 }, (_, i) => i + 1).filter(i => i < 10 || i % 10 === 0 || i % 10 === 2 || i >= 250).map(c => `<div class="sw ${c === cur ? 'sel' : ''}" data-c="${c}" title="${c}" style="background:${rgbCss(aciToRgb(c), false)}"></div>`).join('')}</div>
    <div class="row"><label>Színszám (1–255)</label><input id="cpNum" type="number" min="1" max="255" value="${cur}"></div>`,
  [{ label: 'Mégse', value: null }, { label: 'OK', value: 'ok', primary: true }]);
  if (r !== 'ok') return null;
  const v = parseInt($('#cpNum').value, 10);
  return v >= 1 && v <= 255 ? v : null;
}
document.addEventListener('click', (e) => {
  const sw = e.target.closest('#cpPal [data-c]');
  if (!sw) return;
  $('#cpNum').value = sw.dataset.c;
  document.querySelectorAll('#cpPal .sw').forEach(x => x.classList.toggle('sel', x === sw));
});

// ---------------- keresés ----------------
function showSearch() {
  if (!S.dw) return;
  openSheet('Szöveg keresése', `<div class="row"><input id="sQ" placeholder="pl. hrsz, utcanév, blokk név…" style="flex:1"></div><div class="results" id="sRes"></div>`, (body) => {
    const q = body.querySelector('#sQ');
    const res = body.querySelector('#sRes');
    let timer = 0;
    q.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(run, 200); });
    function run() {
      const s = q.value.trim().toLowerCase();
      if (s.length < 1) { res.innerHTML = ''; return; }
      const found = [];
      for (const e of S.dw.entities) {
        if (e.deleted || !e.geo.bbox) continue;
        let hitText = null;
        for (const p of e.geo.prims) if (p.k === K_TEXT && p.str.toLowerCase().includes(s)) { hitText = p.str; break; }
        if (!hitText && e.geo.type === 'INSERT' && getStr(e.raw, 2).toLowerCase().includes(s)) hitText = 'Blokk: ' + getStr(e.raw, 2);
        if (hitText) found.push([e, hitText]);
        if (found.length >= 300) break;
      }
      res.innerHTML = found.length ? found.map(([e, t], i) => `<div data-i="${i}">${esc(t)}<small>${esc(TYPE_HU[e.geo.type] || e.geo.type)} · ${esc(e.geo.layer)}</small></div>`).join('') : '<p class="muted">Nincs találat.</p>';
      res.onclick = (ev) => {
        const d = ev.target.closest('[data-i]'); if (!d) return;
        const e = found[parseInt(d.dataset.i, 10)][0];
        R.selected.clear(); R.selected.add(e);
        updateSelection();
        closeSheet();
        zoomSelection();
      };
    }
    setTimeout(() => q.focus(), 60);
  });
}

// ---------------- egyéb menük ----------------
function showInfo() {
  if (!S.dw) return;
  const dw = S.dw;
  const types = {};
  for (const e of dw.entities) if (!e.deleted) types[e.geo.type] = (types[e.geo.type] || 0) + 1;
  const ext = dw.extents(false);
  const VER = { AC1009: 'R12', AC1012: 'R13', AC1014: 'R14', AC1015: '2000', AC1018: '2004', AC1021: '2007', AC1024: '2010', AC1027: '2013', AC1032: '2018' };
  openSheet('Rajz adatai', `<div class="kv">
    <div>Fájl</div><div>${esc(S.file.name)}</div>
    <div>Formátum</div><div>${S.file.format.toUpperCase()}${S.file.engine ? ' (' + esc(S.file.engine) + ')' : ''}</div>
    <div>Verzió</div><div>${esc(dw.version)} (AutoCAD ${VER[dw.version] || '?'})</div>
    <div>Kódolás</div><div>${esc(S.file.encoding || '')}</div>
    <div>Elemek</div><div>${dw.entities.filter(e => !e.deleted).length.toLocaleString('hu-HU')}</div>
    <div>Rétegek</div><div>${dw.layers.size}</div>
    <div>Blokkok</div><div>${dw.blocks.size}</div>
    <div>Kiterjedés</div><div>${ext ? `${fmtC(ext[0])}, ${fmtC(ext[1])}<br>${fmtC(ext[2])}, ${fmtC(ext[3])}` : '–'}</div>
  </div><p class="muted">Elemtípusok</p><div class="kv">${Object.entries(types).sort((a, b) => b[1] - a[1]).map(([t, n]) => `<div>${esc(TYPE_HU[t] || t)}</div><div>${n}</div>`).join('')}</div>`);
}

function showSettings() {
  openSheet('Beállítások', `
    <div class="row"><label>Célkereszt eltolás (px)</label><input id="sOff" type="number" min="0" max="200" value="${S.cursorOffset}"></div>
    <p class="muted" style="margin:0 0 6px">0 = a pont pontosan az ujj alá kerül (ajánlott); nagyobb érték esetén ennyivel fölé.</p>
    <label class="layer"><input type="checkbox" id="sLoupe" ${S.settings.loupe !== false ? 'checked' : ''}> <span class="nm">Nagyító rajzoláskor (az ujj alatti rész kinagyítva)</span></label>
    <p class="muted">Rajzoláskor a célkereszt ennyivel az ujjad fölött jelenik meg, hogy lásd, hová teszed a pontot. 0 = közvetlenül az ujj alatt.</p>
    <div class="row"><label>Ceruza</label><select id="sPen">${[['auto', 'Automatikus (ha ceruzát érzékel)'], ['on', 'Mindig ceruzás mód'], ['off', 'Ki (az ujj is rajzol)']].map(([v, l]) => `<option value="${v}" ${(S.settings.penMode || 'auto') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
    <p class="muted" style="margin:0 0 6px">Ceruzás módban (Apple Pencil, Samsung S Pen stb.) a ceruza rajzol és jelöl ki, az ujj csak mozgat és nagyít, így a kijelzőre tett tenyér nem rajzol. Ceruzával lebegtetve látszik a célkereszt; ceruzával húzva üres helyen ablakos kijelölés; S Pen oldalgomb + húzás: mozgatás; radír vég: törlés.</p>
    <div class="row"><label>Szövegmagasság</label><input id="sTh" type="number" step="any" min="0" value="${S.settings.textHeight || 0}"></div>
    <p class="muted">0 = automatikus (a nagyításhoz igazodik).</p>
    <hr style="border-color:var(--line)">
    <div class="row"><label>Légifotó forrás</label><select id="sSrc">${Object.entries(SOURCES).map(([k, v]) => `<option value="${k}" ${k === BM.source ? 'selected' : ''}>${esc(v.name)}</option>`).join('')}</select></div>
    <div class="row"><label>Átlátszatlanság</label><input id="sOp" type="range" min="0.2" max="1" step="0.05" value="${BM.opacity}"></div>
    <div class="row"><label>Google API kulcs</label><input id="sKey" type="text" autocomplete="off" value="${esc(BM.googleKey)}" placeholder="csak a Google forráshoz"></div>
    <p class="muted">A Google műholdképhez saját Google Cloud „Map Tiles API” kulcs kell (havi ingyenes kerettel). Kulcs nélkül az Esri műholdkép használható, ami szintén friss, nagy felbontású légifotó.</p>
    <div class="btnrow"><button class="primary" id="sSave">Mentés</button></div>`, (body) => {
    body.querySelector('#sOp').addEventListener('input', (e) => { BM.opacity = parseFloat(e.target.value); fullRender(); });
    body.querySelector('#sSave').onclick = () => {
      BM.setSource(body.querySelector('#sSrc').value);
      BM.googleKey = body.querySelector('#sKey').value.trim();
      BM.opacity = parseFloat(body.querySelector('#sOp').value);
      S.settings.photoSource = BM.source; S.settings.googleKey = BM.googleKey; S.settings.photoOpacity = BM.opacity;
      if (BM.enabled) setPhoto(true);
      S.cursorOffset = Math.max(0, Math.min(200, parseInt(body.querySelector('#sOff').value, 10) || 0));
      S.settings.cursorOffset = S.cursorOffset;
      S.settings.loupe = body.querySelector('#sLoupe').checked;
      S.settings.penMode = body.querySelector('#sPen').value;
      S.settings.textHeight = parseFloat(body.querySelector('#sTh').value) || 0;
      saveSettings();
      closeSheet();
      toast('Beállítások mentve');
    };
  });
}

function showHelp() {
  openSheet('Súgó', `
    <p><b>Navigáció:</b> egy ujjal húzva mozgatás, két ujjal csippentve nagyítás. A <b>Teljes nézet</b> gomb a teljes rajzot mutatja.</p>
    <p><b>Kijelölés:</b> koppints egy elemre. Hosszan nyomva, majd húzva ablakos kijelölés: balról jobbra = csak a teljesen benne lévők, jobbról balra = amit érint. A <b>Több</b> gombbal több elemet gyűjthetsz.</p>
    <p><b>Szerkesztés:</b> kijelölés után Mozgat, Másol, Forgat, Töröl, Tulajdonságok (réteg, szín, szöveg, blokk attribútumok). Egy kijelölt vonal/vonallánc csúcsai (kék négyzetek) húzással áthelyezhetők.</p>
    <p><b>Rajzolás és mérés:</b> az eszköz kiválasztása után húzd az ujjad – a célkereszt az ujjad fölött jelenik meg; elengedéskor kerül le a pont. A <b>Raszter</b> a végpontokra, középpontokra, csúcsokra illeszt. Pontot gépelve is megadhatsz: <code>x,y</code>, <code>@dx,dy</code> (relatív), <code>@táv&lt;szög</code> (polár), vagy csak egy számot (távolság a célkereszt irányában).</p>
    <p><b>Ceruza (iPad Apple Pencil, Android S Pen / aktív toll):</b> a ceruza rajzol, kijelöl és fogópontot húz; az ujj ilyenkor csak mozgat és nagyít, így a kijelzőn nyugvó tenyér nem rajzol. Ceruzával a pont pontosan a hegy alá kerül (nincs eltolás, nincs nagyító). Lebegtetéskor (ahol a toll támogatja) látszik a célkereszt és az illesztés. Üres helyen ceruzával húzva ablakos kijelölés. A <b>Szabadkéz</b> eszközzel kézzel rajzolt vonal készül (egyszerűsített vonalláncként). S Pen oldalgomb + húzás: mozgatás; radír vég (ha van): amin áthúzod, törlődik. Beállítások → Ceruza: automatikus / mindig / ki.</p>
    <p><b>Rétegek:</b> ki/bekapcsolás, „Csak ez” (izolálás), szín, aktuális réteg, új réteg.</p>
    <p><b>Mentés:</b> DXF-be veszteségmentesen (az eredeti fájl minden adata megmarad), vagy DWG-be (2000–2018 formátum).</p>
    <p class="muted">Megjelenítés: modelltér. A papírtér-elrendezések, 3D testek és képek tartalma nem jelenik meg, de mentéskor megmaradnak.</p>`);
}

function toggleTheme() {
  R.light = !R.light;
  S.settings.light = R.light; saveSettings();
  document.body.classList.toggle('light', R.light);
  fullRender();
}

// ---------------- légifotó, Google Earth ----------------
function drawingIsEov() { return !!S.dw && !!geo.toWgs; } // (név a korábbi kód miatt: „van-e georeferencia”)

// ---------------- koordináta-rendszer ----------------
function crsStore() { try { return JSON.parse(localStorage.getItem('crsByFile') || '{}'); } catch (_) { return {}; } }
/** A rajz koordináta-rendszere: a fájlhoz elmentett választás, különben automatikus felismerés. */
function resolveCrs() {
  const choice = (S.file && crsStore()[S.file.name]) || 'auto';
  S.crsChoice = choice;
  S.crsDetected = S.dw ? detectCrs(S.dw) : null;
  setGeo(choice === 'auto' ? S.crsDetected : choice === 'none' ? null : choice);
}
function crsShort() { return geo.key === 'eov' ? 'EOV' : geo.key === 'utm34' ? 'UTM34' : geo.key === 'utm33' ? 'UTM33' : geo.key === 'wgs84' ? 'WGS84' : geo.key === 'webmerc' ? 'WebMerc' : ''; }
function needGeo(title) {
  modal(title, `<p>Ehhez tudni kell, milyen koordináta-rendszerben van a rajz, de ${S.crsChoice === 'none' ? 'ennél a rajznál ki van kapcsolva' : 'nem sikerült automatikusan felismerni'}.</p><p class="muted">Támogatott: EOV, UTM 33N/34N (ETRS89/WGS84), WGS84 fok, Web Mercator.</p>`,
    [{ label: 'Mégse', value: null }, { label: 'Beállítás…', value: 'set', primary: true }]).then(v => { if (v === 'set') showCrs(); });
}
function showCrs() {
  if (!S.dw) { toast('Nincs megnyitott rajz.'); return; }
  const det = S.crsDetected;
  const opt = (k, label, sub) => `<label class="choice" style="display:flex;gap:10px;align-items:center"><input type="radio" name="crs" value="${k}" ${S.crsChoice === k ? 'checked' : ''}><span>${esc(label)}${sub ? `<small>${esc(sub)}</small>` : ''}</span></label>`;
  openSheet('Koordináta-rendszer', `
    ${opt('auto', 'Automatikus', det ? 'Felismerve: ' + CRS[det].name : 'Nem ismerhető fel')}
    ${CRS_ORDER.map(k => opt(k, CRS[k].name, '')).join('')}
    ${opt('none', 'Nincs georeferencia', 'helyi / ismeretlen koordináták – térképes funkciók kikapcsolva')}
    <p class="muted">A választás ehhez a fájlhoz megmarad (${esc(S.file.name)}). A légifotó, GPS, KML, Google Earth, időjárás és GNSSnet funkciók ezt használják.</p>`, (body) => {
    body.addEventListener('change', (ev) => {
      if (ev.target.name !== 'crs') return;
      const st = crsStore(); st[S.file.name] = ev.target.value;
      const keys = Object.keys(st); if (keys.length > 300) delete st[keys[0]];
      localStorage.setItem('crsByFile', JSON.stringify(st));
      resolveCrs();
      if (S.gps) gpsStop();
      if (BM.enabled && !drawingIsEov()) setPhoto(false, true);
      fullRender();
      toast(geo.key ? 'Koordináta-rendszer: ' + CRS[geo.key].name : 'Georeferencia kikapcsolva');
    });
  });
}
async function setPhoto(on, silent) {
  if (on && !drawingIsEov()) {
    if (!silent) needGeo('Légifotó');
    on = false;
  }
  if (on && SOURCES[BM.source].needsKey) {
    try { busy('Kapcsolódás a Google-höz…'); await BM.ensureGoogleSession(); }
    catch (e) {
      busy(null);
      const r = await modal('Google műholdkép', `<p>${esc(e.message)}</p><p>Helyette Esri műholdkép használata?</p>`, [{ label: 'Mégse', value: null }, { label: 'Esri használata', value: 'esri', primary: true }]);
      if (r !== 'esri') { on = false; }
      else { BM.setSource('esri'); S.settings.photoSource = 'esri'; saveSettings(); }
    } finally { busy(null); }
  }
  BM.enabled = on;
  $('#btnPhoto').classList.toggle('on', on);
  const at = $('#attrib');
  at.hidden = !on;
  at.textContent = on ? SOURCES[BM.source].attrib : '';
  fullRender();
  if (on && !silent) toast('Légifotó: ' + SOURCES[BM.source].name, 1600);
}
function togglePhoto() {
  if (!S.dw) { toast('Nincs megnyitott rajz.'); return; }
  setPhoto(!BM.enabled);
}
function openUrl(url) {
  if (native && native.openUrl) native.openUrl(url);
  else window.open(url, '_blank', 'noopener');
}
function openGoogle(kind) {
  if (!drawingIsEov()) {
    needGeo('Google Earth / Térkép');
    return;
  }
  const c = viewCenterWgs(R);
  const lat = c.lat.toFixed(7), lon = c.lon.toFixed(7);
  if (kind === 'earth') {
    const dist = Math.max(80, Math.min(50000, c.width * 1.2)).toFixed(0);
    openUrl(`https://earth.google.com/web/@${lat},${lon},150a,${dist}d,35y,0h,0t,0r`);
  } else {
    const zoom = Math.max(5, Math.min(21, Math.round(Math.log2(40075016 * Math.cos(c.lat * Math.PI / 180) / Math.max(c.width, 10)))));
    openUrl(`https://www.google.com/maps/@?api=1&map_action=map&center=${lat},${lon}&zoom=${zoom}&basemap=satellite`);
  }
}

// ---------------- navigáció egy elemhez (Google Térkép) ----------------
function selectionTarget() {
  const ents = [...R.selected];
  if (ents.length === 1 && entType(ents[0]) === 'INSERT') {
    const r = ents[0].raw; const x = parseFloat(getStr(r, 10)), y = parseFloat(getStr(r, 20));
    if (Number.isFinite(x) && Number.isFinite(y)) return [x, y];
  }
  let b = null;
  for (const e of ents) { const eb = e.geo && e.geo.bbox; if (!eb) continue; b = b ? [Math.min(b[0], eb[0]), Math.min(b[1], eb[1]), Math.max(b[2], eb[2]), Math.max(b[3], eb[3])] : eb.slice(); }
  return b ? [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2] : null;
}
async function navigateTo() {
  if (!S.dw) { toast('Előbb nyiss meg egy rajzot.'); return; }
  if (!drawingIsEov()) { needGeo('Navigáció'); return; }
  const fromSel = R.selected.size > 0;
  const p = fromSel ? selectionTarget() : [R.view.cx, R.view.cy];
  if (!p) { toast('A kijelölésnek nincs helye.'); return; }
  const w = geo.toWgs(p[0], p[1]);
  const lon = w[0], lat = w[1];
  if (!Number.isFinite(lat) || Math.abs(lat) > 85) { toast('A pont nem számolható át földrajzi koordinátára.'); return; }
  const mode = S.settings.navMode || 'driving';
  const r = await modal('Navigáció', `<p>Útvonal a ${fromSel ? 'kijelölt elemhez' : 'nézet közepéhez (célkereszt)'} a Google Térképpel.</p>
    <p class="muted">${lat.toFixed(6)}, ${lon.toFixed(6)}</p>
    <div class="row"><label>Közlekedés</label><select id="navMode">
      <option value="driving" ${mode === 'driving' ? 'selected' : ''}>autó</option>
      <option value="walking" ${mode === 'walking' ? 'selected' : ''}>gyalog</option>
      <option value="bicycling" ${mode === 'bicycling' ? 'selected' : ''}>kerékpár</option></select></div>`,
  [{ label: 'Mégse', value: null }, { label: 'Pont mutatása', value: 'show' }, { label: 'Útvonal', value: 'go', primary: true }]);
  if (!r) return;
  const m = ($('#navMode') || {}).value || mode;
  S.settings.navMode = m; saveSettings();
  const ll = `${lat.toFixed(7)},${lon.toFixed(7)}`;
  if (r === 'go') openUrl(`https://www.google.com/maps/dir/?api=1&destination=${ll}&travelmode=${m}`);
  else openUrl(`https://www.google.com/maps/search/?api=1&query=${ll}`);
}

// ---------------- AFL – aknafelvételi lap ----------------
const aflUi = createAflUi({
  S, R, openSheet, closeSheet, modal, toast, esc, beginOp, commitOp, fullRender,
  /** Az utolsó 15 percen belüli átlagolt GPS mérés (ha volt). */
  lastGpsAvg() { const r = S.gpsAvgLast; return r && Date.now() - r.t < 15 * 60000 ? r : null; },
  async loadTemplate() {
    try {
      busy('AFL sablon betöltése…');
      const res = await fetch('templates/afl_sablon.dxf');
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const bytes = new Uint8Array(await res.arrayBuffer());
      busy(null);
      await loadBytes(bytes, 'AFL_uj.dxf', { noRecent: true });
      return !!S.dw;
    } catch (e) { busy(null); toast('A sablon nem tölthető be: ' + e.message); return false; }
  },
});

// ---------------- GPS helymeghatározás ----------------
function gpsAccTxt(acc) { return acc < 10 ? acc.toFixed(1) : String(Math.round(acc)); }
function gpsCoordTxt(x, y) { return geo.key === 'wgs84' ? x.toFixed(7) + ', ' + y.toFixed(7) : x.toFixed(2) + ', ' + y.toFixed(2); }
function updateGpsBtn() {
  const b = $('#btnGps');
  b.classList.toggle('on', !!S.gps);
  b.classList.toggle('follow', !!(S.gps && S.gps.follow));
  $('#cmdGps').hidden = !(S.gps && S.gps.pos);
  $('#cmdGpsAvg').hidden = !S.gps;
  const el = $('#gpsInfo');
  if (!S.gps) { el.hidden = true; return; }
  el.hidden = false;
  const p = S.gps.pos;
  if (!p) { el.textContent = S.gps.native ? `GPS: műholdak keresése… ${S.gps.sats ? S.gps.sats : ''}` : 'GPS: helymeghatározás…'; return; }
  const sat = p.used != null ? ` · ${p.used}/${p.visible} műh.${p.dual ? ' L5' : ''}` : '';
  const avg = S.gpsAvg && S.gpsAvg.running ? ` · átlag ${S.gpsAvg.n} db` : '';
  el.textContent = `GPS ±${gpsAccTxt(p.acc)} m${sat}${avg} · ${crsShort()} ${gpsCoordTxt(p.x, p.y)}`;
}
function gpsStop() {
  const g = S.gps;
  if (g && g.watchId != null) navigator.geolocation.clearWatch(g.watchId);
  if (g && g.native && native) native.gpsStop();
  if (S.gpsAvg && S.gpsAvg.running) gpsAvgFinish();
  S.gps = null; updateGpsBtn(); R.renderOverlay();
}
function gpsCenter() {
  const p = S.gps && S.gps.pos; if (!p) return;
  if (R.view.s < 0.5 * (p.upm ? 1 / p.upm : 1)) R.view.s = 2 / (p.upm || 1); // kb. 1:500-as nézet, ha nagyon ki volt zoomolva
  R.view.cx = p.x; R.view.cy = p.y;
  requestRender();
}
/** Egy új mérés (böngészős vagy natív forrásból) feldolgozása. */
function gpsFix(g, f) {
  if (S.gps !== g) return;
  const [x, y] = geo.fromWgs(f.lon, f.lat);
  // pontossági kör a rajz egységében (fok alapú rendszernél is helyes)
  const [x2] = geo.fromWgs(f.lon + 1e-4, f.lat);
  const upm = Math.abs(x2 - x) / (1e-4 * 111320 * Math.cos(f.lat * Math.PI / 180));
  g.stale = false;
  g.pos = { x, y, upm, acc: f.acc || 0, lon: f.lon, lat: f.lat, alt: f.alt, heading: Number.isFinite(f.heading) && f.speed > 0.5 ? f.heading : null,
    speed: f.speed, t: f.t || Date.now(), used: f.used, visible: f.visible, dual: f.dual, cn0: f.cn0 };
  if (S.gpsAvg && S.gpsAvg.running) gpsAvgAdd(g.pos);
  updateGpsBtn();
  if (g.first) {
    g.first = false;
    const ext = S.dw && S.dw.extents(true);
    if (ext && (x < ext[0] - 5000 || x > ext[2] + 5000 || y < ext[1] - 5000 || y > ext[3] + 5000)) toast('A pozíciód kívül esik a rajz területén.', 4000);
  }
  if (g.follow) gpsCenter(); else R.renderOverlay();
}
function gpsFail(g, code) {
  if (S.gps !== g) return;
  const msg = code === 'perm' ? 'Nincs engedély a pontos helymeghatározáshoz. Engedélyezd a Beállítások → Alkalmazások → DWG Mobile → Engedélyek → Hely alatt (a „Pontos hely” legyen bekapcsolva).'
    : code === 'timeout' ? 'Nem sikerült pozíciót kapni (időtúllépés). Kapcsold be a helymeghatározást, és menj szabad ég alá.'
    : 'A helymeghatározás nem érhető el. Kapcsold be a telefon helymeghatározását (GPS).';
  if (code !== 'perm' && g.pos) { g.stale = true; $('#gpsInfo').textContent = 'GPS jel gyenge – utolsó ismert pozíció'; return; } // átmeneti jelvesztés
  gpsStop();
  modal('GPS', `<p>${esc(msg)}</p>`, [{ label: 'OK', value: 1 }]);
}
function gpsStart() {
  const useNative = !!(native && native.gpsStart);
  if (!useNative && !navigator.geolocation) { modal('GPS', '<p>Ezen az eszközön nem érhető el helymeghatározás.</p>', [{ label: 'OK', value: 1 }]); return false; }
  if (!S.dw) { toast('Előbb nyiss meg egy rajzot.'); return false; }
  if (!drawingIsEov()) {
    needGeo('GPS');
    return false;
  }
  S.gps = { follow: true, pos: null, first: true, native: useNative };
  const g = S.gps;
  updateGpsBtn();
  if (useNative) {
    // Közvetlenül a GPS-chip (LocationManager) – műholdszám, jelerősség, nincs wifi/mobilhálózati becslés.
    window.__native.onGps = (f) => gpsFix(g, f);
    window.__native.onGpsError = (code) => {
      if (code === 'off' && !g.pos) { toast('Kapcsold be a telefon helymeghatározását (GPS)!', 4000); return; }
      gpsFail(g, code === 'perm' ? 'perm' : 'na');
    };
    native.gpsStart();
    // ha 60 mp alatt sincs fix: valószínűleg épületben vagyunk
    setTimeout(() => { if (S.gps === g && !g.pos) toast('Még nincs GPS jel – menj szabad ég alá.', 4000); }, 60000);
    return true;
  }
  g.watchId = navigator.geolocation.watchPosition((pos) => {
    const c = pos.coords;
    gpsFix(g, { lat: c.latitude, lon: c.longitude, acc: c.accuracy, alt: c.altitude, heading: c.heading, speed: c.speed, t: pos.timestamp });
  }, (err) => gpsFail(g, err.code === 1 ? 'perm' : err.code === 3 ? 'timeout' : 'na'),
  { enableHighAccuracy: true, maximumAge: 0, timeout: 30000 });
  return true;
}

// ---------------- GPS pontátlagolás ----------------
// Álló helyzetben sok mérést gyűjtünk, a gyenge pontosságúakat eldobjuk,
// a többit 1/acc² súllyal átlagoljuk (helyi méteres síkon), majd a rajz rendszerébe vetítjük.
const M_LAT = 111320;
function gpsAvgAdd(p) {
  const A = S.gpsAvg;
  if (A.lastT === p.t) return; // ugyanaz a mérés kétszer
  A.lastT = p.t;
  A.total++;
  const lim = Math.max(A.maxAcc ? A.maxAcc : 0, 0) || 15;
  const best = A.best == null ? p.acc : Math.min(A.best, p.acc);
  // elvetés: túl gyenge, vagy sokkal rosszabb, mint az eddigi legjobb (pl. épület melletti visszaverődés)
  if (!(p.acc > 0) || p.acc > lim || p.acc > best * 2.5 + 2) { A.rejected++; gpsAvgRender(); return; }
  A.best = best;
  if (A.lat0 == null) { A.lat0 = p.lat; A.lon0 = p.lon; }
  const e = (p.lon - A.lon0) * M_LAT * Math.cos(A.lat0 * Math.PI / 180), n = (p.lat - A.lat0) * M_LAT;
  A.pts.push({ e, n, acc: p.acc, alt: p.alt });
  A.n = A.pts.length;
  gpsAvgCompute();
  gpsAvgRender();
}
function gpsAvgCompute() {
  const A = S.gpsAvg;
  let pts = A.pts;
  const mean = (arr) => {
    let sw = 0, se = 0, sn = 0;
    for (const q of arr) { const w = 1 / (q.acc * q.acc); sw += w; se += w * q.e; sn += w * q.n; }
    return [se / sw, sn / sw];
  };
  let [me, mn] = mean(pts);
  // második kör: a középtől 3 szórásnál messzebbi kiugró pontok kihagyása
  if (pts.length >= 8) {
    const d = pts.map(q => Math.hypot(q.e - me, q.n - mn));
    const rms = Math.sqrt(d.reduce((s, v) => s + v * v, 0) / d.length);
    const keep = pts.filter((q, i) => d[i] <= Math.max(3 * rms, 0.3));
    if (keep.length >= 5 && keep.length < pts.length) { pts = keep; [me, mn] = mean(pts); }
  }
  const d2 = pts.map(q => (q.e - me) ** 2 + (q.n - mn) ** 2);
  const spread = Math.sqrt(d2.reduce((s, v) => s + v, 0) / pts.length);
  const meanAcc = pts.reduce((s, q) => s + q.acc, 0) / pts.length;
  const alts = pts.map(q => q.alt).filter(Number.isFinite);
  const lat = A.lat0 + mn / M_LAT, lon = A.lon0 + me / (M_LAT * Math.cos(A.lat0 * Math.PI / 180));
  const [x, y] = geo.fromWgs(lon, lat);
  A.res = { lat, lon, x, y, n: pts.length, spread, meanAcc, alt: alts.length ? alts.reduce((s, v) => s + v, 0) / alts.length : null };
}
function gpsAvgFinish() {
  const A = S.gpsAvg; if (!A) return;
  A.running = false; clearInterval(A.timer);
  if (A.res) { A.res.t = Date.now(); S.gpsAvgLast = A.res; }
  gpsAvgRender(); updateGpsBtn(); R.renderOverlay();
}
function gpsAvgText(r) {
  return `${crsShort()} ${gpsCoordTxt(r.x, r.y)}`;
}
function gpsAvgRender() {
  const A = S.gpsAvg; const body = A && A.body;
  if (!body || !body.isConnected) return;
  const el = (id) => body.querySelector(id);
  const t = Math.round((Date.now() - A.t0) / 1000);
  const r = A.res;
  const p = S.gps && S.gps.pos;
  el('#avgState').innerHTML = A.running
    ? `<b>Mérés folyamatban: ${t}${A.dur ? ' / ' + A.dur : ''} mp</b> – állj egy helyben, a telefont tartsd vízszintesen, szabad ég alatt.`
    : (r ? '<b>Kész.</b>' : 'Nem gyűlt elég jó mérés.');
  if (A.dur) el('#avgBar').style.width = Math.min(100, t / A.dur * 100) + '%';
  el('#avgStats').innerHTML = `
    <div class="row"><label>Mérések</label><span>${A.n} jó · ${A.rejected} elvetett · ${A.total} összesen</span></div>
    ${p && p.used != null ? `<div class="row"><label>Műholdak</label><span>${p.used} használt / ${p.visible} látható${p.cn0 ? ' · jel ' + p.cn0 + ' dB-Hz' : ''}${p.dual ? ' · kétfrekvenciás (L5)' : ''}</span></div>` : ''}
    ${p ? `<div class="row"><label>Pillanatnyi</label><span>±${gpsAccTxt(p.acc)} m</span></div>` : ''}
    ${r ? `<div class="row"><label>Átlag</label><span><b>${gpsAvgText(r)}</b></span></div>
    <div class="row"><label>Szórás</label><span>${r.spread.toFixed(2)} m (a mérések átlagos eltérése a középtől)</span></div>
    <div class="row"><label>Telefon becslése</label><span>±${gpsAccTxt(r.meanAcc)} m átlagosan</span></div>
    ${r.alt != null ? `<div class="row"><label>Magasság</label><span>${r.alt.toFixed(1)} m (ellipszoidi, tájékoztató)</span></div>` : ''}` : ''}`;
  el('#avgStop').hidden = !A.running;
  el('#avgActions').hidden = A.running || !r;
  el('#avgUse').hidden = !S.tool || S.toolName === 'select';
}
function showGpsAvg() {
  if (!S.dw) { toast('Nincs megnyitott rajz.'); return; }
  const dur = S.settings.gpsAvgDur || 60, maxAcc = S.settings.gpsAvgMaxAcc || 15;
  openSheet('GPS pontátlagolás', `
    <p class="muted">Egy ponton állva a telefon másodpercenként megméri a helyét; a gyenge méréseket eldobja, a többit pontosság szerint súlyozva átlagolja. Így a véletlen ugrálás jelentősen csökken (a telefon rendszeres hibáját nem tünteti el).</p>
    <div class="row"><label>Időtartam</label><div class="seg" id="avgDur">${[30, 60, 120, 0].map(v => `<button data-v="${v}" class="small ${v === dur ? 'on' : ''}">${v ? v + ' mp' : 'kézi'}</button>`).join('')}</div></div>
    <div class="row"><label>Elvetés, ha rosszabb</label><div class="seg" id="avgMax">${[5, 10, 15, 30].map(v => `<button data-v="${v}" class="small ${v === maxAcc ? 'on' : ''}">±${v} m</button>`).join('')}</div></div>
    <div class="btnrow"><button class="primary" id="avgStart" data-icon="gps">Mérés indítása</button><button id="avgStop" hidden>Befejezés most</button></div>
    <div class="avg-bar"><div id="avgBar"></div></div>
    <p id="avgState" class="muted"></p>
    <div id="avgStats"></div>
    <div class="btnrow" id="avgActions" hidden>
      <button class="primary" id="avgUse">Pont a parancsba</button>
      <button id="avgPoint" data-icon="pin">Pont a rajzba</button>
      <button id="avgCopy">Koordináták másolása</button>
    </div>`, (body) => {
    let sDur = dur, sMax = maxAcc;
    const seg = (id, set) => body.querySelector(id).addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      body.querySelectorAll(id + ' button').forEach(x => x.classList.toggle('on', x === b)); set(+b.dataset.v);
    });
    seg('#avgDur', v => { sDur = v; S.settings.gpsAvgDur = v; saveSettings(); });
    seg('#avgMax', v => { sMax = v; S.settings.gpsAvgMaxAcc = v; saveSettings(); });
    if (S.gpsAvg) { S.gpsAvg.body = body; gpsAvgRender(); }
    body.querySelector('#avgStart').onclick = () => {
      if (!S.gps && !gpsStart()) return;
      if (S.gpsAvg && S.gpsAvg.running) clearInterval(S.gpsAvg.timer);
      const A = S.gpsAvg = { running: true, t0: Date.now(), dur: sDur, maxAcc: sMax, pts: [], n: 0, total: 0, rejected: 0, best: null, res: null, body };
      A.timer = setInterval(() => {
        if (S.gpsAvg !== A) { clearInterval(A.timer); return; }
        if (A.dur && Date.now() - A.t0 >= A.dur * 1000) {
          gpsAvgFinish();
          if (A.res) toast(`Átlagolás kész: ${A.res.n} mérés, szórás ${A.res.spread.toFixed(2)} m`, 3500);
          return;
        }
        gpsAvgRender();
      }, 500);
      body.querySelector('#avgStart').textContent = 'Újramérés';
      gpsAvgRender(); updateGpsBtn();
    };
    body.querySelector('#avgStop').onclick = () => gpsAvgFinish();
    body.querySelector('#avgUse').onclick = () => {
      const r = S.gpsAvg && S.gpsAvg.res; if (!r || !S.tool) return;
      closeSheet(); toolPoint([r.x, r.y]);
    };
    body.querySelector('#avgPoint').onclick = () => {
      const r = S.gpsAvg && S.gpsAvg.res; if (!r) return;
      const op = beginOp([]);
      const e = S.dw.makePoint(r.x, r.y);
      R.update([e]); commitOp(op, [e]); R.render();
      toast('Pont elhelyezve az aktuális rétegen.');
    };
    body.querySelector('#avgCopy').onclick = () => {
      const r = S.gpsAvg && S.gpsAvg.res; if (!r) return;
      const t = `${gpsCoordTxt(r.x, r.y)}\nWGS84: ${r.lat.toFixed(8)}, ${r.lon.toFixed(8)}\n(${r.n} mérés átlaga, szórás ${r.spread.toFixed(2)} m)`;
      copyText(t);
    };
  });
}
function copyText(t) {
  const ok = () => toast('Vágólapra másolva.');
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t).then(ok, () => fallback());
  else fallback();
  function fallback() {
    const ta = document.createElement('textarea'); ta.value = t; document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); ok(); } catch { toast('A másolás nem sikerült.'); }
    ta.remove();
  }
}
function gpsToggle() {
  if (!S.gps) { gpsStart(); return; }
  if (!S.gps.follow) { S.gps.follow = true; updateGpsBtn(); gpsCenter(); return; }
  gpsStop();
}
function drawGps(ctx) {
  const ar = S.gpsAvg && S.gpsAvg.res;
  if (ar && S.dw) {
    const [ax, ay] = R.toScreen(ar.x, ar.y);
    ctx.save(); ctx.strokeStyle = '#ff9800'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(ax - 10, ay); ctx.lineTo(ax + 10, ay); ctx.moveTo(ax, ay - 10); ctx.lineTo(ax, ay + 10); ctx.stroke();
    ctx.beginPath(); ctx.arc(ax, ay, 6, 0, Math.PI * 2); ctx.stroke(); ctx.restore();
  }
  const p = S.gps && S.gps.pos; if (!p) return;
  const [x, y] = R.toScreen(p.x, p.y);
  const r = p.acc * (p.upm || 1) * R.view.s;
  ctx.save();
  if (r > 10) {
    ctx.beginPath(); ctx.arc(x, y, Math.min(r, 4000), 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(66,133,244,.15)'; ctx.fill();
    ctx.strokeStyle = 'rgba(66,133,244,.6)'; ctx.lineWidth = 1; ctx.stroke();
  }
  if (p.heading != null) {
    // EOV-ban az észak felfelé mutat (a meridiánkonvergencia itt elhanyagolható)
    const a = p.heading * Math.PI / 180;
    ctx.save(); ctx.translate(x, y); ctx.rotate(a);
    ctx.beginPath(); ctx.moveTo(0, -22); ctx.lineTo(8, -8); ctx.lineTo(-8, -8); ctx.closePath();
    ctx.fillStyle = '#4285f4'; ctx.fill();
    ctx.restore();
  }
  ctx.beginPath(); ctx.arc(x, y, 8, 0, Math.PI * 2);
  ctx.fillStyle = '#4285f4'; ctx.fill();
  ctx.strokeStyle = '#fff'; ctx.lineWidth = 2.5; ctx.stroke();
  ctx.restore();
}
$('#btnGps').onclick = gpsToggle;
$('#cmdGps').onclick = () => {
  const p = S.gps && S.gps.pos;
  if (!p) { toast('Még nincs GPS pozíció.'); return; }
  if (p.acc > 20) toast(`Figyelem: a GPS pontossága csak ±${Math.round(p.acc)} m.`, 3500);
  toolPoint([p.x, p.y]);
};
$('#cmdGpsAvg').onclick = () => showGpsAvg();

// ---------------- Fénykép helyadattal ----------------
// A kép EXIF-jébe a készítés helye kerül (GPS IFD), igény szerint a koordináták a képre is ráíródnak,
// és a rajzba (EOV) fotópont kerülhet a FOTO rétegre.
let photoFix = null;
function startPhotoFix() {
  const st = { best: null, last: null, n: 0, t0: Date.now(), subs: new Set(), stops: [] };
  const push = (f) => {
    if (!f || !Number.isFinite(f.lat) || !Number.isFinite(f.lon)) return;
    const fx = { lat: f.lat, lon: f.lon, acc: f.acc || 999, alt: f.alt, heading: Number.isFinite(f.heading) ? f.heading : (Number.isFinite(f.bearing) && f.speed > 0.5 ? f.bearing : null), t: f.t || Date.now(), at: Date.now(), used: f.used, visible: f.visible, src: f.src || 'GPS' };
    st.n++; st.last = fx;
    // a legjobb, de legfeljebb 30 mp-es mérés számít (közben elmozdulhattunk)
    if (!st.best || fx.acc <= st.best.acc || Date.now() - st.best.at > 30000) st.best = fx;
    st.subs.forEach(fn => fn());
  };
  st.stop = () => { st.stops.forEach(fn => { try { fn(); } catch (_) {} }); st.stops = []; st.subs.clear(); };
  // ha fut a GPS, annak méréseit figyeljük
  let lastT = 0;
  const poll = setInterval(() => {
    const p = S.gps && S.gps.pos;
    if (p && p.t !== lastT && !S.gps.stale) { lastT = p.t; push({ lat: p.lat, lon: p.lon, acc: p.acc, alt: p.alt, heading: p.heading, t: p.t, used: p.used, visible: p.visible }); }
  }, 400);
  st.stops.push(() => clearInterval(poll));
  if (!S.gps) {
    if (native && native.gpsStart) {
      const own = (f) => push(f);
      window.__native.onGps = own;
      window.__native.onGpsError = (code) => { if (code === 'perm') { st.err = 'Nincs engedély a pontos helymeghatározáshoz.'; st.subs.forEach(fn => fn()); } };
      native.gpsStart();
      st.stops.push(() => { if (!S.gps) native.gpsStop(); if (window.__native.onGps === own) window.__native.onGps = null; });
    } else if (navigator.geolocation) {
      const id = navigator.geolocation.watchPosition((pos) => {
        const c = pos.coords;
        push({ lat: c.latitude, lon: c.longitude, acc: c.accuracy, alt: c.altitude, heading: c.heading, speed: c.speed, t: pos.timestamp });
      }, (err) => { if (err.code === 1) { st.err = 'Nincs engedély a helymeghatározáshoz.'; st.subs.forEach(fn => fn()); } }, { enableHighAccuracy: true, maximumAge: 0, timeout: 60000 });
      st.stops.push(() => navigator.geolocation.clearWatch(id));
    } else st.err = 'Ezen az eszközön nincs helymeghatározás.';
  }
  // 5 perc után mindenképp leáll (akkumulátor)
  const tmo = setTimeout(() => st.stop(), 5 * 60000);
  st.stops.push(() => clearTimeout(tmo));
  return st;
}
/** A kép helye: friss átlagolt pont, ha az élő méréshez közel van; különben a legjobb élő mérés. */
function photoPickFix(st) {
  const live = st && st.best;
  const avg = S.gpsAvgLast && Date.now() - S.gpsAvgLast.t < 2 * 60000 ? S.gpsAvgLast : null;
  if (avg) {
    const a = { lat: avg.lat, lon: avg.lon, alt: avg.alt, acc: Math.max(avg.spread || 0, 0.3), t: avg.t, src: `GPS átlag (${avg.n} mérés)` };
    if (!live || distKm(live.lat, live.lon, a.lat, a.lon) * 1000 <= Math.max(10, 2 * live.acc)) return a;
  }
  return live;
}

function takeGeoPhoto() {
  if (photoFix) photoFix.stop();
  photoFix = startPhotoFix();
  if (native && native.takePhoto) {
    busy('Kamera…');
    window.__native.onPhoto = async (token, msg) => {
      busy(null);
      if (!token) {
        photoFix.stop(); photoFix = null;
        if (msg) modal('Fotó', `<p>${esc(msg)}</p>`, [{ label: 'OK', value: 1 }]);
        return;
      }
      try {
        const r = await fetch('/__file/' + encodeURIComponent(token));
        showPhotoSheet(new Uint8Array(await r.arrayBuffer()));
      } catch (e) { modal('Fotó', `<p>A kép nem olvasható: ${esc(e.message || e)}</p>`, [{ label: 'OK', value: 1 }]); }
    };
    native.takePhoto();
    setTimeout(() => busy(null), 1500);
    return;
  }
  const inp = $('#photoInput');
  inp.value = '';
  inp.onchange = async () => {
    const f = inp.files && inp.files[0];
    if (!f) return;
    showPhotoSheet(new Uint8Array(await f.arrayBuffer()), f.type);
  };
  inp.click();
}

function photoLines(fix, note) {
  const dirTxt = fix && Number.isFinite(fix.heading) ? 'Irány ' + fmtDir(fix.heading) : '';
  const d = new Date();
  const L = [d.toLocaleString('hu-HU')];
  if (fix) {
    const [E, N] = wgsToEov(fix.lon, fix.lat);
    if (E > 380000 && E < 980000 && N > 30000 && N < 380000) L.push(`EOV Y ${E.toFixed(2)}  X ${N.toFixed(2)}`);
    L.push(`WGS84 ${fix.lat.toFixed(7)}, ${fix.lon.toFixed(7)}`);
    L.push(`±${fix.acc < 10 ? fix.acc.toFixed(1) : Math.round(fix.acc)} m · ${fix.src || 'GPS'}${Number.isFinite(fix.alt) ? ` · h ${fix.alt.toFixed(1)} m` : ''}`);
  } else L.push('Helyadat nélkül');
  if (dirTxt) L.push(dirTxt);
  if (note) L.push(note);
  if (S.dw && S.file && S.file.name) L.push(S.file.name);
  return L;
}

async function makeGeoJpeg(bytes, fix, note, stamp) {
  const ex = isJpeg(bytes) ? readExif(bytes) : { orientation: 1 };
  let jpeg = bytes, orientation = ex.orientation || 1;
  if (stamp || !isJpeg(bytes)) { jpeg = await stampImage(new Blob([bytes]), stamp ? photoLines(fix, note) : null, 0, 0.92, stamp && fix && Number.isFinite(fix.heading) ? fix.heading : null); orientation = 1; }
  let desc = '';
  if (fix) {
    const [E, N] = wgsToEov(fix.lon, fix.lat);
    desc = `EOV Y=${E.toFixed(2)} X=${N.toFixed(2)} WGS84 ${fix.lat.toFixed(7)},${fix.lon.toFixed(7)} +-${fix.acc.toFixed(1)} m`;
  }
  if (note) desc = desc ? desc + ' | ' + note : note;
  const app1 = buildExif(fix, { orientation, make: ex.make, model: ex.model, dateTimeOriginal: ex.dateTimeOriginal, description: desc });
  return { out: replaceExif(jpeg, app1), desc, ex };
}

/** A fotó bejegyzése a fotónaplóba (KML/KMZ exporthoz): 2048 px-es másolat + bélyegkép. */
async function logPhoto(out, name, fix, note, g) {
  if (!fix) return;
  const blob = new Blob([out], { type: 'image/jpeg' });
  // a telefonon tárolt másolat kisebb (≤1600 px); az eredeti a Galériában marad
  let img = out;
  const small = await stampImage(blob, null, 1600, 0.78);
  if (small.length < out.length) img = replaceExif(small, buildExif(fix, { orientation: 1, make: g.ex.make, model: g.ex.model, dateTimeOriginal: g.ex.dateTimeOriginal, description: g.desc }));
  const thumb = await stampImage(blob, null, 240, 0.7);
  const [E, N] = wgsToEov(fix.lon, fix.lat);
  await putPhoto({
    id: name, name, time: Date.now(), lat: fix.lat, lon: fix.lon, alt: Number.isFinite(fix.alt) ? fix.alt : null, acc: fix.acc, src: fix.src || 'GPS',
    note: note || '', drawing: S.dw && S.file ? S.file.name : '', eov: [E, N], dir: Number.isFinite(fix.heading) ? fix.heading : null,
    img: new Blob([img], { type: 'image/jpeg' }), thumb: new Blob([thumb], { type: 'image/jpeg' }),
  });
}

function showPhotoSheet(bytes, mime) {
  const url = URL.createObjectURL(new Blob([bytes], { type: mime || 'image/jpeg' }));
  const canPoint = !!(S.dw && drawingIsEov());
  const stampDef = S.settings.photoStamp !== false;
  const pointDef = canPoint && S.settings.photoPoint !== false;
  const t0 = Date.now();
  const st = photoFix;
  openSheet('Fotó helyadattal', `
    <img id="phImg" src="${url}" style="width:100%;max-height:38vh;object-fit:contain;border-radius:8px;background:#000">
    <div id="phLoc" class="iono-now mid" style="margin-top:8px"></div>
    <div class="row"><label>Megjegyzés</label><input id="phNote" placeholder="pl. akna 12, oszlop, sérülés…" value=""></div>
    <div class="row"><label>Irány (°)</label><input id="phDir" type="number" inputmode="numeric" min="0" max="360" step="1" placeholder="nincs megadva" style="flex:1"><button id="phDirBtn" data-icon="nav">Iránytű</button></div>
    <div id="phDirInfo" class="muted" style="font-size:12px;margin:-2px 0 6px"></div>
    <label class="layer"><input type="checkbox" id="phStamp" ${stampDef ? 'checked' : ''}> <span class="nm">Koordináták és dátum ráírása a képre</span></label>
    <label class="layer" ${canPoint ? '' : 'hidden'}><input type="checkbox" id="phPoint" ${pointDef ? 'checked' : ''}> <span class="nm">Fotópont a rajzba (FOTO réteg, a kép nevével)</span></label>
    <div class="btnrow">
      <button class="primary" id="phSave" data-icon="save">${native ? 'Mentés a Galériába' : 'Mentés'}</button>
      <button id="phShare">Megosztás</button>
      <button id="phNew" data-icon="camera">Új fotó</button>
      <button id="phList" data-icon="route">Fotók / KML</button>
    </div>
    <p class="muted" style="font-size:12px">A hely a kép adatai (EXIF GPS) közé kerül, így a Galéria, a Google Fotók, a Google Earth és a térképes programok a helyén mutatják. ${native ? 'A képek a Képek / DWG Mobile mappába kerülnek.' : ''}</p>`, (body) => {
    const loc = body.querySelector('#phLoc');
    let final = null;
    // ---- a fotó iránya: élő iránytű, rögzítés, vagy kézi megadás ----
    const dirIn = body.querySelector('#phDir'), dirBtn = body.querySelector('#phDirBtn'), dirInfo = body.querySelector('#phDirInfo');
    let stopC = null, live = false;
    const stopCompassNow = () => { if (stopC) { stopC(); stopC = null; } live = false; dirBtn.textContent = 'Iránytű'; };
    const startC = async () => {
      if (!(await compassPermission())) { dirInfo.textContent = 'Az iránytű nincs engedélyezve – írd be az irányt kézzel (0° = észak, 90° = kelet).'; return; }
      stopCompassNow();
      live = true; dirBtn.textContent = 'Rögzítés';
      dirInfo.textContent = 'Iránytű indul…';
      stopC = startCompass((d) => {
        if (!live) return;
        if (!d) { stopCompassNow(); dirInfo.textContent = 'Ezen az eszközön nincs iránytű – írd be az irányt kézzel (0° = észak, 90° = kelet).'; return; }
        dirIn.value = Math.round(d.h) % 360;
        dirInfo.textContent = `Élő: ${fmtDir(d.h)} – ${d.flat ? 'tartsd a telefont függőlegesen, a kamerával a fotó irányába' : 'fordítsd a kamerát a fotó irányába, majd Rögzítés'}`;
      }, () => photoPickFix(st));
    };
    dirBtn.onclick = () => {
      if (live) { stopCompassNow(); dirInfo.textContent = dirIn.value !== '' ? 'Rögzítve: ' + fmtDir(+dirIn.value) : ''; }
      else startC();
    };
    dirIn.oninput = () => { stopCompassNow(); const v = parseFloat(dirIn.value); dirInfo.textContent = Number.isFinite(v) ? 'Kézzel: ' + fmtDir(v) : 'Irány nélkül'; };
    const readDir = () => { const v = parseFloat(dirIn.value); return dirIn.value !== '' && Number.isFinite(v) ? ((v % 360) + 360) % 360 : null; };
    if (needsCompassPermission()) dirInfo.textContent = 'A fotó irányához koppints az Iránytű gombra, vagy írd be kézzel.';
    else if (S.settings.photoCompass !== false) startC();
    const render = () => {
      if (!loc.isConnected) return;
      const fix = photoPickFix(st);
      const secs = Math.round((Date.now() - t0) / 1000);
      if (st && st.err && !fix) { loc.className = 'iono-now bad'; loc.innerHTML = `<div><b>Nincs helyadat</b><br><span>${esc(st.err)}</span></div>`; return; }
      if (!fix) { loc.className = 'iono-now mid'; loc.innerHTML = `<div><b>Helymeghatározás… ${secs} mp</b><br><span>Maradj a fotó helyén, szabad ég alatt.</span></div>`; return; }
      const [E, N] = wgsToEov(fix.lon, fix.lat);
      const good = fix.acc <= 5;
      loc.className = 'iono-now ' + (good ? 'ok' : fix.acc <= 15 ? 'mid' : 'warn');
      loc.innerHTML = `<div class="iono-kp">±${fix.acc < 10 ? fix.acc.toFixed(1) : Math.round(fix.acc)} m</div><div><b>EOV ${E.toFixed(2)}, ${N.toFixed(2)}</b><br><span>${fix.lat.toFixed(7)}, ${fix.lon.toFixed(7)} · ${esc(fix.src || 'GPS')}${fix.used != null ? ` · ${fix.used} műhold` : ''}${!final && st && !good && secs < 30 ? ' · pontosítás…' : ''}</span></div>`;
    };
    if (st) st.subs.add(render);
    const tick = setInterval(() => {
      if (!loc.isConnected || $('#sheet').hidden || S.sheetName !== 'Fotó helyadattal') {
        // a lap bezárult: a helymeghatározás leáll (akkumulátorkímélés)
        clearInterval(tick); URL.revokeObjectURL(url); stopCompassNow();
        if (st && photoFix === st) { st.stop(); photoFix = null; }
        return;
      }
      render();
    }, 1000);
    render();
    const result = async () => {
      const fix0 = photoPickFix(st);
      if (!fix0 && !(await confirmBox('Fotó', 'Még nincs helyadat. Mented hely nélkül?', 'Mentés hely nélkül'))) return null;
      // a kép iránya (nem a GPS haladási iránya!) kerül az EXIF-be és a rajzba
      if (live) stopCompassNow();
      const dir = readDir();
      const fix = fix0 ? { ...fix0, heading: dir != null ? dir : undefined } : null;
      final = fix;
      const note = body.querySelector('#phNote').value.trim();
      const stamp = body.querySelector('#phStamp').checked;
      S.settings.photoStamp = stamp;
      busy('Kép készítése…'); await nextFrame();
      try {
        const g = await makeGeoJpeg(bytes, fix, note, stamp);
        const out = g.out;
        const name = photoName(new Date());
        try { await logPhoto(out, name, fix, note, g); } catch (e) { console.warn('fotónapló', e); }
        // fotópont a rajzba
        const pt = body.querySelector('#phPoint');
        if (canPoint && pt && pt.checked && fix) {
          S.settings.photoPoint = true;
          const [x, y] = geo.fromWgs(fix.lon, fix.lat);
          // kis méretű kép a rajzba ágyazva (≤14 KB), így a DWG-ből bárhol megnyitható
          const emb = S.dw.isR12 ? null : await compactJpeg(new Blob([out], { type: 'image/jpeg' })).catch(() => null);
          const dw = S.dw, prev = dw.currentLayer;
          const op = beginOp([]);
          const newEnts = [];
          dw.ensureLayer('FOTO', 6);
          dw.currentLayer = 'FOTO';
          dw.pointSizeHint = defaultTextHeight() * 0.6;
          const e1 = dw.makePoint(x, y);
          const th = defaultTextHeight(), label = name.replace(/\.jpg$/, '') + (note ? ' ' + note : '');
          const lay = photoLayout(dir != null ? gridAngle(geo.fromWgs, fix.lat, fix.lon, dir) : null, th, labelWidth(label, th));
          const e2 = dw.makeText(x + lay.tx, y + lay.ty, th, label, 0);
          if (lay.right) { setLabelPos(e2, x + lay.tx, y + lay.ty, true); dw.derive(e2); }
          dw.currentLayer = prev;
          // a fotó neve az elemekhez kötve (xdata), így koppintásra megnyitható
          const meta = { lat: fix.lat, lon: fix.lon, acc: fix.acc, alt: fix.alt, t: Date.now(), src: fix.src, n: note, d: dir };
          if (!dw.isR12) {
            setPhotoXdata(dw, e1, name, meta, emb);
            setPhotoXdata(dw, e2, name, meta, null);
          }
          if (dir != null) { const e3 = photoCone(dw, x, y, fix, dir, name, meta); if (e3) { R.update([e3]); newEnts.push(e3); } }
          R.update([e1, e2]); commitOp(op, [e1, e2, ...newEnts]); R.render();
        } else if (canPoint && pt) S.settings.photoPoint = pt.checked;
        saveSettings();
        busy(null);
        return { out, name };
      } catch (e) { busy(null); modal('Fotó', `<p>A kép nem készíthető el: ${esc(e.message || e)}</p>`, [{ label: 'OK', value: 1 }]); return null; }
    };
    let made = null;
    const ensure = async () => { if (!made) made = await result(); return made; };
    body.querySelector('#phSave').onclick = async () => {
      const r = await ensure(); if (!r) return;
      if (native && native.savePhotoCommit) {
        S.pendingSave = null;
        busy('Mentés…');
        native.saveBegin();
        const CH = 3 * 256 * 1024;
        for (let i = 0; i < r.out.length; i += CH) native.saveChunk(b64FromBytes(r.out.subarray(i, i + CH)));
        native.savePhotoCommit(r.name);
      } else await webDeliver(r.out, r.name, 'image/jpeg', 'photo');
    };
    body.querySelector('#phShare').onclick = async () => {
      const r = await ensure(); if (!r) return;
      shareBytes(r.out, r.name, 'image/jpeg', 'send');
    };
    body.querySelector('#phNew').onclick = () => { URL.revokeObjectURL(url); takeGeoPhoto(); };
    body.querySelector('#phList').onclick = async () => { if (!made) await ensure(); showPhotos(); };
  });
}
const PHOTO_APP = 'DWGMOBILE_FOTO';
const PHOTO_RE = /DWGM_\d{8}_\d{6}/;
/** Az elemhez tartozó fotó neve (xdata, felirat, vagy a FOTO rétegen a pont melletti felirat). */
/** Az elem egy xdata-csoportjának eltávolítása (1001 APP … a következő 1001-ig). */
function dropXdataApp(raw, app) {
  const i = raw.findIndex(p => p[0] === 1001 && String(p[1]).trim() === app);
  if (i < 0) return;
  let j = i + 1;
  while (j < raw.length && raw[j][0] !== 1001) j++;
  raw.splice(i, j - i);
}
const mapsUrl = (lat, lon) => `https://www.google.com/maps/search/?api=1&query=${lat.toFixed(7)},${lon.toFixed(7)}`;

/**
 * Fotó adatok az elemre: AutoCAD-hivatkozás (PE_URL, Ctrl+katt → térkép), a fotó neve,
 * helyadatai és – a pontnál – a kis méretű, beágyazott JPEG (1004 bináris darabokban).
 */
function setPhotoXdata(dw, e, name, meta, jpeg) {
  if (dw.isR12) return;
  ensureAppId(dw, PHOTO_APP); ensureAppId(dw, 'PE_URL');
  dropXdataApp(e.raw, 'PE_URL'); dropXdataApp(e.raw, PHOTO_APP);
  const m = {};
  if (meta) {
    if (Number.isFinite(meta.lat)) { m.lat = +meta.lat.toFixed(8); m.lon = +meta.lon.toFixed(8); }
    if (Number.isFinite(meta.acc)) m.acc = +meta.acc.toFixed(2);
    if (Number.isFinite(meta.alt)) m.alt = +meta.alt.toFixed(2);
    if (meta.t) m.t = meta.t;
    if (meta.src) m.src = String(meta.src).slice(0, 20);
    if (meta.n) m.n = String(meta.n).slice(0, 80);
    if (Number.isFinite(meta.d)) m.d = Math.round(meta.d * 10) / 10;
  }
  if (Number.isFinite(m.lat)) {
    e.raw.push([1001, 'PE_URL'], [1000, mapsUrl(m.lat, m.lon)], [1002, '{'], [1000, 'Fotó helye: ' + name], [1002, '{'], [1071, '1'], [1002, '}'], [1002, '}']);
  }
  e.raw.push([1001, PHOTO_APP], [1000, name], [1000, JSON.stringify(m)]);
  if (jpeg && jpeg.length) {
    e.raw.push([1071, String(jpeg.length)]);
    let hex = '';
    for (let i = 0; i < jpeg.length; i++) hex += (jpeg[i] < 16 ? '0' : '') + jpeg[i].toString(16);
    hex = hex.toUpperCase();
    for (let i = 0; i < hex.length; i += 254) e.raw.push([1004, hex.slice(i, i + 254)]);
  }
}

/**
 * Felirat és kép helye a fotópont körül (eltolás a ponttól), hogy ne takarja a látószög-jel:
 * irány nélkül a felirat jobbra fent, a kép jobbra lent; iránnyal az iránnyal ellentétes oldalra kerülnek.
 * a: a látószög rajzi szöge (radián) vagy null; tw: a felirat szélessége; W, H: a kép mérete.
 */
function photoLayout(a, th, tw, W = 0, H = 0) {
  if (a == null) return { tx: th * 0.6, ty: th * 0.3, ix: th * 0.6, iy: -th * 0.6 - H, right: false };
  const hx = Math.cos(a) > 0.45 ? -1 : 1, vy = Math.sin(a) > 0 ? -1 : 1;
  // a pont bal oldalán a felirat jobbra igazított: a vége a pont előtt áll meg, bármilyen széles a CAD-betűtípus
  const tx = hx > 0 ? th * 0.6 : -th * 0.6;
  const ty = vy < 0 ? -th * 1.6 : th * 0.6;
  const ix = hx > 0 ? th * 0.6 : -th * 0.6 - W;
  const iy = vy < 0 ? ty - th * 0.4 - H : ty + th * 1.4;
  return { tx, ty, ix, iy, right: hx < 0 };
}
/** Felirat helye és vízszintes igazítása (balra / jobbra igazított TEXT: 72 = 2, igazítási pont 11/21). */
function setLabelPos(e, x, y, right) {
  const r6 = (v) => String(Math.round(v * 1e6) / 1e6);
  const raw = e.raw;
  for (let i = raw.length - 1; i >= 0; i--) if (raw[i][0] === 72 || raw[i][0] === 11 || raw[i][0] === 21 || raw[i][0] === 31) raw.splice(i, 1);
  const ix = raw.findIndex(q => q[0] === 10), iy = raw.findIndex(q => q[0] === 20);
  if (ix >= 0) raw[ix] = [10, r6(x)];
  if (iy >= 0) raw[iy] = [20, r6(y)];
  if (right) {
    const i1 = raw.findIndex(q => q[0] === 1);
    raw.splice(i1 + 1, 0, [72, '2'], [11, r6(x)], [21, r6(y)], [31, '0']);
  }
}
/** A felirat szélessége bőven számolva (a CAD-betűtípusok szélesebbek lehetnek). */
const labelWidth = (str, h) => Math.max(textWidth({ str, h, wf: 1 }), str.length * h * 0.8);
/** A fotó látószögének rajzi szöge (radián) a rajzba írt adatokból, vagy null. */
function photoGridAngle(name) {
  const emb = embeddedPhoto(name), m = emb && emb.meta;
  return m && Number.isFinite(m.d) && Number.isFinite(m.lat) ? gridAngle(geo.fromWgs, m.lat, m.lon, m.d) : null;
}

/** Kis északjel (SVG): a kép „előre” iránya felfelé, az É nyíl az északi irányba mutat. */
function northSvg(dir) {
  return `<svg width="22" height="22" viewBox="-11 -11 22 22" style="vertical-align:middle"><circle r="10" fill="none" stroke="currentColor" stroke-opacity=".5"/><g transform="rotate(${(-dir).toFixed(1)})"><path d="M0,-9 L3.5,1 L0,-1 L-3.5,1 Z" fill="#ff5a4f"/><path d="M0,9 L3.5,1 L0,-1 L-3.5,1 Z" fill="currentColor" fill-opacity=".6"/></g></svg>`;
}

/** Iránynyíl a fotóponton: a fotó irányába mutat. FOTO réteg, a fotóhoz kötve. */
function photoCone(dw, x, y, fix, dir, name, meta) {
  if (!Number.isFinite(dir) || !fix || !Number.isFinite(fix.lat)) return null;
  const a = gridAngle(geo.fromWgs, fix.lat, fix.lon, dir);
  // nyíl a fotó irányába: szár a ponttól + háromszög fej (egy vonalláncként: P → csúcs → bal → jobb → csúcs)
  const th = defaultTextHeight(), L = th * 4, hl = th * 1.2, hw = th * 0.5;
  const ux = Math.cos(a), uy = Math.sin(a);
  const tx = x + L * ux, ty = y + L * uy, bx = tx - hl * ux, by = ty - hl * uy;
  const prev = dw.currentLayer;
  dw.ensureLayer('FOTO', 6); dw.currentLayer = 'FOTO';
  const e = dw.makePolyline([x, y, tx, ty, bx - hw * uy, by + hw * ux, bx + hw * uy, by - hw * ux, tx, ty], false);
  dw.currentLayer = prev;
  if (!dw.isR12) setPhotoXdata(dw, e, name, meta, null);
  return e;
}

/** A fotó irányának módosítása a rajzban (xdata, látószög-jel) és a telefonos fotónaplóban. */
async function updatePhotoDir(name, dir) {
  const ents = S.dw.entities.filter(e => !e.deleted && photoRefOf(e) === name);
  const pt = ents.find(e => e.geo && e.geo.type === 'POINT');
  if (!pt) { toast('Nincs ilyen fotópont a rajzban'); return false; }
  const emb = embeddedPhoto(name);
  const meta = { ...((emb && emb.meta) || {}) };
  const px = parseFloat(getStr(pt.raw, 10, '0')), py = parseFloat(getStr(pt.raw, 20, '0'));
  if (!Number.isFinite(meta.lat) && geo.toWgs) { const w = geo.toWgs(px, py); meta.lon = w[0]; meta.lat = w[1]; }
  if (dir == null) delete meta.d; else meta.d = dir;
  const op = beginOp(ents, { label: 'fotó iránya' });
  const fresh = [];
  for (const e of ents) {
    const t = e.geo && e.geo.type;
    if (t === 'LWPOLYLINE' || t === 'POLYLINE') { e.deleted = true; continue; }
    setPhotoXdata(S.dw, e, name, meta, e === pt && emb && emb.jpeg ? emb.jpeg : null);
  }
  if (dir != null) { const c = photoCone(S.dw, px, py, meta, dir, name, meta); if (c) fresh.push(c); }
  // a felirat átkerül az iránnyal ellentétes oldalra
  const a = dir != null && Number.isFinite(meta.lat) ? gridAngle(geo.fromWgs, meta.lat, meta.lon, dir) : null;
  for (const e of ents) {
    if (!e.geo || e.geo.type !== 'TEXT' || e.deleted) continue;
    const h = parseFloat(getStr(e.raw, 40, '1')) || defaultTextHeight();
    const lay = photoLayout(a, h, labelWidth(getStr(e.raw, 1, ''), h));
    setLabelPos(e, px + lay.tx, py + lay.ty, lay.right);
  }
  refreshEnts([...ents, ...fresh]); commitOp(op, fresh); fullRender();
  try { const rec = await getPhoto(name); if (rec) { rec.dir = dir; await putPhoto(rec); } } catch (_) {}
  return true;
}

/** Irány megadása: szám, koppintás a rajzon (merre néz a kép), vagy törlés. */
async function askPhotoDir(name, cur) {
  const r = await modal('A fotó iránya', `
    <p class="muted">Merre néz a kép? 0° = észak, 90° = kelet, 180° = dél, 270° = nyugat.</p>
    <div class="row"><label>Irány (°)</label><input id="pdIn" type="number" inputmode="numeric" min="0" max="360" step="1" value="${Number.isFinite(cur) ? Math.round(cur) : ''}"></div>
    <button class="choice" data-choice="pick">Koppintás a rajzon<small>Koppints arra a pontra (pl. aknára, oszlopra), amelyet a kép mutat – az irány a fotópontból oda mutat.</small></button>`,
  [{ label: 'Mégse', value: null }, ...(Number.isFinite(cur) ? [{ label: 'Irány törlése', value: 'clear' }] : []), { label: 'OK', value: 'ok', primary: true }]);
  if (r === 'clear') return updatePhotoDir(name, null);
  if (r === 'ok') {
    const v = parseFloat((document.getElementById('pdIn') || {}).value);
    if (!Number.isFinite(v)) return toast('Nincs megadva irány');
    return updatePhotoDir(name, ((v % 360) + 360) % 360);
  }
  if (r === 'pick') {
    const pt = S.dw.entities.find(e => !e.deleted && e.geo && e.geo.type === 'POINT' && photoRefOf(e) === name);
    if (!pt || !geo.toWgs) return toast('A rajz nincs georeferálva');
    closeSheet();
    toast('Koppints arra a pontra, amerre a fotó néz', 4000);
    S.pickOnce = async (wx, wy) => {
      const a = geo.toWgs(parseFloat(getStr(pt.raw, 10, '0')), parseFloat(getStr(pt.raw, 20, '0')));
      const b = geo.toWgs(wx, wy);
      const d = Math.round(photoBearing(a[1], a[0], b[1], b[0]) * 10) / 10;
      if (await updatePhotoDir(name, d)) { toast('Irány: ' + fmtDir(d), 2500); openDrawingPhoto(name); }
    };
  }
}

/** A rajzba ágyazott fotó (kép + helyadatok) kiolvasása név szerint. */
function embeddedPhoto(name) {
  let metaOnly = null;
  for (const e of S.dw ? S.dw.entities : []) {
    if (e.deleted) continue;
    const r = e.raw;
    const i = r.findIndex(p => p[0] === 1001 && String(p[1]).trim() === PHOTO_APP);
    if (i < 0 || !r[i + 1] || String(r[i + 1][1]).trim() !== name) continue;
    let meta = {};
    let j = i + 2;
    if (r[j] && r[j][0] === 1000) { try { meta = JSON.parse(r[j][1]); } catch (_) {} j++; }
    let hex = '';
    for (; j < r.length && r[j][0] !== 1001; j++) if (r[j][0] === 1004) hex += String(r[j][1]).trim();
    if (!hex) { if (!metaOnly) metaOnly = { meta, ent: e }; continue; }
    const b = new Uint8Array(hex.length >> 1);
    for (let k = 0; k < b.length; k++) b[k] = parseInt(hex.substr(k * 2, 2), 16);
    return { meta, jpeg: b, ent: e };
  }
  return metaOnly;
}

function photoRefOf(e) {
  const r = e.raw;
  const i = r.findIndex(p => p[0] === 1001 && String(p[1]).trim() === PHOTO_APP);
  if (i >= 0 && r[i + 1] && r[i + 1][0] === 1000) return String(r[i + 1][1]).trim();
  const g = e.geo; if (!g) return null;
  if (g.type === 'TEXT' || g.type === 'MTEXT') { const m = PHOTO_RE.exec(getStr(r, 1, '')); return m ? m[0] + '.jpg' : null; }
  if (g.type === 'POINT' && /^foto$/i.test(g.layer)) {
    const px = parseFloat(getStr(r, 10, '0')), py = parseFloat(getStr(r, 20, '0'));
    let best = null, bd = Infinity;
    for (const t of S.dw.entities) {
      if (t.deleted || !t.geo || t.geo.type !== 'TEXT' || t.geo.layer !== g.layer) continue;
      const m = PHOTO_RE.exec(getStr(t.raw, 1, '')); if (!m) continue;
      const d = Math.hypot(parseFloat(getStr(t.raw, 10, '0')) - px, parseFloat(getStr(t.raw, 20, '0')) - py);
      const th = parseFloat(getStr(t.raw, 40, '1')) || 1; // a felirat a pont mellé, kb. 0,7 betűmagasságnyira kerül
      if (d < th * 4 && d < bd) { bd = d; best = m[0] + '.jpg'; }
    }
    if (best) return best;
  }
  return null;
}

async function openDrawingPhoto(name) {
  let rec = null;
  try { rec = await getPhoto(name); } catch (_) {}
  const emb = embeddedPhoto(name);
  let fromDrawing = false;
  if ((!rec || !rec.img) && emb && emb.jpeg) {
    const m = emb.meta || {};
    rec = { img: new Blob([emb.jpeg], { type: 'image/jpeg' }), lat: m.lat, lon: m.lon, acc: m.acc, alt: m.alt, time: m.t, src: m.src, note: m.n || '', dir: m.d };
    fromDrawing = true;
  }
  if (!rec || !rec.img) {
    const m = emb && emb.meta;
    modal('Fotó', `<p>A <b>${esc(name)}</b> fotó nincs meg ezen a ${native ? 'telefonon' : 'böngészőben'}, és a rajzba sincs beágyazva.</p><p class="muted">A fotó a készítő eszközön, a Galériában (Képek / DWG Mobile) található. Az 1.11.0 óta készült fotók kis méretben a rajzba is bekerülnek, így bárhol megnyithatók.</p>`,
      m && Number.isFinite(m.lat) ? [{ label: 'Térképen', value: 'map' }, { label: 'OK', value: 1 }] : [{ label: 'OK', value: 1 }])
      .then(v => { if (v === 'map') openUrl(mapsUrl(m.lat, m.lon)); });
    return;
  }
  const hasLoc = Number.isFinite(rec.lat) && Number.isFinite(rec.lon);
  // az irány a rajzban (xdata) az irányadó, mert ott utólag is módosítható
  const dir = emb && emb.meta && Number.isFinite(emb.meta.d) ? emb.meta.d : Number.isFinite(rec.dir) ? rec.dir : null;
  const inDrawing = S.dw && S.dw.entities.some(e => !e.deleted && e.geo && e.geo.type === 'POINT' && photoRefOf(e) === name);
  const url = URL.createObjectURL(rec.img);
  const t = rec.time ? new Date(rec.time) : null;
  const eov = hasLoc ? (rec.eov || wgsToEov(rec.lon, rec.lat)) : null;
  const canEmbed = !fromDrawing && !(emb && emb.jpeg) && S.dw && !S.dw.isR12;
  let dims = '';
  if (fromDrawing) { const d = jpegSize(emb.jpeg); dims = `rajzba ágyazott kép${d ? `, ${d[0]}×${d[1]}` : ''}, ${(emb.jpeg.length / 1024).toFixed(1)} KB`; }
  openSheet('Fotó – ' + (rec.note || name.replace(/\.jpg$/i, '')), `
    <img id="dpImg" src="${url}" style="width:100%;max-height:52vh;object-fit:contain;border-radius:8px;background:#000;cursor:zoom-in">
    <div class="kv" style="margin-top:8px">
      ${t ? `<div>Idő</div><div>${esc(t.toLocaleString('hu-HU'))}</div>` : ''}
      ${eov ? `<div>EOV</div><div>Y ${eov[0].toFixed(2)} · X ${eov[1].toFixed(2)}</div>` : ''}
      ${hasLoc ? `<div>WGS84</div><div><a href="#" id="dpMapLink">${rec.lat.toFixed(7)}, ${rec.lon.toFixed(7)}</a></div>` : ''}
      ${Number.isFinite(rec.acc) ? `<div>Pontosság</div><div>±${rec.acc < 10 ? rec.acc.toFixed(1) : Math.round(rec.acc)} m (${esc(rec.src || 'GPS')})</div>` : ''}
      <div>Irány</div><div>${dir != null ? `${northSvg(dir)} ${esc(fmtDir(dir))}` : '<span class="muted">nincs megadva</span>'}</div>
      ${rec.note ? `<div>Megjegyzés</div><div>${esc(rec.note)}</div>` : ''}
      <div>Fájl</div><div>${esc(name)}${dims ? `<br><span class="muted">${esc(dims)}</span>` : ''}</div>
    </div>
    <div class="btnrow">
      <button class="primary" id="dpFull">Teljes képernyő</button>
      ${hasLoc ? '<button id="dpMap" data-icon="nav">Térképen</button><button id="dpNav">Navigáció ide</button>' : ''}
      <button id="dpShare">Megosztás</button>
      ${inDrawing ? '<button id="dpDir" data-icon="nav">Irány…</button>' : ''}
      ${canEmbed ? '<button id="dpEmbed">Beágyazás a rajzba</button>' : ''}
    </div>`, (body) => {
    const full = () => {
      const ov = document.createElement('div');
      ov.id = 'photoFull';
      ov.style.cssText = 'position:fixed;inset:0;background:#000;z-index:9999;display:flex;align-items:center;justify-content:center;touch-action:pinch-zoom';
      ov.innerHTML = `<img src="${url}" style="max-width:100%;max-height:100%;object-fit:contain"><button class="ib" style="position:absolute;top:12px;right:12px;background:rgba(0,0,0,.6)">${icon('close')}</button>`;
      ov.onclick = () => ov.remove();
      document.body.appendChild(ov);
    };
    const showMap = (ev) => { if (ev) ev.preventDefault(); openUrl(mapsUrl(rec.lat, rec.lon)); };
    body.querySelector('#dpImg').onclick = full;
    body.querySelector('#dpFull').onclick = full;
    body.querySelector('#dpShare').onclick = async () => shareBytes(new Uint8Array(await rec.img.arrayBuffer()), name, 'image/jpeg', 'send');
    if (hasLoc) {
      body.querySelector('#dpMapLink').onclick = showMap;
      body.querySelector('#dpMap').onclick = showMap;
      body.querySelector('#dpNav').onclick = () => openUrl(`https://www.google.com/maps/dir/?api=1&destination=${rec.lat.toFixed(7)},${rec.lon.toFixed(7)}&travelmode=${S.settings.navMode || 'driving'}`);
    }
    const db = body.querySelector('#dpDir');
    if (db) db.onclick = async () => { const ok = await askPhotoDir(name, dir); if (ok === true && !S.pickOnce) openDrawingPhoto(name); };
    const eb = body.querySelector('#dpEmbed');
    if (eb) eb.onclick = async () => {
      // régebbi fotópont: a kép utólagos beágyazása a pontba (a feliratba csak a hivatkozás kerül)
      const ents = S.dw.entities.filter(e => !e.deleted && photoRefOf(e) === name);
      const pt = ents.find(e => e.geo && e.geo.type === 'POINT') || ents[0];
      if (!pt) return toast('Nincs ilyen fotópont a rajzban');
      busy('Kép tömörítése…'); await nextFrame();
      const jpeg = await compactJpeg(rec.img).catch(() => null);
      busy(null);
      if (!jpeg) return toast('A kép nem tömöríthető elég kicsire');
      const op = beginOp(ents, { label: 'fotó beágyazása' });
      const meta = { lat: rec.lat, lon: rec.lon, acc: rec.acc, alt: rec.alt, t: rec.time, src: rec.src, n: rec.note, d: dir };
      for (const e of ents) setPhotoXdata(S.dw, e, name, meta, e === pt ? jpeg : null);
      refreshEnts(ents); commitOp(op);
      eb.remove();
      toast(`Kép beágyazva (${(jpeg.length / 1024).toFixed(1)} KB) – mentsd a rajzot`, 2500);
    };
  });
}

const KMZ_MIME = 'application/vnd.google-earth.kmz';
const KML_MIME = 'application/vnd.google-earth.kml+xml';
/** KMZ: doc.kml + files/*.jpg */
async function makeKmz(xml, photos) {
  const files = [{ name: 'doc.kml', data: new TextEncoder().encode(xml) }];
  for (const p of photos) {
    const r = await getPhoto(p.id);
    if (r && r.img) files.push({ name: 'files/' + p.name, data: new Uint8Array(await r.img.arrayBuffer()) });
  }
  return zipStore(files);
}
/** A rajz területére (±500 m) eső, vagy ehhez a rajzhoz készült fotók. */
async function photosForDrawing() {
  const all = await listPhotos();
  if (!S.dw) return [];
  const ext = S.dw.extents(true);
  return all.filter(p => {
    if (S.file && p.drawing === S.file.name) return true;
    if (!ext) return false;
    const [x, y] = geo.fromWgs(p.lon, p.lat);
    const m = 500 * (Math.abs(geo.fromWgs(p.lon + 1e-4, p.lat)[0] - x) / (1e-4 * 111320 * Math.cos(p.lat * Math.PI / 180)) || 1);
    return x >= ext[0] - m && x <= ext[2] + m && y >= ext[1] - m && y <= ext[3] + m;
  });
}

async function showPhotos() {
  const items = await listPhotos();
  const urls = [];
  const thumbUrl = (p) => { if (!p.thumb) return ''; const u = URL.createObjectURL(p.thumb); urls.push(u); return u; };
  const sel = new Set(items.map(p => p.id));
  const today = new Date(); today.setHours(0, 0, 0, 0);
  openSheet('Fotók – KML / KMZ export', items.length ? `
    <div class="btnrow" style="margin-top:0">
      <button class="small" id="pfAll">Mind</button><button class="small" id="pfNone">Egyik sem</button>
      <button class="small" id="pfToday">Mai</button>${S.dw ? '<button class="small" id="pfDw">Ennek a rajznak</button>' : ''}
    </div>
    <div id="pfList" style="max-height:42vh;overflow-y:auto;border-top:1px solid var(--line)">
      ${items.map(p => `<label class="layer pf-item" data-id="${esc(p.id)}"><input type="checkbox" data-id="${esc(p.id)}" checked>
        <img src="${thumbUrl(p)}" alt="" style="width:56px;height:56px;object-fit:cover;border-radius:6px;flex:0 0 auto">
        <span class="nm">${esc(p.note || p.name.replace(/\.jpg$/i, ''))}<small>${esc(new Date(p.time).toLocaleString('hu-HU'))} · ±${p.acc < 10 ? p.acc.toFixed(1) : Math.round(p.acc)} m${p.drawing ? ' · ' + esc(p.drawing) : ''}</small></span></label>`).join('')}
    </div>
    <div class="muted" id="pfInfo"></div>
    <div class="row"><label>Fájlnév</label><input id="pfName" value="Fotok_${new Date().toISOString().slice(0, 10)}"></div>
    <div class="btnrow">
      <button class="primary" id="pfOpen" data-icon="globe">Megnyitás (Google Earth)</button>
      <button id="pfShare">Megosztás (KMZ)</button>
      <button id="pfSave" data-icon="save">Mentés KMZ-be</button>
      <button id="pfKml">Csak KML (képek nélkül)</button>
    </div>
    <div class="btnrow"><button class="small danger" id="pfDel">Kijelöltek törlése a listából</button></div>
    <p class="muted" style="font-size:12px">A <b>KMZ</b> a képeket is tartalmazza: a Google Earth-ben a fotópontra koppintva megjelenik a kép, az idő, a koordináták és a megjegyzés. A <b>KML</b> csak a pontokat és adatokat tartalmazza (kisebb, a Google My Maps is beolvassa). A lista a telefonon tárolódik; a teljes felbontású képek a Galériában vannak.</p>`
    : '<p class="muted">Még nincs helyadattal készült fotó. Menü → Fotó helyadattal.</p>', (body) => {
    if (!items.length) return;
    const info = () => { body.querySelector('#pfInfo').textContent = `${sel.size} / ${items.length} fotó kiválasztva`; };
    const sync = () => { body.querySelectorAll('#pfList input[data-id]').forEach(c => { c.checked = sel.has(c.dataset.id); }); info(); };
    body.querySelector('#pfList').addEventListener('change', (e) => { const c = e.target.closest('input[data-id]'); if (!c) return; if (c.checked) sel.add(c.dataset.id); else sel.delete(c.dataset.id); info(); });
    body.querySelector('#pfAll').onclick = () => { items.forEach(p => sel.add(p.id)); sync(); };
    body.querySelector('#pfNone').onclick = () => { sel.clear(); sync(); };
    body.querySelector('#pfToday').onclick = () => { sel.clear(); items.forEach(p => { if (p.time >= today.getTime()) sel.add(p.id); }); sync(); };
    const dwb = body.querySelector('#pfDw');
    if (dwb) dwb.onclick = async () => { const ids = new Set((await photosForDrawing()).map(p => p.id)); sel.clear(); items.forEach(p => { if (ids.has(p.id)) sel.add(p.id); }); sync(); };
    info();
    const chosen = () => items.filter(p => sel.has(p.id)).sort((a, b) => a.time - b.time);
    const fname = () => (body.querySelector('#pfName').value.trim() || 'Fotok').replace(/[\\/:*?"<>|]/g, '_');
    const kmz = async () => {
      const ph = chosen(); if (!ph.length) { toast('Válassz ki legalább egy fotót.'); return null; }
      busy('KMZ készítése…'); await nextFrame();
      try { const b = await makeKmz(buildPhotoKml(ph, fname(), true), ph); return { bytes: b, name: fname() + '.kmz', n: ph.length }; }
      finally { busy(null); }
    };
    body.querySelector('#pfOpen').onclick = async () => { const k = await kmz(); if (k) shareBytes(k.bytes, k.name, KMZ_MIME, 'view'); };
    body.querySelector('#pfShare').onclick = async () => { const k = await kmz(); if (k) shareBytes(k.bytes, k.name, KMZ_MIME, 'send'); };
    body.querySelector('#pfSave').onclick = async () => { const k = await kmz(); if (k) { S.pendingSave = null; deliver(k.bytes, k.name, KMZ_MIME, 'export'); } };
    body.querySelector('#pfKml').onclick = () => {
      const ph = chosen(); if (!ph.length) { toast('Válassz ki legalább egy fotót.'); return; }
      S.pendingSave = null;
      deliver(new TextEncoder().encode(buildPhotoKml(ph, fname(), false)), fname() + '.kml', KML_MIME, 'export');
    };
    body.querySelector('#pfDel').onclick = async () => {
      const ph = chosen(); if (!ph.length) return;
      if (!(await confirmBox('Fotók törlése', `${ph.length} fotó törlése a listából? (A Galériába mentett képek megmaradnak.)`, 'Törlés'))) return;
      for (const p of ph) await delPhoto(p.id);
      urls.forEach(u => URL.revokeObjectURL(u));
      showPhotos();
    };
  });
}

window.__native.onPhotoSaved = (ok, msg) => {
  busy(null);
  if (ok) toast('Mentve: ' + msg, 3500);
  else modal('Fotó mentése', `<p>${esc(msg || 'Ismeretlen hiba')}</p>`, [{ label: 'OK', value: 1 }]);
};

// ---------------- helyhez kötött adatok: időjárás, GNSSnet ----------------
/** A lekérdezés helye: GPS pozíció, ha be van kapcsolva, különben a nézet közepe. */
function placeWgs() {
  if (S.gps && S.gps.pos) return { lat: S.gps.pos.lat, lon: S.gps.pos.lon, label: `GPS pozíció (${S.gps.pos.lat.toFixed(5)}, ${S.gps.pos.lon.toFixed(5)})` };
  if (!drawingIsEov()) return null;
  const c = viewCenterWgs(R);
  return { lat: c.lat, lon: c.lon, label: `A rajz nézetének közepe (${c.lat.toFixed(5)}, ${c.lon.toFixed(5)})` };
}
const httpWaiters = new Map();
let httpSeq = 0;
window.__native.onHttp = (id, ok, text) => {
  const w = httpWaiters.get(id); if (!w) return;
  httpWaiters.delete(id);
  if (ok) w.resolve(text); else w.reject(new Error(text || 'Hálózati hiba'));
};
/** Szöveg lekérése: Androidon a natív hídon át (nincs CORS korlát), böngészőben fetch-csel. */
function getText(url, timeoutMs = 30000) {
  if (native && native.httpGet) {
    return new Promise((resolve, reject) => {
      const id = 'h' + (++httpSeq);
      httpWaiters.set(id, { resolve, reject });
      native.httpGet(id, url);
      setTimeout(() => { if (httpWaiters.delete(id)) reject(new Error('Időtúllépés')); }, timeoutMs);
    });
  }
  if (/\/\/portal\.corrigo\.hu\//.test(url)) return Promise.reject(new Error('a webes (iPhone) változatban nem érhető el – a „CORRIGO hálózat és ionoszféra” gombbal megnézheted'));
  if (/^ntrip:|\/\/(monitor|www)\.gnssnet\.hu\//.test(url)) return Promise.reject(new Error('a webes (iPhone) változatban nem érhető el, mert a GNSSnet szervere nem engedi a közvetlen lekérést – használd a „GNSSnet Monitor” gombot'));
  return fetch(url, { cache: 'no-store' }).then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.text(); });
}

/** Településnév a koordinátából (OpenStreetMap Nominatim), gyorsítótárazva. */
async function placeName(lat, lon) {
  const key = lat.toFixed(3) + ',' + lon.toFixed(3);
  let cache = {};
  try { cache = JSON.parse(localStorage.getItem('placeNames') || '{}'); } catch (_) {}
  if (cache[key]) return cache[key];
  const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat.toFixed(5)}&lon=${lon.toFixed(5)}&zoom=14&accept-language=hu`;
  const j = JSON.parse(await getText(url, 15000));
  const a = j.address || {};
  const town = a.city || a.town || a.village || a.municipality || a.hamlet || j.name || '';
  const part = (a.city_district || a.suburb || a.quarter || '');
  const res = { town, part: part && part !== town ? part : '', county: a.county || a.state || '', postcode: a.postcode || '' };
  const keys = Object.keys(cache);
  if (keys.length > 200) for (const k of keys.slice(0, 100)) delete cache[k];
  cache[key] = res;
  try { localStorage.setItem('placeNames', JSON.stringify(cache)); } catch (_) {}
  return res;
}

async function showWeather() {
  const pl = placeWgs();
  if (!pl) { if (S.dw) needGeo('Időjárás'); else toast('Nyiss meg egy rajzot vagy kapcsold be a GPS-t.'); return; }
  openSheet('Időjárás', '<p class="muted">Betöltés…</p>');
  try {
    let txt;
    try { const r = await fetch(weatherUrl(pl.lat, pl.lon), { cache: 'no-store' }); if (!r.ok) throw new Error('HTTP ' + r.status); txt = await r.text(); }
    catch (e) { if (native && native.httpGet) txt = await getText(weatherUrl(pl.lat, pl.lon)); else throw e; }
    const d = JSON.parse(txt);
    if (S.sheetName !== 'Időjárás') return;
    $('#sheetBody').innerHTML = `<div class="wx-place" id="wxPlace">📍 Település keresése…</div>` + weatherHtml(d, pl.label) + '<div class="btnrow"><button class="small" id="wxRefresh">Frissítés</button></div><p class="muted" style="font-size:12px">Településnév: © OpenStreetMap közreműködők (ODbL)</p>';
    $('#wxRefresh').onclick = showWeather;
    placeName(pl.lat, pl.lon).then((n) => {
      const el = $('#wxPlace'); if (!el) return;
      el.innerHTML = n.town ? `📍 <b>${esc(n.town)}</b>${n.part ? ', ' + esc(n.part) : ''}<small>${esc([n.postcode, n.county].filter(Boolean).join(' · '))}</small>` : '📍 Ismeretlen település';
      $('#sheetTitle').textContent = n.town ? 'Időjárás – ' + n.town : 'Időjárás';
    }).catch(() => { const el = $('#wxPlace'); if (el) el.textContent = '📍 A településnév nem érhető el'; });
  } catch (e) {
    if (S.sheetName === 'Időjárás') $('#sheetBody').innerHTML = `<p>Az időjárás nem tölthető le: ${esc(e.message || e)}</p><p class="muted">Ellenőrizd az internetkapcsolatot.</p>`;
  }
}

// GNSSnet: állomások a forrástáblázatból (gyorsítótárazva 12 órára)
async function loadGnssStations(force) {
  const cached = S.gnssCache;
  const maxAge = 10 * 60e3; // az állomások állapota gyorsan változhat
  if (!force && cached && Date.now() - cached.time < maxAge) return cached;
  let lastErr = null;
  // 1) GNSSnet.hu Monitor: pontos koordináták, élő állapot, műholdszámok
  try {
    const st = monitorStations(trpcData(await getText(monitorStationsUrl(), 25000)));
    if (st.length) {
      const res = { time: Date.now(), source: 'GNSSnet.hu Monitor', live: true, streams: (cached && cached.streams) || [], stations: st };
      S.gnssCache = res;
      return res;
    }
  } catch (e) { lastErr = e; }
  // 2) tartalék: a casterek NTRIP forrástáblázata
  for (const c of GNSSNET.casters) {
    try {
      const txt = await getText(`ntrip://${c.host}:${c.port}/`);
      const streams = parseSourcetable(txt);
      if (!streams.length) throw new Error('üres forrástáblázat');
      const res = { time: Date.now(), source: 'NTRIP forrástáblázat – ' + c.label, live: false, streams, stations: stationsFrom(streams) };
      S.gnssCache = res;
      return res;
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error('Az állomások nem érhetők el');
}

function drawGnssStations(ctx) {
  if (!S.showGnss || !drawingIsEov()) return;
  ctx.save();
  ctx.font = '600 12px Roboto, sans-serif';
  // CORRIGO: kék négyzet
  for (const st of (S.corrigoCache ? S.corrigoCache.stations : [])) {
    const [x, y] = geo.fromWgs(st.lon, st.lat);
    const [sx, sy] = R.toScreen(x, y);
    if (sx < -50 || sy < -50 || sx > R.W + 50 || sy > R.H + 50) continue;
    ctx.fillStyle = '#2f80ed'; ctx.fillRect(sx - 7, sy - 7, 14, 14); ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5; ctx.strokeRect(sx - 7, sy - 7, 14, 14);
    ctx.fillStyle = '#cfe2ff'; ctx.strokeStyle = 'rgba(0,0,0,.7)'; ctx.lineWidth = 3;
    ctx.strokeText(st.code, sx + 11, sy + 4); ctx.fillText(st.code, sx + 11, sy + 4);
  }
  // GNSSnet.hu: narancs háromszög
  for (const st of (S.gnssCache ? S.gnssCache.stations : [])) {
    const [x, y] = geo.fromWgs(st.lon, st.lat);
    const [sx, sy] = R.toScreen(x, y);
    if (sx < -50 || sy < -50 || sx > R.W + 50 || sy > R.H + 50) continue;
    ctx.beginPath(); ctx.moveTo(sx, sy - 11); ctx.lineTo(sx + 9, sy + 6); ctx.lineTo(sx - 9, sy + 6); ctx.closePath();
    ctx.fillStyle = st.online === false ? '#ff4d4d' : '#ff7a1a'; ctx.fill(); ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5; ctx.stroke();
    ctx.fillStyle = '#fff'; ctx.strokeStyle = 'rgba(0,0,0,.7)'; ctx.lineWidth = 3;
    ctx.strokeText(st.name, sx + 12, sy + 4); ctx.fillText(st.name, sx + 12, sy + 4);
  }
  ctx.restore();
}

const GN_TITLE = 'GNSS korrekció – GNSSnet.hu és CORRIGO';
/** CORRIGO állomáslista (gyorsítótárazva 12 órára – ritkán változik). */
async function loadCorrigoStations(force) {
  const c = S.corrigoCache;
  if (!force && c && Date.now() - c.time < 12 * 3600e3) return c;
  const st = corrigoStations(JSON.parse(await getText(CORRIGO.stationsApi, 25000)));
  if (!st.length) throw new Error('üres állomáslista');
  S.corrigoCache = { time: Date.now(), stations: st };
  return S.corrigoCache;
}
async function showGnss(force) {
  const pl = placeWgs();
  const phones = GNSSNET.phones.map(([n, t, h]) => `<div>${esc(n)}</div><div><a href="tel:${t.replace(/\s/g, '')}">${esc(t)}</a>${h ? `<br><small class="muted">${esc(h)}</small>` : ''}</div>`).join('');
  const casters = GNSSNET.casters.map(c => `<div>${esc(c.label)}</div><div>${esc(c.host)} : ${c.port}<br><small class="muted">IP: ${esc(c.ip)}</small></div>`).join('');
  openSheet(GN_TITLE, `
    <div class="btnrow" style="margin-top:0">
      <button class="primary" id="gnMonitor" data-icon="globe">GNSSnet Monitor (élő állapot)</button>
      <button id="gnShow">${S.showGnss ? 'Állomások elrejtése' : 'Állomások a rajzon'}</button>
    </div>
    <p class="muted" style="margin:12px 0 4px">Ionoszféra – GNSSnet.hu Monitor</p>
    <div id="gnIonoMon"><p class="muted">Betöltés…</p></div>
    <p class="muted" style="margin:12px 0 4px">Ionoszféra – CORRIGO I95 index</p>
    <div id="crI95"><p class="muted">Betöltés…</p></div>
    <p class="muted" style="margin:12px 0 4px">Geomágneses aktivitás (Kp-index, NOAA)</p>
    <div id="gnIono"><p class="muted">Betöltés…</p></div>
    <p class="muted" style="margin:12px 0 4px">Legközelebbi referenciaállomások${pl ? '' : ' (nyiss meg georeferált rajzot vagy kapcsold be a GPS-t)'}</p>
    <div id="gnNear"><p class="muted">Forrástáblázat letöltése…</p></div>
    <p class="muted" style="margin:12px 0 4px">Legközelebbi CORRIGO állomások</p>
    <div id="crNear"><p class="muted">Betöltés…</p></div>
    <p class="muted" style="margin:12px 0 4px">Tervezett karbantartások</p>
    <div id="gnMaint"><p class="muted">Betöltés…</p></div>
    <p class="muted" style="margin:12px 0 4px">CORRIGO hírek</p>
    <div id="crNews"><p class="muted">Betöltés…</p></div>
    <p class="muted" style="margin:12px 0 4px">NTRIP beállítások</p>
    <div class="kv">${casters}${GNSSNET.exampleMounts.map(([m, d]) => `<div>${esc(m)}</div><div>${esc(d)}</div>`).join('')}</div>
    <div id="gnMounts"></div>
    <p class="muted">GNSSnet.hu: javasolt mindkét szervert beállítani a műszerben. Felhasználónév és jelszó a GNSSnet.hu előfizetéshez tartozik.</p>
    <p class="muted" style="margin:8px 0 4px">CORRIGO csatlakozási típusok (VRS, ${esc(CORRIGO.crs)})</p>
    <div class="kv">${CORRIGO.formats.map(([m, d]) => `<div>${esc(m)}</div><div>${esc(d)}</div>`).join('')}</div>
    <p class="muted">A CORRIGO caster címét és a belépési adatokat az előfizetéskor kapod meg (CORRIGO portál).</p>
    <p class="muted" style="margin:12px 0 4px">Ügyfélszolgálat</p>
    <div class="kv">${phones}<div>CORRIGO</div><div><a href="tel:${CORRIGO.phone.replace(/\s/g, '')}">${esc(CORRIGO.phone)}</a><br><small class="muted">${esc(CORRIGO.email)} · ${esc(CORRIGO.address)}</small></div></div>
    <div class="btnrow"><button class="small" id="crSite">corrigo.hu</button><button class="small" id="crNet">CORRIGO hálózat és ionoszféra</button><button class="small" id="crPortal">CORRIGO portál</button></div>
    <div class="btnrow" style="margin-top:4px"><button class="small" id="gnSite">gnssnet.hu</button><button class="small" id="gnHelp">NTRIP beállítási útmutatók</button><button class="small" id="gnReload">Frissítés</button></div>
    <p class="muted">Forrás: GNSSnet.hu – Lechner Tudásközpont, Kozmikus Geodéziai Obszervatórium; CORRIGO – Infobex Kft. (corrigo.hu).</p>`, (body) => {
    body.querySelector('#crSite').onclick = () => openUrl(CORRIGO.siteUrl);
    body.querySelector('#crNet').onclick = () => openUrl(CORRIGO.networkUrl);
    body.querySelector('#crPortal').onclick = () => openUrl(CORRIGO.portalUrl);
    body.addEventListener('click', (e) => { const a = e.target.closest('[data-url]'); if (a) { e.preventDefault(); openUrl(a.dataset.url); } });
    body.querySelector('#gnMonitor').onclick = () => openUrl(GNSSNET.monitorUrl);
    body.querySelector('#gnSite').onclick = () => openUrl(GNSSNET.siteUrl);
    body.querySelector('#gnHelp').onclick = () => openUrl(GNSSNET.ntripHelpUrl);
    body.querySelector('#gnReload').onclick = () => showGnss(true);
    body.querySelector('#gnShow').onclick = async () => {
      S.showGnss = !S.showGnss;
      body.querySelector('#gnShow').textContent = S.showGnss ? 'Állomások elrejtése' : 'Állomások a rajzon';
      if (S.showGnss) {
        await Promise.all([S.gnssCache ? null : loadGnssStations(false).catch(() => null), S.corrigoCache ? null : loadCorrigoStations(false).catch(() => null)]);
      }
      R.renderOverlay();
    };
  });
  const near = $('#gnNear'), maint = $('#gnMaint');
  // ionoszféra a GNSSnet.hu Monitorból
  getText(monitorIonoUrl(6), 25000).then((t) => {
    if (S.sheetName !== GN_TITLE) return;
    $('#gnIonoMon').innerHTML = monitorIonoHtml(trpcData(t));
  }).catch((e) => {
    if (S.sheetName !== GN_TITLE) return;
    $('#gnIonoMon').innerHTML = `<p class="muted">A Monitor ionoszféra-adata nem érhető el (${esc(e.message || e)}). Nyisd meg a GNSSnet Monitort.</p>`;
  });
  // ionoszféra (NOAA Kp)
  const fetchJson = (u) => fetch(u, { cache: 'no-store' }).then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); });
  Promise.all([fetchJson(KP_URL), fetchJson(SCALES_URL).catch(() => null)]).then(([kp, sc]) => {
    if (S.sheetName !== GN_TITLE) return;
    const el = $('#gnIono'); el.innerHTML = ionoHtml(kp, sc);
    const ch = el.querySelector('.kp-chart .now'); if (ch) ch.scrollIntoView({ inline: 'center', block: 'nearest' });
  }).catch((e) => {
    if (S.sheetName !== GN_TITLE) return;
    $('#gnIono').innerHTML = `<p class="muted">Az ionoszféra-adat nem érhető el (${esc(e.message || e)}).</p>`;
  });
  // CORRIGO I95 ionoszféra-index
  getText(CORRIGO.i95Api, 25000).then((t) => {
    if (S.sheetName !== GN_TITLE) return;
    $('#crI95').innerHTML = i95Html(JSON.parse(t));
    const ch = $('#crI95 .kp-chart'); if (ch) ch.scrollLeft = ch.scrollWidth;
  }).catch((e) => {
    if (S.sheetName !== GN_TITLE) return;
    $('#crI95').innerHTML = `<p class="muted">Az I95 index nem érhető el (${esc(e.message || e)}).</p>`;
  });
  // CORRIGO állomások
  loadCorrigoStations(!!force).then((c) => {
    if (S.sheetName !== GN_TITLE) return;
    const el = $('#crNear');
    if (!pl) { el.innerHTML = `<p class="muted">${c.stations.length} állomás.</p>`; return; }
    const list = c.stations.map(st => ({ st, d: distKm(pl.lat, pl.lon, st.lat, st.lon), b: bearing(pl.lat, pl.lon, st.lat, st.lon) })).sort((a, b) => a.d - b.d).slice(0, 4);
    el.innerHTML = `<div class="kv gn-near">${list.map(({ st, d, b }) => `<div><b>${esc(st.code)}</b><br><small class="muted">${esc(st.town)}</small></div><div>${d.toLocaleString('hu-HU', { maximumFractionDigits: 1 })} km · ${Math.round(b)}° · <a href="#" data-url="${esc(CORRIGO.stationUrl(st.code))}">adatlap</a><br><small class="muted">${esc(st.receiver)}${st.since ? ' · üzemel: ' + esc(st.since.slice(0, 4)) : ''}</small></div>`).join('')}</div>
      <div class="muted" style="font-size:12px">${c.stations.length} CORRIGO állomás · élő állapotot a CORRIGO hálózat oldala mutat.</div>`;
  }).catch((e) => {
    if (S.sheetName !== GN_TITLE) return;
    $('#crNear').innerHTML = `<p class="muted">A CORRIGO állomáslista nem érhető el (${esc(e.message || e)}).</p>`;
  });
  // CORRIGO hírek
  getText(CORRIGO.articlesApi, 25000).then((t) => {
    if (S.sheetName !== GN_TITLE) return;
    const news = corrigoNews(JSON.parse(t), 4);
    $('#crNews').innerHTML = news.length ? `<div class="kv">${news.map(a => `<div>${esc(a.date)}</div><div><a href="#" data-url="${esc(CORRIGO.articleUrl(a.id))}">${esc(a.title)}</a>${a.summary ? `<br><small class="muted">${esc(a.summary)}</small>` : ''}</div>`).join('')}</div>` : '<p class="muted">Nincs hír.</p>';
  }).catch((e) => {
    if (S.sheetName !== GN_TITLE) return;
    $('#crNews').innerHTML = `<p class="muted">Nem tölthető le (${esc(e.message || e)}).</p>`;
  });
  let stations = [];
  // állomások
  loadGnssStations(!!force).then((g) => {
    if (S.sheetName !== GN_TITLE) return;
    stations = g.stations;
    if (!pl) { near.innerHTML = `<p class="muted">${g.stations.length} állomás (${esc(g.source)}).</p>`; }
    else {
      const list = g.stations.map(st => ({ st, d: distKm(pl.lat, pl.lon, st.lat, st.lon), b: bearing(pl.lat, pl.lon, st.lat, st.lon) })).sort((a, b) => a.d - b.d).slice(0, 6);
      const satTxt = (st) => st.sats ? Object.entries(st.sats).map(([k, [f, t]]) => `${k} ${f ?? '-'}/${t ?? '-'}`).join(' · ') : esc(st.mounts.slice(0, 4).join(', ')) + (st.mounts.length > 4 ? '…' : '');
      const onl = (st) => st.online === undefined ? '' : st.online ? '<span class="gn-on">● online</span> ' : '<span class="gn-off">● nem működik</span> ';
      near.innerHTML = list.length ? `<div class="kv gn-near">${list.map(({ st, d, b }) => `<div><b>${esc(st.name)}</b></div><div>${onl(st)}${d.toLocaleString('hu-HU', { maximumFractionDigits: 1 })} km · ${Math.round(b)}° <span class="gn-mt" data-st="${esc([st.name, ...st.mounts].join('|'))}"></span><br><small class="muted">${satTxt(st)}</small></div>`).join('')}</div>
        <div class="muted" style="font-size:12px">Forrás: ${esc(g.source)}${g.live ? ' (élő)' : ''}${list.some(x => x.st.sats) ? ' · műholdak: fix/követett' : ''}</div>
        <p class="muted">${list[0].d > 35 ? '⚠️ A legközelebbi állomás 35 km-nél messzebb van: egybázisos RTK helyett hálózati korrekciót használj.' : 'Egybázisos (RTK) korrekció a legközelebbi állomásról is használható; hálózati korrekció mindenhol javasolt.'}</p>`
        : '<p class="muted">A forrástáblázatban nincs koordinátás egybázisos adatfolyam.</p>';
    }
    const nets = g.streams.filter(s => s.network_sol);
    if (g.streams.length) $('#gnMounts').innerHTML = `<p class="muted" style="margin:8px 0 4px">Forrástáblázat (${esc(g.source)}, ${new Date(g.time).toLocaleString('hu-HU')}): ${g.streams.length} adatfolyam, ebből ${nets.length} hálózati</p>
      <div class="kv">${nets.slice(0, 30).map(s => `<div>${esc(s.mount)}</div><div>${esc(s.format)} ${esc(s.nav)}</div>`).join('')}</div>`;
    markMaint();
  }).catch((e) => {
    if (S.sheetName !== GN_TITLE) return;
    near.innerHTML = `<p class="muted">A forrástáblázat nem érhető el (${esc(e.message || e)}). Az állomások állapotát a GNSSnet Monitorban nézheted meg.</p>`;
  });
  // karbantartások
  let maintList = [];
  function markMaint() {
    const now = new Date();
    for (const el of document.querySelectorAll('.gn-mt')) {
      const toks = el.dataset.st.toUpperCase().split('|');
      const m = maintList.find(x => toks.some(t => t === x.code || t.startsWith(x.code + '_') || t.startsWith(x.code + '0')) && new Date(x.from.replace(' ', 'T')) <= new Date(now.getTime() + 24 * 3600e3) && new Date(Math.max(new Date(x.to.replace(' ', 'T')), new Date(x.from.replace(' ', 'T')).getTime() + 12 * 3600e3)) >= now);
      el.textContent = m ? ` · 🔧 karbantartás ${m.from.slice(5)}` : '';
    }
  }
  getText(GNSSNET.maintenanceUrl).then((html) => {
    if (S.sheetName !== GN_TITLE) return;
    maintList = parseMaintenance(html);
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const shown = maintList.filter(m => new Date(m.from.replace(' ', 'T')) >= new Date(today.getTime() - 2 * 86400e3));
    maint.innerHTML = shown.length ? `<div class="kv">${shown.map(m => `<div><b>${esc(m.code)}</b><br><small class="muted">${esc(m.place)}</small></div><div>${esc(m.from)} – ${esc(m.to.slice(0, 10) === m.from.slice(0, 10) ? m.to.slice(11) : m.to)}${m.announced ? `<br><small class="muted">bejelentve: ${esc(m.announced)}</small>` : ''}</div>`).join('')}</div>`
      : '<p class="muted">Nincs közelgő tervezett karbantartás.</p>';
    markMaint();
  }).catch((e) => {
    if (S.sheetName !== GN_TITLE) return;
    maint.innerHTML = `<p class="muted">Nem tölthető le (${esc(e.message || e)}).</p>`;
  });
}

// ---------------- KML export (nyomvonal) ----------------
function shareBytes(bytes, name, mime, action) {
  if (native && native.shareCommit) {
    native.saveBegin();
    const CH = 3 * 256 * 1024;
    for (let i = 0; i < bytes.length; i += CH) native.saveChunk(b64FromBytes(bytes.subarray(i, i + CH)));
    native.shareCommit(action, name, mime);
    return;
  }
  webDeliver(bytes, name, mime, 'file');
}
window.__native.onShared = (ok, msg) => {
  if (!ok) modal('KML', `<p>${esc(msg || 'Nem sikerült.')}</p>`, [{ label: 'OK', value: 1 }]);
};

function showKmlExport() {
  if (!drawingIsEov()) {
    needGeo('KML export');
    return;
  }
  const dw = S.dw;
  const counts = new Map();
  for (const e of dw.entities) if (!e.deleted && e.geo && !e.geo.paper && e.geo.prims.length) counts.set(e.geo.layer, (counts.get(e.geo.layer) || 0) + 1);
  const names = [...counts.keys()].sort((a, b) => a.localeCompare(b, 'hu'));
  let saved = [];
  try { saved = JSON.parse(localStorage.getItem('kmlLayers') || '[]'); } catch (_) {}
  const sel = new Set(saved.filter(n => counts.has(n)));
  if (!sel.size) {
    // alapértelmezés: a nyomvonalnak tűnő rétegek
    for (const n of names) if (/nyom|gerinc|le[aá]gaz|alép|alep|kábel|kabel|trasz|route|trace|kpe|optika/i.test(n)) sel.add(n);
  }
  const hasSel = R.selected.size > 0;
  const base = (S.file.name || 'rajz').replace(/\.(dwg|dxf)$/i, '');
  openSheet('KML export (Google Earth / Térkép)', `
    <div class="row"><input id="kmlFilter" placeholder="Réteg szűrése…" style="flex:1"></div>
    <div class="btnrow" style="margin-top:0">
      <button class="small" id="kmlAll">Mind</button>
      <button class="small" id="kmlNone">Egyik sem</button>
      <button class="small" id="kmlVisible">Látható rétegek</button>
    </div>
    <div id="kmlList" style="max-height:34vh;overflow-y:auto;margin:6px 0;border-top:1px solid var(--line)"></div>
    ${hasSel ? `<label class="layer"><input type="checkbox" id="kmlOnlySel"> <span class="nm">Csak a kijelölt elemek (${R.selected.size} db)</span></label>` : ''}
    <label class="layer"><input type="checkbox" id="kmlBlocks" checked> <span class="nm">Blokkok pontként (attribútumokkal)</span></label>
    <label class="layer"><input type="checkbox" id="kmlTexts"> <span class="nm">Szövegek pontként</span></label>
    <label class="layer" id="kmlPhotosRow" hidden><input type="checkbox" id="kmlPhotos" checked> <span class="nm" id="kmlPhotosTxt">Fotók is</span></label>
    <div class="row"><label>Fájlnév</label><input id="kmlName" value="${esc(base)}"></div>
    <div class="muted" id="kmlInfo"></div>
    <div class="btnrow">
      <button class="primary" id="kmlOpen" data-icon="globe">Megnyitás (Google Earth)</button>
      <button id="kmlShare">Megosztás…</button>
      <button id="kmlSave" data-icon="save">Mentés fájlba</button>
      <button id="kmlMyMaps" data-icon="pin">Google Térképre (My Maps)</button>
    </div>
    <p class="muted">A Google Térkép alkalmazás közvetlenül nem nyit meg KML-t. Megjelenítéshez: <b>Google Térképre (My Maps)</b> → Új térkép → Importálás → válaszd a mentett/megosztott KML-t. Utána a Google Térkép appban: Mentett → Térképek.</p>`, (body) => {
    const list = body.querySelector('#kmlList');
    const draw = () => {
      const f = body.querySelector('#kmlFilter').value.trim().toLowerCase();
      list.innerHTML = names.filter(n => !f || n.toLowerCase().includes(f)).map(n => {
        const rgb = dw.layerColor(n);
        return `<label class="layer"><input type="checkbox" data-l="${esc(n)}" ${sel.has(n) ? 'checked' : ''}><span class="sw" style="background:${rgbCss(rgb, false)};width:16px;height:16px"></span><span class="nm">${esc(n)}<small>${counts.get(n)}</small></span></label>`;
      }).join('') || '<p class="muted">Nincs ilyen réteg.</p>';
      info();
    };
    const info = () => { body.querySelector('#kmlInfo').textContent = `${sel.size} réteg kiválasztva`; };
    list.addEventListener('change', (ev) => {
      const c = ev.target.closest('[data-l]'); if (!c) return;
      if (c.checked) sel.add(c.dataset.l); else sel.delete(c.dataset.l);
      info();
    });
    body.querySelector('#kmlFilter').oninput = draw;
    const visibleNames = () => names.filter(n => body.querySelector('#kmlFilter').value.trim() === '' || n.toLowerCase().includes(body.querySelector('#kmlFilter').value.trim().toLowerCase()));
    body.querySelector('#kmlAll').onclick = () => { for (const n of visibleNames()) sel.add(n); draw(); };
    body.querySelector('#kmlNone').onclick = () => { for (const n of visibleNames()) sel.delete(n); draw(); };
    body.querySelector('#kmlVisible').onclick = () => { sel.clear(); for (const n of names) if (dw.layerVisible(n)) sel.add(n); draw(); };
    draw();
    let dwPhotos = [];
    photosForDrawing().then((ph) => {
      dwPhotos = ph;
      if (!ph.length) return;
      body.querySelector('#kmlPhotosRow').hidden = false;
      body.querySelector('#kmlPhotosTxt').innerHTML = `Fotók is (${ph.length} db a rajz területén) – KMZ, képekkel<small>a Google Earth-ben a fotópontra koppintva látszik a kép</small>`;
    });
    const make = () => {
      const onlySel = body.querySelector('#kmlOnlySel');
      const useSel = onlySel && onlySel.checked;
      if (!useSel && !sel.size) { toast('Válassz ki legalább egy réteget.'); return null; }
      localStorage.setItem('kmlLayers', JSON.stringify([...sel]));
      const name = (body.querySelector('#kmlName').value.trim() || base).replace(/[\\/:*?"<>|]/g, '_');
      const r = buildKml(dw, {
        layers: useSel ? null : sel,
        ents: useSel ? [...R.selected] : null,
        blocksAsPoints: body.querySelector('#kmlBlocks').checked,
        texts: body.querySelector('#kmlTexts').checked,
        name,
      });
      const withPh = dwPhotos.length && body.querySelector('#kmlPhotos').checked;
      if (!r.count && !withPh) { toast('A kiválasztásban nincs exportálható elem.'); return null; }
      return { xml: r.xml, name, count: r.count, photos: withPh ? dwPhotos.slice().sort((a, b) => a.time - b.time) : null };
    };
    // fotókkal KMZ (képekkel együtt), különben sima KML
    const pack = async (k) => {
      if (!k.photos) return { bytes: new TextEncoder().encode(k.xml), name: k.name + '.kml', mime: MIME };
      busy('KMZ készítése…'); await nextFrame();
      try { return { bytes: await makeKmz(addPhotosToKml(k.xml, k.photos, true), k.photos), name: k.name + '.kmz', mime: KMZ_MIME }; }
      finally { busy(null); }
    };
    const MIME = KML_MIME;
    body.querySelector('#kmlOpen').onclick = async () => { const k = make(); if (k) { toast(`${k.count} elem${k.photos ? ` + ${k.photos.length} fotó` : ''} exportálva`); const f = await pack(k); shareBytes(f.bytes, f.name, f.mime, 'view'); } };
    body.querySelector('#kmlShare').onclick = async () => { const k = make(); if (k) { const f = await pack(k); shareBytes(f.bytes, f.name, f.mime, 'send'); } };
    body.querySelector('#kmlSave').onclick = async () => { const k = make(); if (k) { const f = await pack(k); S.pendingSave = null; deliver(f.bytes, f.name, f.mime, 'export'); } };
    body.querySelector('#kmlMyMaps').onclick = () => openUrl('https://www.google.com/maps/d/');
  });
}

// ---------------- legutóbbi rajzok ----------------
async function recentItems() {
  if (IS_PWA) return listRecent();
  try { return native && native.getRecent ? JSON.parse(native.getRecent()) : []; } catch (_) { return []; }
}
function removeRecentItem(it) {
  if (IS_PWA) delRecent(it.id).then(renderRecent);
  else native.removeRecent(it.uri);
}
function agoText(t) {
  const d = (Date.now() - t) / 1000;
  if (d < 90) return 'az imént';
  if (d < 3600) return Math.round(d / 60) + ' perce';
  if (d < 86400) return Math.round(d / 3600) + ' órája';
  if (d < 7 * 86400) return Math.round(d / 86400) + ' napja';
  return new Date(t).toLocaleDateString('hu-HU');
}
function recentHtml(items) {
  return items.map((r, i) => {
    const ext = (/\.(\w+)$/.exec(r.name || '') || [, '?'])[1].toUpperCase().slice(0, 4);
    return `<div class="recent-item" data-i="${i}"><div class="ri-ic">${esc(ext)}</div><div class="ri-txt"><div class="ri-name">${esc(r.name || 'rajz')}</div><div class="ri-sub">${esc(agoText(r.time || 0))}${r.copy ? ' · másolat' : ''}</div></div><button class="ib small ri-del" data-del="${i}" title="Eltávolítás a listából">${icon('close')}</button></div>`;
  }).join('');
}
async function openRecentItem(r) {
  if (!(await guardDirty())) return;
  S.dirty = false; updateTitle();
  closeSheet();
  if (IS_PWA) {
    const bytes = await getRecentBytes(r.id).catch(() => null);
    if (!bytes) { toast('A tárolt másolat már nem érhető el.'); delRecent(r.id).then(renderRecent); return; }
    await loadBytes(bytes, r.name, { canOverwrite: false });
    putRecent(r.name, bytes).then(renderRecent).catch(() => {});
    return;
  }
  busy('Megnyitás…');
  native.openRecent(r.uri);
}
function bindRecentList(el, items) {
  el.onclick = (ev) => {
    const del = ev.target.closest('[data-del]');
    if (del) { ev.stopPropagation(); removeRecentItem(items[+del.dataset.del]); return; }
    const row = ev.target.closest('.recent-item'); if (!row) return;
    openRecentItem(items[+row.dataset.i]);
  };
}
async function renderRecent() {
  const items = await recentItems();
  const box = $('#recentBox');
  box.hidden = !items.length;
  if (!items.length) { box.classList.remove('editing'); return; }
  $('#recentList').innerHTML = recentHtml(items.slice(0, 8));
  bindRecentList($('#recentList'), items);
  if (S.sheetName === 'Legutóbbi rajzok') showRecent();
}
async function showRecent() {
  const items = await recentItems();
  openSheet('Legutóbbi rajzok', items.length
    ? `<div id="recentSheetList" class="editing-ok">${recentHtml(items)}</div><div class="btnrow"><button class="small danger" id="recentClear">Lista törlése</button></div><p class="muted">A × gombbal egy rajz kivehető a listából (a fájl nem törlődik).${IS_PWA ? ' A webes változat a megnyitott és mentett rajzokról másolatot tart ezen az eszközön.' : ''}</p>`
    : '<p class="muted">Még nincs megnyitott rajz.</p>', (body) => {
    const l = body.querySelector('#recentSheetList');
    if (!l) return;
    l.querySelectorAll('.ri-del').forEach(b => { b.style.display = 'inline-flex'; });
    bindRecentList(l, items);
    body.querySelector('#recentClear').onclick = async () => { if (await confirmBox('Lista törlése', 'Törlöd a legutóbbi rajzok listáját? (A fájlok megmaradnak.)', 'Törlés')) { if (IS_PWA) clearRecentAll().then(() => { closeSheet(); renderRecent(); }); else native.clearRecent(); } };
  });
}
window.__native.onRecentChanged = () => renderRecent();
window.__native.onRecentMissing = async (uri) => {
  busy(null);
  const r = await modal('Nem található', '<p>Ez a rajz már nem érhető el (áthelyezték, törölték, vagy megszűnt a hozzáférés).</p>', [{ label: 'Kivétel a listából', value: 'rm', primary: true }, { label: 'Bezár', value: null }]);
  if (r === 'rm') native.removeRecent(uri);
};
$('#recentEdit').onclick = () => { const b = $('#recentBox'); b.classList.toggle('editing'); $('#recentEdit').textContent = b.classList.contains('editing') ? 'Kész' : 'Szerkeszt'; };
renderRecent();

// ---------------- frissítés keresése ----------------
function currentVersion() {
  try { if (native && native.getVersion) { const j = JSON.parse(native.getVersion()); return { name: j.name, code: j.code }; } } catch (_) {}
  return { name: APP_VERSION, code: APP_VERSION_CODE };
}
function cmpVer(a, b) {
  const pa = String(a).replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
  const pb = String(b).replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) { const d = (pa[i] || 0) - (pb[i] || 0); if (d) return d; }
  return 0;
}
async function checkUpdate(silent) {
  if (IS_PWA) return checkPwaUpdate(silent);
  const cur = currentVersion();
  if (!silent) busy('Frissítés keresése…');
  try {
    const url = `https://raw.githubusercontent.com/${UPDATE_REPO}/${UPDATE_BRANCH}/download/version.json?t=${Date.now()}`;
    const r = await fetch(url, { cache: 'no-store' });
    if (!r.ok) throw new Error('A frissítési információ nem érhető el (HTTP ' + r.status + ').');
    const info = await r.json();
    S.settings.lastUpdateCheck = Date.now(); saveSettings();
    busy(null);
    const newer = (info.versionCode && cur.code) ? info.versionCode > cur.code : cmpVer(info.version, cur.name) > 0;
    if (!newer) { if (!silent) toast(`A legfrissebb verziót használod (${cur.name}).`); return; }
    const apk = info.apk || `https://github.com/${UPDATE_REPO}/raw/${UPDATE_BRANCH}/download/dwg-mobile.apk`;
    const go = await modal('Új verzió érhető el', `<p>Telepített: <b>${esc(cur.name)}</b><br>Elérhető: <b>${esc(info.version)}</b></p>${info.notes ? `<p class="muted">${esc(info.notes).replace(/\n/g, '<br>')}</p>` : ''}<p class="muted">A frissítést a böngésző tölti le; a meglévő alkalmazást írja felül, a rajzaid és beállításaid megmaradnak.</p>`,
      [{ label: 'Később', value: null }, { label: 'Frissítés', value: 'dl', primary: true }]);
    if (go === 'dl') installUpdate(apk);
  } catch (e) {
    busy(null);
    if (!silent) modal('Frissítés keresése', `<p>${esc(e.message || e)}</p><p class="muted">Ellenőrizd az internetkapcsolatot.</p>`, [{ label: 'OK', value: 1 }]);
  }
}

/** Frissítés: az új telepítőt a böngésző tölti le (az app maga nem telepít más csomagot – ez a Play Protect miatt fontos). */
async function installUpdate(apk) {
  await modal('Frissítés letöltése', `<p>A böngésző most letölti az új verziót (<b>dwg-mobile.apk</b>).</p>
    <ol style="padding-left:20px;margin:6px 0"><li>Várd meg, amíg a letöltés befejeződik.</li><li>Koppints a letöltött fájlra (értesítés vagy Letöltések).</li><li>Válaszd a <b>Frissítés</b> / <b>Telepítés</b> lehetőséget.</li></ol>
    <p class="muted">A rajzaid és beállításaid megmaradnak. Ha a böngésző először engedélyt kér az ismeretlen alkalmazások telepítéséhez, azt a böngészőnek kell megadni, nem a DWG Mobile-nak.</p>`, [{ label: 'Letöltés indítása', value: 1, primary: true }]);
  openUrl(apk);
}

// ---------------- webes változat (PWA): offline gyorsítótár és frissítés ----------------
let swReg = null;
async function checkPwaUpdate(silent) {
  if (!swReg) { if (!silent) toast(`Verzió: ${APP_VERSION}`); return; }
  if (!silent) busy('Frissítés keresése…');
  try { await swReg.update(); } catch (_) {}
  busy(null);
  if (swReg.waiting || swReg.installing) offerReload();
  else if (!silent) toast(`A legfrissebb verziót használod (${APP_VERSION}).`);
}
async function offerReload() {
  const w = swReg && (swReg.waiting || swReg.installing);
  const go = await modal('Új verzió', '<p>Letöltődött a DWG Mobile új verziója. Újraindítod most?</p><p class="muted">A nem mentett módosítások elvesznek – előbb ments, ha kell.</p>', [{ label: 'Később', value: null }, { label: 'Újraindítás', value: 'go', primary: true }]);
  if (go !== 'go') return;
  if (w) w.postMessage('skipWaiting');
  setTimeout(() => location.reload(), 400);
}
if (IS_PWA && 'serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  navigator.serviceWorker.register('sw.js').then((reg) => {
    swReg = reg;
    reg.addEventListener('updatefound', () => {
      const nw = reg.installing;
      if (!nw) return;
      nw.addEventListener('statechange', () => { if (nw.state === 'installed' && navigator.serviceWorker.controller) offerReload(); });
    });
  }).catch((e) => console.warn('Service worker:', e));
}
// iPhone-on a .dwg/.dxf típust a fájlválasztó nem mindig ismeri: ott minden fájl választható
if (IS_IOS) $('#fileInput').removeAttribute('accept');

// ---------------- gombok ----------------
$('#btnMenu').onclick = () => { $('#drawer').hidden = false; };
$('#drawer').addEventListener('click', async (e) => {
  if (e.target.id === 'drawer') { $('#drawer').hidden = true; return; }
  const b = e.target.closest('[data-menu]'); if (!b) return;
  $('#drawer').hidden = true;
  const needDw = ['save', 'saveas', 'search', 'layers', 'info', 'kml', 'gps', 'gpsavg', 'crs'];
  if (needDw.includes(b.dataset.menu) && !S.dw) { toast('Nincs megnyitott rajz.'); return; }
  switch (b.dataset.menu) {
    case 'open': if (await guardDirty()) { S.dirty = false; updateTitle(); openFile(); } break;
    case 'new': newDrawing(); break;
    case 'recent': showRecent(); break;
    case 'save': saveQuick(); break;
    case 'saveas': saveAs(); break;
    case 'search': showSearch(); break;
    case 'layers': showLayers(); break;
    case 'info': showInfo(); break;
    case 'theme': toggleTheme(); break;
    case 'settings': showSettings(); break;
    case 'help': showHelp(); break;
    case 'photo': togglePhoto(); break;
    case 'earth': openGoogle('earth'); break;
    case 'gmaps': openGoogle('maps'); break;
    case 'kml': showKmlExport(); break;
    case 'nav': navigateTo(); break;
    case 'afl': aflUi.start(); break;
    case 'weather': showWeather(); break;
    case 'gnss': showGnss(false); break;
    case 'crs': showCrs(); break;
    case 'gps': gpsToggle(); break;
    case 'gpsavg': showGpsAvg(); break;
    case 'photo-geo': takeGeoPhoto(); break;
    case 'photo-list': showPhotos(); break;
    case 'update': checkUpdate(false); break;
  }
});
$('#btnPhoto').onclick = () => togglePhoto();
$('#btnWelcomeOpen').onclick = openFile;
$('#btnWelcomeNew').onclick = newDrawing;
$('#btnUndo').onclick = () => undoRedo(true);
$('#btnRedo').onclick = () => undoRedo(false);
$('#btnExtents').onclick = () => { if (S.dw) { R.zoomExtents(); fullRender(); } };
$('#btnLayers').onclick = showLayers;
$('#toolbar').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.tool) setTool(b.dataset.tool);
  else if (b.dataset.toggle) {
    const k = b.dataset.toggle;
    S[k] = !S[k];
    b.classList.toggle('on', S[k]);
    toast({ snap: 'Tárgyraszter', ortho: 'Ortho mód', multi: 'Többes kijelölés' }[k] + (S[k] ? ' be' : ' ki'), 1200);
  }
});

document.addEventListener('keydown', (e) => {
  if (e.target.matches('input,textarea,select')) return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); undoRedo(!e.shiftKey); }
  else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); undoRedo(false); }
  else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); saveQuick(); }
  else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'o') { e.preventDefault(); openFile(); }
  else if (e.key === 'Delete' && R.selected.size) deleteSelected();
  else if (e.key === 'Escape') window.__native.onBack();
});

window.addEventListener('resize', () => {
  const c = S.dw ? R.toWorld(R.W / 2, R.H / 2) : null;
  R.resize();
  if (c) { R.view.cx = c[0]; R.view.cy = c[1]; }
  fullRender();
});

// tesztekhez / hibakereséshez
window.__cad = { requestRender, S, R, BM, setPhoto, checkUpdate, loadBytes, undoRedo, setTool, toolPoint, saveAs, dxfBytes, deleteSelected, showLayers, showProps, showSearch };

applyIcons();
$('#verLabel').textContent = 'Verzió: ' + currentVersion().name;
if (Date.now() - (S.settings.lastUpdateCheck || 0) > 20 * 3600 * 1000) setTimeout(() => checkUpdate(true), 4000);
R.resize();
fullRender();
showCoords();
if (native && native.ready) native.ready();
