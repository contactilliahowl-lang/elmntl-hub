// The main color of a client's place: the one someone chose, the one of its icon, or the strongest one in its picture.
import { PEOPLE_COLORS, photoUrl } from './util.js';
import { COLORS } from './pop.js';

const KEPT = 'picture-colors'; // file: its colors, so that a picture is only looked at once in this browser
const found = new Map();
try { for (const [file, list] of Object.entries(JSON.parse(localStorage.getItem(KEPT)) || {})) found.set(file, list); } catch { /* looked at anew */ }
const looking = new Map();
const GREY = '#a6a299';

// Not so dark or light that it can't be told apart on the dark page.
const shown = ([r, g, b]) => {
  const top = Math.max(r, g, b) / 255;
  const low = Math.min(r, g, b) / 255;
  const l = (top + low) / 2;
  const sat = top === low ? 0 : (top - low) / (1 - Math.abs(2 * l - 1));
  const to = Math.min(0.7, Math.max(0.48, l));
  const c = (1 - Math.abs(2 * to - 1)) * sat;
  return `#${[r, g, b].map((v) => {
    const part = top === low ? 0 : (v / 255 - low) / (top - low);
    return Math.round((to - c / 2 + part * c) * 255).toString(16).padStart(2, '0');
  }).join('')}`;
};
// The strongest colors of an image's pixels, up to four, the main one first. A picture without any color is grey.
export function strongest(pixels) {
  const hues = Array.from({ length: 24 }, () => ({ n: 0, r: 0, g: 0, b: 0 }));
  let seen = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    const [r, g, b, a] = pixels.subarray(i, i + 4);
    if (a < 128) continue;
    seen++;
    const top = Math.max(r, g, b);
    const wide = top - Math.min(r, g, b);
    if (wide < 28 || wide / top < 0.18) continue; // black, white and grey
    const hue = top === r ? ((g - b) / wide + 6) % 6 : top === g ? (b - r) / wide + 2 : (r - g) / wide + 4;
    const at = hues[Math.floor(hue * 4) % 24];
    const n = wide / 255;
    at.n += n; at.r += r * n; at.g += g * n; at.b += b * n;
  }
  const all = hues.reduce((sum, x) => sum + x.n, 0);
  if (all < seen * 0.01) return [GREY];
  const picked = [];
  for (const [x, at] of hues.map((h, n) => [h, n]).sort((a, b) => b[0].n - a[0].n)) {
    const near = picked.some((p) => { const d = Math.abs(p.at - at); return Math.min(d, 24 - d) < 3; });
    if (!near && picked.length < 4 && x.n > all * 0.05) picked.push({ at, color: shown([x.r / x.n, x.g / x.n, x.b / x.n]) });
  }
  return picked.map((p) => p.color);
}

const pictureOf = (c) => (c.icon?.startsWith('f:') ? c.icon.slice(2) : null);
export function pictureColors(c) {
  const file = pictureOf(c);
  if (!file) return Promise.resolve([]);
  if (found.has(file)) return Promise.resolve(found.get(file));
  if (!looking.has(file)) {
    looking.set(file, (async () => {
      const img = new Image();
      img.src = photoUrl(file);
      await img.decode();
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 64;
      const on = canvas.getContext('2d', { willReadFrequently: true });
      on.drawImage(img, 0, 0, 64, 64);
      const list = strongest(on.getImageData(0, 0, 64, 64).data);
      found.set(file, list);
      try { localStorage.setItem(KEPT, JSON.stringify(Object.fromEntries([...found].slice(-60)))); } catch { /* full or blocked */ }
      return list;
    })().catch(() => []).finally(() => looking.delete(file)));
  }
  return looking.get(file);
}

export const clientColor = (c) => COLORS[c.icon?.startsWith('f:') ? '' : c.icon?.split(':')[2]] || c.tint || found.get(pictureOf(c))?.[0] || PEOPLE_COLORS[c.id % PEOPLE_COLORS.length];

// Gives a part of the page the client's color, once more when the picture has been looked at.
const latest = new WeakMap();
export function paintTint(el, c) {
  latest.set(el, c);
  if (!c) { el.style.removeProperty('--tint'); return; }
  const paint = () => el.style.setProperty('--tint', clientColor(c));
  if (!c.tint && pictureOf(c) && !found.has(pictureOf(c))) pictureColors(c).then(() => { if (latest.get(el) === c) paint(); });
  else { paint(); return; }
  if (!el.style.getPropertyValue('--tint')) paint();
}
