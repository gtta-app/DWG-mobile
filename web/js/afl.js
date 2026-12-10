// AFL – aknafelvételi lap rajzolása táblázatos adatokból.
// A lapot a Mátra-Phone AFL sablon blokkjaiból építi fel (_A4_LAP, _A4_KER, _A4_OLDA…D,
// _AKNA_AD, _A4_CSOA…D, _CSO_IRA, _CSO_D2/D3/D4, _CSO_FV, _CSO_FV1, _KAB_D2/D3/D4),
// a rétegek és stílusok a sablonéi. Egy lap 210×297 egység (mm), bal alsó sarka az origó.
import { getStr, getNum, fmtNum } from './dxf.js';
import { entType } from './model.js';

export const AFL_APP = 'DWGMOBILE_AFL';
export const AFL_REQUIRED = ['_A4_LAP', '_A4_KER', '_A4_OLDA', '_A4_OLDB', '_A4_OLDC', '_A4_OLDD', '_AKNA_AD', '_CSO_D3', '_KAB_D3'];
export const SHEET_W = 210, SHEET_H = 297, SHEET_STEP = 260;
export const WALLS = ['A', 'B', 'C', 'D'];
const CLOCKWISE = ['A', 'D', 'B', 'C']; // a lapon: fent, jobbra, lent, balra
const COMPASS = ['É', 'K', 'D', 'Ny'];
const D2R = Math.PI / 180;

// ---------------- adatmodell ----------------
export function emptyAfl() {
  const wall = () => ({ irany: '', from: 'L', len: '', u1: '', u2: '', d1: '', d2: '', cols: '', ducts: [] });
  return {
    v: 1,
    cim: '', rajzsz: '', lapsz: '', szelvsz: '', sorsz: '',
    akna: { tipus: '', meret: '', melyseg: '', fedlap: '', teher: '', ev: '', eov: '', gps: '' },
    north: 'A',
    walls: { A: wall(), B: wall(), C: wall(), D: wall() },
    cables: [],
  };
}
export function newDuct(prev) {
  return prev ? { d: prev.d, jel: prev.jel, lpe: prev.lpe, lpeD: prev.lpeD, kabel: '', cel: prev.cel || '' }
    : { d: '105', jel: 'm', lpe: 0, lpeD: '32', kabel: '', cel: '' };
}

/** A fal égtája az északi fal alapján (É, K, D, Ny). */
export function wallCompass(north, w) {
  const n = CLOCKWISE.indexOf(north || 'A'), i = CLOCKWISE.indexOf(w);
  return COMPASS[(i - n + 8) % 4];
}
/** A mérés kiinduló sarka égtájjal (pl. „ÉNy”), a falra nézve az aknából. */
export function cornerName(north, w, from) {
  const f = COMPASS.indexOf(wallCompass(north, w));
  const side = COMPASS[(f + (from === 'R' ? 1 : 3)) % 4];
  const a = COMPASS[f], b = side;
  // É/D elöl: ÉNy, ÉK, DNy, DK
  return (a === 'É' || a === 'D') ? a + b : b + a;
}

const num = (v) => { const x = parseFloat(String(v ?? '').replace(',', '.')); return Number.isFinite(x) ? x : null; };
export function parseSize(s) {
  const p = String(s || '').replace(/,/g, '.').split(/[x×*X\s]+/).map(parseFloat).filter(Number.isFinite);
  return { L: p[0] || null, W: p[1] || null, H: p[2] || null };
}

// ---------------- lapok a rajzban ----------------
export function aflReady(dw) { return AFL_REQUIRED.every(n => !!dw.getBlock(n)); }

export function sheets(dw) {
  const out = [];
  for (const e of dw.entities) {
    if (e.deleted || entType(e) !== 'INSERT' || getStr(e.raw, 2).toUpperCase() !== '_A4_LAP') continue;
    if (getStr(e.raw, 67) === '1') continue;
    out.push({ x: getNum(e.raw, 10), y: getNum(e.raw, 20), ent: e, data: readData(e) });
  }
  return out;
}
export function sheetAt(dw, x, y) {
  return sheets(dw).find(s => x >= s.x && x <= s.x + SHEET_W && y >= s.y && y <= s.y + SHEET_H) || null;
}
export function nextOrigin(dw) {
  const ss = sheets(dw);
  if (!ss.length) return [0, 0];
  let best = ss[0];
  for (const s of ss) if (s.x > best.x + 1 || (Math.abs(s.x - best.x) < 1 && s.y > best.y)) best = s;
  return [best.x + SHEET_STEP, best.y];
}
function readData(ent) {
  const r = ent.raw;
  const i = r.findIndex(p => p[0] === 1001 && p[1].trim() === AFL_APP);
  if (i < 0) return null;
  let s = '';
  for (let j = i + 1; j < r.length && r[j][0] !== 1001; j++) if (r[j][0] === 1000) s += r[j][1];
  try { return JSON.parse(s); } catch (_) { return null; }
}
/** A lap minden eleme (a lap téglalapjába eső középpontú entitások). */
export function sheetEntities(dw, sh) {
  const x0 = sh.x - 1, y0 = sh.y - 1, x1 = sh.x + SHEET_W + 1, y1 = sh.y + SHEET_H + 1;
  return dw.entities.filter(e => {
    if (e.deleted || !e.geo || !e.geo.bbox || e.geo.paper) return false;
    const b = e.geo.bbox; const cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2;
    return cx >= x0 && cx <= x1 && cy >= y0 && cy <= y1;
  });
}

