// Háttérszál: DWG <-> DXF átalakítás (acad-ts, tartalék: LibreDWG WebAssembly).
import { DwgReader, DwgWriter, DxfReader, DxfWriter, ACadVersion, XY, XYZ } from '../vendor/acad-ts.min.js';
// Megjegyzés: a vendor/acad-ts.min.js DWG-írójának _writeEntity metódusa kapott egy kis burkolót:
// ha globalThis.__dwgSkip egy tömb, a hibás elemet kihagyja és ide gyűjti (lásd writeDwgSafe).

function versionName(v) {
  if (typeof v === 'string') return v;
  return ACadVersion[v] || String(v);
}

function docToDxfText(doc) {
  const parts = [];
  const sink = { write: s => parts.push(s), flush() {}, close() {}, dispose() {} };
  const w = new DxfWriter(sink, doc);
  w.write();
  return parts.join('');
}

/** Minden elem (modelltér, papírtér, blokkok) bejárása. */
function* allEntities(doc) {
  const seen = new Set();
  for (const br of doc.blockRecords) {
    for (const e of br.entities) { if (!seen.has(e)) { seen.add(e); yield e; } }
  }
  for (const e of doc.entities) if (!seen.has(e)) { seen.add(e); yield e; }
}
const isVec = (v) => v && Number.isFinite(v.x) && Number.isFinite(v.y);

/** Az acad-ts DWG-írót összeomlasztó, de javítható adatok rendbetétele. */
function fixDocForDwg(doc, notes) {
  // fejléc: nem létező aktuális méretstílus / szövegstílus / réteg / vonaltípus hivatkozása
  const has = (coll, name) => { if (!name) return true; for (const x of coll) if (x.name && x.name.toLowerCase() === String(name).toLowerCase()) return true; return false; };
  const first = (coll, pref) => { let f = null; for (const x of coll) { if (x.name === pref) return x.name; if (!f) f = x.name; } return f; };
  const h = doc.header;
  const fixName = (prop, coll, pref) => {
    try { if (!has(coll, h[prop])) { const n = first(coll, pref); if (n) { notes.push(`Fejléc: ${prop} „${h[prop]}” nem létezik → ${n}`); h[prop] = n; } } } catch (_) {}
  };
  fixName('currentDimensionStyleName', doc.dimensionStyles, 'Standard');
  fixName('dimensionTextStyleName', doc.textStyles, 'Standard');
  fixName('currentTextStyleName', doc.textStyles, 'Standard');
  fixName('currentLayerName', doc.layers, '0');
  // takarás (WIPEOUT) és kép (IMAGE): az olvasó nem jegyzi meg a vágókeret típusát
  let fixedImg = 0;
  for (const e of allEntities(doc)) {
    if (!Array.isArray(e.clipBoundaryVertices) || e.clipType === undefined) continue;
    const v = e.clipBoundaryVertices.filter(isVec);
    if (v.length >= 3) { if (e.clipType !== 2) { e.clipType = 2; fixedImg++; } }
    else if (v.length === 2) { e.clipType = 1; }
    else { e.clipBoundaryVertices.length = 0; e.clipBoundaryVertices.push(new XY(-0.5, -0.5), new XY(0.5, 0.5)); e.clipType = 1; fixedImg++; }
    if (v.length >= 2 && v.length !== e.clipBoundaryVertices.length) { e.clipBoundaryVertices.length = 0; e.clipBoundaryVertices.push(...v); }
    for (const k of ['insertPoint', 'uVector', 'vVector']) if (e[k] && !Number.isFinite(e[k].x)) e[k] = k === 'insertPoint' ? new XYZ(0, 0, 0) : k === 'uVector' ? new XYZ(1, 0, 0) : new XYZ(0, 1, 0);
    if (e.size && !Number.isFinite(e.size.x)) e.size = new XY(1, 1);
  }
  if (fixedImg) notes.push(`${fixedImg} takarás/kép vágókerete javítva`);
}

function removeEntity(e) {
  const o = e.owner;
  for (const coll of [o && o.entities, o && o.attributes, o && o.vertices]) {
    if (coll && typeof coll.remove === 'function') { try { coll.remove(e); return true; } catch (_) {} }
  }
  return false;
}

