export const STAGES = [
  ['not_started', 'Not started'], ['in_progress', 'In progress'], ['in_review', 'In review'],
  ['done', 'Done'], ['frozen', 'Frozen'],
];
export const stageName = (s) => STAGES.find(([k]) => k === s)[1];
export const ROLES = [['member', 'Member'], ['lead', 'Lead'], ['manager', 'Manager'], ['owner', 'Owner']];

// Builds elements. Text always goes in as text, never as HTML.
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style') Object.assign(el.style, v);
    else if (k === 'data') Object.assign(el.dataset, v);
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k in el && k !== 'list' && k !== 'form') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

// This open page, so the app can tell it apart from the same person's other ones.
export const PAGE = [...crypto.getRandomValues(new Uint8Array(12))].map((b) => b.toString(16).padStart(2, '0')).join('');

export async function api(method, path, body) {
  let res;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: method === 'GET' ? {} : { 'Content-Type': 'application/json', 'X-Page': PAGE },
      body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
    });
  } catch {
    throw new Error('Cannot reach the app. Check that it is still running.');
  }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && path !== '/login') { location.hash = ''; location.reload(); }
  if (!res.ok) throw Object.assign(new Error(data.error || 'Something went wrong.'), { status: res.status, data });
  return data;
}

// Where photos come from. A client's link has its own place.
let photoPlace = '/api/photos/';
export const photosFrom = (path) => { photoPlace = path; };
export const photoUrl = (file) => photoPlace + file;

// How long things take to appear and go, the same as --t in style.css.
export const motion = () => (matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 350);

// Lets something fade out (.leaving) before it is gone. It can't be used any more meanwhile.
export function fadeOut(el) {
  for (const type of ['input', 'change', 'blur', 'focusout', 'keydown', 'click', 'pointerdown']) {
    el.addEventListener(type, (e) => e.stopImmediatePropagation(), true);
  }
  el.inert = true;
  el.classList.add('leaving');
  setTimeout(() => el.remove(), motion());
}

// undo: what the Undo button does. Only the newest change has one.
let undoable = null;
export function toast(message, kind = 'info', undo = null) {
  let timer = 0;
  const go = () => { clearTimeout(timer); if (undoable === go) undoable = null; if (!el.inert) fadeOut(el); };
  const wait = () => { clearTimeout(timer); timer = setTimeout(go, kind === 'error' || undo ? 7000 : 3000); };
  const el = h('div', { class: `toast ${kind}` }, undo ? h('span', { class: 'cut' }, message) : message,
    undo && h('button', { class: 'undo', onclick: () => { go(); attempt(undo); } }, 'Undo'));
  if (undo) {
    undoable?.();
    undoable = go;
    el.addEventListener('pointerenter', () => clearTimeout(timer)); // it stays while the mouse is on it
    el.addEventListener('pointerleave', () => { if (!el.inert) wait(); });
  }
  const box = document.getElementById('toasts');
  box.append(el);
  if (box.showPopover) { // over an open window too
    box.popover = 'manual';
    if (box.matches(':popover-open')) box.hidePopover();
    box.showPopover();
  }
  wait();
}

// Runs a save, shows any problem, and returns undefined when it failed.
export async function attempt(fn) {
  try { return await fn(); } catch (e) { toast(e.message, 'error'); return undefined; }
}

export const money = (cents) =>
  (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
export const num = (n) => n.toLocaleString('en-US', { maximumFractionDigits: 2 });

// Accepts 1170.5, 1,170.50, $1 170 and 12,5.
export function parseNumber(s) {
  let t = String(s).replace(/[\s$]/g, '');
  if (t === '') return 0;
  if (t.includes(',') && !t.includes('.') && /^\d+,\d{1,2}$/.test(t)) t = t.replace(',', '.');
  t = t.replace(/,/g, '');
  return /^\d*\.?\d*$/.test(t) && t !== '.' ? Number(t) : NaN;
}

const pad = (n) => String(n).padStart(2, '0');
const DAY = 86400000;
export const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
export const dayNumber = (iso) => Math.round(Date.parse(iso) / DAY);
export const fromDayNumber = (n) => new Date(n * DAY).toISOString().slice(0, 10);
export const addDays = (iso, n) => fromDayNumber(dayNumber(iso) + n);
export const showDate = (iso) => iso.split('-').reverse().join('/');
export const thisMonth = () => today().slice(0, 7);
export const shiftMonth = (m, n) => {
  const [y, mo] = m.split('-').map(Number);
  return new Date(Date.UTC(y, mo - 1 + n, 1)).toISOString().slice(0, 7);
};
export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August',
  'September', 'October', 'November', 'December'];