// ---------------- táblák kiegészítése ----------------
function tableRange(dw, name) {
  const p = dw.tables.pairs;
  let start = -1;
  for (let i = 0; i < p.length; i++) {
    if (p[i][0] === 0 && p[i][1].trim() === 'TABLE' && p[i + 1] && p[i + 1][1].trim() === name) start = i;
    else if (start >= 0 && p[i][0] === 0 && p[i][1].trim() === 'ENDTAB') {
      let h = null;
      for (let j = start + 1; j < i && p[j][0] !== 0; j++) if (p[j][0] === 5) h = p[j][1].trim();
      return { start, end: i, handle: h };
    }
  }
  return null;
}
function hasRecord(dw, table, name) {
  const p = dw.tables.pairs, t = tableRange(dw, table);
  if (!t) return false;
  for (let i = t.start; i < t.end; i++) if (p[i][0] === 0 && p[i][1].trim() === table) {
    for (let j = i + 1; j < t.end && p[j][0] !== 0; j++) if (p[j][0] === 2 && p[j][1].trim().toUpperCase() === name.toUpperCase()) return true;
  }
  return false;
}
export function ensureAppId(dw, name) {
  if (dw.isR12 || hasRecord(dw, 'APPID', name)) return;
  const t = tableRange(dw, 'APPID');
  if (!t) return;
  const rec = [[0, 'APPID'], [5, dw.newHandle()], [330, t.handle || '0'], [100, 'AcDbSymbolTableRecord'], [100, 'AcDbRegAppTableRecord'], [2, name], [70, '0']];
  dw.tables.pairs.splice(t.end, 0, ...rec);
}
function addBlock(dw, name, entRaws, anonymous) {
  const t = tableRange(dw, 'BLOCK_RECORD');
  const br = dw.newHandle();
  if (t) {
    const rec = [[0, 'BLOCK_RECORD'], [5, br], [330, t.handle || '0'], [100, 'AcDbSymbolTableRecord'], [100, 'AcDbBlockTableRecord'], [2, name], [340, '0'], [70, '0'], [280, '1'], [281, '0']];
    dw.tables.pairs.splice(t.end, 0, ...rec);
  }
  const head = [[0, 'BLOCK'], [5, dw.newHandle()], [330, br], [100, 'AcDbEntity'], [8, '0'], [100, 'AcDbBlockBegin'], [2, name], [70, anonymous ? '1' : '0'], [10, '0'], [20, '0'], [30, '0'], [3, name], [1, '']];
  const tail = [[0, 'ENDBLK'], [5, dw.newHandle()], [330, br], [100, 'AcDbEntity'], [8, '0'], [100, 'AcDbBlockEnd']];
  const entities = entRaws.map(raw => {
    const r = [[0, raw[0][1]], [5, dw.newHandle()], [330, br], [100, 'AcDbEntity'], ...raw.slice(1)];
    return { raw: r, subs: null };
  });
  const b = { head, entities, tail, name, base: [0, 0] };
  dw.blocksSec.blocks.push(b);
  dw.blocks.set(name.toUpperCase(), b);
  dw.invalidateBlock(name);
  return b;
}
function nextAnonName(dw, prefix) {
  let max = 0;
  const re = new RegExp('^\\' + prefix + '(\\d+)$', 'i');
  for (const k of dw.blocks.keys()) { const m = re.exec(k); if (m) max = Math.max(max, +m[1]); }
  return prefix + (max + 1);
}

