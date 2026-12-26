import { SOLAR } from './solar.js';
import { fadeOut, h, photoUrl } from './util.js';

// Line icons, 16 by 16. Fixed drawings only, never anything a person typed.
const LINES = {
  status: '<path d="M8 1.5v2.6M8 11.9v2.6M1.5 8h2.6M11.9 8h2.6M3.4 3.4l1.8 1.8M10.8 10.8l1.8 1.8M3.4 12.6l1.8-1.8M10.8 5.2l1.8-1.8"/>',
  photos: '<rect x="2" y="2.5" width="12" height="11" rx="1.6"/><circle cx="5.6" cy="6" r="1.1"/><path d="M2.4 12l3.4-3.2 2.2 2 2.800-3 3 3"/>',
  date: '<rect x="2" y="3" width="12" height="11" rx="1.6"/><path d="M2 5.4h12M5 1.6V3M11 1.6V3" stroke-width="2"/>',
  people: '<circle cx="5.4" cy="5.6" r="2.1" fill="currentColor"/><path d="M1.6 12.6c0-2.4 1.6-3.7 3.8-3.7s3.8 1.3 3.8 3.7z" fill="currentColor"/><circle cx="11" cy="6" r="1.6" fill="currentColor"/><path d="M11 9.3c2 0 3.4 1.1 3.4 3.3h-2.8" fill="currentColor"/>',
  list: '<path d="M6 3.8h8M6 8h8M6 12.2h8"/><path d="M2.4 3.8h.6M2.4 8h.6M2.4 12.2h.6" stroke-width="2"/>',
  relation: '<path d="M3.5 12.5l9-9M5.5 3.5h7v7"/>',
  assets: '<path d="M9.7 4.2L4.9 9a1.5 1.5 0 0 0 2.1 2.1l5-5a2.9 2.9 0 0 0-4.1-4.1L2.8 7.200a4.200 4.200 0 0 0 6 6l4-4"/>',
  down: '<path d="M4 6.200l4 4 4-4"/>', up: '<path d="M4 9.800l4-4 4 4"/>', right: '<path d="M6.200 4l4 4-4 4"/>', left: '<path d="M9.800 4l-4 4 4 4"/>',
  plus: '<path d="M8 3v10M3 8h10"/>', close: '<path d="M4 4l8 8M12 4l-8 8"/>', more: '<path d="M3 8h.01M8 8h.01M13 8h.01" stroke-width="2.200"/>',
  expand: '<path d="M6.500 6.500L2.800 2.800M2.800 6V2.800H6M9.500 9.500l3.700 3.700M13.200 10v3.200H10"/>',
  star: '<path d="M8 1.900l1.850 3.900 4.250.550-3.100 2.950.800 4.200L8 11.450 4.200 13.500l.800-4.200L1.900 6.350l4.250-.550z"/>',
  download: '<circle cx="8" cy="8" r="6.2"/><path d="M8 4.800v6M5.500 8.500L8 11l2.500-2.500"/>', rename: '<path d="M2.500 13.500h11M4 10.800l.500-2.300 6-6 1.800 1.800-6 6z"/>',
  link: '<path d="M6.800 9.200a2.600 2.600 0 0 0 3.700 0l2.300-2.300a2.600 2.600 0 0 0-3.700-3.700l-.900.900M9.200 6.800a2.600 2.600 0 0 0-3.700 0L3.200 9.100a2.600 2.600 0 0 0 3.700 3.700l.900-.900"/>',
  comment: '<path d="M2.500 3h11v8H7l-2.800 2.500V11H2.500zM5 5.800h6M5 8.200h4"/>',
  telegram: '<path d="M14 2.500L1.800 7.300l4.400 1.900L8.200 14 14 2.500zM6.200 9.200L10 6.500"/>',
  send: '<path d="M8 13V3.500M4 7.200l4-4 4 4"/>', smile: '<circle cx="8" cy="8" r="6"/><path d="M5.500 9.500c1.200 1.700 3.800 1.700 5 0M6 6.200h.01M10 6.200h.01"/>',
  restore: '<path d="M2.800 6h6.700a3.500 3.500 0 0 1 0 7H5.500M5.800 3l-3 3 3 3"/>',
  archive: '<path d="M2 3h12v3H2zM3 6v7.200h10V6M6.300 8.800h3.400"/>',
  trash: '<path d="M2.800 4.300h10.400M6 4V2.500h4V4M4.200 4.300l.6 9.200h6.400l.6-9.200"/>', file: '<path d="M4 1.800h5l3 3v9.400H4zM9 1.800v3h3"/>',
  text: '<path d="M3 3.300h10M8 3.300v9.700"/>', clear: '<path d="M2.500 3.300h8M6.500 3.300L5 12.700M9.500 9.500l4 4M13.500 9.500l-4 4"/>',
  b: '<path d="M4.500 2.800h4.200a2.500 2.500 0 0 1 0 5H4.500zM4.500 7.800h4.900a2.700 2.700 0 0 1 0 5.400H4.500z" stroke-width="1.900"/>', i: '<path d="M6.500 3h5M4.500 13h5M9.500 3l-3 10"/>',
  u: '<path d="M4.300 2.500V7.500a3.700 3.700 0 0 0 7.400 0v-5M3.500 13.700h9"/>',
  s: '<path d="M11.500 4.800C11 3.400 9.700 2.700 8 2.700c-2 0-3.500 1-3.500 2.500 0 1.300 1 2 3.500 2.600M4.300 10.600c.4 1.700 1.800 2.700 3.800 2.700 2.200 0 3.600-1 3.600-2.700 0-.600-.200-1.100-.500-1.500M2 8h12"/>',
  c: '<path d="M5 4.500L1.800 8 5 11.500M11 4.500L14.200 8 11 11.500M9.200 3L6.800 13"/>',
  ul: '<path d="M6.500 4.500h7M6.500 11.500h7"/><path d="M3 4.500h.01M3 11.500h.01" stroke-width="3"/>', ol: '<path d="M7 4.500h6.500M7 11.500h6.500M2.500 3.200l1-.500v3.500M2.400 10.200c.300-.900 2-.800 1.900.200 0 .700-1.900 1.600-1.900 2.400h2"/>',
  hr: '<path d="M2 8h12"/><path d="M4 4.500h8M4 11.500h8" opacity=".4"/>', note: '<rect x="2" y="3" width="12" height="10" rx="1.600"/><path d="M4.800 6v4M7.500 6.500h4M7.500 9.500h2.500"/>',
  fold: '<path d="M3 5.500l2.500 2.500L3 10.500M8 4.500h6M8 8h6M8 11.500h4"/>', color: '<path d="M4.500 10.500L8 2.500l3.500 8M5.700 7.800h4.600"/><path d="M3 13.500h10" stroke-width="2"/>',
  grip: '<path d="M6 4h.01M10 4h.01M6 8h.01M10 8h.01M6 12h.01M10 12h.01" stroke-width="2.200"/>',
  lock: '<rect x="3" y="7" width="10" height="6.500" rx="1.600"/><path d="M5.300 7V5a2.700 2.700 0 0 1 5.400 0v2"/>', key: '<circle cx="5.300" cy="10.700" r="2.800"/><path d="M7.300 8.700l6-6M10.800 5.200l2 2M9 7l1.500 1.500"/>',
  video: '<rect x="1.800" y="4" width="8.400" height="8" rx="1.800"/><path d="M10.200 7.200l4-2.200v6l-4-2.200"/>',
  search: '<circle cx="7" cy="7" r="4.600"/><path d="M10.500 10.500l3.500 3.500"/>', cash: '<rect x="1.800" y="4" width="12.400" height="8" rx="1.600"/><circle cx="8" cy="8" r="1.900"/>', exit: '<path d="M6.500 2.800H3v10.400h3.500M6.500 8h7M10.800 5.200L13.600 8l-2.800 2.800"/>',
  user: '<circle cx="8" cy="5.300" r="2.700"/><path d="M2.900 13.500c.300-2.700 2.200-4.200 5.100-4.200s4.800 1.500 5.100 4.200"/>',
  check: '<path d="M3.500 8.500l3 3 6-7"/>',
  bell: '<path d="M8 2a4 4 0 0 0-4 4c0 3.300-1.500 4.300-1.500 5.300h11c0-1-1.500-2-1.500-5.300a4 4 0 0 0-4-4zM6.500 13.500a1.600 1.600 0 0 0 3 0"/>',
  settings: '<path d="M2 4.500h6.500M12.500 4.500H14M2 11.500h1.500M7.500 11.500H14"/><circle cx="10.500" cy="4.500" r="2"/><circle cx="5.500" cy="11.500" r="2"/>',
  reset: '<path d="M12.800 6.200A5.200 5.200 0 1 0 13.200 8.600M13.200 3v3.300H9.900"/>',
  dice: '<rect x="2.500" y="2.500" width="11" height="11" rx="2.500"/><path stroke-width="1.9" d="M5.600 5.600h.01M10.400 5.600h.01M8 8h.01M5.600 10.400h.01M10.400 10.400h.01"/>', undo: '<path d="M5.500 3L3 5.500 5.500 8M3 5.500h6.500a3.500 3.500 0 0 1 0 7H5"/>',
  todo: '<rect x="2.500" y="2.500" width="11" height="11" rx="1.500"/><path d="M5.200 8.200l2 2 3.700-4.200"/>', quote: '<path d="M3 3v10M6.500 4.500h7M6.500 8h7M6.500 11.500h4"/>',
};
const svg = (inside, size, attrs) => {
  const t = document.createElement('template');
  t.innerHTML = `<svg viewBox="0 0 ${size} ${size}" aria-hidden="true" ${attrs}>${inside}</svg>`;
  return t.content.firstChild;
};
export function icon(name) {
  if (name === 'p') return icon('text');
  if (name === 'page') return icon('file');
  if (/^h[1-4]$/.test(name)) return h('span', { class: 'ico-h', 'aria-hidden': 'true' }, 'H', h('sub', {}, name[1]));
  return svg(LINES[name], 16, 'class="ico" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"');
}

