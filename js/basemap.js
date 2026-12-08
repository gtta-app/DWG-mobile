// Légifotó / térkép aláfestés EOV rajzokhoz (Web Mercator csempék, csempénkénti affin illesztéssel).
import { lonLatToTile, tileToLonLat } from './proj.js';
import { geo, groundDist } from './crs.js';

export const SOURCES = {
  esri: {
    name: 'Esri műholdkép',
    max: 19,
    url: (z, x, y) => `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`,
    attrib: 'Légifotó: Esri, Maxar, Earthstar Geographics',
  },
  google: {
    name: 'Google műholdkép (saját API kulccsal)',
    max: 21,
    needsKey: true,
    url: (z, x, y, s) => `https://tile.googleapis.com/v1/2dtiles/${z}/${x}/${y}?session=${encodeURIComponent(s.session)}&key=${encodeURIComponent(s.key)}`,
    attrib: '© Google',
  },
  osm: {
    name: 'OpenStreetMap térkép',
    max: 19,
    url: (z, x, y) => `https://tile.openstreetmap.org/${z}/${x}/${y}.png`,
    attrib: '© OpenStreetMap közreműködők',
  },
};

export class Basemap {
  constructor(onUpdate) {
    this.onUpdate = onUpdate;
    this.enabled = false;
    this.source = 'esri';
    this.opacity = 0.85;
    this.googleKey = '';
    this.google = null; // { session, key, expiry }
    this.cache = new Map();
    this.errors = 0;
    this.lastError = '';
  }

  setSource(id) {
    if (!SOURCES[id]) id = 'esri';
    if (id !== this.source) { this.source = id; this.cache.clear(); }
  }

  async ensureGoogleSession() {
    const key = (this.googleKey || '').trim();
    if (!key) throw new Error('Nincs megadva Google Maps API kulcs (Beállítások).');
    if (this.google && this.google.key === key && this.google.expiry > Date.now() / 1000 + 60) return this.google;
    const r = await fetch('https://tile.googleapis.com/v1/createSession?key=' + encodeURIComponent(key), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mapType: 'satellite', language: 'hu-HU', region: 'HU' }),
    });
    if (!r.ok) {
      let msg = 'HTTP ' + r.status;
      try { const j = await r.json(); if (j.error && j.error.message) msg = j.error.message; } catch (_) {}
      throw new Error('Google munkamenet hiba: ' + msg);
    }
    const j = await r.json();
    this.google = { session: j.session, key, expiry: parseInt(j.expiry, 10) || (Date.now() / 1000 + 3600) };
    this.cache.clear();
    return this.google;
  }

  tile(z, x, y) {
    const key = z + '/' + x + '/' + y;
    let t = this.cache.get(key);
    if (t) {
      // LRU: friss használat a végére
      this.cache.delete(key); this.cache.set(key, t);
      return t;
    }
    const src = SOURCES[this.source];
    if (src.needsKey && !this.google) return null;
    t = { img: new Image(), ok: false, fail: false };
    t.img.decoding = 'async';
    t.img.onload = () => { t.ok = true; this.onUpdate(); };
    t.img.onerror = () => { t.fail = true; this.errors++; };
    t.img.src = src.url(z, x, y, this.google);
    this.cache.set(key, t);
    if (this.cache.size > 500) {
      const first = this.cache.keys().next().value;
      const old = this.cache.get(first);
      if (old) old.img.src = '';
      this.cache.delete(first);
    }
    return t;
  }

  /** Kirajzolás a renderer fő vásznára (a vektoros rajz alá). */
  draw(ctx, R) {
    if (!this.enabled) return;
    const src = SOURCES[this.source];
    if (src.needsKey && !this.google) return;
    const dpr = R.dpr, v = R.view;
    if (!geo.toWgs) return;
    const corners = [[0, 0], [R.W, 0], [0, R.H], [R.W, R.H]].map(([sx, sy]) => geo.toWgs(...R.toWorld(sx, sy)));
    const cLat = (corners[0][1] + corners[3][1]) / 2;
    if (!(cLat > -85 && cLat < 85) || !corners.every(c => Number.isFinite(c[0]) && Number.isFinite(c[1]))) return;
    // nagyítási szint: egy csempe-pixel ~ egy képernyő pixel (képernyő px / terepi méter)
    const pxPerM = R.W / Math.max(groundDist(corners[0], corners[1]), 1e-6);
    let z = Math.round(Math.log2(156543.03392 * Math.cos(cLat * Math.PI / 180) * pxPerM * Math.min(dpr, 2) / 1.3));
    z = Math.max(3, Math.min(src.max, z));
    let tx0, tx1, ty0, ty1;
    for (;;) {
      const t = corners.map(([lo, la]) => lonLatToTile(lo, la, z));
      tx0 = Math.floor(Math.min(...t.map(p => p[0]))); tx1 = Math.floor(Math.max(...t.map(p => p[0])));
      ty0 = Math.floor(Math.min(...t.map(p => p[1]))); ty1 = Math.floor(Math.max(...t.map(p => p[1])));
      if ((tx1 - tx0 + 1) * (ty1 - ty0 + 1) <= 120 || z <= 3) break;
      z--;
    }
    const toDev = (x, y) => [((x - v.cx) * v.s + R.W / 2) * dpr, (R.H / 2 - (y - v.cy) * v.s) * dpr];
    ctx.save();
    ctx.globalAlpha = this.opacity;
    ctx.imageSmoothingEnabled = true;
    for (let ty = ty0; ty <= ty1; ty++) {
      for (let tx = tx0; tx <= tx1; tx++) {
        // a csempe sarkai EOV-ban
        const tl = geo.fromWgs(...tileToLonLat(tx, ty, z));
        const tr = geo.fromWgs(...tileToLonLat(tx + 1, ty, z));
        const bl = geo.fromWgs(...tileToLonLat(tx, ty + 1, z));
        const [ex, ey] = toDev(tl[0], tl[1]);
        const k = v.s * dpr / 256;
        const a = (tr[0] - tl[0]) * k, b = -(tr[1] - tl[1]) * k;
        const c = (bl[0] - tl[0]) * k, d = -(bl[1] - tl[1]) * k;
        const t = this.tile(z, tx, ty);
        ctx.setTransform(a, b, c, d, ex, ey);
        if (t && t.ok) {
          ctx.drawImage(t.img, 0, 0, 256.6, 256.6);
          continue;
        }
        // amíg tölt: a már meglévő szülő csempe kinagyított részlete
        for (let dz = 1; dz <= 5 && z - dz >= 0; dz++) {
          const f = 2 ** dz;
          const key = (z - dz) + '/' + Math.floor(tx / f) + '/' + Math.floor(ty / f);
          const p = this.cache.get(key);
          if (p && p.ok) {
            const sz = 256 / f;
            ctx.drawImage(p.img, (tx % f) * sz, (ty % f) * sz, sz, sz, 0, 0, 256.6, 256.6);
            break;
          }
        }
      }
    }
    ctx.restore();
  }
}

/** A nézet közepének WGS84 koordinátája és a látható szélesség méterben. */
export function viewCenterWgs(R) {
  const c = R.toWorld(R.W / 2, R.H / 2);
  const [lon, lat] = geo.toWgs(c[0], c[1]);
  const l = geo.toWgs(...R.toWorld(0, R.H / 2)), r = geo.toWgs(...R.toWorld(R.W, R.H / 2));
  return { lon, lat, width: groundDist(l, r) };
}
