import fs from 'fs';
import { decodeDxfBytes, parseDxf, writeDxf, encodeText, tokenize } from '../web/js/dxf.js';
import { Drawing } from '../web/js/model.js';
import { transformEntity, moveMatrix, rotateMatrix, cloneEntity } from '../web/js/edit.js';
for (const f of process.argv.slice(2)) {
  const bytes = new Uint8Array(fs.readFileSync(f));
  let t = Date.now();
  const { text, encoding } = decodeDxfBytes(bytes);
  const doc = parseDxf(text);
  const dw = new Drawing(doc, {});
  const types = {};
  let prims = 0, nobbox = 0;
  for (const e of dw.entities) { types[e.geo.type] = (types[e.geo.type] || 0) + 1; prims += e.geo.prims.length; if (!e.geo.bbox) nobbox++; }
  console.log(f, encoding, dw.version, 'ms', Date.now() - t, 'ents', dw.entities.length, 'prims', prims, 'nobbox', nobbox, JSON.stringify(types));
  console.log(' layers', [...dw.layers.keys()].join(','), 'ext', dw.extents().map(v => v.toFixed(1)).join(','));
  const texts = dw.entities.flatMap(e => e.geo.prims.filter(p => p.k === 3).map(p => p.str)).slice(0, 4);
  console.log(' texts', texts);
  // round-trip
  const out = writeDxf(doc);
  const a = tokenize(text).map(p => p[0] + '|' + p[1].trim()), b = tokenize(out).map(p => p[0] + '|' + p[1].trim());
  let diff = a.length !== b.length; for (let i = 0; i < a.length && !diff; i++) if (a[i] !== b[i]) { diff = true; console.log(' diff at', i, a[i], b[i]); }
  console.log(' roundtrip identical:', !diff, a.length, b.length);
  const enc = encodeText(out, encoding);
  const back = decodeDxfBytes(enc);
  console.log(' re-decode same:', back.text === out);
  // edits
  const ins = dw.entities.find(e => e.geo.type === 'INSERT');
  const before = ins.geo.bbox.slice();
  transformEntity(dw, ins, moveMatrix(10, 5), 0); dw.derive(ins);
  console.log(' move bbox', before.map(v=>v.toFixed(2)).join(','), '->', ins.geo.bbox.map(v=>v.toFixed(2)).join(','));
  transformEntity(dw, ins, rotateMatrix(0, 0, Math.PI / 2), Math.PI / 2); dw.derive(ins);
  console.log(' rot bbox ->', ins.geo.bbox.map(v=>v.toFixed(2)).join(','));
  const c = cloneEntity(dw, ins);
  console.log(' clone handle', c.geo.handle, 'subs', c.subs.length, c.subs[0].filter(p=>p[0]===330||p[0]===5).map(p=>p.join(':')).join(' '));
  dw.makeLine(0,0,10,10); dw.makePolyline([0,0,1,0,1,1],true); dw.makeText(0,0,2,'Új szöveg ő'); dw.ensureLayer('ÚJ_RÉTEG', 3);
  dw.prepareSave();
  const out2 = writeDxf(doc);
  fs.writeFileSync(f.replace('.dxf', '_edited.dxf').replace('samples/', '/tmp/claude-0/s/290825061203/scratchpad/'), encodeText(out2, encoding));
}