// ---------------- rajzoló ----------------
class Gen {
  constructor(dw, ox, oy) { this.dw = dw; this.ox = ox; this.oy = oy; this.created = []; }
  P(x, y) { return [this.ox + x, this.oy + y]; }
  head(type, layer, o = {}) {
    this.dw.ensureLayer(layer);
    const raw = this.dw.newEntityHead(type, layer);
    if (o.lt) raw.push([6, o.lt]);
    if (o.aci != null) raw.push([62, String(o.aci)]);
    if (o.lw != null) raw.push([370, String(o.lw)]);
    return raw;
  }
  add(raw, subs) { const e = this.dw.addEntity(raw, subs || null); this.created.push(e); return e; }
  line(x1, y1, x2, y2, layer, o) {
    const [a, b] = this.P(x1, y1), [c, d] = this.P(x2, y2);
    const r = this.head('LINE', layer, o); this.dw.sub(r, 'AcDbLine');
    r.push([10, fmtNum(a)], [20, fmtNum(b)], [30, '0'], [11, fmtNum(c)], [21, fmtNum(d)], [31, '0']);
    return this.add(r);
  }
  pline(pts, closed, layer, o) {
    const r = this.head('LWPOLYLINE', layer, o); this.dw.sub(r, 'AcDbPolyline');
    r.push([90, String(pts.length)], [70, closed ? '1' : '0'], [43, '0']);
    for (const [x, y] of pts) { const [a, b] = this.P(x, y); r.push([10, fmtNum(a)], [20, fmtNum(b)]); }
    return this.add(r);
  }
  circle(x, y, rad, layer, o) {
    const [a, b] = this.P(x, y);
    const r = this.head('CIRCLE', layer, o); this.dw.sub(r, 'AcDbCircle');
    r.push([10, fmtNum(a)], [20, fmtNum(b)], [30, '0'], [40, fmtNum(rad)]);
    return this.add(r);
  }
  /** align: 0 bal, 1 közép, 2 jobb; valign: 0 alapvonal, 2 közép */
  text(x, y, h, str, layer, o = {}) {
    const [a, b] = this.P(x, y);
    const r = this.head('TEXT', layer, o); this.dw.sub(r, 'AcDbText');
    r.push([10, fmtNum(a)], [20, fmtNum(b)], [30, '0'], [40, fmtNum(h)], [1, str]);
    if (o.rot) r.push([50, fmtNum(o.rot)]);
    if (o.wf && o.wf !== 1) r.push([41, fmtNum(o.wf)]);
    r.push([7, o.style || 'ST-11']);
    const al = o.align || 0, va = o.valign || 0;
    if (al || va) r.push([72, String(al)], [11, fmtNum(a)], [21, fmtNum(b)], [31, '0']);
    this.dw.sub(r, 'AcDbText');
    if (va) r.push([73, String(va)]);
    return this.add(r);
  }
  insert(name, x, y, o = {}) {
    const dw = this.dw, b = dw.getBlock(name);
    if (!b) return null;
    const rot = o.rot || 0, sx = o.scale || 1, sy = o.scale || 1;
    const [ax, ay] = this.P(x, y);
    const defs = b.entities.filter(e => entType(e) === 'ATTDEF' && !(getNum(e.raw, 70, 0) & 2));
    const raw = this.head('INSERT', o.layer || '0', o);
    dw.sub(raw, 'AcDbBlockReference');
    if (defs.length) raw.push([66, '1']);
    raw.push([2, name], [10, fmtNum(ax)], [20, fmtNum(ay)], [30, '0']);
    if (sx !== 1) raw.push([41, fmtNum(sx)], [42, fmtNum(sy)], [43, fmtNum(sx)]);
    if (rot) raw.push([50, fmtNum(rot)]);
    let subs = null;
    if (defs.length) {
      subs = [];
      const owner = getStr(raw, 5);
      const c = Math.cos(rot * D2R), s = Math.sin(rot * D2R);
      const bx = b.base ? b.base[0] : 0, by = b.base ? b.base[1] : 0;
      const tr = (px, py) => { const lx = (px - bx) * sx, ly = (py - by) * sy; return [ax + lx * c - ly * s, ay + lx * s + ly * c]; };
      const used = new Set();
      const attrs = o.attrs || {};
      for (const d of defs) {
        const r = d.raw;
        const tag = getStr(r, 2);
        const val = used.has(tag) ? '' : (tag in attrs ? String(attrs[tag] ?? '') : getStr(r, 1));
        used.add(tag);
        const [x1, y1] = tr(getNum(r, 10), getNum(r, 20));
        const [x2, y2] = tr(getNum(r, 11), getNum(r, 21));
        const a = [[0, 'ATTRIB'], [5, dw.newHandle()], [330, owner], [100, 'AcDbEntity'], [8, getStr(r, 8, '0') || '0']];
        if (r.some(p => p[0] === 62)) a.push([62, getStr(r, 62)]);
        a.push([100, 'AcDbText'], [10, fmtNum(x1)], [20, fmtNum(y1)], [30, '0'], [40, fmtNum(getNum(r, 40, 2.5) * sy)], [1, val]);
        const ang = getNum(r, 50, 0) + rot;
        if (ang) a.push([50, fmtNum(ang)]);
        if (r.some(p => p[0] === 41)) a.push([41, getStr(r, 41)]);
        if (r.some(p => p[0] === 51)) a.push([51, getStr(r, 51)]);
        if (r.some(p => p[0] === 7)) a.push([7, getStr(r, 7)]);
        const h72 = getNum(r, 72, 0), v74 = getNum(r, 74, 0);
        if (h72) a.push([72, String(h72)]);
        if (h72 || v74) a.push([11, fmtNum(x2)], [21, fmtNum(y2)], [31, '0']);
        a.push([100, 'AcDbAttribute'], [2, tag], [70, String(getNum(r, 70, 0))]);
        if (v74) a.push([74, String(v74)]);
        a.push([280, '0']);
        subs.push(a);
      }
      subs.push([[0, 'SEQEND'], [5, dw.newHandle()], [330, owner], [100, 'AcDbEntity'], [8, o.layer || '0']]);
    }
    return this.add(raw, subs);
  }
  /** Igazított méretvonal (valódi DIMENSION a sablon MERET1 stílusával). p1,p2: mért pontok; n: kifelé mutató normális. */
  dim(p1, p2, n, off, label) {
    const dw = this.dw;
    const L = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
    if (L < 0.3) return null;
    const t = [(p2[0] - p1[0]) / L, (p2[1] - p1[1]) / L];
    const A = this.P(...p1), B = this.P(...p2);
    const d1 = [A[0] + n[0] * off, A[1] + n[1] * off], d2 = [B[0] + n[0] * off, B[1] + n[1] * off];
    let tt = t; let ang = Math.atan2(t[1], t[0]) / D2R; ang = (ang + 360) % 360;
    if (ang > 90.01 && ang <= 270.01) tt = [-t[0], -t[1]];
    const perp = [-tt[1], tt[0]];
    const mid = [(d1[0] + d2[0]) / 2 + perp[0] * 1.82, (d1[1] + d2[1]) / 2 + perp[1] * 1.82];
    const f = fmtNum;
    dw.ensureLayer('SZMEGIRAS'); dw.ensureLayer('DEFPOINTS');
    const parts = [
      [[0, 'LINE'], [8, 'SZMEGIRAS'], [62, '0'], [100, 'AcDbLine'], [10, f(A[0] + n[0] * 0.9)], [20, f(A[1] + n[1] * 0.9)], [30, '0'], [11, f(d1[0] + n[0] * 1.8)], [21, f(d1[1] + n[1] * 1.8)], [31, '0']],
      [[0, 'LINE'], [8, 'SZMEGIRAS'], [62, '0'], [100, 'AcDbLine'], [10, f(B[0] + n[0] * 0.9)], [20, f(B[1] + n[1] * 0.9)], [30, '0'], [11, f(d2[0] + n[0] * 1.8)], [21, f(d2[1] + n[1] * 1.8)], [31, '0']],
      [[0, 'LINE'], [8, 'SZMEGIRAS'], [100, 'AcDbLine'], [10, f(d1[0] - t[0] * 1.8)], [20, f(d1[1] - t[1] * 1.8)], [30, '0'], [11, f(d2[0] + t[0] * 1.8)], [21, f(d2[1] + t[1] * 1.8)], [31, '0']],
    ];
    if (dw.getBlock('_OBLIQUE')) {
      const a0 = Math.atan2(t[1], t[0]) / D2R;
      for (const [p, a] of [[d1, a0 + 180], [d2, a0]]) {
        parts.push([[0, 'INSERT'], [8, 'SZMEGIRAS'], [100, 'AcDbBlockReference'], [2, '_OBLIQUE'], [10, f(p[0])], [20, f(p[1])], [30, '0'], [41, '2.5'], [42, '2.5'], [43, '2.5'], [50, f(a)]]);
      }
    }
    parts.push([[0, 'MTEXT'], [8, 'SZMEGIRAS'], [62, '0'], [100, 'AcDbMText'], [10, f(mid[0])], [20, f(mid[1])], [30, '0'], [40, '1.8'], [41, '0'], [71, '5'], [72, '1'], [1, '\\A1;' + label], [7, 'Standard'], [11, f(tt[0])], [21, f(tt[1])], [31, '0']]);
    for (const p of [A, B, d2]) parts.push([[0, 'POINT'], [8, 'DEFPOINTS'], [62, '0'], [100, 'AcDbPoint'], [10, f(p[0])], [20, f(p[1])], [30, '0']]);
    const name = nextAnonName(dw, '*D');
    addBlock(dw, name, parts, true);
    const r = this.head('DIMENSION', 'SZMEGIRAS');
    dw.sub(r, 'AcDbDimension');
    r.push([2, name], [10, f(d2[0])], [20, f(d2[1])], [30, '0'], [11, f(mid[0])], [21, f(mid[1])], [31, '0'],
      [70, '33'], [71, '5'], [72, '1'], [41, '1'], [42, f(L)], [1, label], [3, dw.getBlock && hasRecord(dw, 'DIMSTYLE', 'MERET1') ? 'MERET1' : 'Standard']);
    dw.sub(r, 'AcDbAlignedDimension');
    r.push([13, f(A[0])], [23, f(A[1])], [33, '0'], [14, f(B[0])], [24, f(B[1])], [34, '0']);
    return this.add(r);
  }
}

