// Fotók képként (IMAGE + IMAGEDEF) a rajzba – a számítógépes CAD (AutoCAD, BricsCAD, ZWCAD, DraftSight)
// így a rajzon a helyén mutatja a fotót. A DWG/DXF formátum a raszterképet nem tárolja magában
// (az AutoCAD is külső hivatkozásként kezeli), ezért a kép fájlja a rajz mellé, ugyanabba a mappába
// kerül (ZIP csomag, mint az AutoCAD „eTransmit”). Az elérési út csak a fájlnév: az AutoCAD a rajz
// mappájában keresi.

const num = (v) => {
  const s = (Math.round(v * 1e6) / 1e6).toString();
  return s === '-0' ? '0' : s;
};

/** Az OBJECTS szekció gyökérszótára, és benne (vagy újonnan) az ACAD_IMAGE_DICT. */
function imageDict(dw, objs) {
  const P = objs.pairs;
  const ri = P.findIndex(p => p[0] === 0 && String(p[1]).trim() === 'DICTIONARY');
  if (ri < 0) return null;
  const end = (i) => { let j = i + 1; while (j < P.length && P[j][0] !== 0) j++; return j; };
  const hOf = (i) => { const e = end(i); for (let k = i + 1; k < e; k++) if (P[k][0] === 5) return String(P[k][1]).trim(); return null; };
  const root = hOf(ri);
  const re = end(ri);
  for (let k = ri + 1; k < re; k++) {
    if (P[k][0] === 3 && String(P[k][1]).trim() === 'ACAD_IMAGE_DICT' && P[k + 1] && P[k + 1][0] === 350) {
      const h = String(P[k + 1][1]).trim();
      const di = P.findIndex((p, i) => p[0] === 0 && String(p[1]).trim() === 'DICTIONARY' && hOf(i) === h);
      if (di >= 0) return { handle: h, index: di, P, end };
    }
  }
  // új képszótár
  const h = dw.newHandle();
  P.splice(re, 0, [3, 'ACAD_IMAGE_DICT'], [350, h]);
  const at = end(ri);
  P.splice(at, 0, [0, 'DICTIONARY'], [5, h], [102, '{ACAD_REACTORS'], [330, root], [102, '}'], [330, root], [100, 'AcDbDictionary'], [281, '1']);
  return { handle: h, index: at, P, end };
}

/**
 * Képek hozzáadása. items: [{ file, x, y, wPx, hPx, width, layer }] – (x, y) a kép bal alsó sarka,
 * width a kép szélessége rajzi egységben. Visszaad: a hozzáadott képek száma.
 */
export function addImages(dw, items) {
  if (dw.isR12 || !items.length) return 0;
  const objs = dw.doc.sections.find(s => s.name === 'OBJECTS');
  if (!objs || !objs.pairs) return 0;
  const dict = imageDict(dw, objs);
  if (!dict) return 0;
  const P = dict.P;
  const have = new Set();
  for (let i = 0; i < P.length; i++) if (P[i][0] === 0 && String(P[i][1]).trim() === 'IMAGEDEF') {
    for (let k = i + 1; k < P.length && P[k][0] !== 0; k++) if (P[k][0] === 1) have.add(String(P[k][1]).trim().toLowerCase());
  }
  let n = 0;
  for (const it of items) {
    if (have.has(it.file.toLowerCase())) continue;
    const D = dw.newHandle(), RX = dw.newHandle();
    dw.ensureLayer(it.layer || 'FOTO_KEP', 6);
    const raw = dw.newEntityHead('IMAGE', it.layer || 'FOTO_KEP');
    const I = raw.find(p => p[0] === 5)[1];
    const u = it.width / it.wPx; // egy képpont mérete
    raw.push([100, 'AcDbRasterImage'], [90, '0'],
      [10, num(it.x)], [20, num(it.y)], [30, '0'],
      [11, num(u)], [21, '0'], [31, '0'],
      [12, '0'], [22, num(u)], [32, '0'],
      [13, String(it.wPx)], [23, String(it.hPx)],
      [340, D], [70, '7'], [280, '0'], [281, '50'], [282, '50'], [283, '0'], [360, RX],
      [71, '1'], [91, '2'], [14, '-0.5'], [24, '-0.5'], [14, num(it.wPx - 0.5)], [24, num(it.hPx - 0.5)]);
    dw.addEntity(raw);
    // a képszótár bejegyzése + IMAGEDEF + IMAGEDEF_REACTOR
    const de = dict.end(dict.index);
    P.splice(de, 0, [3, it.file.replace(/\.[^.]+$/, '')], [350, D]);
    P.push([0, 'IMAGEDEF'], [5, D], [102, '{ACAD_REACTORS'], [330, dict.handle], [330, RX], [102, '}'], [330, dict.handle],
      [100, 'AcDbRasterImageDef'], [90, '0'], [1, it.file], [10, String(it.wPx)], [20, String(it.hPx)],
      [11, '1'], [21, '1'], [280, '1'], [281, '0']);
    P.push([0, 'IMAGEDEF_REACTOR'], [5, RX], [330, I], [100, 'AcDbRasterImageDefReactor'], [90, '2'], [330, I]);
    have.add(it.file.toLowerCase());
    n++;
  }
  return n;
}
