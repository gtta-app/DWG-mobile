// Canvas alapú megjelenítő, térbeli cellákra bontott, színenként kötegelt útvonalakkal.
import { K_LINE, K_ARC, K_FILL, K_TEXT, K_POINT, BYLAYER, BYBLOCK, textWidth } from './model.js';
import { rgbCss } from './aci.js';
import { distPointSeg, normAngle } from './geom.js';

const FONT = '"Roboto", "Noto Sans", "Segoe UI", Arial, sans-serif';
const EM = 1 / 0.72; // betűméret = magasság / nagybetű-magasság arány

export class Renderer {
  constructor(canvas, overlay) {
    this.canvas = canvas;
    this.overlay = overlay;
    this.ctx = canvas.getContext('2d');
    this.octx = overlay.getContext('2d');
    this.dw = null;
    this.view = { cx: 0, cy: 0, s: 1 };
    this.light = false;
    this.dpr = window.devicePixelRatio || 1;
    this.cells = [];
    this.lastRenderMs = 0;
    this.ox = 0; this.oy = 0;
    this.selected = new Set();
    this.overlayDraw = null; // eszköz előnézet rajzolása
  }

  setDrawing(dw) {
    this.dw = dw;
    this.selected.clear();
    this.rebuild();
  }

  resize() {
    const r = this.canvas.parentElement.getBoundingClientRect();
    this.dpr = window.devicePixelRatio || 1;
    this.W = r.width; this.H = r.height;
    for (const c of [this.canvas, this.overlay]) {
      c.width = Math.max(1, Math.round(r.width * this.dpr));
      c.height = Math.max(1, Math.round(r.height * this.dpr));
      c.style.width = r.width + 'px';
      c.style.height = r.height + 'px';
    }
  }

  // ---- koordináta-transzformációk (képernyő CSS px <-> világ) ----
  toWorld(sx, sy) {
    const v = this.view;
    return [(sx - this.W / 2) / v.s + v.cx, (this.H / 2 - sy) / v.s + v.cy];
  }
  toScreen(x, y) {
    const v = this.view;
    return [(x - v.cx) * v.s + this.W / 2, this.H / 2 - (y - v.cy) * v.s];
  }
  viewBox() {
    const [x0, y1] = this.toWorld(0, 0), [x1, y0] = this.toWorld(this.W, this.H);
    return [x0, y0, x1, y1];
  }

  zoomExtents() {
    if (!this.dw) return;
    const e = this.dw.extents(true);
    if (!e) { this.view = { cx: 0, cy: 0, s: 1 }; return; }
    this.zoomTo(e);
  }

  zoomTo(b, pad = 0.06) {
    const w = Math.max(b[2] - b[0], 1e-6), h = Math.max(b[3] - b[1], 1e-6);
    const s = Math.min(this.W / (w * (1 + 2 * pad)), this.H / (h * (1 + 2 * pad)));
    this.view = { cx: (b[0] + b[2]) / 2, cy: (b[1] + b[3]) / 2, s: Math.min(Math.max(s, 1e-9), 1e9) };
  }

  // ---- cellák építése ----
  rebuild() {
    const dw = this.dw;
    this.cells = [];
    this.entCell = new Map();
    if (!dw) return;
    const ext = dw.extents(false) || [0, 0, 1, 1];
    const core = dw.extents(true) || ext;
    this.ox = Math.round((core[0] + core[2]) / 2);
    this.oy = Math.round((core[1] + core[3]) / 2);
    const n = dw.entities.length;
    const G = Math.max(1, Math.min(48, Math.ceil(Math.sqrt(n / 150))));
    this.grid = { G, x0: ext[0], y0: ext[1], cw: Math.max((ext[2] - ext[0]) / G, 1e-9), ch: Math.max((ext[3] - ext[1]) / G, 1e-9) };
    for (let i = 0; i < G * G; i++) this.cells.push({ ents: new Set(), dirty: true, bbox: null, batches: null, texts: null, points: null });
    for (const e of dw.entities) this.place(e);
  }