// a lap geometriája (a lap bal alsó sarkához képest)
const BOX = {
  A: { x0: 87, y0: 167, x1: 137, y1: 217, len: 50 },
  B: { x0: 87, y0: 32, x1: 137, y1: 82, len: 50 },
  C: { x0: 32, y0: 87, x1: 82, y1: 162, len: 75 },
  D: { x0: 142, y0: 87, x1: 192, y1: 162, len: 75 },
};
const FLOOR = { x0: 87, y0: 87, x1: 137, y1: 162 };
// u: a falon a kezdő saroktól (az aknából a falra nézve bal sarok), d: mélység a fal felső szélétől
function wallFrame(w, from) {
  const b = BOX[w];
  let f;
  switch (w) {
    case 'A': f = { o: [b.x0, b.y1], u: [1, 0], d: [0, -1] }; break;
    case 'B': f = { o: [b.x1, b.y0], u: [-1, 0], d: [0, 1] }; break;
    case 'C': f = { o: [b.x0, b.y0], u: [0, 1], d: [1, 0] }; break;
    default: f = { o: [b.x1, b.y1], u: [0, -1], d: [-1, 0] }; break;
  }
  if (from === 'R') { f.o = [f.o[0] + f.u[0] * b.len, f.o[1] + f.u[1] * b.len]; f.u = [-f.u[0], -f.u[1]]; }
  f.len = b.len; f.box = b;
  f.at = (u, d) => [f.o[0] + f.u[0] * u + f.d[0] * d, f.o[1] + f.u[1] * u + f.d[1] * d];
  f.out = [-f.d[0], -f.d[1]];                 // a fal külső széle felé (a lapon kifelé)
  f.side = [-f.u[0], -f.u[1]];                // a kezdő sarok oldala felé
  return f;
}
function ductSize(d) {
  const v = parseFloat(d.d) || 105;
  if (d.lpe > 0) return { block: '_CSO_FV', kab: '_KAB_D3', r: 2.5 };
  if (v >= 120) return { block: '_CSO_D4', kab: '_KAB_D4', r: 3 };
  if (v <= 50) return { block: '_CSO_D2', kab: '_KAB_D2', r: 1.5 };
  return { block: '_CSO_D3', kab: '_KAB_D3', r: 2.5 };
}
const fm2 = (v) => { const x = num(v); return x == null ? '' : x.toFixed(2); };

