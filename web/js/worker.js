// Háttérszál: DWG <-> DXF átalakítás (acad-ts, tartalék: LibreDWG WebAssembly).
import { DwgReader, DwgWriter, DxfReader, DxfWriter, ACadVersion } from '../vendor/acad-ts.min.js';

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
      const out = DwgWriter.writeToBuffer(doc, null, note);
      self.postMessage({ id, ok: true, bytes: out, notes }, [out.buffer]);
    } else {
      throw new Error('Ismeretlen parancs: ' + cmd);
    }
  } catch (e) {
    self.postMessage({ id, ok: false, error: (e && e.message) || String(e), notes });
  }
};