  cellIndexFor(b) {
    const g = this.grid;
    const cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2;
    let i = Math.floor((cx - g.x0) / g.cw), j = Math.floor((cy - g.y0) / g.ch);
    i = Math.min(g.G - 1, Math.max(0, i)); j = Math.min(g.G - 1, Math.max(0, j));
    return j * g.G + i;
  }

  place(e) {
    const old = this.entCell.get(e);
    if (old !== undefined) { this.cells[old].ents.delete(e); this.cells[old].dirty = true; this.entCell.delete(e); }
    if (e.deleted || !e.geo || !e.geo.prims.length || e.geo.paper) return;
    const b = e.geo.bbox || [0, 0, 0, 0];
    const ci = this.cellIndexFor(b);
    this.cells[ci].ents.add(e);
    this.cells[ci].dirty = true;
    this.entCell.set(e, ci);
  }

  /** Egy vagy több entitás változott. */
  update(ents) {
    for (const e of ents) this.place(e);
  }

  buildCell(cell) {
    const ox = this.ox, oy = this.oy;
    const batches = new Map();
    const texts = [], points = [];
    let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
    for (const e of cell.ents) {
      const g = e.geo;
      if (g.bbox) {
        const b = g.bbox;
        if (b[0] < minx) minx = b[0]; if (b[1] < miny) miny = b[1];
        if (b[2] > maxx) maxx = b[2]; if (b[3] > maxy) maxy = b[3];
      }
      for (const p of g.prims) {
        if (p.nobox) { minx = -1e12; maxx = 1e12; miny = -1e12; maxy = 1e12; }
        if (p.k === K_TEXT) { texts.push({ p, el: g.layer }); continue; }
        if (p.k === K_POINT) { points.push({ p, el: g.layer }); continue; }
        const key = g.layer + '\u0001' + p.lay + '\u0001' + p.col + (p.k === K_FILL ? '\u0001F' + p.alpha : '');
        let bt = batches.get(key);
        if (!bt) { bt = { el: g.layer, lay: p.lay, col: p.col, fill: p.k === K_FILL, alpha: p.alpha || 1, path: new Path2D() }; batches.set(key, bt); }
        addToPath(bt.path, p, ox, oy);
      }
    }
    cell.batches = [...batches.values()].sort((a, b) => (b.fill - a.fill));
    cell.texts = texts;
    cell.points = points;
    cell.bbox = minx === Infinity ? null : [minx, miny, maxx, maxy];
    cell.dirty = false;
  }

  colorOf(col, lay) {
    let rgb;
    if (col === BYLAYER) rgb = this.dw.layerColor(lay);
    else if (col === BYBLOCK) rgb = 0xffffff;
    else rgb = col;
    return rgbCss(rgb, this.light);
  }

