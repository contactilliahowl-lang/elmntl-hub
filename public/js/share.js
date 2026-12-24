// What a client opens with their link: /client#key. It is their hub, or one project.
import { api, h, photosFrom } from './util.js';
import { createShared } from './shared.js';
import { createSharedProject } from './sharedproject.js';

const app = document.getElementById('app');
const key = /^#([0-9a-f]{64})$/.exec(location.hash)?.[1];
const from = `/api/share/${key}`;
photosFrom(`${from}/photos/`);
// This browser can remove the files it added itself. The keys for that came with them.
const MINE = 'provided-mine';
const mine = () => { try { return JSON.parse(localStorage.getItem(MINE)) || {}; } catch { return {}; } };
const keep = (all) => { try { localStorage.setItem(MINE, JSON.stringify(all)); } catch { /* full or blocked: the studio can still remove it */ } };
const took = ({ mine: { id, key: own }, ...c }) => { keep({ ...mine(), [id]: own }); hub.show(c); };
const hub = createShared(app, {
  from: `${from}/files/`, to: `${from}/files`,
  took,
  addLink: async (url) => { took(await api('POST', `/share/${key}/links`, { url })); return true; },
  canRemove: (a) => !!mine()[a.id],
  remove: async (a) => {
    const { [a.id]: own, ...rest } = mine();
    const c = await api('DELETE', `/share/${key}/files/${a.id}`, { key: own });
    keep(rest);
    hub.show(c);
  },
});
const project = createSharedProject(app, `${from}/files/`);

const get = async () => {
  if (!key) return null;
  const answer = await fetch(from);
  if (answer.status === 404) return null;
  if (!answer.ok) throw new Error('The studio’s page can’t be reached right now. Try again in a few minutes.');
  return answer.json();
};
const says = (text) => app.replaceChildren(h('main', { class: 'share-empty' }, h('img', { src: '/logo.png', alt: 'ELMNTL Studio', width: 160 }), h('p', { class: 'muted' }, text)));

async function load() {
  let c;
  try { c = await get(); } catch (e) { if (!hub.isShown() && !project.isShown()) says(e.message); return; } // what is shown stays until it works again
  if (c) (c.kind === 'project' ? project : hub).show(c);
  else { hub.clear(); project.clear(); says('This link doesn’t work anymore. Ask the studio for a new one.'); }
}
addEventListener('focus', load);
addEventListener('hashchange', () => location.reload());
setInterval(() => { if (!document.hidden) load(); }, 60_000);
load();