/** Összesítő sorok egy falra: „3 m %%c105”, „3 LPE %%c32”. */
export function wallSummary(wall) {
  const groups = new Map(), lpe = new Map();
  for (const d of wall.ducts) {
    const k = `${d.jel || ''}|${d.d}`; groups.set(k, (groups.get(k) || 0) + 1);
    if (d.lpe > 0) { const kk = d.lpeD || '32'; lpe.set(kk, (lpe.get(kk) || 0) + (+d.lpe)); }
  }
  const out = [];
  for (const [k, n] of groups) { const [jel, dd] = k.split('|'); out.push(`${n} ${jel ? jel + ' ' : ''}%%c${dd}`); }
  for (const [dd, n] of lpe) out.push(`${n} LPE %%c${dd}`);
  return out.slice(0, 8);
}

/** Csőpozíciók egy falon (lapkoordinátákban), sorszám szerint. */
export function layoutWall(w, wall, akna) {
  const n = wall.ducts.length;
  const f = wallFrame(w, wall.from);
  const sz = parseSize(akna.meret);
  const Lreal = num(wall.len) || ((w === 'A' || w === 'B') ? sz.W : sz.L) || ((w === 'A' || w === 'B') ? 1.0 : 1.6);
  const Hreal = sz.H || num(akna.melyseg) || 1.5;
  const su = f.len / Lreal, sd = 50 / Hreal;
  const u1 = num(wall.u1), u2 = num(wall.u2), d1 = num(wall.d1), d2 = num(wall.d2);
  const sizes = wall.ducts.map(ductSize);
  const r = Math.max(1.5, ...sizes.map(s => s.r));
  const pitch = 2 * r + 0.7;
  let cols = Math.round(num(wall.cols) || 0);
  if (!cols) {
    const ur = (u1 != null && u2 != null) ? Math.abs(u2 - u1) * su : null;
    const dr = (d1 != null && d2 != null) ? Math.abs(d2 - d1) * sd : null;
    cols = (ur && dr) ? Math.round(Math.sqrt(n * ur / dr)) : Math.ceil(Math.sqrt(n * 1.6));
  }
  cols = Math.max(1, Math.min(n || 1, cols));
  const rows = Math.max(1, Math.ceil(n / cols));
  const gw = (cols - 1) * pitch + 2 * r, gh = (rows - 1) * pitch + 2 * r;
  // a köteg közepe (u, d) – a megadott méretekből, különben a fal közepe
  let cu = (u1 != null && u2 != null) ? (u1 + u2) / 2 * su : (u1 != null ? u1 * su + gw / 2 : f.len / 2);
  let cd = (d1 != null && d2 != null) ? (d1 + d2) / 2 * sd : (d1 != null ? d1 * sd + gh / 2 : 25);
  cu = Math.min(Math.max(cu, gw / 2 + 1), f.len - gw / 2 - 1);
  cd = Math.min(Math.max(cd, gh / 2 + 1), 50 - gh / 2 - 1);
  const pos = [];
  for (let i = 0; i < n; i++) {
    const row = Math.floor(i / cols), col = i % cols;
    const u = cu - gw / 2 + r + col * pitch;
    const d = cd + gh / 2 - r - row * pitch; // 1. sor a legmélyebb
    pos.push(f.at(u, d));
  }
  return { f, pos, r, gu: [cu - gw / 2, cu + gw / 2], gd: [cd - gh / 2, cd + gh / 2], u1, u2, d1, d2 };
}