  /** A teljes rajz kirajzolása. */
  render() {
    const t0 = performance.now();
    const ctx = this.ctx, dpr = this.dpr, v = this.view;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = this.light ? '#ffffff' : '#1b1e23';
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    this.canvas.style.transform = '';
    if (!this.dw) { this.renderOverlay(); return; }
    if (this.underlay) { try { this.underlay(ctx); } catch (e) { console.warn(e); } ctx.setTransform(1, 0, 0, 1, 0, 0); }
    const vb = this.viewBox();
    const s = v.s * dpr;
    const tx = (this.W / 2 - (v.cx - this.ox) * v.s) * dpr;
    const ty = (this.H / 2 + (v.cy - this.oy) * v.s) * dpr;
    const dw = this.dw;
    const visCells = [];
    for (const c of this.cells) {
      if (c.dirty) this.buildCell(c);
      const b = c.bbox;
      if (!b || b[2] < vb[0] || b[0] > vb[2] || b[3] < vb[1] || b[1] > vb[3]) continue;
      visCells.push(c);
    }
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    // Nagy nagyításnál a világkoordinátás útvonalak (float32) pontatlanok / a vászon eldobja őket:
    // ilyenkor a látható elemeket képernyő-koordinátában, kivágva rajzoljuk.
    const g = this.grid;
    const span = Math.max(g ? g.cw * g.G : 0, g ? g.ch * g.G : 0);
    if (g && (v.s * Math.max(g.cw, g.ch) > 20000 || v.s * span > 2e6)) {
      this.renderDeep(ctx, visCells, vb);
    } else {
    ctx.setTransform(s, 0, 0, -s, tx, ty);
    ctx.lineWidth = 1.1 / v.s;
    // kitöltések, majd vonalak
    for (const pass of [true, false]) {
      for (const c of visCells) {
        for (const bt of c.batches) {
          if (bt.fill !== pass) continue;
          if (!dw.layerVisible(bt.el) || !dw.layerVisible(bt.lay)) continue;
          const css = this.colorOf(bt.col, bt.lay);
          if (pass) {
            ctx.globalAlpha = bt.alpha < 1 ? bt.alpha : 0.85;
            ctx.fillStyle = css;
            ctx.fill(bt.path, 'evenodd');
            ctx.globalAlpha = 1;
          } else {
            ctx.strokeStyle = css;
            ctx.stroke(bt.path);
          }
        }
      }
    }
    }
    // pontok
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.lineWidth = 1.4;
    for (const c of visCells) {
      for (const { p, el } of c.points) {
        if (!dw.layerVisible(el) || !dw.layerVisible(p.lay)) continue;
        const [sx, sy] = this.toScreen(p.x, p.y);
        if (sx < -10 || sy < -10 || sx > this.W + 10 || sy > this.H + 10) continue;
        // jól látható pontjel: kör + kereszt (mint a CAD-ben a PDMODE 34) és középpont
        ctx.strokeStyle = ctx.fillStyle = this.colorOf(p.col, p.lay);
        ctx.beginPath();
        ctx.arc(sx, sy, 5, 0, Math.PI * 2);
        ctx.moveTo(sx - 8, sy); ctx.lineTo(sx + 8, sy); ctx.moveTo(sx, sy - 8); ctx.lineTo(sx, sy + 8);
        ctx.stroke();
        ctx.fillRect(sx - 1.5, sy - 1.5, 3, 3);
      }
    }
    // szövegek
    ctx.textBaseline = 'alphabetic';
    let lastFont = '';
    for (const c of visCells) {
      for (const { p, el } of c.texts) {
        const hpx = p.h * v.s;
        if (hpx < 1.5) continue;
        if (!dw.layerVisible(el) || !dw.layerVisible(p.lay)) continue;
        const [sx, sy] = this.toScreen(p.x, p.y);
        const w = textWidth(p) * v.s;
        const r = w + hpx * 2;
        if (sx + r < 0 || sx - r > this.W || sy + r < 0 || sy - r > this.H) continue;
        const css = this.colorOf(p.col, p.lay);
        if (hpx < 4) {
          // túl kicsi: csak egy halvány vonal
          ctx.save();
          ctx.globalAlpha = 0.5;
          ctx.strokeStyle = css;
          ctx.translate(sx, sy); ctx.rotate(-p.rot);
          const x0 = p.align === 'left' ? 0 : p.align === 'center' ? -w / 2 : -w;
          ctx.beginPath(); ctx.moveTo(x0, -hpx / 2); ctx.lineTo(x0 + w, -hpx / 2); ctx.stroke();
          ctx.restore();
          continue;
        }
        const fpx = Math.min(hpx * EM, 4000);
        const f = fpx.toFixed(1) + 'px ' + FONT;
        if (f !== lastFont) { ctx.font = f; lastFont = f; }
        ctx.fillStyle = css;
        ctx.textAlign = p.align;
        ctx.save();
        ctx.translate(sx, sy);
        if (p.rot) ctx.rotate(-p.rot);
        if (p.wf !== 1) ctx.scale(p.wf, 1);
        ctx.fillText(p.str, 0, 0);
        ctx.restore();
      }
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.lastRenderMs = performance.now() - t0;
    this.renderOverlay();
  }

  /** Gyors előnézet gesztus közben: a már kirajzolt kép CSS transzformálása. */
  previewTransform(fromView) {
    const v = this.view;
    const k = v.s / fromView.s;
    // régi képernyőpont -> új képernyőpont: s' = (w - c')*S' ; w = (s - W/2)/S + c
    const dx = (fromView.cx - v.cx) * v.s + this.W / 2 - this.W / 2 * k;
    const dy = -(fromView.cy - v.cy) * v.s + this.H / 2 - this.H / 2 * k;
    this.canvas.style.transformOrigin = '0 0';
    this.canvas.style.transform = `translate(${dx}px, ${dy}px) scale(${k})`;
    this.renderOverlay();
  }

  // ---- overlay: kijelölés, fogók, eszköz előnézet ----
  renderOverlay() {
    const ctx = this.octx, dpr = this.dpr;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.overlay.width, this.overlay.height);
    if (!this.dw) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (this.selected.size) {
      ctx.strokeStyle = '#3d9bff';
      ctx.lineWidth = 2.5;
      ctx.setLineDash([6, 4]);
      let n = 0;
      for (const e of this.selected) {
        if (n++ > 3000) break;
        this.strokeEntity(ctx, e);
      }
      ctx.setLineDash([]);
    }
    if (this.overlayDraw) this.overlayDraw(ctx);
  }

