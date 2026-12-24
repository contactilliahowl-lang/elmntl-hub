// The Share view only button and its box: a view-only link for a client, to their hub or to one project.
import { attempt, h, toast } from './util.js';
import { icon, pop } from './pop.js';

// key() is the link's key now, or null. turn(on) switches it and answers whether that worked. about is what the box says,
// and extra() is drawn above the link. paint() shows the button anew.
export function createShare({ me, key, turn, about, extra }) {
  const link = () => `${me.address || location.origin}/client#${key()}`;
  const copy = async () => {
    try { await navigator.clipboard.writeText(link()); toast('Link copied. Anyone who has it can look.'); } catch { toast('Could not copy. Select the link and press Ctrl+C.', 'error'); }
  };
  const flip = async (on) => { const done = await attempt(() => turn(on)); paint(); return !!done; };
  const open = (e) => pop(e.currentTarget, (redraw) => h('div', { class: 'share-box' },
    h('p', { class: 'strong' }, 'Link for the client'),
    about.map((words) => h('p', { class: 'muted small' }, words)),
    extra?.(redraw),
    key() ? [
      h('input', { readOnly: true, value: link(), 'aria-label': 'Link for the client', onfocus: (x) => x.target.select() }),
      !me.address && h('p', { class: 'small loss' }, 'This link only works in your own network right now.'),
      h('button', { class: 'btn primary wide', onclick: copy }, 'Copy link'),
      h('a', { class: 'pop-item', href: `/client#${key()}`, target: '_blank', rel: 'noopener' }, icon('relation'), 'See what they see'),
      h('button', { class: 'pop-item danger-text', onclick: async () => { if (await flip(false)) { redraw(); toast('The link is off. Whoever has it sees nothing now.'); } } }, icon('close'), 'Turn the link off'),
    ] : h('button', { class: 'btn primary wide', onclick: async () => { if (await flip(true)) { redraw(); copy(); } } }, 'Make a link')), { label: 'Share with the client' });
  const button = h('button', { class: 'btn share-button', onclick: open });
  function paint() {
    button.classList.toggle('on', !!key());
    button.title = key() ? 'The client’s link is on' : 'A view-only link for the client';
    button.replaceChildren(icon('link'), key() ? 'Shared view only' : 'Share view only');
  }
  paint();
  return { button, paint };
}
