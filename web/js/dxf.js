// DXF beolvasás és kiírás veszteségmentes módon.
// A fájl minden csoportkód-párja megmarad; csak a módosított/új entitások
// kerülnek újragenerálásra, minden más szó szerint íródik vissza.

const CODEPAGES = {
  ANSI_874: 'windows-874', ANSI_932: 'shift_jis', ANSI_936: 'gbk', ANSI_949: 'euc-kr',
  ANSI_950: 'big5', ANSI_1250: 'windows-1250', ANSI_1251: 'windows-1251',
  ANSI_1252: 'windows-1252', ANSI_1253: 'windows-1253', ANSI_1254: 'windows-1254',
  ANSI_1255: 'windows-1255', ANSI_1256: 'windows-1256', ANSI_1257: 'windows-1257',
  ANSI_1258: 'windows-1258', ISO8859_1: 'iso-8859-1', ISO8859_2: 'iso-8859-2',
  DOS850: 'ibm850', DOS852: 'ibm852', DOS866: 'ibm866',
};

export function isBinaryDxf(bytes) {
  const sig = 'AutoCAD Binary DXF';
  if (bytes.length < sig.length) return false;
  for (let i = 0; i < sig.length; i++) if (bytes[i] !== sig.charCodeAt(i)) return false;
  return true;
}

export function isDwg(bytes) {
  return bytes.length > 6 && bytes[0] === 0x41 && bytes[1] === 0x43 && bytes[2] >= 0x30 && bytes[2] <= 0x39; // "AC10xx"
}

function headerValue(latin, name) {
  const i = latin.indexOf(name);
  if (i < 0) return null;
  const rest = latin.slice(i + name.length, i + name.length + 200).split(/\r?\n/);
  // rest[0] = '' (sorvég), rest[1] = kód, rest[2] = érték
  return rest[2] != null ? rest[2].trim() : null;
}

/** Bájtok -> szöveg; visszaadja a használt kódolást is (mentéshez). */
export function decodeDxfBytes(bytes) {
  let start = 0;
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return { text: new TextDecoder('utf-8').decode(bytes.subarray(3)), encoding: 'utf-8', bom: true };
  }
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, Math.min(bytes.length, 200000)));
  const ver = headerValue(head, '$ACADVER') || 'AC1009';
  const cp = (headerValue(head, '$DWGCODEPAGE') || 'ANSI_1252').toUpperCase();
  if (ver >= 'AC1021') {
    return { text: new TextDecoder('utf-8').decode(bytes.subarray(start)), encoding: 'utf-8' };
  }
  // Sok program régi verzióval is UTF-8-at ír: ha érvényes UTF-8 és van benne ékezet, az nyer.
  try {
    const t = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    if (/[^\x00-\x7f]/.test(t)) return { text: t, encoding: 'utf-8' };
  } catch (_) { /* nem UTF-8 */ }
  const enc = CODEPAGES[cp] || 'windows-1252';
  try {
    return { text: new TextDecoder(enc).decode(bytes), encoding: enc };
  } catch (_) {
    return { text: new TextDecoder('windows-1252').decode(bytes), encoding: 'windows-1252' };
  }
}

const encoderCache = {};
/** Szöveg -> bájtok a megadott kódolásban (egybájtos kódlapokhoz saját táblával). */
export function encodeText(text, encoding) {
  if (!encoding || encoding === 'utf-8') return new TextEncoder().encode(text);
  let map = encoderCache[encoding];
  if (!map) {
    map = new Map();
    try {
      const dec = new TextDecoder(encoding);
      for (let b = 0; b < 256; b++) {
        const ch = dec.decode(new Uint8Array([b]));
        if (ch.length === 1 && ch !== '�' && !map.has(ch.charCodeAt(0))) map.set(ch.charCodeAt(0), b);
      }
    } catch (_) {
      return new TextEncoder().encode(text);
    }
    encoderCache[encoding] = map;
  }
  const out = new Uint8Array(text.length * 8);
  let n = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0);
    if (cp < 128) { out[n++] = cp; continue; }
    const b = map.get(cp);
    if (b !== undefined) { out[n++] = b; continue; }
    const esc = '\\U+' + cp.toString(16).toUpperCase().padStart(4, '0');
    for (let i = 0; i < esc.length; i++) out[n++] = esc.charCodeAt(i);
  }
  return out.subarray(0, n);
}

