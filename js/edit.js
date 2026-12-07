// Szerkesztési műveletek a nyers DXF párokon.
import { getNum, getStr, setVal, removeCode, fmtNum } from './dxf.js';
import { entType, mtextRawContent } from './model.js';
import { ocsMatrix, invert, mul, apply, applyVec, IDENT, rotate as rotM, translate as trM } from './geom.js';

const OCS_TYPES = new Set(['CIRCLE', 'ARC', 'LWPOLYLINE', 'TEXT', 'ATTRIB', 'ATTDEF', 'INSERT', 'HATCH', 'SOLID', 'TRACE', 'POLYLINE', 'VERTEX']);
const VECTOR_CODES = {
  ELLIPSE: [11], MTEXT: [11], XLINE: [11], RAY: [11], SPLINE: [12, 13], IMAGE: [11, 12], WIPEOUT: [11, 12],
};
const ANGLE_CODES = {
  TEXT: [50], ATTRIB: [50], ATTDEF: [50], INSERT: [50], MTEXT: [50], ARC: [50, 51], DIMENSION: [50],
};
export const MOVABLE = new Set(['LINE', 'LWPOLYLINE', 'POLYLINE', 'CIRCLE', 'ARC', 'ELLIPSE', 'SPLINE', 'TEXT', 'MTEXT',
  'INSERT', 'POINT', 'SOLID', 'TRACE', '3DFACE', 'HATCH', 'DIMENSION', 'LEADER', 'XLINE', 'RAY', 'IMAGE']);
export const COPYABLE = new Set(['LINE', 'LWPOLYLINE', 'POLYLINE', 'CIRCLE', 'ARC', 'ELLIPSE', 'SPLINE', 'TEXT', 'MTEXT',
  'INSERT', 'POINT', 'SOLID', 'TRACE', '3DFACE', 'HATCH', 'LEADER', 'XLINE', 'RAY']);

function rawExtrusionMatrix(raw) {
  let nx = 0, ny = 0, nz = 1, f = false;
  for (let i = 1; i < raw.length; i++) {
    const c = raw[i][0];
    if (c === 210) { nx = parseFloat(raw[i][1]) || 0; f = true; }
    else if (c === 220) ny = parseFloat(raw[i][1]) || 0;
    else if (c === 230) { nz = parseFloat(raw[i][1]); f = true; }
  }
  if (!f) return IDENT;
  return ocsMatrix(nx, ny, Number.isFinite(nz) ? nz : 1);
}

/** Egy nyers párlista transzformálása merev (forgatás+eltolás) M világ-mátrixszal. */
function transformRaw(raw, M, dAngle, parentOcs) {
  const type = raw[0][1].trim();
  let L = M, da = dAngle;
  let is3dPoly = false;
  if (type === 'POLYLINE') is3dPoly = (getNum(raw, 70, 0) & (8 | 16 | 64)) !== 0;
  const O = type === 'VERTEX' ? parentOcs : rawExtrusionMatrix(raw);
  if (O && OCS_TYPES.has(type) && !is3dPoly && O !== IDENT) {
    L = mul(invert(O), mul(M, O));
    if (O[0] * O[3] - O[1] * O[2] < 0) da = -dAngle;
  }
  const vec = VECTOR_CODES[type] || [];
  const ang = ANGLE_CODES[type] || [];
  let hatchStarted = type !== 'HATCH';
  let edgeType = 0;
  for (let i = 1; i < raw.length; i++) {
    const c = raw[i][0];
    if (type === 'HATCH') {
      if (c === 91) hatchStarted = true;
      if (c === 72) edgeType = parseInt(raw[i][1], 10);
      if (c === 92) edgeType = 0;
    }
    if (c >= 10 && c <= 18) {
      if (!hatchStarted) continue;
      // keressük a hozzá tartozó y-t
      let j = i + 1;
      while (j < raw.length && raw[j][0] !== c + 10 && !(raw[j][0] >= 10 && raw[j][0] <= 18)) j++;
      const x = parseFloat(raw[i][1]);
      const y = j < raw.length && raw[j][0] === c + 10 ? parseFloat(raw[j][1]) : 0;
      if (!Number.isFinite(x)) continue;
      const isVec = vec.includes(c) || (type === 'HATCH' && edgeType === 3 && c === 11) || (type === 'HATCH' && edgeType === 4 && (c === 12 || c === 13));
      const [nx, ny] = isVec ? applyVec(L, x, y) : apply(L, x, y);
      raw[i][1] = fmtNum(nx);
      if (j < raw.length && raw[j][0] === c + 10) raw[j][1] = fmtNum(ny);
      else if (!isVec) raw.splice(i + 1, 0, [c + 10, fmtNum(ny)]);
    } else if (c === 211 && type === 'LEADER') {
      const x = parseFloat(raw[i][1]);
      const j = raw.findIndex((p, k) => k > i && p[0] === 221);
      const y = j > 0 ? parseFloat(raw[j][1]) : 0;
      const [nx, ny] = applyVec(M, x, y);
      raw[i][1] = fmtNum(nx);
      if (j > 0) raw[j][1] = fmtNum(ny);
    } else if (da && ang.includes(c)) {
      const v = parseFloat(raw[i][1]) || 0;
      let nv = v + da * 180 / Math.PI;
      nv = ((nv % 360) + 360) % 360;
      raw[i][1] = fmtNum(nv);
    }
  }
  if (da && ANGLE_CODES[type] && ANGLE_CODES[type].includes(50) && !raw.some(p => p[0] === 50) && type !== 'MTEXT' && type !== 'DIMENSION') {
    const nv = ((da * 180 / Math.PI) % 360 + 360) % 360;
    // a megfelelő alosztályba kell beszúrni: INSERT-nél a skála/beszúrási pont, szövegnél a magasság után
    const anchors = type === 'INSERT' ? [43, 42, 41, 30, 20] : [40];
    let pos = -1;
    for (const a of anchors) {
      for (let k = raw.length - 1; k >= 1; k--) if (raw[k][0] === a) { pos = k + 1; break; }
      if (pos > 0) break;
    }
    if (pos < 0) pos = raw.length;
    raw.splice(pos, 0, [50, fmtNum(nv)]);
  }
  return O;
}

