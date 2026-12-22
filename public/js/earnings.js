import { MONTHS, api, attempt, h, money, monthName, numberInput, options, parseNumber, showDate, stagePill, swap, thisMonth, toast } from './util.js';
import { openCard } from './card.js';

const signed = (cents) => h('span', { class: cents < 0 ? 'loss' : '' }, money(cents));

export async function showEarnings(box, { me, args }) {
  const period = /^(all|20\d{2}|20\d{2}-(0[1-9]|1[0-2]))$/.test(args[0] || '') ? args[0] : thisMonth().slice(0, 4);
  const year = period === 'all' ? '' : period.slice(0, 4);
  const title = period === 'all' ? 'all time' : period.length === 4 ? period : monthName(period);
  let projects = [];

  const load = async () => {
    const [e, p] = await Promise.all([api('GET', `/earnings/${period}`), api('GET', '/projects')]);
    projects = p;
    draw(e);
  };

  const draw = (e) => {
    const now = Number(thisMonth().slice(0, 4));
    const years = [...new Set([now, now + 1, Number(year) || now, ...projects.map((p) => Number(p.end.slice(0, 4)))])].sort((a, b) => b - a);
    const go = (v) => { location.hash = `#/earnings/${v}`; };
    const t = e.totals;
    const tile = (label, value, note) => h('div', { class: 'tile' }, h('span', {}, label), h('strong', {}, signed(value)), h('small', { class: 'muted' }, note));
    swap(box,
      h('header', { class: 'bar-top' }, h('h1', {}, `Earnings, ${title}`), h('div', { class: 'spacer' }),
        h('select', { 'aria-label': 'Year', data: { key: 'year' }, onchange: (ev) => go(ev.target.value) },
          options([['all', 'All time'], ...years.map((y) => [String(y), String(y)])], year || 'all')),
        year && h('select', { 'aria-label': 'Month', data: { key: 'month' }, onchange: (ev) => go(ev.target.value) },
          options([[year, 'Whole year'], ...MONTHS.map((m, i) => [`${year}-${String(i + 1).padStart(2, '0')}`, m])], period))),
      h('div', { class: 'tiles' },
        tile('Profit made', t.made, 'Done projects, minus studio costs'),
        tile('Expected', t.expected, 'Projects not finished yet'),
        tile('Frozen', t.frozen, 'Projects on hold')),
      h('div', { class: 'table-wrap' }, h('table', {},
        h('thead', {}, h('tr', {}, h('th', {}, 'Project'), h('th', {}, 'Stage'), h('th', {}, 'Ends'), h('th', { class: 'num' }, 'Budget'),
          h('th', { class: 'num' }, 'People'), h('th', { class: 'num' }, 'Extra costs'), h('th', { class: 'num' }, 'Profit'))),
        h('tbody', {},
          e.projects.map((p) => h('tr', {},
            h('td', {}, h('button', {
              class: 'link strong',
              onclick: () => openCard(p.id, { me, onChange: load }),
            }, p.name)),
            h('td', {}, stagePill(p.stage)), h('td', { class: 'muted' }, showDate(p.end)),
            h('td', { class: 'num' }, numberInput({
              value: p.budget / 100, key: `b${p.id}`, label: `Budget of ${p.name} in dollars`, prefix: '$',
              save: async (n) => { await api('PUT', `/projects/${p.id}/budget`, { budget: n }); await attempt(load); return true; },
            })),
            h('td', { class: 'num' }, money(p.people)), h('td', { class: 'num' }, h('button', { class: 'link strong', 'aria-label': `Extra costs of ${p.name}`, onclick: () => projectCosts(p) }, money(p.extra))), h('td', { class: 'num strong' }, signed(p.profit)))),
          !e.projects.length && h('tr', {}, h('td', { colSpan: 7, class: 'muted' }, 'No projects end in this period.')),
          t.studio > 0 && h('tr', {}, h('td', { colSpan: 5 }, 'Studio costs'), h('td', { class: 'num' }, money(t.studio)), h('td', { class: 'num strong' }, signed(-t.studio)))),
        h('tfoot', {}, h('tr', {}, h('td', { colSpan: 3 }, 'Total'), h('td', { class: 'num' }, money(t.budget)), h('td', { class: 'num' }, money(t.people)),
          h('td', { class: 'num' }, money(t.extra + t.studio)), h('td', { class: 'num' }, signed(t.profit)))))),
      h('p', { class: 'muted small' }, 'A project counts in the period it ends, with everything spent on it.'),
      h('section', { class: 'narrow' }, h('h2', {}, 'Studio costs'),
        h('p', { class: 'muted' }, 'Costs that belong to no single project. For the costs of one project, click its number under Extra costs.'),
        costList(e.studio, load, null, period.length === 7 ? period : thisMonth())));
  };
  const projectCosts = (p) => {
    const list = h('div');
    const fill = async () => {
      const costs = await attempt(() => api('GET', `/projects/${p.id}/costs`));
      if (costs) list.replaceChildren(costList(costs, async () => { await fill(); await attempt(load); }, p.id));
    };
    const win = h('dialog', { onclose: () => win.remove() }, h('h2', {}, `Extra costs, ${p.name}`),
      h('p', { class: 'muted' }, 'Costs added in people\'s reports are counted too, but only listed there.'), list,
      h('div', { class: 'actions' }, h('button', { class: 'btn', onclick: () => win.close() }, 'Close')));
    document.body.append(win);
    win.showModal();
    fill();
  };
  await load();
  return load;
}

// Cost lines with an add row. projectId null means a studio cost, which needs a month.
function costList(list, reload, projectId = null, defaultMonth = thisMonth()) {
  const form = h('form', {
    class: 'add-line',
    onsubmit: async (e) => {
      e.preventDefault();
      const v = Object.fromEntries(new FormData(form));
      const amount = parseNumber(v.amount);
      if (!(amount > 0)) { toast('Type an amount.', 'error'); return; }
      const ok = await attempt(() => api('POST', '/costs', { label: v.label, amount, month: v.month || thisMonth(), project_id: projectId }));
      if (ok) await reload();
    },
  },
  h('input', { name: 'label', placeholder: projectId ? 'Assets, fonts, travel' : 'Rent, software', 'aria-label': 'Cost name', required: true, maxLength: 200 }),
  !projectId && h('input', { name: 'month', type: 'month', value: defaultMonth, 'aria-label': 'Month', required: true }),
  h('input', { name: 'amount', class: 'num', placeholder: '$0', inputMode: 'decimal', 'aria-label': 'Amount in dollars', required: true, autocomplete: 'off' }),
  h('button', { class: 'btn', type: 'submit' }, 'Add'));
  return h('div', {}, h('ul', { class: 'plain-list' }, list.map((c) => h('li', {},
    h('span', { class: 'grow' }, c.label || 'No name', !projectId && h('span', { class: 'muted small' }, `  ${c.month.slice(5)}/${c.month.slice(0, 4)}${c.user_name ? ` · ${c.user_name}'s report` : ''}`)),
    h('span', { class: 'num' }, money(c.cents)),
    c.user_id ? h('span', { class: 'x-space' }) : h('button', {
      class: 'x', 'aria-label': `Remove ${c.label}`,
      onclick: async () => { if (await attempt(() => api('DELETE', `/costs/${c.id}`))) await reload(); },
    }, '×')))), form);
}