  strokeEntity(ctx, e) {
    if (!e.geo) return;
    for (const p of e.geo.prims) this.strokePrim(ctx, p);
  }

  strokePrim(ctx, p) {
    if (p.k === K_TEXT || p.k === K_POINT) { this.strokePrimOld(ctx, p); return; }
    ctx.beginPath();
    this.screenPrim(ctx, p);
    ctx.stroke();
  }

  strokePrimOld(ctx, p) {
    ctx.beginPath();
    switch (p.k) {
      case K_LINE: {
        const a = p.p;
        let [x, y] = this.toScreen(a[0], a[1]);
        ctx.moveTo(x, y);
        for (let i = 2; i < a.length; i += 2) { [x, y] = this.toScreen(a[i], a[i + 1]); ctx.lineTo(x, y); }
        if (p.cl) ctx.closePath();
        break;
      }
      case K_ARC: {
        const [cx, cy] = this.toScreen(p.cx, p.cy);
        // képernyőn y lefelé nő: a szögek ellentétesek
        ctx.arc(cx, cy, p.r * this.view.s, -p.a0, -p.a1, true);
        break;
      }
      case K_FILL:
        for (const r of p.rings) {
          let [x, y] = this.toScreen(r[0], r[1]);
          ctx.moveTo(x, y);
          for (let i = 2; i < r.length; i += 2) { [x, y] = this.toScreen(r[i], r[i + 1]); ctx.lineTo(x, y); }
          ctx.closePath();
        }
        break;
      case K_TEXT: {
        const w = textWidth(p), h = p.h;
        const x0 = p.align === 'left' ? 0 : p.align === 'center' ? -w / 2 : -w;
        const c = Math.cos(p.rot), s = Math.sin(p.rot);
        const pts = [[x0, -0.2 * h], [x0 + w, -0.2 * h], [x0 + w, h], [x0, h]].map(([u, v]) => this.toScreen(p.x + u * c - v * s, p.y + u * s + v * c));
        ctx.moveTo(pts[0][0], pts[0][1]);
        for (let i = 1; i < 4; i++) ctx.lineTo(pts[i][0], pts[i][1]);
        ctx.closePath();
        break;
      }
      case K_POINT: {
        const [x, y] = this.toScreen(p.x, p.y);
        ctx.moveTo(x + 7, y); ctx.arc(x, y, 7, 0, Math.PI * 2);
        ctx.moveTo(x - 10, y); ctx.lineTo(x + 10, y); ctx.moveTo(x, y - 10); ctx.lineTo(x, y + 10);
        break;
      }
    }
    ctx.stroke();
  }

