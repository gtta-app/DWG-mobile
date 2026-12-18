// KML export: a kiválasztott rétegek elemei EOV-ból WGS84-be átszámítva.
import { geo } from './crs.js';
const eovToWgs = (x, y) => geo.toWgs(x, y);
import { K_LINE, K_ARC, K_FILL, K_TEXT, K_POINT, BYLAYER, BYBLOCK } from './model.js';
import { getStr } from './dxf.js';

function xmlEsc(s) {
  return String(s).replace(/[<>&"']/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]))
    // XML-ben tiltott vezérlőkarakterek
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
}

function kmlColor(rgb, alpha = 0xff) {
  // KML: aabbggrr
  const r = (rgb >> 16) & 255, g = (rgb >> 8) & 255, b = rgb & 255;
  // a fehér/fekete vonal térképen nem látszik jól: sárgára cseréljük
  const h = (v) => v.toString(16).padStart(2, '0');
  if ((r > 240 && g > 240 && b > 240) || (r < 15 && g < 15 && b < 15)) return h(alpha) + '00ffff';
  return h(alpha) + h(b) + h(g) + h(r);
}

function coordsOf(pts, closed) {
  const out = [];
  for (let i = 0; i < pts.length; i += 2) {
    const [lon, lat] = eovToWgs(pts[i], pts[i + 1]);
    out.push(lon.toFixed(8) + ',' + lat.toFixed(8) + ',0');
  }
  if (closed && pts.length >= 4) out.push(out[0]);
  return out.join(' ');
}

function arcPts(p) {
  const out = [];
  const sweep = p.a1 - p.a0;
  const n = Math.max(8, Math.ceil(Math.abs(sweep) / (Math.PI / 36)));
  for (let i = 0; i <= n; i++) {
    const t = p.a0 + sweep * i / n;
    out.push(p.cx + p.r * Math.cos(t), p.cy + p.r * Math.sin(t));
  }
  return out;
}

/**
 * KML dokumentum készítése.
 * opts: { layers: Set<string>, ents?: Entity[] (csak ezek), blocksAsPoints, texts, name }
 */
export function buildKml(dw, opts) {
  const byLayer = new Map();
  let count = 0;
  const source = opts.ents || dw.entities;
  for (const e of source) {
    if (e.deleted || !e.geo || e.geo.paper || !e.geo.prims.length) continue;
    const lay = e.geo.layer;
    if (opts.layers && !opts.layers.has(lay)) continue;
    let arr = byLayer.get(lay);
    if (!arr) { arr = []; byLayer.set(lay, arr); }
    arr.push(e);
  }
  const styles = [];
  const folders = [];
  for (const [lay, ents] of [...byLayer.entries()].sort((a, b) => a[0].localeCompare(b[0], 'hu'))) {
    const layRgb = dw.layerColor(lay);
    const marks = [];
    const styleFor = (col) => {
      const rgb = col === BYLAYER || col === BYBLOCK || col == null ? layRgb : col;
      const id = 's' + rgb.toString(16).padStart(6, '0');
      if (!styles.some(s => s.id === id)) {
        styles.push({ id, xml: `<Style id="${id}"><LineStyle><color>${kmlColor(rgb)}</color><width>3</width></LineStyle><PolyStyle><color>${kmlColor(rgb, 0x55)}</color></PolyStyle><IconStyle><color>${kmlColor(rgb)}</color><scale>0.8</scale><Icon><href>http://maps.google.com/mapfiles/kml/shapes/placemark_circle.png</href></Icon></IconStyle><LabelStyle><scale>0.8</scale></LabelStyle></Style>` });
      }
      return '#' + id;
    };
    for (const e of ents) {
      const g = e.geo;
      if (g.type === 'INSERT' && opts.blocksAsPoints) {
        const s = g.snaps;
        if (s.length < 2) continue;
        const [lon, lat] = eovToWgs(s[0], s[1]);
        const bname = getStr(e.raw, 2, '');
        const atts = (e.subs || []).filter(x => x[0][1].trim() === 'ATTRIB').map(x => [getStr(x, 2, ''), getStr(x, 1, '')]).filter(a => a[1]);
        const name = atts.length ? atts[0][1] : bname;
        const desc = [`Blokk: ${bname}`, ...atts.map(([t, v]) => `${t}: ${v}`), `Koordináta: ${s[0].toFixed(geo.key === 'wgs84' ? 7 : 2)}, ${s[1].toFixed(geo.key === 'wgs84' ? 7 : 2)}`].join('<br>');
        marks.push(`<Placemark><name>${xmlEsc(name)}</name><description><![CDATA[${desc.replace(/]]>/g, '')}]]></description><styleUrl>${styleFor(g.prims[0] && g.prims[0].col)}</styleUrl><Point><coordinates>${lon.toFixed(8)},${lat.toFixed(8)},0</coordinates></Point></Placemark>`);
        count++;
        continue;
      }
      const lines = [];
      const polys = [];
      let col = null;
      const textPts = [];
      for (const p of g.prims) {
        if (col == null) col = p.col;
        if (p.k === K_LINE) lines.push(coordsOf(p.p, p.cl));
        else if (p.k === K_ARC) lines.push(coordsOf(arcPts(p), false));
        else if (p.k === K_FILL) for (const r of p.rings) polys.push(coordsOf(r, true));
        else if (p.k === K_POINT) textPts.push([p.x, p.y, '']);
        else if (p.k === K_TEXT && opts.texts) textPts.push([p.x, p.y, p.str]);
      }
      const style = styleFor(col);
      const hnd = g.handle ? ` (${g.handle})` : '';
      if (lines.length || polys.length) {
        let len = 0;
        for (const p of g.prims) {
          if (p.k === K_LINE) {
            for (let i = 2; i < p.p.length; i += 2) len += Math.hypot(p.p[i] - p.p[i - 2], p.p[i + 1] - p.p[i - 1]);
            if (p.cl && p.p.length >= 4) len += Math.hypot(p.p[0] - p.p[p.p.length - 2], p.p[1] - p.p[p.p.length - 1]);
          } else if (p.k === K_ARC) len += Math.abs(p.a1 - p.a0) * p.r;
        }
        const geomXml = [
          ...lines.map(c => `<LineString><tessellate>1</tessellate><coordinates>${c}</coordinates></LineString>`),
          ...polys.map(c => `<Polygon><outerBoundaryIs><LinearRing><coordinates>${c}</coordinates></LinearRing></outerBoundaryIs></Polygon>`),
        ];
        const geom = geomXml.length === 1 ? geomXml[0] : `<MultiGeometry>${geomXml.join('')}</MultiGeometry>`;
        const desc = `${g.type}${hnd}${len && geo.key !== 'wgs84' && geo.key !== 'webmerc' ? `<br>Hossz: ${len.toFixed(2)} m` : ''}`;
        marks.push(`<Placemark><name>${xmlEsc(lay)}</name><description><![CDATA[${desc}]]></description><styleUrl>${style}</styleUrl>${geom}</Placemark>`);
        count++;
      }
      for (const [x, y, str] of textPts) {
        const [lon, lat] = eovToWgs(x, y);
        marks.push(`<Placemark><name>${xmlEsc(str)}</name><styleUrl>${style}</styleUrl><Point><coordinates>${lon.toFixed(8)},${lat.toFixed(8)},0</coordinates></Point></Placemark>`);
        count++;
      }
    }
    if (marks.length) folders.push(`<Folder><name>${xmlEsc(lay)}</name>${marks.join('\n')}</Folder>`);
  }
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
<Document>
<name>${xmlEsc(opts.name || 'Nyomvonal')}</name>
${styles.map(s => s.xml).join('\n')}
${folders.join('\n')}
</Document>
</kml>
`;
  return { xml, count };
}

// ---------------- Fotók KML / KMZ ----------------
const PHOTO_STYLE = `<Style id="foto"><IconStyle><scale>1.1</scale><Icon><href>http://maps.google.com/mapfiles/kml/shapes/camera.png</href></Icon></IconStyle><LabelStyle><scale>0.8</scale></LabelStyle><LineStyle><color>ff00b4ff</color><width>3</width></LineStyle></Style>`;

/**
 * Fotók mappája (Folder). photos: [{ name, time, lat, lon, alt, acc, src, note, eov:[Y,X]? }]
 * embed: a kép a KMZ files/ mappájában van (a buborékban megjelenik).
 */
const WIND = ['É', 'ÉÉK', 'ÉK', 'KÉK', 'K', 'KDK', 'DK', 'DDK', 'D', 'DDNy', 'DNy', 'NyDNy', 'Ny', 'NyÉNy', 'ÉNy', 'ÉÉNy'];
export function photoFolderKml(photos, embed) {
  const marks = photos.map(p => {
    const t = new Date(p.time);
    const rows = [
      ['Idő', t.toLocaleString('hu-HU')],
      p.eov ? ['EOV', `Y ${p.eov[0].toFixed(2)}  X ${p.eov[1].toFixed(2)}`] : null,
      ['WGS84', `${p.lat.toFixed(7)}, ${p.lon.toFixed(7)}`],
      ['Pontosság', Number.isFinite(p.acc) ? `±${p.acc < 10 ? p.acc.toFixed(1) : Math.round(p.acc)} m (${p.src || 'GPS'})` : '–'],
      Number.isFinite(p.alt) ? ['Magasság', `${p.alt.toFixed(1)} m`] : null,
      Number.isFinite(p.dir) ? ['Irány', `${Math.round(p.dir)}° (${WIND[Math.round(p.dir / 22.5) % 16]})`] : null,
      p.note ? ['Megjegyzés', p.note] : null,
      p.drawing ? ['Rajz', p.drawing] : null,
      ['Fájl', p.name],
    ].filter(Boolean);
    const img = embed ? `<img src="files/${p.name}" width="480"><br>` : '';
    const desc = `${img}<table>${rows.map(([k, v]) => `<tr><td><b>${xmlEsc(k)}</b></td><td>${xmlEsc(v)}</td></tr>`).join('')}</table>`;
    const title = p.note ? p.note : p.name.replace(/\.jpg$/i, '');
    const pt = `<Point><coordinates>${p.lon.toFixed(8)},${p.lat.toFixed(8)},0</coordinates></Point>`;
    let geom = pt, look = '';
    if (Number.isFinite(p.dir)) {
      // irány: 20 m-es vonal a fotó irányába, és a Google Earth a fotó irányába nézve repül a pontra
      const r = Math.PI / 180, d = 20 / 111320;
      const lat2 = p.lat + d * Math.cos(p.dir * r), lon2 = p.lon + d * Math.sin(p.dir * r) / Math.cos(p.lat * r);
      geom = `<MultiGeometry>${pt}<LineString><coordinates>${p.lon.toFixed(8)},${p.lat.toFixed(8)},0 ${lon2.toFixed(8)},${lat2.toFixed(8)},0</coordinates></LineString></MultiGeometry>`;
      look = `<LookAt><longitude>${p.lon.toFixed(8)}</longitude><latitude>${p.lat.toFixed(8)}</latitude><altitude>0</altitude><heading>${p.dir.toFixed(1)}</heading><tilt>70</tilt><range>40</range></LookAt>`;
    }
    return `<Placemark><name>${xmlEsc(title)}</name>${look}<TimeStamp><when>${t.toISOString()}</when></TimeStamp><styleUrl>#foto</styleUrl><description><![CDATA[${desc.replace(/]]>/g, ']] >')}]]></description>${geom}</Placemark>`;
  });
  return `<Folder><name>Fotók</name>${marks.join('\n')}</Folder>`;
}

/** Önálló KML a fotókból. */
export function buildPhotoKml(photos, name, embed) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
<Document>
<name>${xmlEsc(name || 'Fotók')}</name>
${PHOTO_STYLE}
${photoFolderKml(photos, embed)}
</Document>
</kml>
`;
}

/** Meglévő (rajz) KML-hez hozzáfűzi a fotók mappáját. */
export function addPhotosToKml(xml, photos, embed) {
  const i = xml.lastIndexOf('</Document>');
  return xml.slice(0, i) + PHOTO_STYLE + '\n' + photoFolderKml(photos, embed) + '\n' + xml.slice(i);
}

// ---- egyszerű ZIP (tömörítés nélkül, „stored”) a KMZ-hez ----
let CRC_T = null;
function crc32(b) {
  if (!CRC_T) { CRC_T = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; CRC_T[n] = c >>> 0; } }
  let c = 0xFFFFFFFF;
  for (let i = 0; i < b.length; i++) c = CRC_T[(c ^ b[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}
/** files: [{ name, data: Uint8Array }] → ZIP bájtok. Az első fájl legyen a doc.kml. */
export function zipStore(files, date = new Date()) {
  const dosT = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
  const dosD = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  const enc = new TextEncoder();
  const parts = [], central = [];
  let off = 0;
  for (const f of files) {
    const nm = enc.encode(f.name), crc = crc32(f.data), sz = f.data.length;
    const h = new Uint8Array(30 + nm.length), v = new DataView(h.buffer);
    v.setUint32(0, 0x04034b50, true); v.setUint16(4, 20, true); v.setUint16(6, 0x0800, true); v.setUint16(8, 0, true);
    v.setUint16(10, dosT, true); v.setUint16(12, dosD, true); v.setUint32(14, crc, true); v.setUint32(18, sz, true); v.setUint32(22, sz, true);
    v.setUint16(26, nm.length, true); v.setUint16(28, 0, true); h.set(nm, 30);
    const c = new Uint8Array(46 + nm.length), w = new DataView(c.buffer);
    w.setUint32(0, 0x02014b50, true); w.setUint16(4, 20, true); w.setUint16(6, 20, true); w.setUint16(8, 0x0800, true); w.setUint16(10, 0, true);
    w.setUint16(12, dosT, true); w.setUint16(14, dosD, true); w.setUint32(16, crc, true); w.setUint32(20, sz, true); w.setUint32(24, sz, true);
    w.setUint16(28, nm.length, true); w.setUint32(42, off, true); c.set(nm, 46);
    parts.push(h, f.data); central.push(c);
    off += h.length + sz;
  }
  const cdSize = central.reduce((n, c) => n + c.length, 0);
  const end = new Uint8Array(22), e = new DataView(end.buffer);
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true);
  e.setUint32(12, cdSize, true); e.setUint32(16, off, true);
  const out = new Uint8Array(off + cdSize + 22);
  let p = 0; for (const a of [...parts, ...central, end]) { out.set(a, p); p += a.length; }
  return out;
}