// Page icons, from the Solar set.
export const ICON_NAMES = Object.keys(SOLAR);
export const COLORS = { blue: '#2783de', grey: '#a6a299', brown: '#b68a71', orange: '#d9730d', yellow: '#ca9849', green: '#46a171', purple: '#9d68d3', pink: '#d15796', red: '#e56458' };
// Pages that got an emoji before the Solar icons show the matching icon.
const OLD = {
  '🔥': 'fire:orange', '💎': 'diamond:blue', '🚀': 'rocket:red', '🎬': 'clapper:grey', '🎨': 'palette:orange', '🎧': 'headphones:purple', '🎮': 'gamepad:grey', '👾': 'ghost:purple',
  '🤖': 'bot:blue', '💀': 'skull:grey', '👑': 'crown:yellow', '🏆': 'cup:yellow', '⚡': 'bolt:yellow', '🌊': 'water:blue', '🍩': 'donut:pink', '🧩': 'puzzle:green',
  '📦': 'box:brown', '💵': 'cash:green', '🛒': 'cart:grey', '👕': 'shirt:blue', '🎤': 'microphone:grey', '📱': 'phone:grey', '💻': 'laptop:grey', '🌐': 'globe:blue',
};
// Nothing where no icon was picked.
export function pageIcon(value) {
  if (value.startsWith('f:')) return h('img', { class: 'solar own', src: photoUrl(value.slice(2)), alt: '', draggable: false }); // a picture of their own
  const [name, color] = (value.startsWith('e:') ? OLD[value.slice(2)] || '' : value.slice(2)).split(':');
  if (Object.hasOwn(SOLAR, name) && COLORS[color]) return svg(SOLAR[name], 24, `class="solar" color="${COLORS[color]}"`);
  return null;
}

