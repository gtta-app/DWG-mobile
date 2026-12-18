// Rajz modell: rétegek, blokkok, entitások geometriája.
import { getNum, getStr, getVal, setVal, fmtNum } from './dxf.js';
import { aciToRgb } from './aci.js';
import {
  IDENT, mul, translate, rotate, scale, apply, applyVec, ocsMatrix, similarity,
  arcPoints, bulgePoints, nurbsPoints, isIdent,
} from './geom.js';

export const BYLAYER = -1;
export const BYBLOCK = -2;
const D2R = Math.PI / 180;
const TEXT_W = 0.72; // átlagos karakterszélesség a szövegmagasság arányában (becslés)

// Prim fajták
export const K_LINE = 0, K_ARC = 1, K_FILL = 2, K_TEXT = 3, K_POINT = 4;

export function entType(ent) { return ent.raw[0][1].trim(); }

/** Entitás színe a nyers adatokból: rgb szám, BYLAYER vagy BYBLOCK. */
export function rawColor(raw) {
  let aci = null, tc = null;
  for (let i = 1; i < raw.length; i++) {
    const c = raw[i][0];
    if (c === 62) aci = parseInt(raw[i][1], 10);
    else if (c === 420) tc = parseInt(raw[i][1], 10);
  }
  if (tc != null && Number.isFinite(tc)) return tc & 0xffffff;
  if (aci == null || !Number.isFinite(aci) || aci === 256) return BYLAYER;
  if (aci === 0) return BYBLOCK;
  return aciToRgb(aci);
}

export function rawAci(raw) {
  const v = getVal(raw, 62, null);
  if (v == null) return 256;
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? n : 256;
}

function extrusion(raw) {
  let nx = 0, ny = 0, nz = 1, found = false;
  for (let i = 1; i < raw.length; i++) {
    const c = raw[i][0];
    if (c === 210) { nx = parseFloat(raw[i][1]) || 0; found = true; }
    else if (c === 220) ny = parseFloat(raw[i][1]) || 0;
    else if (c === 230) nz = parseFloat(raw[i][1]);
  }
  if (!found && nz === 1) return IDENT;
  if (!Number.isFinite(nz)) nz = 1;
  return ocsMatrix(nx, ny, nz);
}

function getPoint(raw, code, def = null) {
  let x = null, y = null;
  for (let i = 1; i < raw.length; i++) {
    if (raw[i][0] === code && x === null) x = parseFloat(raw[i][1]);
    else if (raw[i][0] === code + 10 && x !== null && y === null) { y = parseFloat(raw[i][1]); break; }
  }
  if (x === null || !Number.isFinite(x)) return def;
  return [x, Number.isFinite(y) ? y : 0];
}