/** Szöveg -> [kód, érték] párok listája. */
export function tokenize(text) {
  const lines = text.split(/\r\n|\n|\r/);
  const pairs = [];
  const n = lines.length - 1;
  for (let i = 0; i < n; i += 2) {
    const code = parseInt(lines[i], 10);
    if (Number.isNaN(code)) {
      // hibás sor: próbáljuk átugrani
      i -= 1;
      continue;
    }
    pairs.push([code, lines[i + 1]]);
  }
  return pairs;
}

/** Párlistát entitásokra bont (0-s kódonként); POLYLINE/INSERT al-elemeit összefogja. */
export function groupEntities(pairs, start, end) {
  const out = [];
  let i = start;
  while (i < end) {
    if (pairs[i][0] !== 0) { i++; continue; }
    let j = i + 1;
    while (j < end && pairs[j][0] !== 0) j++;
    const raw = pairs.slice(i, j);
    const type = raw[0][1].trim();
    const ent = { raw, subs: null };
    i = j;
    const hasAttribs = type === 'INSERT' && raw.some(p => p[0] === 66 && parseInt(p[1], 10) === 1);
    if (type === 'POLYLINE' || hasAttribs) {
      ent.subs = [];
      while (i < end) {
        const t = pairs[i][1].trim();
        if (pairs[i][0] !== 0 || (t !== 'VERTEX' && t !== 'ATTRIB' && t !== 'SEQEND')) break;
        let k = i + 1;
        while (k < end && pairs[k][0] !== 0) k++;
        ent.subs.push(pairs.slice(i, k));
        i = k;
        if (t === 'SEQEND') break;
      }
    }
    out.push(ent);
  }
  return out;
}

/**
 * A teljes DXF-et szekciókra bontja.
 * doc.sections: [{ name, pairs }] – az ENTITIES és BLOCKS szekció strukturáltan.
 */
export function parseDxf(text) {
  const pairs = tokenize(text);
  const sections = [];
  let i = 0;
  const n = pairs.length;
  while (i < n) {
    const [c, v] = pairs[i];
    if (c === 0 && v.trim() === 'SECTION') {
      const name = (pairs[i + 1] && pairs[i + 1][1] || '').trim();
      let j = i + 2;
      while (j < n && !(pairs[j][0] === 0 && pairs[j][1].trim() === 'ENDSEC')) j++;
      const sec = { name };
      if (name === 'ENTITIES') {
        sec.entities = groupEntities(pairs, i + 2, j);
      } else if (name === 'BLOCKS') {
        sec.blocks = parseBlocks(pairs, i + 2, j);
      } else {
        sec.pairs = pairs.slice(i + 2, j);
      }
      sections.push(sec);
      i = j + 1;
    } else if (c === 0 && v.trim() === 'EOF') {
      break;
    } else {
      i++;
    }
  }
  if (!sections.some(s => s.name === 'ENTITIES')) {
    sections.push({ name: 'ENTITIES', entities: [] });
  }
  return { sections };
}

function parseBlocks(pairs, start, end) {
  const blocks = [];
  let i = start;
  while (i < end) {
    if (pairs[i][0] === 0 && pairs[i][1].trim() === 'BLOCK') {
      let j = i + 1;
      while (j < end && pairs[j][0] !== 0) j++;
      const head = pairs.slice(i, j);
      let k = j;
      while (k < end && !(pairs[k][0] === 0 && pairs[k][1].trim() === 'ENDBLK')) k++;
      const entities = groupEntities(pairs, j, k);
      let m = k + 1;
      while (m < end && pairs[m][0] !== 0) m++;
      const tail = pairs.slice(k, m);
      blocks.push({ head, entities, tail });
      i = m;
    } else {
      i++;
    }
  }
  return blocks;
}

function fmtCode(c) {
  const s = String(c);
  return s.length >= 3 ? s : ('   ' + s).slice(-3);
}

