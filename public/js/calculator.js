// The price calculator: a list of calculations and presets, and one of them open.
import { addDays, api, attempt, dialog, field, h, money, num, numberInput, parseNumber, showDate, swap, toast, today } from './util.js';
import { closePop, icon, pageIcon, pop } from './pop.js';
import { choosePill, moneyCell, sizable, textCell } from './months.js';
import { openCard } from './card.js';
import { lineCost, priceQuote } from './quote.js';

export const showCalculator = (box, { me, args }) => (args[0] ? showOne(box, me, args[0]) : showList(box, me));
const open = (id) => { location.hash = `#/calculator/${id}`; };
const start = (from) => attempt(async () => open((await api('POST', '/quotes', from ? { from } : {})).id));
const percent = (n) => `${num(n)}%`;

// ---------- the list ----------
async function showList(box, me) {
  let data;
  const load = async () => { data = await api('GET', '/quotes'); draw(); };
  const chooseStart = (e) => pop(e.currentTarget, () => h('div', { class: 'pop-list' },
    h('button', { class: 'pop-item', onclick: () => { closePop(); start(); } }, icon('file'), 'Empty'),
    data.presets.map((p) => h('button', { class: 'pop-item', onclick: () => { closePop(); start(p.id); } }, icon('list'), p.name))), { label: 'Start with' });
  const row = (q, ...cells) => h('tr', { onclick: (e) => { if (!e.target.closest('button, a')) open(q.id); } },
    h('td', {}, h('button', { class: 'month-name', onclick: () => open(q.id) }, icon(q.preset ? 'list' : 'file'), h('span', { class: 'cut' }, q.name))), cells);

  function draw() {
    swap(box,
      h('div', { class: 'report-head' }, h('h1', {}, 'Calculator'),
        me.role === 'owner' && h('button', { class: 'btn', onclick: () => editDefaults(data.defaults, load) }, 'Defaults')),
      h('p', { class: 'muted' }, 'Works out what to ask a client for: hours and costs first, then a buffer and your profit.'),
      !data.defaults.hour && hourNote(me, data.defaults, load),
      h('div', { class: 'table-wrap' }, h('table', { class: 'months quotes' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Name'), h('th', { class: 'num' }, 'Client price'), h('th', {}, 'Made by'), h('th', {}, 'Date'), h('th', {}, 'Project'))),
        h('tbody', {}, data.quotes.map((q) => row(q,
          h('td', { class: 'num' }, money(q.price)), h('td', {}, q.by_name), h('td', {}, showDate(q.created_at.slice(0, 10))),
          h('td', {}, q.project ? h('button', { class: 'month-name', onclick: () => openCard(q.project.id, { me, onChange: load }) }, pageIcon(q.project.icon), h('span', { class: 'cut' }, q.project.name)) : h('span', { class: 'muted' }, '–')))))),
      ), h('button', { class: 'new-line', onclick: chooseStart }, icon('plus'), 'New calculation'),
      h('h2', { class: 'quote-part' }, 'Presets'),
      h('p', { class: 'muted' }, 'Tasks and hours to start from. Open one to change it.'),
      h('div', { class: 'table-wrap' }, h('table', { class: 'months quotes' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Name'), h('th', { class: 'num' }, 'Hours'))),
        h('tbody', {}, data.presets.map((q) => row(q, h('td', { class: 'num' }, num(q.hours / 100))))))));
  }
  await load();
  return load;
}

const hourNote = (me, defaults, done) => h('div', { class: 'quote-note' },
  h('span', { class: 'grow' }, 'There is no standard hour price yet. It is used for leads, managers and owners, and for tasks without a person.'),
  me.role === 'owner' ? h('button', { class: 'btn', onclick: () => editDefaults(defaults, done) }, 'Set it') : h('span', { class: 'muted' }, 'An owner can set it.'));

function editDefaults(now, done) {
  const box = (key, label, value) => field(label, h('input', { name: key, inputMode: 'decimal', autocomplete: 'off', value: String(value), placeholder: '0' }));
  dialog({
    title: 'Defaults',
    text: 'New calculations start with these. The ones already made stay as they are.',
    fields: [
      box('hour', 'Standard hour price, $. For leads, managers, owners and tasks without a person', now.hour ? now.hour / 100 : ''),
      box('buffer', 'Buffer for surprises, %', now.buffer), box('profit', 'Profit, % of the price', now.profit), box('rush', 'Rush, %', now.rush),
      box('usage', 'Ads or broadcast use, %', now.usage), box('round', 'Each extra revision round, %', now.round),
    ],
    action: 'Save',
    onsubmit: async (v) => {
      const next = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, parseNumber(x)]));
      if (Object.values(next).some(Number.isNaN)) throw new Error('Type only numbers.');
      await api('PUT', '/quote-defaults', next);
      await attempt(done);
    },
  });
}