  /** Egy primitív képernyő-koordinátás, a nézetre kivágott útvonala (pontos nagy nagyításnál is). */
  screenPrim(path, p) {
    const M = 40, X0 = -M, Y0 = -M, X1 = this.W + M, Y1 = this.H + M;
    const v = this.view, W2 = this.W / 2, H2 = this.H / 2;
    const sx = (x) => (x - v.cx) * v.s + W2, sy = (y) => H2 - (y - v.cy) * v.s;
    const polyline = (a, closed) => {
      const n = a.length / 2;
      let pen = false;
      const seg = (ax, ay, bx, by) => {
        // Liang–Barsky kivágás
        let t0 = 0, t1 = 1;
        const dx = bx - ax, dy = by - ay;
        const P = [-dx, dx, -dy, dy], Q = [ax - X0, X1 - ax, ay - Y0, Y1 - ay];
        for (let i = 0; i < 4; i++) {
          if (P[i] === 0) { if (Q[i] < 0) { pen = false; return; } continue; }
          const r = Q[i] / P[i];
          if (P[i] < 0) { if (r > t1) { pen = false; return; } if (r > t0) t0 = r; }
          else { if (r < t0) { pen = false; return; } if (r < t1) t1 = r; }
        }
        const x0 = ax + t0 * dx, y0 = ay + t0 * dy, x1 = ax + t1 * dx, y1 = ay + t1 * dy;
        if (!pen || t0 > 0) path.moveTo(x0, y0);
        path.lineTo(x1, y1);
        pen = t1 >= 1;
      };
      let px = sx(a[0]), py = sy(a[1]);
      const fx = px, fy = py;
      for (let i = 1; i < n; i++) { const qx = sx(a[2 * i]), qy = sy(a[2 * i + 1]); seg(px, py, qx, qy); px = qx; py = qy; }
      if (closed && n > 2) seg(px, py, fx, fy);
    };
    switch (p.k) {
      case K_LINE: polyline(p.p, p.cl); break;
      case K_ARC: {
        const rs = p.r * v.s;
        const cx = sx(p.cx), cy = sy(p.cy);
        if (rs < 2e4 && Math.abs(cx) < 1e6 && Math.abs(cy) < 1e6) {
          path.moveTo(cx + rs * Math.cos(p.a0), cy - rs * Math.sin(p.a0));
          path.arc(cx, cy, rs, -p.a0, -p.a1, true);
          break;
        }
        // nagy sugár: csak a látható szakaszt bontjuk vonalakra
        let a0 = p.a0, a1 = p.a1;
        while (a1 <= a0) a1 += 2 * Math.PI;
        const corners = [[X0, Y0], [X1, Y0], [X0, Y1], [X1, Y1]].map(([x, y]) => Math.atan2(cy - y, x - cx));
        let wmin, wmax;
        const inside = cx >= X0 && cx <= X1 && cy >= Y0 && cy <= Y1;
        if (inside) { wmin = a0; wmax = a1; }
        else {
          // a nézet szögtartománya a középpontból (a középpont a nézeten kívül van)
          const mid = Math.atan2(cy - H2, W2 - cx);
          const rel = corners.map(c => { let d = c - mid; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return d; });
          wmin = mid + Math.min(...rel); wmax = mid + Math.max(...rel);
        }
        const step = Math.max(2 * Math.sqrt(0.5 / rs), 1e-9);
        const pts = [];
        for (let k = -1; k <= 1; k++) {
          const lo = Math.max(a0, wmin + 2 * Math.PI * k), hi = Math.min(a1, wmax + 2 * Math.PI * k);
          if (hi <= lo) continue;
          const nSeg = Math.min(4000, Math.ceil((hi - lo) / step));
          const arr = [];
          for (let i = 0; i <= nSeg; i++) { const t = lo + (hi - lo) * i / nSeg; arr.push(p.cx + p.r * Math.cos(t), p.cy + p.r * Math.sin(t)); }
          pts.push(arr);
        }
        for (const arr of pts) polyline(arr, false);
        break;
      }
      case K_FILL:
        for (const r of p.rings) {
          // Sutherland–Hodgman kivágás a képernyő téglalapjára
          let poly = [];
          for (let i = 0; i < r.length; i += 2) poly.push([sx(r[i]), sy(r[i + 1])]);
          const clip = (pl, inside, inter) => {
            const out = [];
            for (let i = 0; i < pl.length; i++) {
              const A = pl[i], B = pl[(i + 1) % pl.length];
              const ia = inside(A), ib = inside(B);
              if (ia && ib) out.push(B);
              else if (ia && !ib) out.push(inter(A, B));
              else if (!ia && ib) { out.push(inter(A, B)); out.push(B); }
            }
            return out;
          };
          const ix = (X) => (A, B) => [X, A[1] + (B[1] - A[1]) * (X - A[0]) / (B[0] - A[0])];
          const iy = (Y) => (A, B) => [A[0] + (B[0] - A[0]) * (Y - A[1]) / (B[1] - A[1]), Y];
          poly = clip(poly, q => q[0] >= X0, ix(X0));
          if (poly.length) poly = clip(poly, q => q[0] <= X1, ix(X1));
          if (poly.length) poly = clip(poly, q => q[1] >= Y0, iy(Y0));
          if (poly.length) poly = clip(poly, q => q[1] <= Y1, iy(Y1));
          if (poly.length < 3) continue;
          path.moveTo(poly[0][0], poly[0][1]);
          for (let i = 1; i < poly.length; i++) path.lineTo(poly[i][0], poly[i][1]);
          path.closePath();
        }
        break;
    }
  }

