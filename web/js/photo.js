// Fénykép helyadattal: JPEG EXIF olvasás/írás (GPS IFD), koordináta-felirat a képre.
// Külső könyvtár nélkül; az új EXIF blokkot big-endian TIFF-ként építjük fel.

/** JPEG szegmensek: [{ marker, start, end, dataStart }] az SOS-ig. */
function segments(b) {
  if (b[0] !== 0xFF || b[1] !== 0xD8) return null;
  const out = [];
  let i = 2;
  while (i + 4 <= b.length) {
    if (b[i] !== 0xFF) return out;
    const m = b[i + 1];
    if (m === 0xD8 || (m >= 0xD0 && m <= 0xD7) || m === 0x01) { i += 2; continue; }
    const len = (b[i + 2] << 8) | b[i + 3];
    out.push({ marker: m, start: i, end: i + 2 + len, dataStart: i + 4 });
    if (m === 0xDA) break; // képadat kezdete
    i += 2 + len;
  }
  return out;
}

export function isJpeg(b) { return b && b.length > 3 && b[0] === 0xFF && b[1] === 0xD8; }

/** A meglévő EXIF néhány mezője (tájolás, dátum, gyártó, típus). */
export function readExif(b) {
  const res = { orientation: 1 };
  const segs = segments(b); if (!segs) return res;
  const app1 = segs.find(s => s.marker === 0xE1 && b[s.dataStart] === 0x45 && b[s.dataStart + 1] === 0x78 && b[s.dataStart + 2] === 0x69 && b[s.dataStart + 3] === 0x66);
  if (!app1) return res;
  const t = app1.dataStart + 6;
  const le = b[t] === 0x49;
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const u16 = (o) => dv.getUint16(t + o, le), u32 = (o) => dv.getUint32(t + o, le);
  const str = (o, n) => { let s = ''; for (let k = 0; k < n; k++) { const c = b[t + o + k]; if (!c) break; s += String.fromCharCode(c); } return s; };
  const readIfd = (off, cb) => {
    if (off <= 0 || t + off + 2 > app1.end) return;
    const n = u16(off);
    for (let k = 0; k < n; k++) {
      const e = off + 2 + k * 12;
      if (t + e + 12 > app1.end) return;
      const tag = u16(e), type = u16(e + 2), cnt = u32(e + 4);
      const valOff = (type === 2 && cnt > 4) ? u32(e + 8) : e + 8;
      cb(tag, type, cnt, valOff, e);
    }
  };
  try {
    let exifPtr = 0;
    readIfd(u32(4), (tag, type, cnt, vo, e) => {
      if (tag === 0x0112) res.orientation = u16(e + 8);
      else if (tag === 0x010F) res.make = str(vo, cnt);
      else if (tag === 0x0110) res.model = str(vo, cnt);
      else if (tag === 0x8769) exifPtr = u32(e + 8);
    });
    if (exifPtr) readIfd(exifPtr, (tag, type, cnt, vo) => { if (tag === 0x9003) res.dateTimeOriginal = str(vo, cnt); });
  } catch (_) { /* sérült EXIF: alapértékek */ }
  return res;
}

// ---- TIFF/EXIF építő ----
const ASCII = 2, SHORT = 3, LONG = 4, RATIONAL = 5, BYTE = 1, UNDEF = 7;
const SIZE = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1 };

function utf8(s) { return new TextEncoder().encode(s); }

/** IFD bejegyzések: { tag, type, count, data(Uint8Array big-endian) } */
function entry(tag, type, values) {
  let data;
  if (type === ASCII) { const u = utf8(String(values)); data = new Uint8Array(u.length + 1); data.set(u); }
  else if (type === UNDEF || type === BYTE) data = Uint8Array.from(values);
  else {
    const n = values.length;
    data = new Uint8Array(n * SIZE[type]);
    const dv = new DataView(data.buffer);
    values.forEach((v, i) => {
      if (type === SHORT) dv.setUint16(i * 2, v);
      else if (type === LONG) dv.setUint32(i * 4, v);
      else if (type === RATIONAL) { dv.setUint32(i * 8, v[0]); dv.setUint32(i * 8 + 4, v[1]); }
    });
  }
  return { tag, type, count: type === ASCII || type === UNDEF || type === BYTE ? data.length : values.length, data };
}