/** Entitás (és al-elemei, méretezés blokkja) transzformálása. */
export function transformEntity(dw, ent, M, dAngle) {
  const O = transformRaw(ent.raw, M, dAngle, null);
  if (ent.subs) for (const s of ent.subs) transformRaw(s, M, dAngle, O);
  const type = entType(ent);
  if (type === 'DIMENSION') {
    const bname = getStr(ent.raw, 2, '');
    const b = bname.startsWith('*') ? dw.getBlock(bname) : null;
    if (b) {
      for (const be of b.entities) {
        transformRaw(be.raw, M, dAngle, null);
        if (be.subs) for (const s of be.subs) transformRaw(s, M, dAngle, rawExtrusionMatrix(be.raw));
      }
      dw.invalidateBlock(bname);
      return b.entities;
    }
  }
  return [];
}

export function moveMatrix(dx, dy) { return trM(dx, dy); }
export function rotateMatrix(cx, cy, a) { return mul(trM(cx, cy), mul(rotM(a), trM(-cx, -cy))); }

// ---------- pillanatkép / visszavonás ----------
export function snapshot(ent) {
  return {
    raw: ent.raw.map(p => [p[0], p[1]]),
    subs: ent.subs ? ent.subs.map(s => s.map(p => [p[0], p[1]])) : null,
    deleted: !!ent.deleted,
  };
}
export function restore(ent, snap) {
  ent.raw = snap.raw.map(p => [p[0], p[1]]);
  ent.subs = snap.subs ? snap.subs.map(s => s.map(p => [p[0], p[1]])) : null;
  ent.deleted = snap.deleted;
}

// ---------- másolás ----------
function stripReactors(raw) {
  const out = [raw[0]];
  let skip = false;
  for (let i = 1; i < raw.length; i++) {
    const [c, v] = raw[i];
    if (c === 102) {
      const t = v.trim();
      if (t.startsWith('{')) { skip = true; continue; }
      if (t === '}') { skip = false; continue; }
    }
    if (skip) continue;
    if (c === 360) continue;
    out.push([c, v]);
  }
  return out;
}

export function cloneEntity(dw, ent) {
  const type = entType(ent);
  let raw = stripReactors(ent.raw);
  const h = dw.newHandle();
  let ownerDone = false;
  raw = raw.filter((p, i) => {
    if (p[0] === 330) {
      if (ownerDone || type === 'HATCH' && i > 3) return false;
      ownerDone = true;
    }
    return true;
  });
  for (const p of raw) {
    if (p[0] === 5) p[1] = h;
    else if (p[0] === 330 && dw.modelSpaceHandle) p[1] = dw.modelSpaceHandle;
    else if (type === 'HATCH' && p[0] === 97) p[1] = '0';
    else if (type === 'HATCH' && p[0] === 71) p[1] = '0';
  }
  if (!raw.some(p => p[0] === 5)) raw.splice(1, 0, [5, h]);
  let subs = null;
  if (ent.subs) {
    subs = ent.subs.map(s => {
      const r = stripReactors(s);
      for (const p of r) {
        if (p[0] === 5) p[1] = dw.newHandle();
        else if (p[0] === 330) p[1] = h;
      }
      return r;
    });
  }
  return dw.addEntity(raw, subs);
}

