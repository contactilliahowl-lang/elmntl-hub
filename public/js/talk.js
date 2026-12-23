import { api, avatar, dialog, h } from './util.js';
import { icon } from './pop.js';
import { showText } from './editor.js';
import { commentSpans, createTagMenu, tagQuery, withTags } from './tags.js';

const commentText = (text) => text.split('\n').map((x) => ({ t: 'p', s: commentSpans(x) }));
export const when = (iso) => {
  const min = Math.floor((Date.now() - Date.parse(iso)) / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min}m ago`;
  if (min < 1440) return `${Math.floor(min / 60)}h ago`;
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
};

// The Discussions part of a page. post(text) returns something once it is saved; remove(id) throws when it fails.
// canSee(user) says who can open this page, and so who can be tagged.
export function createTalk({ me, post, remove, canSee }) {
  const picks = new Map(); // tagged names in the comment being written -> 'u3'
  const tags = createTagMenu({
    me, canSee,
    pick: ({ kind, id, name }) => {
      const at = tagQuery(write.value.slice(0, write.selectionStart));
      if (!at) return;
      picks.set(name, `${kind}${id}`);
      write.setRangeText(`@${name} `, at.from, write.selectionStart, 'end');
      changed();
    },
  });
  const lookForTag = () => tags.show(document.activeElement === write && write.selectionStart === write.selectionEnd
    ? tagQuery(write.value.slice(0, write.selectionStart)) : null, write.getBoundingClientRect());
  const changed = () => { fit(); send.disabled = !write.value.trim(); lookForTag(); };
  let seen = null;
  const list = h('div', { class: 'comments' });
  const fit = () => { write.style.height = 'auto'; write.style.height = `${write.scrollHeight}px`; };
  const say = async () => {
    const v = write.value.trim();
    if (!v || send.disabled) return;
    send.disabled = true;
    tags.hide();
    if (await post(withTags(v, picks))) { write.value = ''; picks.clear(); fit(); }
    send.disabled = !write.value.trim();
  };
  const write = h('textarea', {
    rows: 1, placeholder: 'Add a comment...', 'aria-label': 'Add a comment', maxLength: 4000, data: { key: 'comment' },
    oninput: changed, onclick: lookForTag, onblur: () => tags.hide(),
    onkeyup: (e) => { if (/^(Arrow(Left|Right)|Home|End)/.test(e.key)) lookForTag(); },
    onkeydown: (e) => { if (tags.key(e)) return; if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); say(); } },
  });
  const send = h('button', { class: 'tool', 'aria-label': 'Send', title: 'Send', disabled: true, onclick: say }, icon('send'));
  // place is where this is, like 'project/5'. Opening it counts as having seen the tags in it.
  const draw = (comments, place) => {
    if (place && place !== seen) { seen = place; api('POST', '/mentions/seen', { place }).catch(() => {}); }
    drawList(comments);
  };
  const drawList = (comments) => list.replaceChildren(...comments.map((c) => h('div', { class: 'comment', data: { comment: String(c.id) } }, avatar({ id: c.user_id, name: c.user_name }),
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