// feliratok (cél / kábel) helye falanként: [könyök, vízszintes vég, szöveg pont, szöveg forgatás]
function labelSlot(w, k) {
  switch (w) {
    case 'A': { const y = 230 + 7 * k; return { elbow: [140, y], end: [168, y], tp: [141, y + 1], rot: 0 }; }
    case 'B': { const y = 25 - 6 * k; return { elbow: [84, y], end: [56, y], tp: [56, y + 1], rot: 0 }; }
    case 'C': { const y = 166 + 26 * k; return { elbow: [27, y], end: [27, y + 24], tp: [26, y + 1], rot: 90 }; }
    default: { const y = 26 - 6 * k; return { elbow: [168, y], end: [200, y], tp: [170, y + 1], rot: 0 }; }
  }
}

/** Egy AFL lap megrajzolása. Visszaadja a létrehozott entitásokat. */
export function drawAfl(dw, data, ox, oy) {
  const g = new Gen(dw, ox, oy);
  const sorsz = data.sorsz || '';
  // keret, fejléc
  const lap = g.insert('_A4_LAP', 0, 0, { layer: 'LAP' });
  if (lap) {
    ensureAppId(dw, AFL_APP);
    const json = JSON.stringify(data);
    lap.raw.push([1001, AFL_APP]);
    for (let i = 0; i < json.length; i += 120) lap.raw.push([1000, json.slice(i, i + 120)]);
  }
  g.insert('_A4_KER', 0, 0, { layer: 'KERET', attrs: { CIM: data.cim, RAJZSZ: data.rajzsz, LAPSZ: data.lapsz, SZELVSZ: data.szelvsz, SORSZ: sorsz } });
  for (const w of WALLS) g.insert('_A4_OLD' + w, 0, 0, { layer: 'DIM', attrs: { MH_NUM: sorsz } });
  g.line(137, 162, 137, 87, 'MEGSZAKITO'); g.line(87, 87, 87, 162, 'MEGSZAKITO');
  g.line(137, 87, 87, 87, 'MEGSZAKITO'); g.line(87, 162, 137, 162, 'MEGSZAKITO');
  const a = data.akna || {};
  g.insert('_AKNA_AD', 22, 244, { layer: 'MATRIXA', scale: 0.75, attrs: {
    TIPUS: a.tipus, MERETE: a.meret, MELYSEG: a.melyseg, FEDLAP: a.fedlap, TEHER: a.teher, EV: a.ev, EOV: a.eov || ';', GPS: a.gps || ';' } });

  // északi irány: égtáj a falbetűk mellett + északjel
  const north = data.north || 'A';
  const cpos = { A: [95, 169], B: [124, 77], C: [68, 89], D: [150, 157] };
  for (const w of WALLS) g.text(cpos[w][0], cpos[w][1], 2.5, `(${wallCompass(north, w)})`, 'SZOVEG', { aci: 2 });
  {
    const dir = { A: [0, 1], D: [1, 0], B: [0, -1], C: [-1, 0] }[north];
    const c = [190, 255], L = 9;
    const tip = [c[0] + dir[0] * L / 2, c[1] + dir[1] * L / 2], tail = [c[0] - dir[0] * L / 2, c[1] - dir[1] * L / 2];
    const nn = [-dir[1], dir[0]];
    g.line(tail[0], tail[1], tip[0], tip[1], 'SZOVEG', { aci: 2 });
    g.pline([tip, [tip[0] - dir[0] * 3.5 + nn[0] * 1.6, tip[1] - dir[1] * 3.5 + nn[1] * 1.6], [tip[0] - dir[0] * 3.5 - nn[0] * 1.6, tip[1] - dir[1] * 3.5 - nn[1] * 1.6]], true, 'SZOVEG', { aci: 2 });
    g.text(tip[0] + dir[0] * 3, tip[1] + dir[1] * 3, 3, 'É', 'SZOVEG', { aci: 2, align: 1, valign: 2 });
  }

  // irányok (szomszéd akna / CSONK)
  const W = data.walls || {};
  const ira = {
    A: { p: [112, 247], rot: 0, tp: [112, 257], trot: 0, align: 1 },
    B: { p: [112, 21], rot: 180, tp: [112, 11], trot: 0, align: 1 },
    C: { p: [31, 124.5], rot: 90, tp: [27, 127], trot: 90, align: 0 },
    D: { p: [193, 124.5], rot: 270, tp: [197, 122], trot: 270, align: 0 },
  };
  for (const w of WALLS) {
    const s = ira[w];
    g.insert('_CSO_IRA', s.p[0], s.p[1], { layer: 'SZMEGIRAS', rot: s.rot });
    if (W[w] && W[w].irany) g.text(s.tp[0], s.tp[1], 3, W[w].irany, 'SZMEGIRAS', { rot: s.trot, align: s.align });
  }

  // falak: csövek, méretek, összesítő, feliratok
  const sumPos = { A: [87, 217], B: [137, 32], C: [32, 87], D: [192, 162] };
  const ductPos = {}; // 'A3' -> [x,y]
  const cableIn = {}; // 'A3' -> db kábel (a kábellista alapján)
  for (const c of data.cables || []) {
    for (const end of [c.from, c.to]) if (end) cableIn[end] = (cableIn[end] || 0) + 1;
  }
  for (const w of WALLS) {
    const wall = W[w];
    if (!wall) continue;
    const sum = wallSummary(wall);
    const attrs = {}; sum.forEach((s, i) => { attrs[`${w}-CSO-${i + 1}`] = s; });
    if (dw.getBlock('_A4_CSO' + w) && wall.ducts.length) g.insert('_A4_CSO' + w, sumPos[w][0], sumPos[w][1], { layer: 'SZMEGIRAS', attrs });
    if (!wall.ducts.length) continue;
    const lay = layoutWall(w, wall, data.akna || {});
    const { f, pos } = lay;
    wall.ducts.forEach((d, i) => {
      const [x, y] = pos[i];
      const no = String(i + 1);
      const sz = ductSize(d);
      ductPos[w + no] = [x, y];
      g.insert(sz.block, x, y, { layer: 'ALEP', attrs: { CODE: no } });
      const names = String(d.kabel || '').split(/[,;]/).map(s => s.trim()).filter(Boolean);
      const ncab = Math.max(names.length, cableIn[w + no] ? 1 : 0);
      if (d.lpe > 0 && dw.getBlock('_CSO_FV1')) {
        const rots = [0, 240, 120];
        const letters = ['f', 'v', 'z'];
        for (let k = 0; k < Math.min(3, d.lpe); k++) g.insert('_CSO_FV1', x, y, { layer: 'SZMEGIRAS', rot: rots[k], attrs: { CODE: no + letters[k] } });
        for (let k = 0; k < Math.min(ncab, d.lpe, 3); k++) g.insert('_KAB_D3', x, y, { layer: 'ALEP', rot: rots[k] });
      } else {
        const rots = [0, 35, 325];
        for (let k = 0; k < Math.min(ncab, 3); k++) g.insert(sz.kab, x, y, { layer: 'ALEP', rot: rots[k] });
      }
    });
    // méretek: a fal mentén a kezdő saroktól, mélység a fal tetejétől
    const corner = f.at(0, 0);
    const uVals = [[lay.gu[0], lay.u1], [lay.gu[1], lay.u2]].filter(v => v[1] != null);
    uVals.forEach(([u, val], k) => g.dim(corner, f.at(u, 0), f.out, 4 + 5 * k, fm2(val)));
    const dVals = [[lay.gd[0], lay.d1], [lay.gd[1], lay.d2]].filter(v => v[1] != null);
    dVals.forEach(([d, val], k) => g.dim(corner, f.at(0, d), f.side, 4 + 5 * k, fm2(val)));
    // feliratok csoportonként (azonos cél)
    const groups = new Map();
    wall.ducts.forEach((d, i) => { const c = (d.cel || '').trim(); if (c) { if (!groups.has(c)) groups.set(c, []); groups.get(c).push(i); } });
    let k = 0;
    for (const [label, idx] of groups) {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const i of idx) { const [x, y] = pos[i]; const r = ductSize(wall.ducts[i]).r + 0.5; x0 = Math.min(x0, x - r); y0 = Math.min(y0, y - r); x1 = Math.max(x1, x + r); y1 = Math.max(y1, y + r); }
      g.pline([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], true, 'MUTATO', { lt: 'LT-12', aci: 13 });
      const s = labelSlot(w, k++);
      // a téglalap kifelé eső sarkából
      const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
      const sx = s.elbow[0] >= cx ? x1 : x0, sy = s.elbow[1] >= cy ? y1 : y0;
      g.line(sx, sy, s.elbow[0], s.elbow[1], 'MUTATO');
      g.line(s.elbow[0], s.elbow[1], s.end[0], s.end[1], 'MUTATO');
      g.text(s.tp[0], s.tp[1], 3, label, 'SZMEGIRAS', { rot: s.rot });
    }
  }

  // kábelek a fenéken
  const cables = (data.cables || []).filter(c => c.from && ductPos[c.from]);
  cables.forEach((c, i) => drawCable(g, c, ductPos, i, cables.length));
  return g.created;
}

