import fs from 'fs';
import { DxfReader, DwgReader, DwgWriter, DxfWriter, ACadVersion } from '@node-projects/acad-ts';
import { LibreDwg, Dwg_File_Type } from '@mlightcad/libredwg-web';
const [,, inp, outDwg, outDxf] = process.argv;
const notes = [];
const b = fs.readFileSync(inp);
let t = Date.now();
const doc = DxfReader.readFromStream(new Uint8Array(b), (s, e) => notes.push(e.message));
console.log('dxf read ms', Date.now() - t, 'entities', [...doc.modelSpace.entities].length);
doc.header.version = ACadVersion.AC1032;
t = Date.now();
const dwg = DwgWriter.writeToBuffer(doc, null, (s, e) => notes.push(e.message));
console.log('dwg write ms', Date.now() - t, 'bytes', dwg.length);
fs.writeFileSync(outDwg, dwg);
// read back with acad-ts
const doc2 = DwgReader.readFromStream(dwg.buffer.slice(dwg.byteOffset, dwg.byteOffset + dwg.byteLength), (s, e) => notes.push('R:' + e.message));
console.log('acad-ts dwg reread entities', [...doc2.modelSpace.entities].length);
const parts = [];
const w = new DxfWriter({ write: s => parts.push(s), flush() {}, close() {}, dispose() {} }, doc2);
w.write();
fs.writeFileSync(outDxf, parts.join(''));
console.log('dxf out chars', parts.join('').length);
// independent check with libredwg
const lib = await LibreDwg.create('./node_modules/@mlightcad/libredwg-web/wasm/');
const ptr = lib.dwg_read_data(dwg, Dwg_File_Type.DWG);
const db = lib.convert(ptr);
console.log('libredwg entities', db.entities.length, 'layers', db.tables.LAYER.entries.map(l => l.name).join(','));
console.log('notes', [...new Set(notes)].slice(0, 15));
