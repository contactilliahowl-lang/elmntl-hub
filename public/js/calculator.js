// The price calculator: a list of calculations and presets, and one of them open.
import { addDays, api, attempt, dialog, field, h, money, num, numberInput, parseNumber, showDate, swap, toast, today } from './util.js';
import { closePop, icon, pageIcon, pop } from './pop.js';
import { choosePill, moneyCell, sizable, textCell } from './months.js';
import { openCard } from './card.js';
import { lineCost, lineSell, priceQuote, sellPrice } from './quote.js';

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
        me.role === 'owner' && h('button', { class: 'btn', onclick: () => editDefaults(data, load) }, 'Defaults')),
      h('p', { class: 'muted' }, 'Works out what to ask a client for: everyone\'s hours times the price you sell them for.'),
      h('div', { class: 'table-wrap' }, h('table', { class: 'months quotes' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Name'), h('th', { class: 'num' }, 'Client price'), me.role === 'owner' && h('th', { class: 'num' }, 'Studio keeps'), h('th', {}, 'Made by'), h('th', {}, 'Date'), h('th', {}, 'Project'))),
        h('tbody', {}, data.quotes.map((q) => row(q,
          h('td', { class: 'num' }, money(q.price)), me.role === 'owner' && h('td', { class: 'num' }, money(q.keep)), h('td', {}, q.by_name), h('td', {}, showDate(q.created_at.slice(0, 10))),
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

function editDefaults({ defaults: now, people }, done) {
  const box = (key, label, value, placeholder = '0') => field(label, h('input', { name: key, inputMode: 'decimal', autocomplete: 'off', value: String(value), placeholder }));
  dialog({
    title: 'Defaults',
    text: 'New calculations start with these. The ones already made stay as they are.',
    fields: [
      box('hour', 'Standard sell price per hour, $', now.hour / 100),
      h('h3', { class: 'quote-part' }, 'Sell price per hour of each person, $'),
      h('div', { class: 'quote-fields' }, people.map((u) => box(`sell-${u.id}`, u.name, now.sells[u.id] ? now.sells[u.id] / 100 : '', String(now.hour / 100)))),
      h('h3', { class: 'quote-part' }, 'Everything else'),
      h('div', { class: 'quote-fields' },
        box('eu', 'EU clients, times', now.eu), box('usa', 'USA clients, times', now.usa),
        box('manager', 'Manager, %', now.manager), box('tax', 'Taxes, %', now.tax), box('rush', 'Rush, %', now.rush)),
    ],
    action: 'Save',
    onsubmit: async (v) => {
      const next = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, parseNumber(x)]));
      if (Object.values(next).some(Number.isNaN)) throw new Error('Type only numbers.');
      const sells = Object.fromEntries(people.map((u) => [u.id, next[`sell-${u.id}`]]));
      const { hour, eu, usa, manager, tax, rush } = next;
      await api('PUT', '/quote-defaults', { hour, eu, usa, manager, tax, rush, sells });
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
  const owner = me.role === 'owner';
  const person = (uid) => q.people.find((u) => u.id === uid);
  // Everyone is in the list. Someone joins the calculation with their first number.
  const newLine = ({ id: user_id, sell, rate }) => ({ user_id, hours: 0, sell, ...(owner ? { rate } : {}) });
  const setLine = (u, change) => save(({ lines }) => {
    let l = lines.find((x) => x.user_id === u.id);
    if (!l) lines.push(l = newLine(u));
    change(l);
  });
  const addTask = async () => {
    await act(({ tasks }) => tasks.push({ name: '', hours: 0 }));
    box.querySelector(`[data-key="n${q.data.tasks.length - 1}"]`)?.focus();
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
          title: 'Save as a preset', text: 'It keeps the people, tasks, hours and costs. Prices come from the defaults.', action: 'Save',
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
    text: `Everyone with hours here becomes its maker.${me.role === 'owner' ? ` Its budget will be ${money(priceQuote(q.data).price)}.` : ' An owner can then put the price into its budget.'}`,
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
    const cell = (...inside) => h('td', { class: 'num' }, ...inside);
    const priced = !q.preset;
    const paid = priced && owner; // what the studio pays is only for owners
    const planned = d.tasks.reduce((s, x) => s + x.hours, 0);
    const team = q.people.filter((u) => u.active || d.lines.some((l) => l.user_id === u.id && l.hours));
    const pickMarket = (e) => choosePill(e.currentTarget, {
      list: Object.keys(q.markets), now: d.market, label: 'Client from', look: (m) => `${m} × ${num(q.markets[m])}`,
      save: (m) => save((now) => { now.market = m; now.coef = q.markets[m]; }),
    });
    const teamRow = (u) => {
      const l = d.lines.find((x) => x.user_id === u.id) ?? newLine(u);
      const loses = paid && l.hours > 0 && sellPrice(l.sell, d) < l.rate;
      return h('tr', {},
        h('td', {}, h('div', { class: 'cut' }, u.name)),
        cell(numberInput({ value: l.hours / 100, key: `h${u.id}`, label: `Hours of ${u.name}`, save: (n) => setLine(u, (x) => { x.hours = Math.round(n * 100); }) })),
        paid && cell(moneyCell({ cents: l.rate, key: `r${u.id}`, label: `Studio price of ${u.name}`, save: (n) => setLine(u, (x) => { x.rate = Math.round(n * 100) || u.rate; }) })),
        priced && cell(moneyCell({ cents: sellPrice(l.sell, d), key: `s${u.id}`, label: `Sell price of ${u.name}`, save: (n) => setLine(u, (x) => { x.sell = n ? (n * 100) / q.data.coef : u.sell; }) })),
        paid && cell(money(lineCost(l))),
        priced && h('td', { class: `num ${loses ? 'danger-text' : ''}`, title: loses ? 'Sold for less than the studio pays' : null }, money(lineSell(l, d))));
    };

    swap(box,
      h('a', { class: 'link quote-back', href: '#/calculator' }, '‹ Calculator'),
      h('div', { class: 'report-head' },
        h('h1', {}, textCell({ value: q.name === 'Untitled' ? '' : q.name, key: 'name', label: 'Name', placeholder: q.preset ? 'Preset name' : 'Project or client', maxLength: 200, save: (v) => save(() => { q.name = v || 'Untitled'; }) })),
        q.preset && h('button', { class: 'btn', onclick: async () => { await queue; start(q.id); } }, 'Use this preset'),
        h('button', { class: 'tool', 'aria-label': 'More', title: 'More', onclick: more }, icon('more'))),
      q.preset && h('p', { class: 'muted' }, 'This is a preset. Changes here count for new calculations only.'),
      h('div', { class: `quote-split ${q.preset ? 'one' : ''}` },
        h('div', {},
          h('div', { class: 'table-wrap' }, sizable(q.preset ? 'preset-people' : paid ? 'quote-people' : 'quote-sells', h('table', { class: `tasks quote-lines ${paid ? 'paid' : ''} ${q.preset ? 'preset' : ''}` },
            h('thead', {}, h('tr', {}, h('th', {}, 'Person'), h('th', { class: 'num' }, 'Hours'),
              paid && h('th', { class: 'num', title: 'What the studio pays for an hour' }, 'Studio price'), priced && h('th', { class: 'num', title: 'What the client pays for an hour' }, 'Sell price'),
              paid && h('th', { class: 'num' }, 'Studio pays'), priced && h('th', { class: 'num' }, 'Client pays'))),
            h('tbody', {}, team.map(teamRow), t.rest > 0 && h('tr', { class: 'muted' },
              h('td', {}, h('div', { class: 'cut' }, 'Not given to anyone yet')), cell(num(t.rest / 100)),
              paid && h('td', { class: 'num', title: 'The average of your team' }, money(d.rest_rate)), priced && cell(money(sellPrice(d.hour, d))),
              paid && cell(money(t.restCost)), priced && cell(money(t.restSell)))),
            h('tfoot', {}, h('tr', { class: 'sums' }, h('td', {}), cell(num(t.hours / 100)), paid && h('td', {}), priced && h('td', {}), paid && cell(money(t.people)), priced && cell(money(t.work))))), { fit: true })),
          h('h3', { class: 'quote-part' }, 'Tasks'),
          h('p', { class: 'muted small' }, planned ? `${num(planned / 100)} hours in total. Give them to people above.` : 'Optional. Helps to guess the hours before you give them to people.'),
          h('div', { class: 'quote-extras' }, d.tasks.map((x, i) => h('div', { class: 'quote-extra' },
            textCell({ value: x.name, key: `n${i}`, label: 'Task', placeholder: 'Task', maxLength: 200, save: (v) => save(({ tasks }) => { tasks[i].name = v; }) }),
            numberInput({ value: x.hours / 100, key: `t${i}`, label: `Hours for ${x.name || 'this task'}`, save: (n) => save(({ tasks }) => { tasks[i].hours = Math.round(n * 100); }) }),
            remove('tasks', i, x.name || 'this task')))),
          h('button', { class: 'new-line', onclick: addTask }, icon('plus'), 'New task'),
          h('h3', { class: 'quote-part' }, 'Extra costs'),
          h('div', { class: 'quote-extras' }, d.extras.map((x, i) => h('div', { class: 'quote-extra' },
            textCell({ value: x.name, key: `x${i}`, label: 'Extra cost', placeholder: 'Music, render farm, fonts', maxLength: 200, save: (v) => save(({ extras }) => { extras[i].name = v; }) }),
            moneyCell({ cents: x.cents, key: `c${i}`, label: `Price of ${x.name || 'this cost'}`, save: (n) => save(({ extras }) => { extras[i].cents = Math.round(n * 100); }) }),
            remove('extras', i, x.name || 'this cost')))),
          h('button', { class: 'new-line', onclick: addExtra }, icon('plus'), 'New cost'),
          !q.preset && [
            h('h3', { class: 'quote-part' }, 'Price settings'),
            option('Client from', 'Sell prices are multiplied by this', h('button', { class: 'btn', 'aria-label': 'Client from', onclick: pickMarket }, `${d.market} × ${num(d.coef)}`)),
            option('Manager', 'Added on top, goes to the manager', share('manager', 'Manager in percent')),
            owner && option('Taxes', 'Part of the client price that goes to taxes', share('tax', 'Taxes in percent')),
            option('Rush', 'The client needs it fast', toggle('rush_on', 'Rush'), share('rush', 'Rush in percent')),
          ]),
        !q.preset && h('aside', { class: 'quote-result' },
          sum('Work', t.work), t.rush > 0 && sum(`Rush ${percent(d.rush)}`, t.rush),
          t.manager > 0 && sum(`Manager ${percent(d.manager)}`, t.manager), t.extra > 0 && sum('Extra costs', t.extra),
          sum('Client price', t.price, 'total'),
          paid && [
            sum('Studio pays people', t.people, 'muted'), t.manager > 0 && sum('Manager', t.manager, 'muted'), t.extra > 0 && sum('Extra costs', t.extra, 'muted'),
            t.tax > 0 && sum(`Taxes ${percent(d.tax)}`, t.tax, 'muted'),
            sum(`Studio keeps${t.price ? `, ${percent(Math.round((t.keep / t.price) * 100))}` : ''}`, t.keep, t.keep < 0 ? 'danger-text' : ''),
            sum('Lowest without losing money', t.least, 'muted'),
          ],
          q.project ? [
            h('button', { class: 'month-name quote-project', onclick: () => openCard(q.project.id, { me, onChange: load }) }, pageIcon(q.project.icon), h('span', { class: 'cut' }, q.project.name)),
            me.role === 'owner' && (q.project.budget === t.price ? h('p', { class: 'muted small' }, 'Its budget is this price.') : h('button', { class: 'btn', onclick: putBudget }, 'Put the price in the budget')),
          ] : h('button', { class: 'btn primary', onclick: createProject }, 'Create project'))));
  }

  await load();
  return load;
}