/** DWG írás: előbb javítás, majd ha egy elem mégis hibát okoz, azt kihagyja (és jelzi), a többi megmarad. */
function writeDwgSafe(doc, note, notes) {
  fixDocForDwg(doc, notes);
  let lastErr;
  try { return { out: DwgWriter.writeToBuffer(doc, null, note), skipped: [] }; } catch (e) { lastErr = e; }
  const skipped = [];
  for (let pass = 0; pass < 4; pass++) {
    const bad = [];
    globalThis.__dwgSkip = bad;
    try { DwgWriter.writeToBuffer(doc, null, () => {}); } catch (_) {} finally { globalThis.__dwgSkip = null; }
    if (!bad.length) break;
    for (const [e, err] of bad) {
      const target = (e.owner && e.owner.constructor && /Polyline/.test(e.owner.constructor.name)) ? e.owner : e;
      if (removeEntity(target)) skipped.push({ type: target.constructor.name, handle: target.handle, err: err && err.message });
    }
    try { return { out: DwgWriter.writeToBuffer(doc, null, note), skipped }; } catch (e) { lastErr = e; }
  }
  throw lastErr;
}

let libredwg = null;
async function libreDwgToDxf(bytes) {
  if (!libredwg) {
    const mod = await import('../vendor/libredwg/libredwg-web.js');
    const base = new URL('../vendor/libredwg/', import.meta.url).href;
    libredwg = await (mod.default || mod.createModule)({ locateFile: (p) => base + p, print: () => {}, printErr: () => {} });
  }
  const inp = '/in.dwg', out = '/out.dxf';
  libredwg.FS.writeFile(inp, bytes);
  try {
    const err = libredwg.dwg_write_dxf(inp, out);
    if (!libredwg.FS.analyzePath(out, false).exists) throw new Error('LibreDWG hibakód: ' + err);
    const data = libredwg.FS.readFile(out);
    if (!data.length) throw new Error('LibreDWG: üres kimenet (hibakód ' + err + ')');
    return data;
  } finally {
    try { libredwg.FS.unlink(inp); } catch (_) {}
    try { libredwg.FS.unlink(out); } catch (_) {}
  }
}

self.onmessage = async (ev) => {
  const { id, cmd } = ev.data;
  const notes = [];
  const note = (s, e) => { if (e && e.message && notes.length < 50) notes.push(e.message); };
  try {
    if (cmd === 'dwg2dxf') {
      const bytes = ev.data.bytes;
      let primaryErr = null;
      try {
        const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
        const doc = DwgReader.readFromStream(ab, note);
        const text = docToDxfText(doc);
        self.postMessage({ id, ok: true, text, version: versionName(doc.header.version), engine: 'acad-ts', notes });
        return;
      } catch (e) {
        primaryErr = e;
      }
      // tartalék motor
      const data = await libreDwgToDxf(bytes);
      self.postMessage({ id, ok: true, bytes: data, engine: 'LibreDWG', notes: ['Elsődleges olvasó hibája: ' + (primaryErr && primaryErr.message)] }, [data.buffer]);
    } else if (cmd === 'bindxf2dxf') {
      const doc = DxfReader.readFromStream(ev.data.bytes, note);
      const text = docToDxfText(doc);
      self.postMessage({ id, ok: true, text, notes });
    } else if (cmd === 'dxf2dwg') {
      const doc = DxfReader.readFromStream(ev.data.bytes, note);
      const target = ev.data.version;
      if (target && ACadVersion[target] !== undefined) doc.header.version = ACadVersion[target];
      const { out, skipped } = writeDwgSafe(doc, note, notes);
      self.postMessage({ id, ok: true, bytes: out, notes, skipped }, [out.buffer]);
    } else {
      throw new Error('Ismeretlen parancs: ' + cmd);
    }
  } catch (e) {
    self.postMessage({ id, ok: false, error: (e && e.message) || String(e), notes });
  }
};
export { writeDwgSafe, fixDocForDwg };