export const monthName = (m) => `${MONTHS[Number(m.slice(5)) - 1]} ${m.slice(0, 4)}`;

export const stagePill = (s) => h('span', { class: `pill s-${s}` }, stageName(s));
export const initials = (name) => name.trim().split(/\s+/).slice(0, 2).map((w) => [...w][0]).join('').toUpperCase();
// Everyone has a color: the one they chose, or else one that goes with their number.
export const PEOPLE_COLORS = ['#e5484d', '#3e8ef7', '#30a46c', '#f76b15', '#ab4aba', '#12a594', '#d6409f', '#c99a00', '#6e6ade', '#5a9a1f'];
const chosen = new Map(); // user id -> color
export const setPeople = (users) => { for (const u of users) chosen.set(u.id, u.color); };
export const colorOf = (id) => chosen.get(id) || PEOPLE_COLORS[id % PEOPLE_COLORS.length];
// The color as a background, with letters that can be read on it.
export function paint(id) {
  const color = colorOf(id);
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
  return { background: color, color: r * 0.299 + g * 0.587 + b * 0.114 > 170 ? '#1b1b1d' : '#fff' };
}
export const avatar = (user) => h('span', { class: 'avatar', title: user.name, style: user.id ? paint(user.id) : {} }, initials(user.name));
export const options = (list, value) =>
  list.map(([k, label]) => h('option', { value: k, selected: k === value }, label));

// Swaps content but keeps the cursor, and anything half-typed, in the field being used.
export function swap(container, ...nodes) {
  const old = document.activeElement;
  const key = container.contains(old) ? old.dataset.key : null;
  container.replaceChildren(...nodes.filter(Boolean));
  if (!key) return;
  const el = container.querySelector(`[data-key="${CSS.escape(key)}"]`);
  if (!el) return;
  const typed = old.value !== old.defaultValue;
  if ('value' in el && typed) {
    el.value = old.value;
    el.addEventListener('blur', () => el.dispatchEvent(new Event('change')), { once: true });
  }
  el.focus();
  if (el.select && !typed) el.select();
}

// A number field that saves when you leave it or press Enter, and restores itself when the save fails.
export function numberInput({ value, key, label, save, disabled, prefix }) {
  const input = h('input', {
    type: 'text', inputMode: 'decimal', class: 'num', defaultValue: value ? String(value) : '',
    placeholder: '0', 'aria-label': label, data: { key }, disabled, autocomplete: 'off',
    onfocus: () => input.select(),
    onkeydown: (e) => { if (e.key === 'Enter') input.blur(); },
    onchange: async () => {
      const n = parseNumber(input.value);
      if (Number.isNaN(n)) { toast('Type a number.', 'error'); input.value = input.defaultValue; return; }
      if (n === (Number(input.defaultValue) || 0)) return;
      const before = input.defaultValue;
      input.defaultValue = String(n);
      const done = await attempt(() => save(n));
      if (done === undefined) { input.defaultValue = before; input.value = before; }
    },
  });
  return prefix ? h('span', { class: 'prefixed' }, h('span', { 'aria-hidden': 'true' }, prefix), input) : input;
}

// Browsers only allow the easy way on secure addresses, and the studio network isn't one.
export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); } catch {
    const t = h('textarea', { value: text, style: { position: 'fixed', opacity: '0' } });
    ([...document.querySelectorAll('dialog[open]')].at(-1) ?? document.body).append(t); // nothing outside an open window can be used
    t.select();
    document.execCommand('copy');
    t.remove();
  }
}

// Opens a small form. onsubmit gets the values; the dialog stays open with the message if it throws.
export function dialog({ title, text, fields = [], action, cancel = 'Cancel', danger, onsubmit }) {
  const error = h('p', { class: 'form-error', role: 'alert' });
  const button = h('button', { class: danger ? 'btn danger' : 'btn primary', type: 'submit' }, action);
  const form = h('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      button.disabled = true;
      error.textContent = '';
      try {
        await onsubmit(Object.fromEntries(new FormData(form)));
        box.close();
      } catch (err) { error.textContent = err.message; }
      button.disabled = false;
    },
  },
  h('h2', {}, title), text && h('p', { class: 'muted' }, text), fields, error,
  h('div', { class: 'actions' },
    h('button', { class: 'btn', type: 'button', onclick: () => box.close() }, cancel), button));
  const box = h('dialog', { onclose: () => fadeOut(box) }, form);
  document.body.append(box);
  box.showModal();
  return box;
}
export const field = (label, control) => h('label', { class: 'field' }, h('span', {}, label), control);
