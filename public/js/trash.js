// The Trash: deleted projects, kept for 30 days. It opens from the last row of the timeline.
import { api, attempt, dialog, fadeOut, h, toast } from './util.js';
import { icon, pageIcon } from './pop.js';

export async function openTrash({ me, onChange }) {
  const list = h('div', { class: 'trash-list' });
  let items = [];
  const cleanAll = h('button', {
    class: 'btn', hidden: true,
    onclick: () => {
      const ids = items.map((p) => p.id);
      const clients = items.some((p) => p.kind === 'client');
      dialog({
        title: ids.length > 1 ? `Delete all ${ids.length} forever?` : `Delete ${items[0].name} forever?`,
        text: `Texts, comments, uploaded files and everything inside go too.${clients ? ' A client takes its pages, meetings and reports along, but its projects on the timeline stay.' : ''} It cannot be undone.`,
        action: 'Delete forever', danger: true,
        onsubmit: async () => {
          const { left } = await api('POST', '/trash/clean', { ids });
          toast(left ? `${left} could not be deleted. Try again.` : 'Deleted for good.', left ? 'error' : 'info');
          await attempt(load);
          onChange();
        },
      });
    },
  }, 'Clean all');
  const act = async (work, said) => {
    if (await attempt(async () => { await work(); return true; })) toast(said);
    await attempt(load);
    onChange();
    window.dispatchEvent(new Event('favorites')); // the menu, with its clients
  };
  const row = (p) => h('div', { class: 'trash-row' }, pageIcon(p.icon),
    h('div', { class: 'grow' },
      h('div', { class: 'cut', title: p.name }, p.name),
      h('div', { class: 'muted small' }, [
        p.kind === 'client' && 'Client', p.client && `${{ meeting: 'Meeting with', page: 'Page of', report: 'Report for' }[p.kind]} ${p.client}`, p.parent && `${p.kind === 'page' ? 'Inside' : 'Sub-item of'} ${p.parent}`, p.subs && `${p.subs} ${p.kind === 'page' ? 'page' : 'sub-item'}${p.subs > 1 ? 's' : ''}`, p.by_name && `Deleted by ${p.by_name}`,
        `${p.days_left} day${p.days_left > 1 ? 's' : ''} left`,
      ].filter(Boolean).join(' · '))),
    h('button', { class: 'btn', onclick: () => act(() => api('POST', `/projects/${p.id}/restore`), p.kind === 'project' ? `${p.name} is back on the timeline.` : `${p.name} is back.`) }, 'Restore'),
    me.role === 'owner' && h('button', {
      class: 'tool', title: 'Delete forever', 'aria-label': `Delete ${p.name} forever`,
      onclick: () => dialog({
        title: `Delete ${p.name} forever?`,
        text: 'Its text, comments, uploaded files and everything inside it go too. It cannot be undone.',
        action: 'Delete forever', danger: true,
        onsubmit: async () => { await api('DELETE', `/trash/${p.id}`); await attempt(load); onChange(); },
      }),
    }, icon('trash')));
  async function load() {
    items = await api('GET', '/trash');
    cleanAll.hidden = me.role !== 'owner' || !items.length;
    list.replaceChildren(...(items.length ? items.map(row) : [h('p', { class: 'muted' }, 'The Trash is empty.')]));
  }
  if (!await attempt(async () => { await load(); return true; })) return;

  const leave = () => box.close(); // for links to other pages
  let pressed = null;
  const box = h('dialog', {
    class: 'trash', 'aria-label': 'Trash',
    onpointerdown: (e) => { pressed = e.target; },
    onclick: (e) => { if (e.target === box && pressed === box) box.close(); },
    onclose: (e) => { if (e.target !== box) return; window.removeEventListener('hashchange', leave); fadeOut(box); },
  }, h('div', { class: 'trash-in', tabIndex: -1, autofocus: true },
    h('div', { class: 'trash-top' },
      h('div', { class: 'grow' }, h('h2', {}, 'Trash'), h('p', { class: 'muted small' }, 'Deleted projects stay here for 30 days, then they are gone for good.')),
      cleanAll,
      h('button', { class: 'tool', 'aria-label': 'Close', title: 'Close', onclick: () => box.close() }, icon('close'))), list));
  document.body.append(box);
  window.addEventListener('hashchange', leave);
  box.showModal();
}
