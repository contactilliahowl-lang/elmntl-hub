// How something is paid: its status and payment method, as in Earnings and in a client's invoice.
import { h } from './util.js';
import { closePop, icon, pop } from './pop.js';

export const STATUSES = { unfinished: ['Unfinished', 's-frozen'], waiting: ['Done & waiting', 's-in_review'], paid: ['Paid', 's-done'] };
export const statusPill = (s) => h('span', { class: `pill ${STATUSES[s][1]}` }, STATUSES[s][0]);
const METHODS = { Crypto: 'm-orange', FOP: 'm-purple', 'USD cash': 's-done', 'UAH cash': 's-done', PayPal: 's-in_progress' };
export const methodPill = (m) => h('span', { class: `pill plain ${METHODS[m] || 's-not_started'}` }, h('span', { class: 'cut' }, m));

export function chooseMethod(anchor, { now, used, save }) {
  const take = (m) => { closePop(); if (m !== now) save(m); };
  const typed = h('input', {
    placeholder: 'Or type a new one', 'aria-label': 'New payment method', maxLength: 60,
    onkeydown: (k) => { if (k.key === 'Enter' && typed.value.trim()) take(typed.value.trim()); },
  });
  pop(anchor, () => [typed, h('div', { class: 'pop-list' }, [...new Set([...Object.keys(METHODS), ...used])].map((m) => h('button', { class: 'pop-item', onclick: () => take(m) },
    methodPill(m), h('span', { class: 'grow' }), m === now && icon('todo'))),
  now && h('button', { class: 'pop-item muted', onclick: () => take('') }, 'Clear'))], { label: 'Payment method' });
}
