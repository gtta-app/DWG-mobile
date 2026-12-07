// AutoCAD Color Index (ACI) -> RGB
const ACI = new Array(256);

(function build() {
  const fixed = {
    1: 0xff0000, 2: 0xffff00, 3: 0x00ff00, 4: 0x00ffff, 5: 0x0000ff,
    6: 0xff00ff, 7: 0xffffff, 8: 0x808080, 9: 0xc0c0c0,
    250: 0x333333, 251: 0x505050, 252: 0x696969, 253: 0x828282, 254: 0xbebebe, 255: 0xffffff,
  };
  ACI[0] = 0x000000;
  const vals = [255, 165, 127, 76, 38];
  for (let i = 1; i < 256; i++) {
    if (fixed[i] !== undefined) { ACI[i] = fixed[i]; continue; }
    if (i < 10 || i > 249) { ACI[i] = 0xffffff; continue; }
    const hue = Math.floor((i - 10) / 10) * 15;
    const sub = (i - 10) % 10;
    const v = vals[sub >> 1];
    const half = sub & 1;
    const mn = half ? Math.floor(v / 2) : 0;
    // HSV, ahol max = v, min = mn
    const h = hue / 60;
    const sector = Math.floor(h) % 6;
    const f = h - Math.floor(h);
    const up = Math.floor(mn + (v - mn) * f);
    const down = Math.floor(v - (v - mn) * f);
    let r, g, b;
    switch (sector) {
      case 0: r = v; g = up; b = mn; break;
      case 1: r = down; g = v; b = mn; break;
      case 2: r = mn; g = v; b = up; break;
      case 3: r = mn; g = down; b = v; break;
      case 4: r = up; g = mn; b = v; break;
      default: r = v; g = mn; b = down; break;
    }
    ACI[i] = (r << 16) | (g << 8) | b;
  }
})();

export function aciToRgb(i) {
  i = Math.abs(i | 0);
  if (i < 1 || i > 255) return 0xffffff;
  return ACI[i];
}

export function rgbCss(rgb, light) {
  // 7-es szín (fehér) világos háttéren feketén jelenik meg, és fordítva
  if (light && rgb === 0xffffff) rgb = 0x000000;
  else if (!light && rgb === 0x000000) rgb = 0xffffff;
  if (light) {
    // nagyon világos színek sötétítése világos háttéren (pl. sárga)
    const r = (rgb >> 16) & 255, g = (rgb >> 8) & 255, b = rgb & 255;
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    if (lum > 200) return `rgb(${(r * 0.7) | 0},${(g * 0.7) | 0},${(b * 0.7) | 0})`;
  }
  return '#' + rgb.toString(16).padStart(6, '0');
}

export const COMMON_COLORS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 30, 40, 140, 150, 200, 250, 254];
