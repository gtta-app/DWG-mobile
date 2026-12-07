// Geometriai segédfüggvények: 2D affin transzformációk, OCS, ívek, spline-ok.

export const IDENT = [1, 0, 0, 1, 0, 0];

// M = [a, b, c, d, e, f]:  x' = a*x + c*y + e ;  y' = b*x + d*y + f
export function mul(m, n) {
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}
export function translate(x, y) { return [1, 0, 0, 1, x, y]; }
export function rotate(a) { const c = Math.cos(a), s = Math.sin(a); return [c, s, -s, c, 0, 0]; }
export function scale(sx, sy) { return [sx, 0, 0, sy, 0, 0]; }
export function apply(m, x, y) { return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]; }
export function applyVec(m, x, y) { return [m[0] * x + m[2] * y, m[1] * x + m[3] * y]; }
export function invert(m) {
  const det = m[0] * m[3] - m[1] * m[2];
  if (Math.abs(det) < 1e-300) return IDENT.slice();
  const a = m[3] / det, b = -m[1] / det, c = -m[2] / det, d = m[0] / det;
  return [a, b, c, d, -(a * m[4] + c * m[5]), -(b * m[4] + d * m[5])];
}
export function isIdent(m) {
  return m[0] === 1 && m[1] === 0 && m[2] === 0 && m[3] === 1 && m[4] === 0 && m[5] === 0;
}

/** OCS (tetszőleges tengely algoritmus) -> WCS 2D lineáris rész. */
export function ocsMatrix(nx, ny, nz) {
  if (nx === 0 && ny === 0 && nz === 1) return IDENT;
  const len = Math.hypot(nx, ny, nz) || 1;
  nx /= len; ny /= len; nz /= len;
  let ax, ay, az;
  if (Math.abs(nx) < 1 / 64 && Math.abs(ny) < 1 / 64) {
    // Wy x N
    ax = 1 * nz - 0 * ny; ay = 0 * nx - 0 * nz; az = 0 * ny - 1 * nx;
  } else {
    // Wz x N
    ax = 0 * nz - 1 * ny; ay = 1 * nx - 0 * nz; az = 0;
  }
  const al = Math.hypot(ax, ay, az) || 1;
  ax /= al; ay /= al; az /= al;
  // Ay = N x Ax
  const bx = ny * az - nz * ay, by = nz * ax - nx * az;
  return [ax, ay, bx, by, 0, 0];
}

/** Hasonlósági transzformáció-e (egyenletes skála, forgatás, esetleg tükrözés)? */
export function similarity(m) {
  const sx = Math.hypot(m[0], m[1]), sy = Math.hypot(m[2], m[3]);
  const dot = m[0] * m[2] + m[1] * m[3];
  if (sx === 0) return null;
  if (Math.abs(sx - sy) > 1e-9 * Math.max(sx, sy) || Math.abs(dot) > 1e-9 * sx * sy) return null;
  const det = m[0] * m[3] - m[1] * m[2];
  return { s: sx, rot: Math.atan2(m[1], m[0]), mirror: det < 0 };
}

export function arcPoints(cx, cy, r, a0, a1, out, maxStep = Math.PI / 32) {
  let sweep = a1 - a0;
  const n = Math.max(2, Math.ceil(Math.abs(sweep) / maxStep));
  for (let i = 0; i <= n; i++) {
    const t = a0 + sweep * (i / n);
    out.push(cx + r * Math.cos(t), cy + r * Math.sin(t));
  }
  return out;
}

/** Ív-szegmens (bulge) pontjai p1-től p2-ig, p1 nélkül. */
export function bulgePoints(x1, y1, x2, y2, b, out) {
  const dx = x2 - x1, dy = y2 - y1;
  const chord = Math.hypot(dx, dy);
  if (chord < 1e-12 || Math.abs(b) < 1e-9) { out.push(x2, y2); return out; }
  const theta = 4 * Math.atan(b);
  const k = (1 - b * b) / (4 * b);
  const cx = (x1 + x2) / 2 - dy * k;
  const cy = (y1 + y2) / 2 + dx * k;
  const r = Math.hypot(x1 - cx, y1 - cy);
  const a0 = Math.atan2(y1 - cy, x1 - cx);
  const n = Math.max(2, Math.ceil(Math.abs(theta) / (Math.PI / 24)));
  for (let i = 1; i < n; i++) {
    const t = a0 + theta * (i / n);
    out.push(cx + r * Math.cos(t), cy + r * Math.sin(t));
  }
  out.push(x2, y2);
  return out;
}

/** NURBS kiértékelés de Boor algoritmussal. ctrl: [x,y,...], w: súlyok vagy null. */
export function nurbsPoints(degree, knots, ctrl, weights, samples) {
  const n = ctrl.length / 2;
  const p = degree;
  if (n < p + 1 || knots.length !== n + p + 1) return null;
  const out = [];
  const t0 = knots[p], t1 = knots[n];
  if (!(t1 > t0)) return null;
  const hw = weights && weights.length === n;
  for (let s = 0; s <= samples; s++) {
    let t = t0 + (t1 - t0) * (s / samples);
    if (s === samples) t = t1 - 1e-12 * (t1 - t0);
    let k = p;
    while (k < n - 1 && t >= knots[k + 1]) k++;
    const dx = [], dy = [], dw = [];
    for (let j = 0; j <= p; j++) {
      const i = k - p + j;
      const w = hw ? weights[i] : 1;
      dx[j] = ctrl[2 * i] * w; dy[j] = ctrl[2 * i + 1] * w; dw[j] = w;
    }
    for (let r = 1; r <= p; r++) {
      for (let j = p; j >= r; j--) {
        const i = k - p + j;
        const den = knots[i + p - r + 1] - knots[i];
        const a = den === 0 ? 0 : (t - knots[i]) / den;
        dx[j] = (1 - a) * dx[j - 1] + a * dx[j];
        dy[j] = (1 - a) * dy[j - 1] + a * dy[j];
        dw[j] = (1 - a) * dw[j - 1] + a * dw[j];
      }
    }
    out.push(dx[p] / dw[p], dy[p] / dw[p]);
  }
  return out;
}

export function distPointSeg(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1;
  const l2 = dx * dx + dy * dy;
  let t = l2 > 0 ? ((px - x1) * dx + (py - y1) * dy) / l2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const qx = x1 + t * dx - px, qy = y1 + t * dy - py;
  return Math.sqrt(qx * qx + qy * qy);
}

export function normAngle(a) {
  const t = Math.PI * 2;
  a %= t;
  return a < 0 ? a + t : a;
}

export function polygonArea(pts) {
  let a = 0;
  const n = pts.length / 2;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    a += pts[2 * i] * pts[2 * j + 1] - pts[2 * j] * pts[2 * i + 1];
  }
  return a / 2;
}

export function polylineLength(pts, closed) {
  let l = 0;
  const n = pts.length / 2;
  for (let i = 1; i < n; i++) l += Math.hypot(pts[2 * i] - pts[2 * i - 2], pts[2 * i + 1] - pts[2 * i - 1]);
  if (closed && n > 2) l += Math.hypot(pts[0] - pts[2 * n - 2], pts[1] - pts[2 * n - 1]);
  return l;
}
