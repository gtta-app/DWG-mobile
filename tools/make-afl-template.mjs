// AFL sablon készítése egy kitöltött AFL rajzból: megtartja a fejlécet, táblákat, a
// névvel ellátott blokkokat (keret, falak, csőjelek…) és a stílusokat, a rajzelemeket
// és a méretezések névtelen blokkjait (*D…) eltávolítja.
// Használat: node tools/make-afl-template.mjs AFL.dxf web/templates/afl_sablon.dxf
import fs from 'node:fs';
import { decodeDxfBytes, parseDxf, writeDxf, encodeText, groupEntities, getStr } from '../web/js/dxf.js';

const [src, dst] = process.argv.slice(2);
const { text, encoding } = decodeDxfBytes(new Uint8Array(fs.readFileSync(src)));
const doc = parseDxf(text);
const sec = (n) => doc.sections.find(s => s.name === n);
const removed = new Set();
const h = (raw) => getStr(raw, 5);

// 1) rajzelemek törlése (modelltér; papírtér-nézetablakok nincsenek benne)
const ents = sec('ENTITIES');
for (const e of ents.entities) { removed.add(h(e.raw)); for (const s of e.subs || []) removed.add(h(s)); }
ents.entities = [];

// 2) névtelen méretezés-blokkok és nem használt egyedi blokkok törlése
const blocks = sec('BLOCKS');
const dropName = (n) => /^\*D\d+$/i.test(n) || /^\*U\d+$/i.test(n) || /^zw\$/i.test(n);
const dropBlockNames = new Set();
blocks.blocks = blocks.blocks.filter(b => {
  const n = getStr(b.head, 2);
  if (!dropName(n)) return true;
  dropBlockNames.add(n.toUpperCase());
  removed.add(h(b.head)); removed.add(h(b.tail));
  for (const e of b.entities) { removed.add(h(e.raw)); for (const s of e.subs || []) removed.add(h(s)); }
  return false;
});

// 3) BLOCK_RECORD bejegyzések törlése a TABLES-ből
const tables = sec('TABLES');
{
  const recs = groupEntities(tables.pairs, 0, tables.pairs.length);
  const out = [];
  for (const r of recs) {
    if (r.raw[0][1].trim() === 'BLOCK_RECORD' && dropBlockNames.has(getStr(r.raw, 2).toUpperCase())) { removed.add(h(r.raw)); continue; }
    out.push(...r.raw);
  }
  // a BLOCK_RECORD tábla darabszáma (70) – nem kötelező pontos, de igazítjuk
  tables.pairs = out;
}

// 4) OBJECTS: a törölt elemekhez tartozó objektumok (szótárak stb.) törlése, hivatkozások takarítása
const objs = sec('OBJECTS');
let list = groupEntities(objs.pairs, 0, objs.pairs.length);
for (let changed = true; changed;) {
  changed = false;
  list = list.filter(o => {
    const owner = o.raw.find(p => p[0] === 330);
    if (owner && removed.has(owner[1].trim())) { removed.add(h(o.raw)); changed = true; return false; }
    return true;
  });
}
for (const o of list) {
  const t = o.raw[0][1].trim();
  const raw = o.raw;
  const keep = [];
  for (let i = 0; i < raw.length; i++) {
    const [c, v] = raw[i];
    // szótárbejegyzés: 3 = név, utána 350/360 = handle
    if (c === 3 && raw[i + 1] && (raw[i + 1][0] === 350 || raw[i + 1][0] === 360) && removed.has(raw[i + 1][1].trim())) { i++; continue; }
    if (t === 'SORTENTSTABLE' && c === 331 && removed.has(v.trim())) { if (raw[i + 1] && raw[i + 1][0] === 5) i++; continue; }
    // XRECORD adatában lévő hivatkozás törölt elemre
    if (t === 'XRECORD' && (c === 330 || c === 340 || c === 350 || c === 360) && i > 5 && removed.has(v.trim()) && !raw.slice(0, i).every(q => q[0] !== 100)) continue;
    // a rajzoló gépén lévő fájl útvonala ne kerüljön a sablonba
    if (t === 'XRECORD' && c === 303 && /[\\/]/.test(v)) { keep.push([c, '']); continue; }
    keep.push(raw[i]);
  }
  o.raw = keep;
}
objs.pairs = list.flatMap(o => o.raw);

// 5) {ACAD_REACTORS} hivatkozások törölt elemekre: kivesszük (objektumok, táblák, blokkfejek)
const dropReactors = (raw) => {
  const out = []; let inR = false;
  for (const pr of raw) {
    if (pr[0] === 102 && pr[1].trim() === '{ACAD_REACTORS') inR = true;
    else if (pr[0] === 102 && pr[1].trim() === '}') inR = false;
    else if (inR && pr[0] === 330 && removed.has(pr[1].trim())) continue;
    out.push(pr);
  }
  return out;
};
objs.pairs = dropReactors(objs.pairs);
tables.pairs = dropReactors(tables.pairs);
for (const b of blocks.blocks) { b.head = dropReactors(b.head); for (const e of b.entities) e.raw = dropReactors(e.raw); }

const out = writeDxf(doc);
fs.writeFileSync(dst, encodeText(out, encoding));
console.log('kész:', dst, (fs.statSync(dst).size / 1024).toFixed(0), 'kB; törölt handle:', removed.size, 'blokk:', dropBlockNames.size);
