// Telegram in your Account: connect it, pause it, and for owners the bot itself.
import { api, attempt, dialog, field, h, toast } from './util.js';

const ask = (method, path, body) => attempt(() => api(method, `/telegram${path}`, body));

const askToken = (after) => dialog({
  title: 'Telegram bot',
  text: 'In Telegram, write /newbot to @BotFather and choose a name. It answers with a token. Paste it here. Nobody can see it afterwards.',
  fields: [field('Token', h('input', { name: 'token', type: 'password', required: true, maxLength: 200, autocomplete: 'off', spellcheck: false }))],
  action: 'Save',
  onsubmit: async (v) => {
    const { bot, photo } = await api('PUT', '/telegram/bot', v);
    toast(photo ? `@${bot} is ready.` : `@${bot} is ready, but its picture could not be set.`);
    await after();
  },
});
const askRemove = (bot, after) => dialog({
  title: `Remove @${bot}?`, text: 'Nobody gets messages any more. The bot itself stays in Telegram.', action: 'Remove', danger: true,
  onsubmit: async () => { await api('DELETE', '/telegram/bot'); await after(); },
});

// row(label, about, control) draws a line the way the rest of the page does.
export function telegramCard({ me, row }) {
  const el = h('div', { class: 'settings-card', hidden: true });
  let link = null; // while it waits for Start in Telegram
  const connect = async () => {
    const made = await ask('POST', '/connect');
    if (!made) return;
    link = made.link;
    window.open(link, '_blank', 'noopener');
    await load();
  };
  async function load() {
    const t = await api('GET', '/telegram').catch(() => null);
    if (!t) return;
    if (t.on) link = null;
    const owner = me.role === 'owner';
    const change = async (...a) => { await ask(...a); await load(); };
    const mine = t.on
      ? row('Telegram', `${t.paused ? 'Paused' : 'A message when someone tags you in a project'}. Connected as ${t.name}.`, h('div', { class: 'settings-buttons' },
        h('button', { class: 'btn', onclick: () => change('DELETE', '/connect') }, 'Disconnect'),
        h('input', { type: 'checkbox', checked: !t.paused, 'aria-label': 'Messages in Telegram', onchange: (e) => { const on = e.target.checked; setTimeout(() => change('PATCH', '', { on }), 350); } }))) // (it slides first)
      : row('Telegram', link ? 'Press Start in the bot. The link works for 10 minutes.' : 'A message when someone tags you in a project.',
        link ? h('a', { class: 'btn', href: link, target: '_blank', rel: 'noopener noreferrer' }, 'Open Telegram') : h('button', { class: 'btn', onclick: connect }, 'Connect Telegram'));
    const bot = owner && row('Telegram bot', !t.bot ? 'Tells people when they are tagged in a project. Only owners see this.'
      : t.refused ? `Telegram does not accept the token of @${t.bot} any more. Paste a new one.` : `@${t.bot} writes to everyone who is connected. Only owners see this.`,
    h('div', { class: 'settings-buttons' },
      t.bot && h('button', { class: 'btn', onclick: () => askRemove(t.bot, load) }, 'Remove'),
      h('button', { class: 'btn', onclick: () => askToken(load) }, t.bot ? 'New token' : 'Set up')));
    el.replaceChildren(...[t.bot && mine, bot].filter(Boolean));
    el.hidden = !el.children.length;
  }
  load();
  return { el, load };
}