  /** Nagy nagyítás: a látható elemek képernyő-koordinátás, kivágott kirajzolása színenként kötegelve. */
  renderDeep(ctx, visCells, vb) {
    const dw = this.dw, v = this.view;
    const mx = (vb[2] - vb[0]) * 0.05, my = (vb[3] - vb[1]) * 0.05;
    const bx0 = vb[0] - mx, by0 = vb[1] - my, bx1 = vb[2] + mx, by1 = vb[3] + my;
    const batches = new Map();
    for (const c of visCells) {
      for (const e of c.ents) {
        const g = e.geo, b = g.bbox;
        if (!b || b[2] < bx0 || b[0] > bx1 || b[3] < by0 || b[1] > by1) continue;
        for (const p of g.prims) {
          if (p.k === K_TEXT || p.k === K_POINT) continue;
          if (!dw.layerVisible(g.layer) || !dw.layerVisible(p.lay)) continue;
          const key = (p.k === K_FILL ? 'F' + (p.alpha || 1) : 'L') + '\u0001' + this.colorOf(p.col, p.lay);
          let bt = batches.get(key);
          if (!bt) { bt = { fill: p.k === K_FILL, alpha: p.alpha || 1, css: this.colorOf(p.col, p.lay), path: new Path2D() }; batches.set(key, bt); }
          this.screenPrim(bt.path, p);
        }
      }
    }
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.lineWidth = 1.1;
    for (const pass of [true, false]) {
      for (const bt of batches.values()) {
        if (bt.fill !== pass) continue;
        if (pass) { ctx.globalAlpha = bt.alpha < 1 ? bt.alpha : 0.85; ctx.fillStyle = bt.css; ctx.fill(bt.path, 'evenodd'); ctx.globalAlpha = 1; }
        else { ctx.strokeStyle = bt.css; ctx.stroke(bt.path); }
      }
    }
  }