function floorEntry(wall, p) {
  const cl = (v, a, b) => Math.min(Math.max(v, a), b);
  switch (wall) {
    case 'A': return [cl(p[0], FLOOR.x0 + 1, FLOOR.x1 - 1), FLOOR.y1];
    case 'B': return [cl(p[0], FLOOR.x0 + 1, FLOOR.x1 - 1), FLOOR.y0];
    case 'C': return [FLOOR.x0, cl(p[1], FLOOR.y0 + 1, FLOOR.y1 - 1)];
    default: return [FLOOR.x1, cl(p[1], FLOOR.y0 + 1, FLOOR.y1 - 1)];
  }
}
const VERT = (w) => w === 'A' || w === 'B';

function offsetOrtho(pts, off) {
  if (!off || pts.length < 2) return pts;
  const nrm = [];
  for (let i = 1; i < pts.length; i++) {
    const dx = pts[i][0] - pts[i - 1][0], dy = pts[i][1] - pts[i - 1][1], l = Math.hypot(dx, dy) || 1;
    nrm.push([-dy / l, dx / l]);
  }
  return pts.map((p, j) => {
    let n;
    if (j === 0) n = nrm[0];
    else if (j === pts.length - 1) n = nrm[nrm.length - 1];
    else {
      const a = nrm[j - 1], b = nrm[j];
      n = (Math.abs(a[0] - b[0]) < 1e-6 && Math.abs(a[1] - b[1]) < 1e-6) ? a : [a[0] + b[0], a[1] + b[1]];
    }
    return [p[0] + n[0] * off, p[1] + n[1] * off];
  });
}