function rat(x, den) { return [Math.max(0, Math.round(x * den)), den]; }
function dmsRat(deg) {
  const a = Math.abs(deg);
  const d = Math.floor(a), mf = (a - d) * 60, m = Math.floor(mf), s = (mf - m) * 60;
  return [[d, 1], [m, 1], rat(s, 10000)];
}
const pad = (n, w = 2) => String(n).padStart(w, '0');
export function exifDate(d) { return `${d.getFullYear()}:${pad(d.getMonth() + 1)}:${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; }

/** Egy IFD bináris alakja adott eltolásnál (a nagy értékek az IFD után következnek). */
function buildIfd(entries, offset, nextIfd = 0) {
  entries.sort((a, b) => a.tag - b.tag);
  const head = 2 + entries.length * 12 + 4;
  let extra = 0;
  for (const e of entries) if (e.data.length > 4) extra += e.data.length + (e.data.length & 1);
  const buf = new Uint8Array(head + extra);
  const dv = new DataView(buf.buffer);
  dv.setUint16(0, entries.length);
  let p = head;
  entries.forEach((e, i) => {
    const o = 2 + i * 12;
    dv.setUint16(o, e.tag); dv.setUint16(o + 2, e.type); dv.setUint32(o + 4, e.count);
    if (e.data.length <= 4) buf.set(e.data, o + 8);
    else { dv.setUint32(o + 8, offset + p); buf.set(e.data, p); p += e.data.length + (e.data.length & 1); }
  });
  dv.setUint32(2 + entries.length * 12, nextIfd);
  return buf;
}

/**
 * Új EXIF (APP1) blokk. pos: { lat, lon, alt, acc, t }, meta: { orientation, make, model, date, description }.
 */
export function buildExif(pos, meta = {}) {
  const date = meta.date || new Date();
  const ifd0 = [
    entry(0x0131, ASCII, 'DWG Mobile'),
    entry(0x0132, ASCII, exifDate(date)),
    entry(0x0112, SHORT, [meta.orientation || 1]),
  ];
  if (meta.make) ifd0.push(entry(0x010F, ASCII, meta.make));
  if (meta.model) ifd0.push(entry(0x0110, ASCII, meta.model));
  if (meta.description) {
    // ImageDescription csak ASCII-t garantál: ékezetek nélkül; a teljes szöveg Unicode-ban a UserComment és XPComment mezőbe
    const ascii = meta.description.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x20-\x7E]/g, '?');
    ifd0.push(entry(0x010E, ASCII, ascii));
    const le = []; for (const ch of meta.description + '\0') { const c = ch.charCodeAt(0); le.push(c & 255, c >> 8); }
    ifd0.push(entry(0x9C9C, BYTE, le));
  }
  const exif = [entry(0x9000, UNDEF, [0x30, 0x32, 0x33, 0x32]), entry(0x9003, ASCII, meta.dateTimeOriginal || exifDate(date))];
  if (meta.description) {
    const uc = [0x55, 0x4E, 0x49, 0x43, 0x4F, 0x44, 0x45, 0]; // "UNICODE\0", majd UCS-2 big-endian (MM)
    for (const ch of meta.description) { const c = ch.charCodeAt(0); uc.push(c >> 8, c & 255); }
    exif.push(entry(0x9286, UNDEF, uc));
  }
  let gps = null;
  if (pos && Number.isFinite(pos.lat) && Number.isFinite(pos.lon)) {
    const gt = new Date(pos.t || date.getTime());
    gps = [
      entry(0x0000, BYTE, [2, 3, 0, 0]),
      entry(0x0001, ASCII, pos.lat >= 0 ? 'N' : 'S'),
      entry(0x0002, RATIONAL, dmsRat(pos.lat)),
      entry(0x0003, ASCII, pos.lon >= 0 ? 'E' : 'W'),
      entry(0x0004, RATIONAL, dmsRat(pos.lon)),
      entry(0x0007, RATIONAL, [[gt.getUTCHours(), 1], [gt.getUTCMinutes(), 1], rat(gt.getUTCSeconds(), 1)]),
      entry(0x0012, ASCII, 'WGS-84'),
      entry(0x001D, ASCII, `${gt.getUTCFullYear()}:${pad(gt.getUTCMonth() + 1)}:${pad(gt.getUTCDate())}`),
    ];
    if (Number.isFinite(pos.alt)) { gps.push(entry(0x0005, BYTE, [pos.alt < 0 ? 1 : 0])); gps.push(entry(0x0006, RATIONAL, [rat(Math.abs(pos.alt), 100)])); }
    if (Number.isFinite(pos.acc) && pos.acc > 0) gps.push(entry(0x001F, RATIONAL, [rat(pos.acc, 100)]));
    if (Number.isFinite(pos.heading)) { gps.push(entry(0x0010, ASCII, 'T')); gps.push(entry(0x0011, RATIONAL, [rat(((pos.heading % 360) + 360) % 360, 100)])); }
  }
  // elrendezés: TIFF fejléc (8) | IFD0 | ExifIFD | GPS IFD
  ifd0.push(entry(0x8769, LONG, [0]));
  if (gps) ifd0.push(entry(0x8825, LONG, [0]));
  const size0 = buildIfd(ifd0.slice(), 8).length;
  const exifOff = 8 + size0;
  const exifBuf = buildIfd(exif, exifOff);
  const gpsOff = exifOff + exifBuf.length;
  for (const e of ifd0) {
    if (e.tag === 0x8769) e.data = entry(0, LONG, [exifOff]).data;
    if (e.tag === 0x8825) e.data = entry(0, LONG, [gpsOff]).data;
  }
  const ifd0Buf = buildIfd(ifd0, 8);
  const gpsBuf = gps ? buildIfd(gps, gpsOff) : new Uint8Array(0);
  const tiff = new Uint8Array(8 + ifd0Buf.length + exifBuf.length + gpsBuf.length);
  tiff.set([0x4D, 0x4D, 0x00, 0x2A, 0, 0, 0, 8]);
  tiff.set(ifd0Buf, 8); tiff.set(exifBuf, exifOff); if (gps) tiff.set(gpsBuf, gpsOff);
  const len = 2 + 6 + tiff.length;
  if (len > 0xFFFF) throw new Error('Túl nagy EXIF');
  const app1 = new Uint8Array(2 + len);
  app1.set([0xFF, 0xE1, len >> 8, len & 0xFF, 0x45, 0x78, 0x69, 0x66, 0, 0]);
  app1.set(tiff, 10);
  return app1;
}

/** A JPEG régi EXIF blokkját lecseréli az újra (a többi szegmens és a képadat változatlan). */
export function replaceExif(jpeg, app1) {
  const segs = segments(jpeg);
  if (!segs) throw new Error('Nem JPEG kép');
  const drop = segs.filter(s => s.marker === 0xE1 && jpeg[s.dataStart] === 0x45 && jpeg[s.dataStart + 1] === 0x78);
  const parts = [jpeg.subarray(0, 2), app1];
  let p = 2;
  for (const s of drop) { parts.push(jpeg.subarray(p, s.start)); p = s.end; }
  parts.push(jpeg.subarray(p));
  const out = new Uint8Array(parts.reduce((n, a) => n + a.length, 0));
  let o = 0; for (const a of parts) { out.set(a, o); o += a.length; }
  return out;
}

/** Fájlnév: DWGM_ÉÉÉÉHHNN_ÓÓPPMM.jpg */
export function photoName(d = new Date()) {
  return `DWGM_${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}.jpg`;
}

/**
 * A kép újrarajzolása vásznon (tájolás alkalmazva), koordináta-felirattal a bal alsó sarokban.
 * lines: a felirat sorai. maxDim: a hosszabbik oldal legnagyobb mérete (0 = eredeti).
 */
export async function stampImage(blob, lines, maxDim = 0, quality = 0.92, north = null) {
  let bmp;
  try { bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' }); }
  catch (_) { bmp = await createImageBitmap(blob); }
  let w = bmp.width, h = bmp.height;
  if (maxDim && Math.max(w, h) > maxDim) { const k = maxDim / Math.max(w, h); w = Math.round(w * k); h = Math.round(h * k); }
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  const ctx = cv.getContext('2d');
  ctx.drawImage(bmp, 0, 0, w, h);
  if (bmp.close) bmp.close();
  if (lines && lines.length) {
    const fs = Math.max(14, Math.round(Math.min(w, h) / 38));
    ctx.font = `600 ${fs}px Roboto, "Noto Sans", Arial, sans-serif`;
    const lh = Math.round(fs * 1.3), padPx = Math.round(fs * 0.6);
    const tw = Math.max(...lines.map(l => ctx.measureText(l).width));
    const bh = lines.length * lh + padPx * 2 - (lh - fs);
    const x0 = padPx, y0 = h - bh - padPx;
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    ctx.fillRect(x0, y0, tw + padPx * 2, bh);
    ctx.fillStyle = '#fff'; ctx.textBaseline = 'top';
    lines.forEach((l, i) => ctx.fillText(l, x0 + padPx, y0 + padPx + i * lh));
  }
  if (Number.isFinite(north)) drawNorth(ctx, w, h, north);
  const out = await new Promise((res) => cv.toBlob(res, 'image/jpeg', quality));
  if (!out) throw new Error('A kép nem kódolható');
  return new Uint8Array(await out.arrayBuffer());
}

/**
 * A lehető legkisebb, de még jól látható JPEG a rajzba ágyazáshoz.
 * Az AutoCAD egy elemhez legfeljebb ~16 KB kiegészítő adatot (xdata) enged,
 * ezért a kép mérete és minősége addig csökken, amíg belefér a maxBytes-ba.
 */
export async function compactJpeg(blob, maxBytes = 14000) {
  let best = null;
  for (const dim of [800, 640, 512, 400, 320, 256]) {
    for (const q of [0.6, 0.48, 0.38, 0.3]) {
      const out = await stampImage(blob, null, dim, q);
      if (!best || out.length < best.length) best = out;
      if (out.length <= maxBytes) return out;
    }
  }
  return best && best.length <= maxBytes ? best : null;
}

/** JPEG szélesség × magasság (SOF marker) – a megjelenítéshez. */
export function jpegSize(b) {
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xFF) { i++; continue; }
    const m = b[i + 1], len = (b[i + 2] << 8) | b[i + 3];
    if (m >= 0xC0 && m <= 0xCF && m !== 0xC4 && m !== 0xC8 && m !== 0xCC) return [(b[i + 7] << 8) | b[i + 8], (b[i + 5] << 8) | b[i + 6]];
    i += 2 + len;
  }
  return null;
}

/**
 * Északjel a kép jobb felső sarkában. A kép „előre” iránya (amerre a kamera néz) felfelé mutat,
 * így az É nyíl a fotó irányához képest -dir fokkal elforgatva mutat északra.
 */
function drawNorth(ctx, w, h, dir) {
  const r = Math.max(22, Math.round(Math.min(w, h) / 14));
  const cx = w - r * 1.5, cy = r * 1.5;
  ctx.save();
  ctx.fillStyle = 'rgba(0,0,0,0.55)';
  ctx.beginPath(); ctx.arc(cx, cy, r * 1.25, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.7)'; ctx.lineWidth = Math.max(1.5, r / 14);
  ctx.beginPath(); ctx.arc(cx, cy, r * 1.25, 0, Math.PI * 2); ctx.stroke();
  ctx.translate(cx, cy);
  ctx.rotate(-dir * Math.PI / 180);
  // északi fél piros, déli fehér
  ctx.fillStyle = '#ff3b30';
  ctx.beginPath(); ctx.moveTo(0, -r * 0.95); ctx.lineTo(r * 0.34, 0); ctx.lineTo(-r * 0.34, 0); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.beginPath(); ctx.moveTo(0, r * 0.95); ctx.lineTo(r * 0.34, 0); ctx.lineTo(-r * 0.34, 0); ctx.closePath(); ctx.fill();
  // „É” betű a nyíl hegyén túl, mindig álló helyzetben
  const tx = 0, ty = -r * 1.0;
  ctx.rotate(dir * Math.PI / 180);
  const a = -dir * Math.PI / 180;
  const lx = tx * Math.cos(a) - ty * Math.sin(a), ly = tx * Math.sin(a) + ty * Math.cos(a);
  ctx.fillStyle = '#fff'; ctx.font = `700 ${Math.round(r * 0.55)}px Roboto, Arial, sans-serif`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.strokeStyle = 'rgba(0,0,0,0.8)'; ctx.lineWidth = Math.max(2, r / 10);
  ctx.strokeText('É', lx * 1.32, ly * 1.32); ctx.fillText('É', lx * 1.32, ly * 1.32);
  ctx.restore();
}