// Puts a pop-up under (or, without room, over) a place on the screen.
export function place(el, rect) {
  const { offsetWidth: w, offsetHeight: height } = el;
  const below = rect.bottom + 6;
  el.style.left = `${Math.max(8, Math.min(rect.left, innerWidth - w - 8))}px`;
  el.style.top = `${below + height <= innerHeight - 8 ? below : Math.max(8, rect.top - height - 6)}px`;
}

let open = null;
export function closePop() { const o = open; open = null; if (o) { fadeOut(o.box); o.onClose?.(); } }
export const popIsOpen = () => !!open;

// Where the mouse is, for a menu that opens with a right click.
export const atMouse = (e) => {
  const spot = new DOMRect(e.clientX, e.clientY, 0, 0);
  return { getBoundingClientRect: () => spot, contains: () => false };
};

// A small menu at a button. fill(draw) returns what is inside; call draw to show it anew.
// still: the cursor stays where it is, for suggestions while someone types.
export function pop(anchor, fill, { onClose, label, still } = {}) {
  const again = open?.anchor === anchor;
  closePop();
  if (again) return;
  const rect = anchor.getBoundingClientRect();
  const box = h('div', { class: 'pop', role: 'dialog', 'aria-label': label });
  const draw = () => {
    const typed = box.contains(document.activeElement) && document.activeElement.dataset.key;
    box.replaceChildren(...[fill(draw)].flat(9).filter(Boolean));
    if (typed) box.querySelector(`[data-key="${typed}"]`)?.focus();
    place(box, rect);
  };
  open = { box, anchor, onClose };
  (anchor.closest?.('dialog') ?? document.body).append(box); // nothing outside an open window can be used
  draw();
  if (!still) box.querySelector('input, button')?.focus();
}
// Choosing a page's icon and its color. set gets the new one, or '' for none. upload: for pages that can have a picture of their own.
// The color changes right away on the icon that is there. own colors: a client has one too with a picture or without an icon,
// { now, set, fromPicture }, where set gets '' for the one from the picture and fromPicture answers which ones are in it.
let iconColor = 'blue';
export function pickIcon(anchor, now, set, upload, colors) {
  if (now.startsWith('e:')) now = OLD[now.slice(2)] ? `i:${OLD[now.slice(2)]}` : now;
  const isIcon = () => now.startsWith('i:');
  if (isIcon()) iconColor = now.split(':')[2];
  else if (colors) iconColor = Object.keys(COLORS).find((k) => COLORS[k] === colors.now) ?? iconColor;
  let hub = colors?.now;
  let inPicture = [];
  const choose = (v) => { closePop(); set(v); };
  const recolor = (name) => {
    iconColor = name;
    if (isIcon()) { now = `i:${now.split(':')[1]}:${name}`; set(now); } else if (colors) { hub = COLORS[name]; colors.set(hub); }
  };
  const swatch = (c, label, on, run) => h('button', { class: 'swatch', style: { background: c }, title: label, 'aria-label': label, 'aria-pressed': String(on), data: { key: label }, onclick: run });
  const own = now.startsWith('f:');
  let again = () => {};
  pop(anchor, (redraw) => { again = redraw; return h('div', { class: 'icons' },
    upload && h('button', { class: 'pop-item', onclick: () => { closePop(); upload(); } }, icon('photos'), own ? 'Another picture' : 'Upload a picture'),
    inPicture.length > 0 && h('div', { class: 'swatches from-picture' }, h('span', { class: 'muted small' }, 'From the picture'),
      inPicture.map((c, n) => swatch(c, n ? `Picture color ${n + 1}` : 'Main color of the picture', hub ? hub === c : !n, () => { hub = n ? c : ''; colors.set(hub); redraw(); }))),
    h('div', { class: 'swatches' }, Object.entries(COLORS).map(([name, c]) => swatch(c, name, colors && !isIcon() ? hub === c : name === iconColor, () => { recolor(name); redraw(); }))),
    h('div', { class: 'icon-grid' }, ICON_NAMES.map((n) => h('button', { 'aria-label': n, title: n, onclick: () => choose(`i:${n}:${iconColor}`) }, pageIcon(`i:${n}:${iconColor}`)))),
    now && h('button', { class: 'pop-item', onclick: () => choose('') }, icon('trash'), own ? 'Remove picture' : 'Remove icon')); }, { label: 'Icon' });
  if (own) colors?.fromPicture().then((list) => { inPicture = list; if (list.length && anchor.isConnected) again(); });
}
document.addEventListener('pointerdown', (e) => {
  if (open && !open.box.contains(e.target) && !open.anchor.contains(e.target)) closePop();
}, true);