function drawCable(g, c, ductPos, lane, nLanes) {
  const wa = c.from[0], pa = ductPos[c.from];
  const wb = c.to ? c.to[0] : null, pb = c.to ? ductPos[c.to] : null;
  const rel = lane - (nLanes - 1) / 2;
  const off = rel * 2.2;
  const ea = floorEntry(wa, pa);
  const pts = [pa, ea];
  const cxm = (FLOOR.x0 + FLOOR.x1) / 2, cym = (FLOOR.y0 + FLOOR.y1) / 2;
  if (pb) {
    const eb = floorEntry(wb, pb);
    if (VERT(wa) && VERT(wb) && wa !== wb) {
      if (Math.abs(ea[0] - eb[0]) > 0.05) pts.push([ea[0], cym], [eb[0], cym]);
    } else if (!VERT(wa) && !VERT(wb) && wa !== wb) {
      if (Math.abs(ea[1] - eb[1]) > 0.05) pts.push([cxm, ea[1]], [cxm, eb[1]]);
    } else if (wa === wb) {
      if (VERT(wa)) { const y = wa === 'A' ? FLOOR.y1 - 14 : FLOOR.y0 + 14; pts.push([ea[0], y], [eb[0], y]); }
      else { const x = wa === 'C' ? FLOOR.x0 + 14 : FLOOR.x1 - 14; pts.push([x, ea[1]], [x, eb[1]]); }
    } else if (VERT(wa)) {
      pts.push([ea[0], eb[1]]);
    } else {
      pts.push([eb[0], ea[1]]);
    }
    pts.push(eb, pb);
  } else {
    // a kábel az aknában végződik (pl. kötésben): a fenék közepéig
    if (VERT(wa)) pts.push([ea[0], cym]); else pts.push([cxm, ea[1]]);
  }
  const clean0 = pts.filter((p, i) => i === 0 || Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) > 0.01);
  const clean = offsetOrtho(clean0, off);
  g.pline(clean, false, 'KABEL', { aci: 2 });
  // leghosszabb szakasz a fenéken
  let best = null, bl = -1;
  for (let i = 1; i < clean.length; i++) {
    const p = clean[i - 1], q = clean[i];
    const inside = (x, y) => x >= FLOOR.x0 - 0.01 && x <= FLOOR.x1 + 0.01 && y >= FLOOR.y0 - 0.01 && y <= FLOOR.y1 + 0.01;
    if (!inside(...p) || !inside(...q)) continue;
    const l = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (l > bl) { bl = l; best = [p, q]; }
  }
  if (!best) return;
  const [p, q] = best;
  const t = [(q[0] - p[0]) / (bl || 1), (q[1] - p[1]) / (bl || 1)], n = [-t[1], t[0]];
  const st = Math.max(-bl / 2 + 5, Math.min(bl / 2 - 5, rel * 9));
  const m = pb ? [(p[0] + q[0]) / 2 + t[0] * st, (p[1] + q[1]) / 2 + t[1] * st] : [q[0] - t[0] * 3.6, q[1] - t[1] * 3.6];
  if (c.jel === 'kotes') {
    const a = 1.7, b = 3.42;
    const P = (sa, sb) => [m[0] + n[0] * a * sa + t[0] * b * sb, m[1] + n[1] * a * sa + t[1] * b * sb];
    g.pline([P(1, -1), P(-1, -1), P(1, 1), P(-1, 1), P(1, -1)], false, 'KABEL', { aci: 2, lw: 30 });
  } else if (c.jel === 'tartalek') {
    g.circle(m[0] + n[0] * 2.6, m[1] + n[1] * 2.6, 2.6, 'KABEL', { aci: 2, lw: 30 });
  }
  if (c.nev) {
    const ang = Math.atan2(t[1], t[0]) / D2R;
    let rot = ((ang % 360) + 360) % 360; if (rot > 90.01 && rot <= 270.01) rot -= 180;
    const side = rel < 0 ? 1 : -1;
    const tp = pb ? [m[0] + n[0] * 1.8 * side + t[0] * 10, m[1] + n[1] * 1.8 * side + t[1] * 10] : [(p[0] + m[0]) / 2 - n[0] * 1.6, (p[1] + m[1]) / 2 - n[1] * 1.6];
    g.text(tp[0], tp[1], 2, c.nev, 'TKABELTIPUS', { rot, align: 1, valign: 2 });
  }
}