// ---------- tulajdonságok ----------
export function setLayer(ent, layer) {
  setVal(ent.raw, 8, layer);
  if (ent.subs) for (const s of ent.subs) {
    const t = s[0][1].trim();
    if (t === 'SEQEND' || t === 'VERTEX') setVal(s, 8, layer);
  }
}

export function setColor(ent, aci) {
  removeCode(ent.raw, 420);
  removeCode(ent.raw, 430);
  if (aci === 256) removeCode(ent.raw, 62);
  else setVal(ent.raw, 62, String(aci), 8);
}

export function textOf(ent) {
  const t = entType(ent);
  if (t === 'TEXT') return getStr(ent.raw, 1, '');
  if (t === 'MTEXT') return mtextRawContent(ent.raw);
  return null;
}

export function setText(ent, text) {
  const t = entType(ent);
  if (t === 'TEXT') { setVal(ent.raw, 1, text.replace(/\n/g, ' ')); return; }
  if (t === 'MTEXT') {
    removeCode(ent.raw, 3);
    const s = text.replace(/\r?\n/g, '\\P');
    const chunks = [];
    let rest = s;
    while (rest.length > 250) { chunks.push(rest.slice(0, 250)); rest = rest.slice(250); }
    // az 1-es kód előtt jönnek a 3-as darabok
    let idx = ent.raw.findIndex(p => p[0] === 1);
    if (idx < 0) { ent.raw.push([1, rest]); idx = ent.raw.length - 1; } else ent.raw[idx][1] = rest;
    ent.raw.splice(idx, 0, ...chunks.map(c => [3, c]));
  }
}

export function attributes(ent) {
  if (!ent.subs) return [];
  return ent.subs.filter(s => s[0][1].trim() === 'ATTRIB').map(s => ({ raw: s, tag: getStr(s, 2, ''), value: getStr(s, 1, '') }));
}

// ---------- fogópontok ----------
export function grips(ent) {
  const type = entType(ent);
  const raw = ent.raw;
  const out = [];
  const pointAt = (r, i) => {
    const x = parseFloat(r[i][1]);
    const j = r.findIndex((p, k) => k > i && p[0] === r[i][0] + 10);
    return { x, y: j > 0 ? parseFloat(r[j][1]) : 0, xi: i, yi: j };
  };
  const O = rawExtrusionMatrix(raw);
  const ocs = OCS_TYPES.has(type) && O !== IDENT;
  const mk = (r, i, kind) => {
    const p = pointAt(r, i);
    if (!Number.isFinite(p.x)) return;
    const [wx, wy] = ocs ? apply(O, p.x, p.y) : [p.x, p.y];
    out.push({
      x: wx, y: wy, kind,
      set(nx, ny) {
        const [lx, ly] = ocs ? apply(invert(O), nx, ny) : [nx, ny];
        r[p.xi][1] = fmtNum(lx);
        if (p.yi > 0) r[p.yi][1] = fmtNum(ly);
      },
    });
  };
  if (type === 'LINE') {
    raw.forEach((p, i) => { if (p[0] === 10 || p[0] === 11) mk(raw, i, 'pt'); });
  } else if (type === 'LWPOLYLINE') {
    raw.forEach((p, i) => { if (p[0] === 10) mk(raw, i, 'pt'); });
  } else if (type === 'POLYLINE' && ent.subs && !(getNum(raw, 70, 0) & (16 | 64))) {
    for (const s of ent.subs) if (s[0][1].trim() === 'VERTEX') { const i = s.findIndex(p => p[0] === 10); if (i > 0) mk(s, i, 'pt'); }
  } else if (type === 'CIRCLE' || type === 'ARC') {
    const i = raw.findIndex(p => p[0] === 10);
    if (i > 0) {
      const c = pointAt(raw, i);
      const ri = raw.findIndex(p => p[0] === 40);
      const r = ri > 0 ? parseFloat(raw[ri][1]) : 0;
      const [wx, wy] = ocs ? apply(O, c.x, c.y) : [c.x, c.y];
      out.push({ x: wx, y: wy, kind: 'move', set: null });
      if (ri > 0 && type === 'CIRCLE') {
        out.push({ x: wx + r, y: wy, kind: 'radius', set(nx, ny) { raw[ri][1] = fmtNum(Math.hypot(nx - wx, ny - wy)); } });
      }
    }
  } else if (type === 'POINT' || type === 'INSERT' || type === 'TEXT' || type === 'MTEXT' || type === 'ELLIPSE') {
    const i = raw.findIndex(p => p[0] === 10);
    if (i > 0) {
      const c = pointAt(raw, i);
      const [wx, wy] = ocs ? apply(O, c.x, c.y) : [c.x, c.y];
      out.push({ x: wx, y: wy, kind: 'move', set: null });
    }
  }
  return out;
}