// ---------- Szöveg dekódolás ----------
export function decodeSpecial(s) {
  if (!s) return '';
  s = s.replace(/\\U\+([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
  s = s.replace(/\\M\+[0-9a-fA-F]{5}/g, '?');
  s = s.replace(/%%([cdpCDP%uUoOkK]|\d{3})/g, (m, c) => {
    switch (c.toLowerCase()) {
      case 'c': return 'Ø';
      case 'd': return '°';
      case 'p': return '±';
      case '%': return '%';
      case 'u': case 'o': case 'k': return '';
      default: return String.fromCharCode(parseInt(c, 10));
    }
  });
  return s;
}

export function mtextPlain(s) {
  s = decodeSpecial(s);
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '\\') {
      const n = s[i + 1];
      if (n === undefined) break;
      if (n === 'P' || n === 'X') { out += '\n'; i++; continue; }
      if (n === '~') { out += ' '; i++; continue; }
      if (n === '\\' || n === '{' || n === '}') { out += n; i++; continue; }
      if (n === 'S') {
        const end = s.indexOf(';', i);
        const body = end < 0 ? s.slice(i + 2) : s.slice(i + 2, end);
        out += body.replace(/[\^#]/g, '/');
        i = end < 0 ? s.length : end;
        continue;
      }
      if ('ACcHhFfQTWpa'.includes(n)) {
        const end = s.indexOf(';', i);
        i = end < 0 ? s.length : end;
        continue;
      }
      if ('LlOoKkN'.includes(n)) { i++; continue; }
      out += n; i++;
      continue;
    }
    if (ch === '{' || ch === '}') continue;
    out += ch;
  }
  return out;
}

export function mtextRawContent(raw) {
  let t = '';
  for (let i = 1; i < raw.length; i++) if (raw[i][0] === 3) t += raw[i][1];
  for (let i = 1; i < raw.length; i++) if (raw[i][0] === 1) { t += raw[i][1]; break; }
  return t;
}

// ---------- Prim építő ----------
class Builder {
  constructor() { this.prims = []; this.snaps = []; }
  line(pts, closed, col, lay) {
    if (pts.length >= 4) this.prims.push({ k: K_LINE, p: pts, cl: !!closed, col, lay });
  }
  arc(cx, cy, r, a0, a1, col, lay) {
    this.prims.push({ k: K_ARC, cx, cy, r, a0, a1, col, lay });
  }
  fill(rings, col, lay, alpha = 1) {
    if (rings.length) this.prims.push({ k: K_FILL, rings, col, lay, alpha });
  }
  text(x, y, h, rot, str, align, wf, col, lay) {
    if (str && h > 0) this.prims.push({ k: K_TEXT, x, y, h, rot, str, align, wf: wf || 1, col, lay });
  }
  point(x, y, col, lay) { this.prims.push({ k: K_POINT, x, y, col, lay }); }
  snap(...xy) { for (const v of xy) this.snaps.push(v); }
}

function tPts(m, pts) {
  if (isIdent(m)) return pts;
  const out = new Array(pts.length);
  for (let i = 0; i < pts.length; i += 2) {
    const x = pts[i], y = pts[i + 1];
    out[i] = m[0] * x + m[2] * y + m[4];
    out[i + 1] = m[1] * x + m[3] * y + m[5];
  }
  return out;
}

/** Egy prim transzformálása (blokkbeszúrásnál), szín/réteg örökléssel. */
function transformPrim(pr, m, sim, insCol, insLay) {
  let col = pr.col === BYBLOCK ? insCol : pr.col;
  const lay = pr.lay === '0' ? insLay : pr.lay;
  switch (pr.k) {
    case K_LINE:
      return { k: K_LINE, p: tPts(m, pr.p), cl: pr.cl, col, lay };
    case K_ARC: {
      if (sim) {
        const [cx, cy] = apply(m, pr.cx, pr.cy);
        let a0, a1;
        if (sim.mirror) { a0 = sim.rot - pr.a1; a1 = sim.rot - pr.a0; } else { a0 = pr.a0 + sim.rot; a1 = pr.a1 + sim.rot; }
        return { k: K_ARC, cx, cy, r: pr.r * sim.s, a0, a1, col, lay };
      }
      const pts = arcPoints(pr.cx, pr.cy, pr.r, pr.a0, pr.a1, []);
      return { k: K_LINE, p: tPts(m, pts), cl: false, col, lay };
    }
    case K_FILL:
      return { k: K_FILL, rings: pr.rings.map(r => tPts(m, r)), col, lay, alpha: pr.alpha };
    case K_TEXT: {
      const [x, y] = apply(m, pr.x, pr.y);
      const [ux, uy] = applyVec(m, Math.cos(pr.rot), Math.sin(pr.rot));
      const [vx, vy] = applyVec(m, -Math.sin(pr.rot), Math.cos(pr.rot));
      const hs = Math.hypot(vx, vy), ws = Math.hypot(ux, uy);
      const det = m[0] * m[3] - m[1] * m[2];
      let rot = Math.atan2(uy, ux);
      let align = pr.align;
      if (det < 0) { // tükrözött blokk: a szöveg olvasható marad
        rot = Math.atan2(-uy, -ux);
        align = align === 'left' ? 'right' : align === 'right' ? 'left' : align;
      }
      return { k: K_TEXT, x, y, h: pr.h * hs, rot, str: pr.str, align, wf: pr.wf * (hs ? ws / hs : 1), col, lay };
    }
    case K_POINT: {
      const [x, y] = apply(m, pr.x, pr.y);
      return { k: K_POINT, x, y, col, lay };
    }
  }
  return null;
}

export class Drawing {
  constructor(doc, meta = {}) {
    this.doc = doc;
    this.meta = meta;
    this.header = doc.sections.find(s => s.name === 'HEADER');
    this.tables = doc.sections.find(s => s.name === 'TABLES');
    this.blocksSec = doc.sections.find(s => s.name === 'BLOCKS');
    this.entSec = doc.sections.find(s => s.name === 'ENTITIES');
    this.version = this.headerVar('$ACADVER') || 'AC1009';
    this.isR12 = this.version <= 'AC1009';
    this.layers = new Map();
    this.blocks = new Map();
    this.blockCache = new Map();
    this.modelSpaceHandle = null;
    this.layerTableHandle = null;
    this.maxHandle = 0;
    this.scanHandles();
    this.readTables();
    this.readBlocks();
    this.currentLayer = this.headerVar('$CLAYER') || '0';
    if (!this.layers.has(this.currentLayer)) this.currentLayer = '0';
    this.ensureLayer('0');
    this.entities = this.entSec.entities;
    let id = 1;
    for (const e of this.entities) e.id = id++;
    this.nextId = id;
    for (const e of this.entities) this.derive(e);
  }

  headerVar(name) {
    if (!this.header) return null;
    const p = this.header.pairs;
    for (let i = 0; i < p.length; i++) {
      if (p[i][0] === 9 && p[i][1].trim() === name) return p[i + 1] ? p[i + 1][1].trim() : null;
    }
    return null;
  }

  setHeaderVar(name, code, value) {
    if (!this.header) return;
    const p = this.header.pairs;
    for (let i = 0; i < p.length; i++) {
      if (p[i][0] === 9 && p[i][1].trim() === name) { if (p[i + 1]) p[i + 1][1] = String(value); return; }
    }
    p.push([9, name], [code, String(value)]);
  }

  scanHandles() {
    let max = 0;
    const scan = (pairs) => {
      for (let i = 0; i < pairs.length; i++) {
        const c = pairs[i][0];
        if (c === 5 || c === 105) {
          const v = parseInt(pairs[i][1], 16);
          if (v > max) max = v;
        }
      }
    };
    for (const s of this.doc.sections) {
      if (s.pairs) scan(s.pairs);
      if (s.entities) for (const e of s.entities) { scan(e.raw); if (e.subs) e.subs.forEach(scan); }
      if (s.blocks) for (const b of s.blocks) {
        scan(b.head); scan(b.tail);
        for (const e of b.entities) { scan(e.raw); if (e.subs) e.subs.forEach(scan); }
      }
    }
    const seed = parseInt(this.headerVar('$HANDSEED') || '0', 16) || 0;
    this.maxHandle = Math.max(max, seed - 1);
  }

  newHandle() {
    this.maxHandle += 1;
    return this.maxHandle.toString(16).toUpperCase();
  }

  readTables() {
    if (!this.tables) {
      this.tables = { name: 'TABLES', pairs: [] };
      const idx = this.doc.sections.findIndex(s => s.name === 'BLOCKS' || s.name === 'ENTITIES');
      this.doc.sections.splice(Math.max(0, idx), 0, this.tables);
    }
    const p = this.tables.pairs;
    let table = null;
    for (let i = 0; i < p.length; i++) {
      if (p[i][0] !== 0) continue;
      const v = p[i][1].trim();
      if (v === 'TABLE') {
        table = (p[i + 1] && p[i + 1][0] === 2) ? p[i + 1][1].trim() : null;
        if (table === 'LAYER') {
          for (let j = i + 1; j < p.length && p[j][0] !== 0; j++) if (p[j][0] === 5) this.layerTableHandle = p[j][1].trim();
        }
        continue;
      }
      if (v === 'ENDTAB') { table = null; continue; }
      let j = i + 1;
      while (j < p.length && p[j][0] !== 0) j++;
      const rec = p.slice(i, j);
      if (table === 'LAYER' && v === 'LAYER') this.addLayerRecord(rec);
      else if (table === 'BLOCK_RECORD' && v === 'BLOCK_RECORD') {
        const name = getStr(rec, 2);
        if (name.toUpperCase() === '*MODEL_SPACE') this.modelSpaceHandle = getStr(rec, 5);
      }
    }
  }

  addLayerRecord(rec) {
    const name = getStr(rec, 2);
    let colorPair = rec.find(q => q[0] === 62);
    const tcPair = rec.find(q => q[0] === 420);
    const flagsPair = rec.find(q => q[0] === 70);
    const aci = colorPair ? parseInt(colorPair[1], 10) || 7 : 7;
    const L = {
      name, rec, colorPair, flagsPair,
      aci: Math.abs(aci) || 7,
      rgb: tcPair ? (parseInt(tcPair[1], 10) & 0xffffff) : aciToRgb(Math.abs(aci) || 7),
      off: aci < 0,
      frozen: flagsPair ? (parseInt(flagsPair[1], 10) & 1) === 1 : false,
      count: 0,
    };
    this.layers.set(name, L);
    return L;
  }

  layerVisible(name) {
    const L = this.layers.get(name);
    return !L || (!L.off && !L.frozen);
  }

  /** Réteg létrehozása, ha nem létezik (a LAYER táblába is beírja). */
  ensureLayer(name, aci = 7) {
    if (this.layers.has(name)) return this.layers.get(name);
    const p = this.tables.pairs;
    let start = -1, end = -1;
    for (let i = 0; i < p.length; i++) {
      if (p[i][0] === 0 && p[i][1].trim() === 'TABLE' && p[i + 1] && p[i + 1][1].trim() === 'LAYER') start = i;
      if (start >= 0 && p[i][0] === 0 && p[i][1].trim() === 'ENDTAB') { end = i; break; }
    }
    let ltype = 'CONTINUOUS', plotStyle = null;
    const l0 = this.layers.get('0');
    if (l0) { ltype = getStr(l0.rec, 6, 'CONTINUOUS') || 'CONTINUOUS'; plotStyle = getStr(l0.rec, 390, '') || null; }
    const rec = [[0, 'LAYER']];
    if (!this.isR12) {
      rec.push([5, this.newHandle()]);
      if (this.layerTableHandle) rec.push([330, this.layerTableHandle]);
      rec.push([100, 'AcDbSymbolTableRecord'], [100, 'AcDbLayerTableRecord']);
    }
    rec.push([2, name], [70, '0'], [62, String(aci)], [6, ltype]);
    if (!this.isR12) {
      rec.push([370, '-3']);
      if (plotStyle) rec.push([390, plotStyle]);
    }
    if (start < 0) {
      p.push([0, 'TABLE'], [2, 'LAYER'], [70, '1'], ...rec, [0, 'ENDTAB']);
    } else {
      p.splice(end, 0, ...rec);
    }
    return this.addLayerRecord(rec);
  }

  setLayerVisible(name, vis) {
    const L = this.layers.get(name);
    if (!L) return;
    L.off = !vis;
    if (vis && L.frozen) {
      L.frozen = false;
      if (L.flagsPair) L.flagsPair[1] = String(parseInt(L.flagsPair[1], 10) & ~1);
    }
    const v = (L.off ? -1 : 1) * L.aci;
    if (L.colorPair) L.colorPair[1] = String(v);
    else { L.rec.push([62, String(v)]); L.colorPair = L.rec[L.rec.length - 1]; this._patchLayerRec(L); }
  }

  setLayerColor(name, aci) {
    const L = this.layers.get(name);
    if (!L) return;
    L.aci = aci; L.rgb = aciToRgb(aci);
    const tcIdx = L.rec.findIndex(q => q[0] === 420);
    if (tcIdx >= 0) { this._removeFromTable(L.rec[tcIdx]); L.rec.splice(tcIdx, 1); }
    const v = (L.off ? -1 : 1) * aci;
    if (L.colorPair) L.colorPair[1] = String(v);
  }

  _removeFromTable(pair) {
    const p = this.tables.pairs;
    const i = p.indexOf(pair);
    if (i >= 0) p.splice(i, 1);
  }

  _patchLayerRec(L) {
    // új pár beszúrása a táblába a rekord után
    const p = this.tables.pairs;
    const i = p.indexOf(L.rec[1] || L.rec[0]);
    if (i >= 0) p.splice(i + 1, 0, L.colorPair);
  }

  layerColor(name) {
    const L = this.layers.get(name);
    return L ? L.rgb : 0xffffff;
  }

  readBlocks() {
    if (!this.blocksSec) return;
    for (const b of this.blocksSec.blocks) {
      const name = getStr(b.head, 2);
      const base = getPoint(b.head, 10, [0, 0]);
      b.name = name;
      b.base = base;
      this.blocks.set(name.toUpperCase(), b);
    }
  }

  getBlock(name) { return this.blocks.get((name || '').toUpperCase()); }

  /** Blokk primitívjei a blokk saját koordinátarendszerében (gyorsítótárazva). */
  blockPrims(name, depth = 0) {
    const key = (name || '').toUpperCase();
    if (this.blockCache.has(key)) return this.blockCache.get(key);
    const b = this.blocks.get(key);
    if (!b || depth > 16) return [];
    this.blockCache.set(key, []); // rekurzió ellen
    const bl = new Builder();
    for (const e of b.entities) {
      const t = entType(e);
      if (t === 'ATTDEF') continue;
      this.build(e, bl, depth + 1, true);
    }
    this.blockCache.set(key, bl.prims);
    return bl.prims;
  }

  invalidateBlock(name) {
    this.blockCache.clear();
  }

  /** Entitás származtatott adatainak (geometria, befoglaló téglalap) kiszámítása. */
  derive(ent) {
    const raw = ent.raw;
    const type = entType(ent);
    const layer = getStr(raw, 8, '0') || '0';
    const g = {
      type, layer, handle: getStr(raw, 5, ''),
      paper: getNum(raw, 67, 0) === 1,
      prims: [], snaps: [], bbox: null,
    };
    ent.geo = g;
    if (g.paper || ent.deleted) return g;
    const bl = new Builder();
    try {
      this.build(ent, bl, 0, false);
    } catch (err) {
      console.warn('Hibás entitás', type, err);
    }
    g.prims = bl.prims;
    g.snaps = bl.snaps;
    g.bbox = primsBBox(bl.prims);
    if (!g.bbox && bl.snaps.length >= 2) g.bbox = [bl.snaps[0], bl.snaps[1], bl.snaps[0], bl.snaps[1]];
    return g;
  }

  /** Primitívek építése egy entitásból. inBlock: blokkdefiníción belül vagyunk-e. */
  build(ent, bl, depth, inBlock) {
    const raw = ent.raw;
    const type = entType(ent);
    const lay = getStr(raw, 8, '0') || '0';
    const col = rawColor(raw);
    switch (type) {
      case 'LINE': {
        const a = getPoint(raw, 10, [0, 0]), b = getPoint(raw, 11, [0, 0]);
        bl.line([a[0], a[1], b[0], b[1]], false, col, lay);
        bl.snap(a[0], a[1], b[0], b[1], (a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
        break;
      }
      case 'LWPOLYLINE': {
        const m = extrusion(raw);
        const verts = [];
        let cur = null;
        for (let i = 1; i < raw.length; i++) {
          const c = raw[i][0];
          if (c === 10) { cur = [parseFloat(raw[i][1]), 0, 0]; verts.push(cur); }
          else if (c === 20 && cur) cur[1] = parseFloat(raw[i][1]);
          else if (c === 42 && cur) cur[2] = parseFloat(raw[i][1]) || 0;
        }
        const closed = (getNum(raw, 70, 0) & 1) === 1;
        const pts = polyPoints(verts, closed);
        bl.line(tPts(m, pts), closed, col, lay);
        for (let i = 0; i < verts.length; i++) {
          const [x, y] = apply(m, verts[i][0], verts[i][1]);
          bl.snap(x, y);
        }
        break;
      }
      case 'POLYLINE':
        this.buildPolyline(ent, bl, col, lay);
        break;
      case 'CIRCLE': {
        const m = extrusion(raw);
        const c = getPoint(raw, 10, [0, 0]);
        const r = getNum(raw, 40, 0);
        const [cx, cy] = apply(m, c[0], c[1]);
        bl.arc(cx, cy, r, 0, Math.PI * 2, col, lay);
        bl.snap(cx, cy, cx + r, cy, cx - r, cy, cx, cy + r, cx, cy - r);
        break;
      }
      case 'ARC': {
        const m = extrusion(raw);
        const c = getPoint(raw, 10, [0, 0]);
        const r = getNum(raw, 40, 0);
        let a0 = getNum(raw, 50, 0) * D2R, a1 = getNum(raw, 51, 0) * D2R;
        while (a1 <= a0) a1 += Math.PI * 2;
        const sim = similarity(m);
        const [cx, cy] = apply(m, c[0], c[1]);
        let w0 = a0, w1 = a1;
        if (sim && sim.mirror) { w0 = sim.rot - a1; w1 = sim.rot - a0; } else if (sim) { w0 = a0 + sim.rot; w1 = a1 + sim.rot; }
        bl.arc(cx, cy, r, w0, w1, col, lay);
        bl.snap(cx, cy, cx + r * Math.cos(w0), cy + r * Math.sin(w0), cx + r * Math.cos(w1), cy + r * Math.sin(w1),
          cx + r * Math.cos((w0 + w1) / 2), cy + r * Math.sin((w0 + w1) / 2));
        break;
      }
      case 'ELLIPSE': {
        const c = getPoint(raw, 10, [0, 0]);
        const mj = getPoint(raw, 11, [1, 0]);
        const ratio = getNum(raw, 40, 1);
        let t0 = getNum(raw, 41, 0), t1 = getNum(raw, 42, Math.PI * 2);
        while (t1 <= t0) t1 += Math.PI * 2;
        const nz = getNum(raw, 230, 1);
        const mn = nz < 0 ? [mj[1] * ratio, -mj[0] * ratio] : [-mj[1] * ratio, mj[0] * ratio];
        const n = Math.max(8, Math.ceil((t1 - t0) / (Math.PI / 32)));
        const pts = [];
        for (let i = 0; i <= n; i++) {
          const t = t0 + (t1 - t0) * i / n;
          pts.push(c[0] + Math.cos(t) * mj[0] + Math.sin(t) * mn[0], c[1] + Math.cos(t) * mj[1] + Math.sin(t) * mn[1]);
        }
        const full = Math.abs(t1 - t0 - Math.PI * 2) < 1e-6;
        bl.line(pts, full, col, lay);
        bl.snap(c[0], c[1], pts[0], pts[1], pts[pts.length - 2], pts[pts.length - 1]);
        break;
      }
      case 'SPLINE': {
        const deg = getNum(raw, 71, 3);
        const knots = [], ctrl = [], w = [], fit = [];
        let lastCtrl = null, lastFit = null;
        for (let i = 1; i < raw.length; i++) {
          const c = raw[i][0], v = parseFloat(raw[i][1]);
          if (c === 40) knots.push(v);
          else if (c === 41) w.push(v);
          else if (c === 10) { lastCtrl = ctrl.length; ctrl.push(v, 0); }
          else if (c === 20 && lastCtrl !== null) ctrl[lastCtrl + 1] = v;
          else if (c === 11) { lastFit = fit.length; fit.push(v, 0); }
          else if (c === 21 && lastFit !== null) fit[lastFit + 1] = v;
        }
        let pts = null;
        if (ctrl.length >= 4) {
          const samples = Math.min(500, Math.max(24, ctrl.length * 6));
          pts = nurbsPoints(deg, knots, ctrl, w.length ? w : null, samples);
        }
        if (!pts) pts = fit.length >= 4 ? fit : ctrl;
        const closed = (getNum(raw, 70, 0) & 1) === 1;
        bl.line(pts, closed, col, lay);
        if (pts.length >= 2) bl.snap(pts[0], pts[1], pts[pts.length - 2], pts[pts.length - 1]);
        break;
      }
      case 'POINT': {
        const p = getPoint(raw, 10, [0, 0]);
        bl.point(p[0], p[1], col, lay);
        bl.snap(p[0], p[1]);
        break;
      }
      case 'TEXT':
      case 'ATTRIB':
        if (type === 'ATTRIB' && (getNum(raw, 70, 0) & 1)) break;
        this.buildText(raw, bl, col, lay, type === 'ATTRIB' ? 74 : 73);
        break;
      case 'MTEXT':
        this.buildMText(raw, bl, col, lay);
        break;
      case 'INSERT':
        this.buildInsert(ent, bl, depth, col, lay);
        break;
      case 'DIMENSION': {
        const bname = getStr(raw, 2, '');
        if (bname && this.getBlock(bname)) {
          const prims = this.blockPrims(bname, depth);
          for (const pr of prims) bl.prims.push(transformPrim(pr, IDENT, { s: 1, rot: 0, mirror: false }, col, lay));
        }
        for (const c of [10, 13, 14]) { const p = getPoint(raw, c); if (p) bl.snap(p[0], p[1]); }
        break;
      }
      case 'SOLID':
      case 'TRACE': {
        const m = extrusion(raw);
        const p = [10, 11, 13, 12].map(c => getPoint(raw, c, null)).filter(Boolean);
        const pts = [];
        for (const q of p) { const [x, y] = apply(m, q[0], q[1]); pts.push(x, y); }
        if (pts.length >= 6) bl.fill([pts], col, lay, 1);
        for (let i = 0; i < pts.length; i += 2) bl.snap(pts[i], pts[i + 1]);
        break;
      }
      case '3DFACE': {
        const pts = [];
        for (const c of [10, 11, 12, 13]) { const q = getPoint(raw, c); if (q) pts.push(q[0], q[1]); }
        bl.line(pts, true, col, lay);
        for (let i = 0; i < pts.length; i += 2) bl.snap(pts[i], pts[i + 1]);
        break;
      }
      case 'HATCH':
        this.buildHatch(raw, bl, col, lay);
        break;
      case 'LEADER': {
        const pts = [];
        for (let i = 1; i < raw.length; i++) {
          if (raw[i][0] === 10) pts.push(parseFloat(raw[i][1]), 0);
          else if (raw[i][0] === 20 && pts.length) pts[pts.length - 1] = parseFloat(raw[i][1]);
        }
        bl.line(pts, false, col, lay);
        if (pts.length >= 4) {
          // nyílhegy
          const x0 = pts[0], y0 = pts[1], x1 = pts[2], y1 = pts[3];
          const a = Math.atan2(y1 - y0, x1 - x0);
          const L = Math.min(Math.hypot(x1 - x0, y1 - y0) * 0.3, getNum(raw, 41, 2.5) * 1);
          bl.line([x0 + L * Math.cos(a + 0.3), y0 + L * Math.sin(a + 0.3), x0, y0, x0 + L * Math.cos(a - 0.3), y0 + L * Math.sin(a - 0.3)], false, col, lay);
          bl.snap(x0, y0);
        }
        break;
      }
      case 'XLINE':
      case 'RAY': {
        const p = getPoint(raw, 10, [0, 0]), d = getPoint(raw, 11, [1, 0]);
        const L = 1e6;
        const s = type === 'RAY' ? 0 : -L;
        bl.prims.push({ k: K_LINE, p: [p[0] + d[0] * s, p[1] + d[1] * s, p[0] + d[0] * L, p[1] + d[1] * L], cl: false, col, lay, nobox: true });
        bl.snap(p[0], p[1]);
        break;
      }
      case 'IMAGE':
      case 'WIPEOUT': {
        const p = getPoint(raw, 10, [0, 0]), u = getPoint(raw, 11, [1, 0]), v = getPoint(raw, 12, [0, 1]);
        const sz = getPoint(raw, 13, [1, 1]);
        const ux = u[0] * sz[0], uy = u[1] * sz[0], vx = v[0] * sz[1], vy = v[1] * sz[1];
        if (type === 'IMAGE') {
          const pts = [p[0], p[1], p[0] + ux, p[1] + uy, p[0] + ux + vx, p[1] + uy + vy, p[0] + vx, p[1] + vy];
          bl.line(pts, true, col, lay);
          bl.line([pts[0], pts[1], pts[4], pts[5]], false, col, lay);
          bl.line([pts[2], pts[3], pts[6], pts[7]], false, col, lay);
        }
        break;
      }
      case 'MLEADER':
      case 'MULTILEADER':
        this.buildMLeader(raw, bl, col, lay);
        break;
      default:
        break;
    }
  }

  buildPolyline(ent, bl, col, lay) {
    const raw = ent.raw;
    const flags = getNum(raw, 70, 0);
    const verts = [];
    const faces = [];
    for (const s of ent.subs || []) {
      if (s[0][1].trim() !== 'VERTEX') continue;
      const vf = getNum(s, 70, 0);
      const p = getPoint(s, 10, [0, 0]);
      if (flags & 64) { // polyface
        if (vf & 64) verts.push([p[0], p[1], 0]);
        else if (vf & 128) faces.push([71, 72, 73, 74].map(c => getNum(s, c, 0)));
        continue;
      }
      if ((flags & 4) && (vf & 16)) continue; // spline keret
      verts.push([p[0], p[1], getNum(s, 42, 0)]);
    }
    if (flags & 64) {
      for (const f of faces) {
        const idx = f.filter(v => v !== 0);
        for (let i = 0; i < idx.length; i++) {
          const a = idx[i], b = idx[(i + 1) % idx.length];
          if (a < 0) continue; // láthatatlan él
          const va = verts[Math.abs(a) - 1], vb = verts[Math.abs(b) - 1];
          if (va && vb) bl.line([va[0], va[1], vb[0], vb[1]], false, col, lay);
        }
      }
      return;
    }
    if (flags & 16) { // 3D háló
      const M = getNum(raw, 71, 0), N = getNum(raw, 72, 0);
      if (M * N === verts.length && M > 0 && N > 0) {
        for (let i = 0; i < M; i++) {
          const row = [];
          for (let j = 0; j < N; j++) row.push(verts[i * N + j][0], verts[i * N + j][1]);
          bl.line(row, (flags & 32) !== 0, col, lay);
        }
        for (let j = 0; j < N; j++) {
          const c = [];
          for (let i = 0; i < M; i++) c.push(verts[i * N + j][0], verts[i * N + j][1]);
          bl.line(c, (flags & 1) !== 0, col, lay);
        }
        return;
      }
    }
    const closed = (flags & 1) === 1;
    const is3d = (flags & 8) !== 0;
    const m = is3d ? IDENT : extrusion(raw);
    const pts = polyPoints(verts, closed);
    bl.line(tPts(m, pts), closed, col, lay);
    for (const v of verts) { const [x, y] = apply(m, v[0], v[1]); bl.snap(x, y); }
  }

  buildText(raw, bl, col, lay, vcode) {
    const m = extrusion(raw);
    const h = getNum(raw, 40, 1);
    let rot = getNum(raw, 50, 0) * D2R;
    const wf = getNum(raw, 41, 1) || 1;
    const ha = getNum(raw, 72, 0), va = getNum(raw, vcode, 0);
    const str = decodeSpecial(getVal(raw, 1, ''));
    const p10 = getPoint(raw, 10, [0, 0]);
    const p11 = getPoint(raw, 11, null);
    let anchor = p10, align = 'left', dy = 0, wfx = wf;
    if ((ha || va) && p11) anchor = p11;
    if (ha === 1) align = 'center';
    else if (ha === 2) align = 'right';
    else if (ha === 4) { align = 'center'; dy = -h / 2; }
    else if ((ha === 3 || ha === 5) && p11) {
      // igazított / kitöltött: a két pont között
      const dx = p11[0] - p10[0], dyy = p11[1] - p10[1];
      const len = Math.hypot(dx, dyy);
      rot = Math.atan2(dyy, dx);
      anchor = p10;
      const est = str.length * h * TEXT_W;
      if (est > 0 && len > 0) wfx = len / est * (ha === 5 ? 1 : 1);
      if (ha === 3) { /* magasság is változna – elhanyagolva */ }
    }
    if (ha !== 4) {
      if (va === 3) dy = -h;
      else if (va === 2) dy = -h / 2;
      else if (va === 1) dy = h * 0.25;
    }
    let x = anchor[0] - Math.sin(rot) * dy, y = anchor[1] + Math.cos(rot) * dy;
    [x, y] = apply(m, x, y);
    let wrot = rot;
    if (!isIdent(m)) {
      const [ux, uy] = applyVec(m, Math.cos(rot), Math.sin(rot));
      wrot = Math.atan2(uy, ux);
      if (m[0] * m[3] - m[1] * m[2] < 0) {
        wrot = Math.atan2(-uy, -ux);
        align = align === 'left' ? 'right' : align === 'right' ? 'left' : align;
      }
    }
    bl.text(x, y, h, wrot, str, align, wfx, col, lay);
    const [sx, sy] = apply(m, anchor[0], anchor[1]);
    bl.snap(sx, sy);
  }

  buildMText(raw, bl, col, lay) {
    const h = getNum(raw, 40, 1);
    const p = getPoint(raw, 10, [0, 0]);
    const dir = getPoint(raw, 11, null);
    let rot = dir ? Math.atan2(dir[1], dir[0]) : getNum(raw, 50, 0) * D2R;
    const att = getNum(raw, 71, 1) || 1;
    const width = getNum(raw, 41, 0);
    const lsf = getNum(raw, 44, 1) || 1;
    const text = mtextPlain(mtextRawContent(raw));
    let lines = text.split('\n');
    if (width > 0) {
      const maxChars = Math.max(1, Math.floor(width / (h * TEXT_W) * 1.15));
      const wrapped = [];
      for (const ln of lines) {
        if (ln.length <= maxChars) { wrapped.push(ln); continue; }
        let cur = '';
        for (const w of ln.split(' ')) {
          if (cur && (cur.length + 1 + w.length) > maxChars) { wrapped.push(cur); cur = w; }
          else cur = cur ? cur + ' ' + w : w;
        }
        wrapped.push(cur);
      }
      lines = wrapped;
    }
    const ls = h * 1.6667 * lsf;
    const total = (lines.length - 1) * ls + h;
    const row = Math.floor((att - 1) / 3), colA = (att - 1) % 3;
    let top;
    if (row === 0) top = 0; else if (row === 1) top = total / 2; else top = total;
    const align = colA === 0 ? 'left' : colA === 1 ? 'center' : 'right';
    const c = Math.cos(rot), s = Math.sin(rot);
    for (let i = 0; i < lines.length; i++) {
      if (!lines[i]) continue;
      const ly = top - h - i * ls; // helyi y az alapvonalhoz
      bl.text(p[0] - s * ly, p[1] + c * ly, h, rot, lines[i], align, 1, col, lay);
    }
    bl.snap(p[0], p[1]);
  }

  buildInsert(ent, bl, depth, col, lay) {
    const raw = ent.raw;
    const name = getStr(raw, 2, '');
    const b = this.getBlock(name);
    const ip = getPoint(raw, 10, [0, 0]);
    const ocs = extrusion(raw);
    if (b && depth < 16) {
      const sx = getNum(raw, 41, 1) || 1, sy = getNum(raw, 42, 1) || 1;
      const rot = getNum(raw, 50, 0) * D2R;
      const cols = Math.max(1, getNum(raw, 70, 1) | 0), rows = Math.max(1, getNum(raw, 71, 1) | 0);
      const cs = getNum(raw, 44, 0), rs = getNum(raw, 45, 0);
      const prims = this.blockPrims(name, depth);
      const nArr = Math.min(cols * rows, 10000);
      for (let r = 0, k = 0; r < rows && k < nArr; r++) {
        for (let cc = 0; cc < cols && k < nArr; cc++, k++) {
          let m = mul(ocs, translate(ip[0], ip[1]));
          m = mul(m, rotate(rot));
          if (r || cc) m = mul(m, translate(cc * cs, r * rs));
          m = mul(m, scale(sx, sy));
          m = mul(m, translate(-b.base[0], -b.base[1]));
          const sim = similarity(m);
          for (const pr of prims) {
            const t = transformPrim(pr, m, sim, col, lay);
            if (t) bl.prims.push(t);
          }
        }
      }
    }
    const [wx, wy] = apply(ocs, ip[0], ip[1]);
    bl.snap(wx, wy);
    if (!b) bl.point(wx, wy, col, lay);
    // attribútumok
    if (ent.subs) {
      for (const s of ent.subs) {
        if (s[0][1].trim() !== 'ATTRIB') continue;
        if (getNum(s, 70, 0) & 1) continue;
        const acol = rawColor(s);
        const alay = getStr(s, 8, lay) || lay;
        this.buildText(s, bl, acol === BYBLOCK ? col : acol, alay === '0' ? lay : alay, 74);
      }
    }
  }

  buildHatch(raw, bl, col, lay) {
    const m = extrusion(raw);
    const solid = getNum(raw, 70, 0) === 1;
    const rings = [];
    let i = 1;
    const n = raw.length;
    const num = (k) => parseFloat(raw[k][1]);
    // keresés a 91-es kódig (útvonalak száma)
    while (i < n && raw[i][0] !== 91) i++;
    if (i >= n) return;
    const nPaths = parseInt(raw[i][1], 10) || 0;
    i++;
    for (let pth = 0; pth < nPaths && i < n; pth++) {
      while (i < n && raw[i][0] !== 92) i++;
      if (i >= n) break;
      const ptype = parseInt(raw[i][1], 10) || 0;
      i++;
      const ring = [];
      if (ptype & 2) {
        let hasBulge = 0, nv = 0;
        while (i < n && raw[i][0] !== 93) { if (raw[i][0] === 72) hasBulge = parseInt(raw[i][1], 10); i++; }
        nv = parseInt(raw[i][1], 10) || 0; i++;
        const verts = [];
        let cur = null;
        while (i < n && verts.length <= nv) {
          const c = raw[i][0];
          if (c === 10) { if (verts.length === nv) break; cur = [num(i), 0, 0]; verts.push(cur); }
          else if (c === 20 && cur) cur[1] = num(i);
          else if (c === 42 && cur) cur[2] = num(i) || 0;
          else if (c === 97 || c === 92 || c === 75) break;
          i++;
        }
        ring.push(...polyPoints(verts, true));
      } else {
        while (i < n && raw[i][0] !== 93) i++;
        const ne = parseInt(raw[i] && raw[i][1], 10) || 0; i++;
        for (let e = 0; e < ne && i < n; e++) {
          while (i < n && raw[i][0] !== 72) i++;
          if (i >= n) break;
          const et = parseInt(raw[i][1], 10); i++;
          const vals = {};
          const multi = { 10: [], 20: [], 11: [], 21: [], 40: [], 42: [] };
          while (i < n && raw[i][0] !== 72 && raw[i][0] !== 97 && raw[i][0] !== 92) {
            const c = raw[i][0];
            if (multi[c]) multi[c].push(num(i));
            if (vals[c] === undefined) vals[c] = num(i);
            i++;
          }
          if (et === 1) {
            if (!ring.length) ring.push(vals[10], vals[20]);
            ring.push(vals[11], vals[21]);
          } else if (et === 2) {
            const r = vals[40] || 0;
            let s = (vals[50] || 0) * D2R, en = (vals[51] || 0) * D2R;
            const ccw = vals[73] !== 0;
            while (en <= s) en += Math.PI * 2;
            const pts = [];
            const steps = Math.max(4, Math.ceil((en - s) / (Math.PI / 24)));
            for (let k = 0; k <= steps; k++) {
              const t = s + (en - s) * k / steps;
              const a = ccw ? t : -t;
              pts.push(vals[10] + r * Math.cos(a), vals[20] + r * Math.sin(a));
            }
            ring.push(...pts);
          } else if (et === 3) {
            const cx = vals[10], cy = vals[20], mx = vals[11], my = vals[21];
            const ratio = vals[40] || 1;
            let s = (vals[50] || 0) * D2R, en = (vals[51] || 0) * D2R;
            const ccw = vals[73] !== 0;
            while (en <= s) en += Math.PI * 2;
            const steps = Math.max(6, Math.ceil((en - s) / (Math.PI / 24)));
            for (let k = 0; k <= steps; k++) {
              const t0 = s + (en - s) * k / steps;
              const t = ccw ? t0 : -t0;
              const ct = Math.cos(t), st = Math.sin(t);
              ring.push(cx + ct * mx - st * my * ratio, cy + ct * my + st * mx * ratio);
            }
          } else if (et === 4) {
            const ctrl = [];
            for (let k = 0; k < multi[10].length; k++) ctrl.push(multi[10][k], multi[20][k] || 0);
            const knots = multi[40];
            const deg = vals[94] || 3;
            let pts = ctrl.length >= 4 ? nurbsPoints(deg, knots, ctrl, multi[42].length ? multi[42] : null, Math.max(16, ctrl.length * 4)) : null;
            if (!pts) {
              pts = [];
              for (let k = 0; k < multi[11].length; k++) pts.push(multi[11][k], multi[21][k] || 0);
              if (!pts.length) pts = ctrl;
            }
            ring.push(...pts);
          }
        }
      }
      if (ring.length >= 6) rings.push(tPts(m, ring));
    }
    if (!rings.length) return;
    if (solid) {
      bl.fill(rings, col, lay, 1);
    } else {
      const lines = hatchPatternLines(raw, rings, m);
      if (lines) {
        for (const ln of lines) bl.line(ln, false, col, lay);
      } else {
        bl.fill(rings, col, lay, 0.25);
      }
      for (const r of rings) bl.line(r, true, col, lay);
    }
    for (const r of rings) for (let k = 0; k < r.length && k < 200; k += 2) bl.snap(r[k], r[k + 1]);
  }

  buildMLeader(raw, bl, col, lay) {
    // egyszerűsített: vezetővonalak és szöveg
    let inLine = false;
    let pts = [];
    let textPos = null, textH = 2.5, text = null;
    for (let i = 1; i < raw.length; i++) {
      const [c, v] = raw[i];
      if (c === 304 && text === null) text = v;
      else if (c === 12 && !textPos) textPos = [parseFloat(v), 0];
      else if (c === 22 && textPos && textPos[1] === 0) textPos[1] = parseFloat(v);
      else if (c === 41 && textH === 2.5) textH = parseFloat(v) || 2.5;
      else if (c === 304) { /* */ }
      if (c === 304 || c === 300) continue;
      if (c === 304) continue;
      if (typeof v === 'string' && v.trim() === 'LEADER_LINE{') { inLine = true; pts = []; continue; }
      if (inLine && c === 10) pts.push(parseFloat(v), 0);
      else if (inLine && c === 20 && pts.length) pts[pts.length - 1] = parseFloat(v);
      else if (inLine && v && v.trim() === '}') { inLine = false; if (pts.length >= 2) bl.line(pts, false, col, lay); }
    }
    if (text && textPos) bl.text(textPos[0], textPos[1] - textH, textH, 0, mtextPlain(text).split('\n')[0], 'left', 1, col, lay);
  }

  /** Új entitás hozzáadása nyers párokból. */
  addEntity(raw, subs = null) {
    const ent = { raw, subs, id: this.nextId++ };
    this.entities.push(ent);
    this.derive(ent);
    return ent;
  }

  /** Új entitás alap fejléce (típus, handle, tulajdonos, réteg). */
  newEntityHead(type, layer, aci) {
    const raw = [[0, type]];
    raw.push([5, this.newHandle()]);
    if (!this.isR12) {
      if (this.modelSpaceHandle) raw.push([330, this.modelSpaceHandle]);
      raw.push([100, 'AcDbEntity']);
    }
    raw.push([8, layer || this.currentLayer]);
    if (aci != null && aci !== 256) raw.push([62, String(aci)]);
    return raw;
  }

  sub(raw, marker) { if (!this.isR12) raw.push([100, marker]); }

  makeLine(x1, y1, x2, y2) {
    const r = this.newEntityHead('LINE');
    this.sub(r, 'AcDbLine');
    r.push([10, fmtNum(x1)], [20, fmtNum(y1)], [30, '0'], [11, fmtNum(x2)], [21, fmtNum(y2)], [31, '0']);
    return this.addEntity(r);
  }

  makePolyline(pts, closed) {
    if (this.isR12) {
      const r = this.newEntityHead('POLYLINE');
      r.push([66, '1'], [10, '0'], [20, '0'], [30, '0'], [70, closed ? '1' : '0']);
      const subs = [];
      for (let i = 0; i < pts.length; i += 2) {
        subs.push([[0, 'VERTEX'], [5, this.newHandle()], [8, getStr(r, 8)], [10, fmtNum(pts[i])], [20, fmtNum(pts[i + 1])], [30, '0'], [70, '0']]);
      }
      subs.push([[0, 'SEQEND'], [5, this.newHandle()], [8, getStr(r, 8)]]);
      return this.addEntity(r, subs);
    }
    const r = this.newEntityHead('LWPOLYLINE');
    this.sub(r, 'AcDbPolyline');
    r.push([90, String(pts.length / 2)], [70, closed ? '1' : '0'], [43, '0']);
    for (let i = 0; i < pts.length; i += 2) r.push([10, fmtNum(pts[i])], [20, fmtNum(pts[i + 1])]);
    return this.addEntity(r);
  }

  makeCircle(cx, cy, rad) {
    const r = this.newEntityHead('CIRCLE');
    this.sub(r, 'AcDbCircle');
    r.push([10, fmtNum(cx)], [20, fmtNum(cy)], [30, '0'], [40, fmtNum(rad)]);
    return this.addEntity(r);
  }

  makeArc(cx, cy, rad, a0deg, a1deg) {
    const r = this.newEntityHead('ARC');
    this.sub(r, 'AcDbCircle');
    r.push([10, fmtNum(cx)], [20, fmtNum(cy)], [30, '0'], [40, fmtNum(rad)]);
    this.sub(r, 'AcDbArc');
    r.push([50, fmtNum(a0deg)], [51, fmtNum(a1deg)]);
    return this.addEntity(r);
  }

  makeText(x, y, h, text, rotDeg = 0) {
    const r = this.newEntityHead('TEXT');
    this.sub(r, 'AcDbText');
    r.push([10, fmtNum(x)], [20, fmtNum(y)], [30, '0'], [40, fmtNum(h)], [1, text]);
    if (rotDeg) r.push([50, fmtNum(rotDeg)]);
    this.sub(r, 'AcDbText');
    return this.addEntity(r);
  }

  makePoint(x, y) {
    // a CAD-ben is látható pontjel: ha a rajzban a pont csak egy képpont ($PDMODE 0/1), kör + kereszt lesz (34)
    if (!this.pdSet) {
      this.pdSet = true;
      // méret: rajzi egységben a felirathoz igazítva (pointSizeHint), különben a képernyő 2%-a
      const m = parseInt(this.headerVar('$PDMODE') || '0', 10) || 0;
      const cur = parseFloat(this.headerVar('$PDSIZE') || '0') || 0;
      const sz = this.pointSizeHint > 0 ? fmtNum(this.pointSizeHint) : '-2';
      if (m === 0 || m === 1) {
        this.setHeaderVar('$PDMODE', 70, '34');
        if (!cur || cur === -2.5) this.setHeaderVar('$PDSIZE', 40, sz);
      } else if (m === 34 && cur === -2.5) this.setHeaderVar('$PDSIZE', 40, sz); // 1.12.1–1.12.2 alapértéke
    }
    const r = this.newEntityHead('POINT');
    this.sub(r, 'AcDbPoint');
    r.push([10, fmtNum(x)], [20, fmtNum(y)], [30, '0']);
    return this.addEntity(r);
  }

  /** Mentés előtti előkészítés (HANDSEED frissítése). */
  prepareSave() {
    this.setHeaderVar('$HANDSEED', 5, (this.maxHandle + 1).toString(16).toUpperCase());
  }

  extents(robust = true) {
    const xs = [], ys = [];
    let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
    for (const e of this.entities) {
      const b = e.geo && e.geo.bbox;
      if (!b || e.deleted || e.geo.paper || !this.layerVisible(e.geo.layer)) continue;
      if (b[0] < minx) minx = b[0]; if (b[1] < miny) miny = b[1];
      if (b[2] > maxx) maxx = b[2]; if (b[3] > maxy) maxy = b[3];
      xs.push((b[0] + b[2]) / 2); ys.push((b[1] + b[3]) / 2);
    }
    if (!xs.length) return null;
    if (robust && xs.length > 20) {
      xs.sort((a, b) => a - b); ys.sort((a, b) => a - b);
      const q = (arr, f) => arr[Math.min(arr.length - 1, Math.max(0, Math.floor(arr.length * f)))];
      const rx0 = q(xs, 0.01), rx1 = q(xs, 0.99), ry0 = q(ys, 0.01), ry1 = q(ys, 0.99);
      const w = Math.max(rx1 - rx0, ry1 - ry0, 1e-6);
      // ha a teljes kiterjedés sokkal nagyobb, mint a „mag", akkor a magot használjuk
      if ((maxx - minx) > w * 20 || (maxy - miny) > w * 20) {
        const pad = w * 0.1;
        return [rx0 - pad, ry0 - pad, rx1 + pad, ry1 + pad];
      }
    }
    return [minx, miny, maxx, maxy];
  }
}

export function polyPoints(verts, closed) {
  const pts = [];
  const n = verts.length;
  if (!n) return pts;
  pts.push(verts[0][0], verts[0][1]);
  for (let i = 0; i < n; i++) {
    const j = i + 1;
    if (j >= n && !closed) break;
    const a = verts[i], b = verts[j % n];
    if (j >= n && a[2] === 0) break; // zárt, egyenes záró szakasz: a rajzoló zárja
    bulgePoints(a[0], a[1], b[0], b[1], a[2] || 0, pts);
  }
  return pts;
}

export function primsBBox(prims) {
  let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
  const add = (x, y) => {
    if (x < minx) minx = x; if (x > maxx) maxx = x;
    if (y < miny) miny = y; if (y > maxy) maxy = y;
  };
  for (const p of prims) {
    if (p.nobox) continue;
    switch (p.k) {
      case K_LINE: for (let i = 0; i < p.p.length; i += 2) add(p.p[i], p.p[i + 1]); break;
      case K_ARC: add(p.cx - p.r, p.cy - p.r); add(p.cx + p.r, p.cy + p.r); break;
      case K_FILL: for (const r of p.rings) for (let i = 0; i < r.length; i += 2) add(r[i], r[i + 1]); break;
      case K_TEXT: {
        const w = textWidth(p);
        const c = Math.cos(p.rot), s = Math.sin(p.rot);
        let x0 = p.align === 'left' ? 0 : p.align === 'center' ? -w / 2 : -w;
        for (const [u, v] of [[x0, -0.3 * p.h], [x0 + w, -0.3 * p.h], [x0, p.h], [x0 + w, p.h]]) add(p.x + u * c - v * s, p.y + u * s + v * c);
        break;
      }
      case K_POINT: add(p.x, p.y); break;
    }
  }
  if (minx === Infinity || !Number.isFinite(minx) || !Number.isFinite(maxy)) return null;
  return [minx, miny, maxx, maxy];
}

export function textWidth(p) { return p.str.length * p.h * TEXT_W * (p.wf || 1); }

// ---------- Sraffozás mintázat vonalai ----------
function hatchPatternLines(raw, rings, m) {
  // mintázat vonaldefiníciók beolvasása (78 = vonalak száma)
  let i = 1;
  while (i < raw.length && raw[i][0] !== 78) i++;
  if (i >= raw.length) return null;
  const nl = parseInt(raw[i][1], 10) || 0;
  i++;
  const defs = [];
  for (let k = 0; k < nl && i < raw.length; k++) {
    const d = { ang: 0, bx: 0, by: 0, ox: 0, oy: 0, dashes: [] };
    while (i < raw.length && raw[i][0] !== 53) i++;
    if (i >= raw.length) break;
    d.ang = parseFloat(raw[i][1]) * D2R; i++;
    let nd = 0;
    while (i < raw.length && raw[i][0] !== 53 && raw[i][0] !== 47 && raw[i][0] !== 98) {
      const c = raw[i][0], v = parseFloat(raw[i][1]);
      if (c === 43) d.bx = v; else if (c === 44) d.by = v;
      else if (c === 45) d.ox = v; else if (c === 46) d.oy = v;
      else if (c === 79) nd = v; else if (c === 49) d.dashes.push(v);
      i++;
    }
    defs.push(d);
  }
  if (!defs.length) return null;
  // befoglaló
  let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
  for (const r of rings) for (let k = 0; k < r.length; k += 2) {
    minx = Math.min(minx, r[k]); maxx = Math.max(maxx, r[k]); miny = Math.min(miny, r[k + 1]); maxy = Math.max(maxy, r[k + 1]);
  }
  const lines = [];
  let budget = 4000;
  for (const d of defs) {
    let dx = Math.cos(d.ang), dy = Math.sin(d.ang);
    let bx = d.bx, by = d.by, ox = d.ox, oy = d.oy;
    if (!isIdent(m)) {
      [bx, by] = apply(m, bx, by); [ox, oy] = applyVec(m, ox, oy); [dx, dy] = applyVec(m, dx, dy);
      const l = Math.hypot(dx, dy) || 1; dx /= l; dy /= l;
    }
    const nx = -dy, ny = dx;
    const sp = ox * nx + oy * ny;
    if (Math.abs(sp) < 1e-9) continue;
    const corners = [[minx, miny], [maxx, miny], [minx, maxy], [maxx, maxy]];
    let pmin = Infinity, pmax = -Infinity;
    for (const [cx, cy] of corners) {
      const pr = (cx - bx) * nx + (cy - by) * ny;
      pmin = Math.min(pmin, pr); pmax = Math.max(pmax, pr);
    }
    let k0 = Math.ceil(Math.min(pmin / sp, pmax / sp)), k1 = Math.floor(Math.max(pmin / sp, pmax / sp));
    if (k1 - k0 + 1 > budget) return null;
    budget -= Math.max(0, k1 - k0 + 1);
    const dashLen = d.dashes.reduce((a, b) => a + Math.abs(b), 0);
    for (let k = k0; k <= k1; k++) {
      const px = bx + ox * k, py = by + oy * k;
      // metszéspontok a gyűrűkkel (paraméter a vonal mentén)
      const ts = [];
      for (const r of rings) {
        const n = r.length / 2;
        for (let a = 0; a < n; a++) {
          const b = (a + 1) % n;
          const ax = r[2 * a], ay = r[2 * a + 1], qx = r[2 * b], qy = r[2 * b + 1];
          const sa = (ax - px) * nx + (ay - py) * ny, sb = (qx - px) * nx + (qy - py) * ny;
          if ((sa > 0) === (sb > 0)) continue;
          const t = sa / (sa - sb);
          const ix = ax + (qx - ax) * t, iy = ay + (qy - ay) * t;
          ts.push((ix - px) * dx + (iy - py) * dy);
        }
      }
      ts.sort((a, b) => a - b);
      for (let s = 0; s + 1 < ts.length; s += 2) {
        const u0 = ts[s], u1 = ts[s + 1];
        if (d.dashes.length && dashLen > 0 && d.dashes.some(v => v < 0)) {
          // szaggatott vonal
          let u = Math.floor(u0 / dashLen) * dashLen;
          let guard = 0;
          while (u < u1 && guard++ < 2000) {
            for (const dv of d.dashes) {
              const len = Math.abs(dv);
              const a = Math.max(u, u0), b = Math.min(u + (dv === 0 ? 0 : len), u1);
              if (dv >= 0 && b >= a && a < u1) {
                const e = dv === 0 ? Math.min(a + dashLen * 0.02, u1) : b;
                lines.push([px + dx * a, py + dy * a, px + dx * e, py + dy * e]);
              }
              u += len;
              if (u >= u1) break;
            }
          }
          if (lines.length > 30000) return null;
        } else {
          lines.push([px + dx * u0, py + dy * u0, px + dx * u1, py + dy * u1]);
        }
      }
    }
  }
  return lines;
}
