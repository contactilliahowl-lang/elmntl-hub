// Where you were tagged, newest first. The red number in the menu counts the ones you haven't opened.
import { api, attempt, avatar, h } from './util.js';
import { icon, pageIcon } from './pop.js';
import { when } from './talk.js';

export async function showMentions(box, { openMention }) {
  const list = h('div', { class: 'mentions' });
  const all = h('button', { class: 'btn', onclick: () => attempt(async () => { await api('POST', '/mentions/seen', { all: true }); await load(); }) }, 'Mark all as seen');
  box.append(h('header', { class: 'bar-top' }, h('h1', {}, 'Mentions'), h('div', { class: 'spacer' }), all), list);
  async function load() {
    const found = await api('GET', '/mentions');
    all.hidden = !found.some((m) => !m.seen);
    list.replaceChildren(...(found.length ? found.map((m) => h('button', { class: `mention ${m.seen ? '' : 'new'}`, onclick: () => openMention(m) },
      avatar({ id: m.by_id, name: m.by_name }),
      h('span', { class: 'mention-what' },
        h('span', { class: 'mention-top' }, h('b', {}, m.by_name), h('span', { class: 'muted' }, m.source === 'text' ? 'tagged you in' : 'tagged you in a comment in'),
          m.icon ? pageIcon(m.icon) : icon('list'), h('span', { class: 'cut' }, m.title)),
        h('span', { class: 'mention-text' }, m.text)),
      h('span', { class: 'muted small' }, when(m.created_at)), h('span', { class: 'dot', 'aria-label': m.seen ? undefined : 'New' })))
      : [h('div', { class: 'empty' }, h('p', {}, 'Nobody has tagged you yet. Type @ in a project’s text or in a comment to tag someone.'))]));
  }
  await load();
  return load;
}