  // ---- kiválasztás ----
  entitiesNear(x, y, r) {
    const out = [];
    if (!this.dw) return out;
    for (const c of this.cells) {
      if (c.dirty) this.buildCell(c);
      const b = c.bbox;
      if (!b || b[0] - r > x || b[2] + r < x || b[1] - r > y || b[3] + r < y) continue;
      for (const e of c.ents) {
        const eb = e.geo.bbox;
        if (!eb) continue;
        if (!e.geo.prims.some(p => p.nobox) && (eb[0] - r > x || eb[2] + r < x || eb[1] - r > y || eb[3] + r < y)) continue;
        if (!this.dw.layerVisible(e.geo.layer)) continue;
        out.push(e);
      }
    }
    return out;
  }

  /** A legközelebbi entitás a világ ponthoz, tol világ-egység tűréssel. */
  pick(x, y, tol) {
    let best = null, bestD = tol;
    for (const e of this.entitiesNear(x, y, tol)) {
      const d = entityDistance(e, x, y, this.dw);
      if (d < bestD || (d === bestD && best && e.id > best.id)) { bestD = d; best = e; }
    }
    return best;
  }

  /** Ablakos kijelölés: inside=true esetén csak a teljesen benne lévők. */
  pickWindow(b, inside) {
    const out = [];
    const cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2, r = Math.max(b[2] - b[0], b[3] - b[1]);
    for (const e of this.entitiesNear(cx, cy, r)) {
      const eb = e.geo.bbox;
      if (!eb) continue;
      if (inside) {
        if (eb[0] >= b[0] && eb[2] <= b[2] && eb[1] >= b[1] && eb[3] <= b[3]) out.push(e);
      } else if (!(eb[2] < b[0] || eb[0] > b[2] || eb[3] < b[1] || eb[1] > b[3])) {
        if (entityTouchesBox(e, b)) out.push(e);
      }
    }
    return out;
  }

  /** Legközelebbi illesztési pont (tárgyraszter). */
  snapPoint(x, y, tol) {
    let best = null, bestD = tol;
    for (const e of this.entitiesNear(x, y, tol)) {
      const s = e.geo.snaps;
      for (let i = 0; i < s.length; i += 2) {
        const d = Math.hypot(s[i] - x, s[i + 1] - y);
        if (d < bestD) { bestD = d; best = [s[i], s[i + 1]]; }
      }
    }
    return best;
  }
}

function addToPath(path, p, ox, oy) {
  switch (p.k) {
    case K_LINE: {
      const a = p.p;
      path.moveTo(a[0] - ox, a[1] - oy);
      for (let i = 2; i < a.length; i += 2) path.lineTo(a[i] - ox, a[i + 1] - oy);
      if (p.cl) path.lineTo(a[0] - ox, a[1] - oy);
      break;
    }
    case K_ARC:
      path.moveTo(p.cx - ox + p.r * Math.cos(p.a0), p.cy - oy + p.r * Math.sin(p.a0));
      path.arc(p.cx - ox, p.cy - oy, p.r, p.a0, p.a1, false);
      break;
    case K_FILL:
      for (const r of p.rings) {
        path.moveTo(r[0] - ox, r[1] - oy);
        for (let i = 2; i < r.length; i += 2) path.lineTo(r[i] - ox, r[i + 1] - oy);
        path.closePath();
      }
      break;
  }
}

