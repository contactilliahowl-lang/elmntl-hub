// The one link for calls with a client, next to the client's name and on Meeting notes.
import { h } from './util.js';
import { closePop, icon, pop } from './pop.js';
import { asLink } from './assets.js';

const isMeet = (url) => { try { return new URL(url).hostname === 'meet.google.com'; } catch { return false; } };
const logo = () => h('img', { class: 'meet-logo', src: '/meet.svg', alt: '', width: 18, height: 14 });
export const meetLink = (url) => h('a', { class: 'btn meet', href: url, target: '_blank', rel: 'noopener noreferrer', title: url }, isMeet(url) ? [logo(), 'Google Meet'] : [icon('video'), 'Join call']);

// save gets the new link, or '' for none, and answers whether it worked.
export function meetPart({ url, canEdit, save }) {
  const edit = (e) => {
    const done = async (v) => { if (await save(v)) closePop(); };
    const add = () => {
      const v = input.value.trim();
      if (!v && !url) { input.focus(); return; }
      done(/^[a-z]{3}-[a-z]{4}-[a-z]{3}$/.test(v) ? `https://meet.google.com/${v}` : asLink(v)); // the code of a meeting is enough
    };
    const input = h('input', { value: url, placeholder: 'meet.google.com/abc-defg-hij', 'aria-label': 'Google Meet link', inputMode: 'url', maxLength: 4000, autocomplete: 'off', onkeydown: (k) => { if (k.key === 'Enter') add(); } });
    pop(e.currentTarget, () => h('div', { class: 'link-form' }, input, h('button', { class: 'btn primary wide', onclick: add }, url ? 'Save' : 'Add link'),
      url && h('button', { class: 'pop-item', onclick: () => done('') }, icon('trash'), 'Remove link'),
      h('p', { class: 'muted small pop-note' }, 'The client sees this button too.')), { label: 'Google Meet link' });
    input.select();
  };
  if (!url) return canEdit && h('button', { class: 'btn meet add', onclick: edit }, logo(), 'Add Meet link');
  return h('span', { class: 'meet-box' }, meetLink(url), canEdit && h('button', { class: 'tool', title: 'Change the link', 'aria-label': 'Change the Meet link', onclick: edit }, icon('rename')));
}
