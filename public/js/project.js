// What can be done with a project from more than one place: the timeline's right-click menu and the open project.
import { api, attempt, dialog, showDate, stageName, toast } from './util.js';

const CAN_UNDO = ['stage', 'start', 'end', 'archived'];

// What a change replaces, or null when it is not one that offers Undo. Ask before saving.
export const replaced = (p, change) => {
  const keys = Object.keys(change);
  return keys.every((k) => CAN_UNDO.includes(k)) ? Object.fromEntries(keys.map((k) => [k, p[k]])) : null;
};

// Says what changed, with Undo. done shows the project anew after that.
export function offerUndo(p, before, change, done) {
  const said = 'archived' in change ? (change.archived ? `${p.name} is in the archive, at the bottom of the timeline.` : `${p.name} is back on the timeline.`)
    : 'stage' in change ? `${p.name}: ${stageName(change.stage)}` : `${p.name}: ${[...new Set([change.start, change.end])].map(showDate).join(' → ')}`;
  toast(said, 'info', async () => {
    const now = await api('GET', `/projects/${p.id}`);
    if (Object.keys(change).some((k) => now[k] !== change[k])) throw new Error(`${p.name} was changed again meanwhile, so it stays as it is.`);
    await api('PATCH', `/projects/${p.id}`, before);
    await done();
  });
}

const PLACES = { meeting: 'meetings', page: 'page', report: 'reports' };
export const addressOf = (p) => (p.kind === 'client' ? `client/${p.id}/overview` : PLACES[p.kind] ? `client/${p.client_id}/${PLACES[p.kind]}/${p.id}` : `project/${p.id}`);
export async function copyLink(me, p) {
  const link = `${me.address || location.origin}/#/${addressOf(p)}`;
  // Browsers only allow the easy way on secure addresses, and the studio network isn't one.
  try { await navigator.clipboard.writeText(link); } catch {
    const t = document.createElement('textarea');
    t.value = link;
    t.style.position = 'fixed';
    document.body.append(t);
    t.select();
    document.execCommand('copy');
    t.remove();
  }
  toast('Link copied.');
}

// also: what goes along or stays. gone runs once it is in the Trash, back once Undo took it out again.
export const askDelete = (p, also, gone, back) => dialog({
  title: `Move ${p.name} to the Trash?`,
  text: `${also ? `${also} ` : ''}You can restore it for 30 days from the Trash, at the bottom of the timeline.`,
  action: 'Move to Trash',
  danger: true,
  onsubmit: async () => {
    await api('DELETE', `/projects/${p.id}`);
    toast(`${p.name} is in the Trash.`, 'info', async () => { await api('POST', `/projects/${p.id}/restore`); await back(); });
    await attempt(gone);
  },
});