export function entityDistance(e, x, y) {
  let best = Infinity;
  for (const p of e.geo.prims) {
    let d = Infinity;
    switch (p.k) {
      case K_LINE: {
        const a = p.p;
        for (let i = 2; i < a.length; i += 2) d = Math.min(d, distPointSeg(x, y, a[i - 2], a[i - 1], a[i], a[i + 1]));
        if (p.cl && a.length >= 4) d = Math.min(d, distPointSeg(x, y, a[a.length - 2], a[a.length - 1], a[0], a[1]));
        if (a.length === 2) d = Math.hypot(x - a[0], y - a[1]);
        break;
      }
      case K_ARC: {
        const ang = normAngle(Math.atan2(y - p.cy, x - p.cx));
        const a0 = normAngle(p.a0);
        let sweep = p.a1 - p.a0;
        const inArc = sweep >= Math.PI * 2 - 1e-9 || normAngle(ang - a0) <= sweep;
        if (inArc) d = Math.abs(Math.hypot(x - p.cx, y - p.cy) - p.r);
        else d = Math.min(Math.hypot(x - p.cx - p.r * Math.cos(p.a0), y - p.cy - p.r * Math.sin(p.a0)),
          Math.hypot(x - p.cx - p.r * Math.cos(p.a1), y - p.cy - p.r * Math.sin(p.a1)));
        break;
      }
      case K_FILL: {
        let inside = false;
        for (const r of p.rings) {
          const n = r.length / 2;
          for (let i = 0, j = n - 1; i < n; j = i++) {
            const xi = r[2 * i], yi = r[2 * i + 1], xj = r[2 * j], yj = r[2 * j + 1];
            if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
            d = Math.min(d, distPointSeg(x, y, xi, yi, xj, yj));
          }
        }
        if (inside) d = 0;
        break;
      }
      case K_TEXT: {
        const c = Math.cos(-p.rot), s = Math.sin(-p.rot);
        const lx = (x - p.x) * c - (y - p.y) * s, ly = (x - p.x) * s + (y - p.y) * c;
        const w = textWidth(p);
        const x0 = p.align === 'left' ? 0 : p.align === 'center' ? -w / 2 : -w;
        const dx = Math.max(x0 - lx, 0, lx - (x0 + w)), dy = Math.max(-0.2 * p.h - ly, 0, ly - p.h);
        d = Math.hypot(dx, dy);
        break;
      }
      case K_POINT:
        d = Math.hypot(x - p.x, y - p.y);
        break;
    }
    if (d < best) best = d;
  }
  return best;
}

function entityTouchesBox(e, b) {
  const inBox = (x, y) => x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3];
  const segHits = (x1, y1, x2, y2) => {
    if (inBox(x1, y1) || inBox(x2, y2)) return true;
    const edges = [[b[0], b[1], b[2], b[1]], [b[2], b[1], b[2], b[3]], [b[2], b[3], b[0], b[3]], [b[0], b[3], b[0], b[1]]];
    for (const [a, c, d, f] of edges) if (segInter(x1, y1, x2, y2, a, c, d, f)) return true;
    return false;
  };
  for (const p of e.geo.prims) {
    if (p.k === K_LINE) {
      const a = p.p;
      for (let i = 2; i < a.length; i += 2) if (segHits(a[i - 2], a[i - 1], a[i], a[i + 1])) return true;
      if (p.cl && segHits(a[a.length - 2], a[a.length - 1], a[0], a[1])) return true;
    } else if (p.k === K_ARC) {
      const n = 48;
      let px = p.cx + p.r * Math.cos(p.a0), py = p.cy + p.r * Math.sin(p.a0);
      for (let i = 1; i <= n; i++) {
        const t = p.a0 + (p.a1 - p.a0) * i / n;
        const qx = p.cx + p.r * Math.cos(t), qy = p.cy + p.r * Math.sin(t);
        if (segHits(px, py, qx, qy)) return true;
        px = qx; py = qy;
      }
    } else if (p.k === K_TEXT || p.k === K_POINT) {
      if (inBox(p.x, p.y)) return true;
    } else if (p.k === K_FILL) {
      for (const r of p.rings) for (let i = 0; i < r.length; i += 2) if (inBox(r[i], r[i + 1])) return true;
    }
  }
  return false;
}

function segInter(x1, y1, x2, y2, x3, y3, x4, y4) {
  const d = (x2 - x1) * (y4 - y3) - (y2 - y1) * (x4 - x3);
  if (d === 0) return false;
  const t = ((x3 - x1) * (y4 - y3) - (y3 - y1) * (x4 - x3)) / d;
  const u = ((x3 - x1) * (y2 - y1) - (y3 - y1) * (x2 - x1)) / d;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1;
}