// ---------- one calculation ----------
async function showOne(box, me, id) {
  let q;
  let saving = 0;
  let saves = 0; // how many there were, to notice one that happened during a load
  let queue = Promise.resolve();
  const load = async () => {
    if (saving) return;
    const before = saves;
    const fresh = await api('GET', `/quotes/${id}`);
    if (!saving && before === saves) { q = fresh; draw(); }
  };
  // Saves go one after another, so moving quickly from field to field never collides with itself.
  // change gets the newest numbers: a field that is drawn anew while someone types in it saves what was typed at that moment.
  const save = (change) => {
    change(q.data);
    saving++;
    saves++;
    const job = queue.then(async () => {
      try {
        const { rev, project, can_delete: canDelete } = await api('PUT', `/quotes/${id}`, { rev: q.rev, name: q.name, data: q.data });
        Object.assign(q, { rev, project, can_delete: canDelete });
      } finally { saving--; }
    });
    queue = job.catch(() => {});
    return job.then(() => { if (!saving) draw(); return true; }, async (e) => { await attempt(load); throw e; });
  };
  const act = (change) => attempt(() => save(change));
  const person = (uid) => q.people.find((u) => u.id === uid);

  const pickPerson = (e, l, i) => choosePill(e.currentTarget, {
    list: [null, ...q.people.filter((u) => u.active || u.id === l.user_id).map((u) => u.id)], now: l.user_id, label: 'Who',
    look: (uid) => (uid ? person(uid).name : 'Nobody yet'),
    save: (uid) => save(({ lines }) => { lines[i].user_id = uid; lines[i].rate = q.preset ? null : (uid ? person(uid).rate : q.hour || null); }),
  });
  const addLine = async () => {
    await act(({ lines }) => lines.push({ name: '', hours: 0, user_id: null, rate: q.preset ? null : q.hour || null }));
    box.querySelector(`[data-key="n${q.data.lines.length - 1}"]`)?.focus();
  };
  const addExtra = async () => {
    await act(({ extras }) => extras.push({ name: '', cents: 0 }));
    box.querySelector(`[data-key="x${q.data.extras.length - 1}"]`)?.focus();
  };
  const remove = (list, i, label) => h('button', { class: 'tool', title: 'Remove', 'aria-label': `Remove ${label}`, onclick: () => act((d) => d[list].splice(i, 1)) }, icon('trash'));

  const more = (e) => pop(e.currentTarget, () => h('div', { class: 'pop-list' },
    !q.preset && h('button', {
      class: 'pop-item',
      onclick: () => {
        closePop();
        dialog({
          title: 'Save as a preset', text: 'It keeps the tasks, hours, people and costs. Percentages come from the defaults.', action: 'Save',
          fields: [field('Name', h('input', { name: 'name', required: true, maxLength: 200, value: q.name, autocomplete: 'off' }))],
          onsubmit: async ({ name }) => { await queue; await api('POST', '/quotes', { from: q.id, preset: true, name }); toast(`${name} is in the presets.`); },
        });
      },
    }, icon('list'), 'Save as a preset'),
    q.can_delete && h('button', {
      class: 'pop-item danger-text',
      onclick: () => {
        closePop();
        dialog({
          title: `Delete ${q.name}?`, text: q.project ? 'Its project stays. It cannot be undone.' : 'It cannot be undone.', action: 'Delete', danger: true,
          onsubmit: async () => { await queue; await api('DELETE', `/quotes/${id}`); location.hash = '#/calculator'; },
        });
      },
    }, icon('trash'), 'Delete'),
    !(q.can_delete || !q.preset) && h('p', { class: 'muted pop-note' }, 'Only an owner can delete this.')), { label: 'More' });

  const createProject = () => dialog({
    title: 'Create the project',
    text: `The people here become its makers.${me.role === 'owner' ? ` Its budget will be ${money(priceQuote(q.data).price)}.` : ' An owner can then put the price into its budget.'}`,
    fields: [
      field('Start date', h('input', { type: 'date', name: 'start', required: true, value: today() })),
      field('End date', h('input', { type: 'date', name: 'end', required: true, value: addDays(today(), 29) })),
    ],
    action: 'Create',
    onsubmit: async (dates) => {
      await queue;
      const { project } = await api('POST', `/quotes/${id}/project`, dates);
      await attempt(load);
      openCard(project, { me, onChange: load });
    },
  });
  const putBudget = () => dialog({
    title: 'Change the budget?',
    text: `The budget of ${q.project.name} ${q.project.budget ? `goes from ${money(q.project.budget)} to` : 'becomes'} ${money(priceQuote(q.data).price)}${q.project.budget === null ? ' a month, from this month on' : ''}.`,
    action: 'Put in the budget',
    onsubmit: async () => { await queue; await api('POST', `/quotes/${id}/budget`); await attempt(load); },
  });

  function draw() {
    const { data: d } = q;
    const t = priceQuote(d);
    const set = (key) => (v) => save((now) => { now[key] = v; });
    const share = (key, label) => h('span', { class: 'percent' }, numberInput({ value: d[key], key, label, save: set(key) }), '%');
    const option = (label, hint, ...controls) => h('div', { class: 'quote-option' }, h('div', { class: 'grow' }, h('div', {}, label), h('div', { class: 'muted small' }, hint)), controls);
    const toggle = (key, label) => h('input', { type: 'checkbox', checked: d[key], 'aria-label': label, onchange: (e) => act((now) => { now[key] = e.target.checked; }) });
    const sum = (label, cents, kind = '') => h('div', { class: `quote-sum ${kind}` }, h('span', { class: 'grow' }, label), h('span', {}, money(cents)));

    swap(box,
      h('a', { class: 'link quote-back', href: '#/calculator' }, '‹ Calculator'),
      h('div', { class: 'report-head' },
        h('h1', {}, textCell({ value: q.name === 'Untitled' ? '' : q.name, key: 'name', label: 'Name', placeholder: q.preset ? 'Preset name' : 'Project or client', maxLength: 200, save: (v) => save(() => { q.name = v || 'Untitled'; }) })),
        q.preset && h('button', { class: 'btn', onclick: async () => { await queue; start(q.id); } }, 'Use this preset'),
        h('button', { class: 'tool', 'aria-label': 'More', title: 'More', onclick: more }, icon('more'))),
      q.preset && h('p', { class: 'muted' }, 'This is a preset. Changes here count for new calculations only.'),
      !q.preset && t.unpriced > 0 && h('div', { class: 'quote-note' }, `${t.unpriced === 1 ? 'One task has' : `${t.unpriced} tasks have`} hours but no hour price, so the price below is too low.`),
      h('div', { class: `quote-split ${q.preset ? 'one' : ''}` },
        h('div', {},
          h('div', { class: 'table-wrap' }, sizable(q.preset ? 'preset' : 'calculator', h('table', { class: `tasks quote-lines ${q.preset ? 'preset' : ''}` },
        h('thead', {}, h('tr', {}, h('th', {}, 'Task'), h('th', {}, 'Who'), h('th', { class: 'num' }, 'Hours'),
          !q.preset && h('th', { class: 'num' }, 'Hour price'), !q.preset && h('th', { class: 'num' }, 'Cost'))),
        h('tbody', {}, d.lines.map((l, i) => {
          const label = l.name || 'this task';
          return h('tr', {},
            h('td', {}, h('div', { class: 'task-name' }, icon('todo'),
              textCell({ value: l.name, key: `n${i}`, label: 'Task', placeholder: 'Task', maxLength: 200, save: (v) => save(({ lines }) => { lines[i].name = v; }) }), remove('lines', i, label))),
            h('td', {}, h('button', { class: 'month-cell cut', 'aria-label': `Who does ${label}`, onclick: (e) => pickPerson(e, l, i) }, person(l.user_id)?.name ?? h('span', { class: 'muted' }, 'Choose'))),
            h('td', { class: 'num' }, numberInput({ value: l.hours / 100, key: `h${i}`, label: `Hours for ${label}`, save: (n) => save(({ lines }) => { lines[i].hours = Math.round(n * 100); }) })),
            !q.preset && h('td', { class: 'num' }, moneyCell({ cents: l.rate ?? 0, key: `r${i}`, label: `Hour price for ${label}`, save: (n) => save(({ lines }) => { lines[i].rate = Math.round(n * 100) || null; }) })),
            !q.preset && h('td', { class: 'num' }, money(lineCost(l))));
        })),
        h('tfoot', {}, h('tr', {}, h('td', { colSpan: q.preset ? 3 : 5 }, h('button', { class: 'new-line', onclick: addLine }, icon('plus'), 'New task'))),
          h('tr', { class: 'sums' }, h('td', { colSpan: 2 }), h('td', { class: 'num' }, num(t.hours / 100)), !q.preset && h('td', {}), !q.preset && h('td', { class: 'num' }, money(t.people))))), { fit: true })),
          h('h3', { class: 'quote-part' }, 'Extra costs'),
          h('div', { class: 'quote-extras' }, d.extras.map((x, i) => h('div', { class: 'quote-extra' },
            textCell({ value: x.name, key: `x${i}`, label: 'Extra cost', placeholder: 'Music, render farm, fonts', maxLength: 200, save: (v) => save(({ extras }) => { extras[i].name = v; }) }),
            moneyCell({ cents: x.cents, key: `c${i}`, label: `Price of ${x.name || 'this cost'}`, save: (n) => save(({ extras }) => { extras[i].cents = Math.round(n * 100); }) }),
            remove('extras', i, x.name || 'this cost')))),
          h('button', { class: 'new-line', onclick: addExtra }, icon('plus'), 'New cost'),
          !q.preset && [
            h('h3', { class: 'quote-part' }, 'Price settings'),
            option('Buffer', 'For surprises, on top of the hours', share('buffer', 'Buffer in percent')),
            option('Profit', 'Share of the price that stays with the studio', share('profit', 'Profit in percent')),
            option('Rush', 'The client needs it fast', toggle('rush_on', 'Rush'), share('rush', 'Rush in percent')),
            option('Ads or broadcast use', 'Paid ads, TV, big screens', toggle('usage_on', 'Ads or broadcast use'), share('usage', 'Ads or broadcast use in percent')),
            option('Extra revision rounds', `Each one adds ${percent(d.round)}`,
              h('span', { class: 'percent' }, numberInput({ value: d.rounds, key: 'rounds', label: 'Extra revision rounds', save: (n) => save((now) => { now.rounds = Math.round(n); }) }), '×'), share('round', 'Each extra round in percent')),
          ]),
        !q.preset && h('aside', { class: 'quote-result' },
          sum('Work', t.people), sum(`Buffer ${percent(d.buffer)}`, t.buffer), sum(`Profit ${percent(d.profit)}`, t.base - t.people - t.buffer),
          t.rush > 0 && sum(`Rush ${percent(d.rush)}`, t.rush), t.usage > 0 && sum(`Ads or broadcast ${percent(d.usage)}`, t.usage),
          t.revisions > 0 && sum(`${d.rounds} extra round${d.rounds > 1 ? 's' : ''}`, t.revisions), t.extra > 0 && sum('Extra costs', t.extra),
          sum('Client price', t.price, 'total'),
          sum('Lowest without losing money', t.least, 'muted'),
          sum(`Studio keeps${t.price ? `, ${percent(Math.round((t.keep / t.price) * 100))}` : ''}`, t.keep, 'muted'),
          q.project ? [
            h('button', { class: 'month-name quote-project', onclick: () => openCard(q.project.id, { me, onChange: load }) }, pageIcon(q.project.icon), h('span', { class: 'cut' }, q.project.name)),
            me.role === 'owner' && (q.project.budget === t.price ? h('p', { class: 'muted small' }, 'Its budget is this price.') : h('button', { class: 'btn', onclick: putBudget }, 'Put the price in the budget')),
          ] : h('button', { class: 'btn primary', onclick: createProject }, 'Create project'))));
  }

  await load();
  return load;
}
