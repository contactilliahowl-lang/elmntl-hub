import { avatar, dialog, h } from './util.js';
import { icon } from './pop.js';
import { showText } from './editor.js';
import { linkify } from './text.js';

const commentText = (text) => text.split('\n').map((x) => ({ t: 'p', s: linkify([{ x }]) }));
const when = (iso) => {
  const min = Math.floor((Date.now() - Date.parse(iso)) / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min}m ago`;
  if (min < 1440) return `${Math.floor(min / 60)}h ago`;
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
};

// The Discussions part of a page. post(text) returns something once it is saved; remove(id) throws when it fails.
export function createTalk({ me, post, remove }) {
  const list = h('div', { class: 'comments' });
  const fit = () => { write.style.height = 'auto'; write.style.height = `${write.scrollHeight}px`; };
  const say = async () => {
    const v = write.value.trim();
    if (!v || send.disabled) return;
    send.disabled = true;
    if (await post(v)) { write.value = ''; fit(); }
    send.disabled = !write.value.trim();
  };
  const write = h('textarea', {
    rows: 1, placeholder: 'Add a comment...', 'aria-label': 'Add a comment', maxLength: 5000, data: { key: 'comment' },
    oninput: () => { fit(); send.disabled = !write.value.trim(); },
    onkeydown: (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); say(); } },
  });
  const send = h('button', { class: 'tool', 'aria-label': 'Send', title: 'Send', disabled: true, onclick: say }, icon('send'));
  const draw = (comments) => list.replaceChildren(...comments.map((c) => h('div', { class: 'comment' }, avatar({ name: c.user_name }),
    h('div', { class: 'grow' }, h('div', { class: 'comment-top' }, h('b', {}, c.user_name), h('span', { class: 'muted small' }, when(c.created_at)),
      (c.user_id === me.id || me.role === 'owner') && h('button', {
        class: 'tool', 'aria-label': 'Delete comment', title: 'Delete',
        onclick: () => dialog({ title: 'Delete this comment?', action: 'Delete', danger: true, onsubmit: () => remove(c.id) }),
      }, icon('trash'))), showText(commentText(c.text))))));
  return {
    draw,
    el: h('section', { class: 'peek-part talk' }, h('div', { class: 'part-name' }, 'Discussions'), list,
      h('div', { class: 'comment-new' }, avatar(me), write, send)),
  };
}