function writePairs(out, pairs) {
  for (let i = 0; i < pairs.length; i++) {
    out.push(fmtCode(pairs[i][0]), pairs[i][1]);
  }
}

export function writeEntity(out, ent) {
  writePairs(out, ent.raw);
  if (ent.subs) for (const s of ent.subs) writePairs(out, s);
}

/** Dokumentum -> DXF szöveg. */
export function writeDxf(doc) {
  const out = [];
  for (const sec of doc.sections) {
    out.push('  0', 'SECTION', '  2', sec.name);
    if (sec.entities) {
      for (const e of sec.entities) if (!e.deleted) writeEntity(out, e);
    } else if (sec.blocks) {
      for (const b of sec.blocks) {
        writePairs(out, b.head);
        for (const e of b.entities) if (!e.deleted) writeEntity(out, e);
        writePairs(out, b.tail);
      }
    } else {
      writePairs(out, sec.pairs);
    }
    out.push('  0', 'ENDSEC');
  }
  out.push('  0', 'EOF', '');
  return out.join('\r\n');
}

// ---- segédfüggvények a párlistákhoz ----
export function getVal(raw, code, def) {
  for (let i = 1; i < raw.length; i++) if (raw[i][0] === code) return raw[i][1];
  return def;
}
export function getNum(raw, code, def = 0) {
  for (let i = 1; i < raw.length; i++) {
    if (raw[i][0] === code) {
      const v = parseFloat(raw[i][1]);
      return Number.isFinite(v) ? v : def;
    }
  }
  return def;
}
export function getStr(raw, code, def = '') {
  const v = getVal(raw, code, undefined);
  return v === undefined ? def : v.trim();
}
export function setVal(raw, code, value, afterCode) {
  for (let i = 1; i < raw.length; i++) {
    if (raw[i][0] === code) { raw[i][1] = String(value); return; }
  }
  // beszúrás: afterCode után vagy a 8-as (réteg) után
  let pos = -1;
  const anchors = afterCode != null ? [afterCode, 8] : [8];
  for (const a of anchors) {
    for (let i = 1; i < raw.length; i++) if (raw[i][0] === a) { pos = i + 1; break; }
    if (pos >= 0) break;
  }
  if (pos < 0) pos = raw.length;
  raw.splice(pos, 0, [code, String(value)]);
}
export function removeCode(raw, code) {
  for (let i = raw.length - 1; i >= 1; i--) if (raw[i][0] === code) raw.splice(i, 1);
}

export function fmtNum(v) {
  if (!Number.isFinite(v)) return '0';
  let s = (Math.round(v * 1e9) / 1e9).toString();
  if (s.includes('e')) s = v.toFixed(12);
  return s;
}

export const NEW_DRAWING_DXF = [
  '0', 'SECTION', '2', 'HEADER',
  '9', '$ACADVER', '1', 'AC1009',
  '9', '$HANDLING', '70', '1',
  '9', '$HANDSEED', '5', '100',
  '9', '$INSUNITS', '70', '6',
  '0', 'ENDSEC',
  '0', 'SECTION', '2', 'TABLES',
  '0', 'TABLE', '2', 'LTYPE', '70', '1',
  '0', 'LTYPE', '2', 'CONTINUOUS', '70', '0', '3', 'Solid line', '72', '65', '73', '0', '40', '0.0',
  '0', 'ENDTAB',
  '0', 'TABLE', '2', 'LAYER', '70', '1',
  '0', 'LAYER', '2', '0', '70', '0', '62', '7', '6', 'CONTINUOUS',
  '0', 'ENDTAB',
  '0', 'TABLE', '2', 'STYLE', '70', '1',
  '0', 'STYLE', '2', 'STANDARD', '70', '0', '40', '0.0', '41', '1.0', '50', '0.0', '71', '0', '42', '2.5', '3', 'txt', '4', '',
  '0', 'ENDTAB',
  '0', 'ENDSEC',
  '0', 'SECTION', '2', 'BLOCKS', '0', 'ENDSEC',
  '0', 'SECTION', '2', 'ENTITIES', '0', 'ENDSEC',
  '0', 'EOF', '',
].join('\n');
