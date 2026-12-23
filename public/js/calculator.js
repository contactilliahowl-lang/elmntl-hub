// The price calculator: a list of calculations and presets, and one of them open.
import { addDays, api, attempt, dialog, field, h, money, monthName, num, numberInput, parseNumber, showDate, swap, toast, today } from './util.js';
import { closePop, icon, pageIcon, pop } from './pop.js';
import { choosePill, moneyCell, sizable, textCell } from './months.js';
import { openCard } from './card.js';
import { invoiceHash } from './invoice.js';
import { fitBudget, followBudget, HELPER_HOURS, lineCost, lineSell, marginPrice, priceQuote, sellPrice, settleQuote } from './quote.js';

export const showCalculator = (box, { me, args, inClient }) => (args[0] ? showOne(box, me, args[0], inClient, /^20\d{2}-\d{2}$/.test(args[1] || '') ? args[1] : null) : showList(box, me));

// From a month in Earnings to the calculation of a project there. The address keeps the month, for the way back.
export async function openFromEarnings(p, month) {
  const made = await attempt(() => api('POST', `/projects/${p.id}/quote`));
  if (made) location.hash = `#/calculator/${made.id}/${month}`;
}
const open = (id) => { location.hash = `#/calculator/${id}`; };
const start = (from) => attempt(async () => open((await api('POST', '/quotes', from ? { from } : {})).id));
const percent = (n) => `${num(n)}%`;

// ---------- the list ----------
async function showList(box, me) {
  let data;
  const load = async () => { data = await api('GET', '/quotes'); draw(); };
  const chooseStart = (e) => (!data.presets.length ? start() : pop(e.currentTarget, () => h('div', { class: 'pop-list' },
    h('button', { class: 'pop-item', onclick: () => { closePop(); start(); } }, icon('file'), 'Empty'),
    data.presets.map((p) => h('button', { class: 'pop-item', onclick: () => { closePop(); start(p.id); } }, icon('list'), p.name))), { label: 'Start with' }));
  const row = (q, ...cells) => h('tr', { onclick: (e) => { if (!e.target.closest('button, a')) open(q.id); } },
    h('td', {}, h('button', { class: 'month-name', onclick: () => open(q.id) }, q.preset ? icon('list') : pageIcon(q.project?.icon ?? ''), h('span', { class: 'cut' }, q.name))), cells);

  function draw() {
    swap(box,
      h('div', { class: 'report-head' }, h('h1', {}, 'Calculator'),
        me.role === 'owner' && h('button', { class: 'btn', onclick: () => editDefaults(data, load) }, 'Defaults')),
      h('p', { class: 'muted' }, 'Works out what to ask a client for: everyone\'s hours times the price you sell them for.'),
      h('div', { class: 'table-wrap' }, h('table', { class: 'months quotes' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Name'), h('th', { class: 'num' }, 'Client price'), me.role === 'owner' && h('th', { class: 'num' }, 'Studio keeps'), h('th', {}, 'Made by'), h('th', {}, 'Made on'), h('th', {}, 'Project'))),
        [...Map.groupBy(data.quotes, (q) => q.month)].map(([month, list]) => h('tbody', {}, h('tr', { class: 'month-line' }, h('th', { colSpan: me.role === 'owner' ? 6 : 5, scope: 'rowgroup' }, h('span', {}, monthName(month)))), list.map((q) => row(q,
          h('td', { class: 'num' }, money(q.price)), me.role === 'owner' && h('td', { class: 'num' }, money(q.keep)), h('td', {}, q.by_name), h('td', {}, showDate(q.created_at.slice(0, 10))),
          h('td', {}, q.project ? h('button', { class: 'month-name', onclick: () => openCard(q.project.id, { me, onChange: load }) }, pageIcon(q.project.icon), h('span', { class: 'cut' }, q.project.name)) : h('span', { class: 'muted' }, '–'))))))),
      ), h('button', { class: 'new-line', onclick: chooseStart }, icon('plus'), 'New calculation'),
      h('h2', { class: 'quote-part' }, 'Presets'),
      h('p', { class: 'muted' }, data.presets.length ? 'People, hours and costs to start from. Open one to change it.' : 'None yet. Open a calculation and choose Save as a preset in its ... menu.'),
      data.presets.length > 0 && h('div', { class: 'table-wrap' }, h('table', { class: 'months quotes' },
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
      box('margin', 'Margin, % of the sell price', now.margin),
      h('h3', { class: 'quote-part' }, 'Own sell price per hour, $'),
      h('p', { class: 'muted small' }, 'Leave it empty to use the margin.'),
      h('div', { class: 'quote-fields' }, people.map((u) => box(`sell-${u.id}`, u.name, now.sells[u.id] ? now.sells[u.id] / 100 : '', String(marginPrice(u.rate, now) / 100)))),
      h('h3', { class: 'quote-part' }, 'Everything else'),
      h('div', { class: 'quote-fields' },
        box('eu', 'EU clients, times', now.eu), box('usa', 'USA clients, times', now.usa),
        box('tax', 'Taxes, %', now.tax), box('rush', 'Rush, %', now.rush), box('hour', 'Without a rate, $', now.hour / 100)),
    ],
    action: 'Save',
    onsubmit: async (v) => {
      const next = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, parseNumber(x)]));
      if (Object.values(next).some(Number.isNaN)) throw new Error('Type only numbers.');
      const sells = Object.fromEntries(people.map((u) => [u.id, next[`sell-${u.id}`]]));
      const { margin, hour, eu, usa, tax, rush } = next;
      await api('PUT', '/quote-defaults', { margin, hour, eu, usa, tax, rush, sells });
      await attempt(done);
    },
  });
}

// ---------- one calculation ----------
async function showOne(box, me, id, inClient, earned) {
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
  // client: the other work in a client's month, which has no project to show or change. inside: a project in that month's invoice, opened from there.
  const client = () => (q.project?.for_month && !q.project.inside ? q.project.client_id : null);
  const inside = () => !!inClient && !!q.project?.inside;
  const back = () => (earned && owner ? `#/earnings/${earned}` : client() || inside() ? invoiceHash(q.project.client_id, q.project.for_month) : '#/calculator');
  // For a moment after new numbers went into reports, the text about them is green.
  let green = 0;
  const sentText = () => `${green ? 'Updated in' : 'Its numbers are in'} reports and Earnings, ${monthName(q.project.month)}.`;
  const showUpdated = () => {
    clearTimeout(green);
    green = setTimeout(() => {
      green = 0;
      const note = box.querySelector('.quote-sent');
      if (note) { note.textContent = sentText(); note.classList.remove('good'); }
    }, 5000);
  };
  // Saves go one after another, so moving quickly from field to field never collides with itself.
  // change gets the newest numbers: a field that is drawn anew while someone types in it saves what was typed at that moment.
  // A budget nobody typed goes along when the price changes. set: the change takes care of the budget itself.
  const save = (change, { set = false } = {}) => {
    const full = () => priceQuote({ ...q.data, budget: null }).full;
    const was = full();
    change(q.data);
    if (!set) aim = null;
    if (typeof q.data.follows === 'number' || (q.data.follows === 'price' && !set && full() !== was)) q.data.budget = followBudget(q.data);
    saving++;
    saves++;
    const job = queue.then(async () => {
      try {
        const { rev, project, can_delete: canDelete, updated, data } = await api('PUT', `/quotes/${id}`, { rev: q.rev, name: q.name, data: q.data });
        Object.assign(q, { rev, project, can_delete: canDelete });
        if (q.data.follows === 'studio' && saving === 1) q.data.budget = data.budget; // worked out by the server
        if (updated) showUpdated();
      } finally { saving--; }
    });
    queue = job.catch(() => {});
    return job.then(() => { if (!saving) draw(); return true; }, async (e) => { await attempt(load); throw e; });
  };
  const slid = new Map(); // how each toggle was last drawn
  let clicked = -Infinity; // when one was
  const act = (change, how) => attempt(() => save(change, how));
  const owner = me.role === 'owner';
  const settle = (d) => settleQuote(d, q.people.filter((u) => u.owner).map((u) => u.id));
  const keeps = (d) => !!d.budget && typeof d.keep === 'number'; // someone typed what the studio keeps
  const person = (uid) => q.people.find((u) => u.id === uid);
  // Everyone is in the list. Someone joins the calculation with their first number.
  const newLine = ({ id: user_id, sell, rate, auto }) => ({ user_id, hours: 0, sell, ...(owner ? { rate } : { auto }) });
  const setLine = (u, change) => save(({ lines }) => {
    let l = lines.find((x) => x.user_id === u.id);
    if (!l) lines.push(l = newLine(u));
    change(l);
  });
  // ---------- hours from the client's budget ----------
  const hoursOf = (uid) => q.data.lines.find((l) => l.user_id === uid)?.hours ?? 0;
  const busiest = () => q.data.lines.filter((l) => l.hours).sort((a, b) => b.hours - a.hours)[0]?.user_id;
  const leadId = () => q.data.lead ?? busiest() ?? me.id;
  let picked = null; // helpers chosen before there are any hours
  const helperIds = () => {
    const now = q.data.lines.filter((l) => l.hours && l.user_id !== leadId()).map((l) => l.user_id);
    return now.length || hoursOf(leadId()) || !picked ? now : picked.filter((uid) => uid !== leadId());
  };
  const before = []; // budget, lead and hours before each roll or reset, to go back
  const loose = () => (q.data.follows ?? null) !== null; // nobody typed the budget
  const byShare = () => loose() && q.data.follows !== 'price'; // it is the price that gives the studio its percentage
  const remember = () => before.push({ budget: q.data.budget ?? null, follows: q.data.follows ?? null, lead: q.data.lead ?? null, keep: q.data.keep ?? null, picked, hours: new Map(q.data.lines.map((l) => [l.user_id, { hours: l.hours, fixed: l.fixed }])) });
  // Hours someone typed while there is a client budget. The cube leaves them, until they are cleared.
  const isFixed = (uid) => !!q.data.budget && q.data.lines.some((l) => l.user_id === uid && l.fixed && l.hours);
  const between = (from, to, at = Math.random()) => from + at * (to - from);
  // roll: another mix. Otherwise helpers keep their share of the hours, or start in the middle of what is usual.
  const fit = async (budget, { lead = leadId(), helpers = helperIds(), roll = false, typed: byHand = false } = {}) => {
    const follows = byHand || (q.data.budget && !loose()) ? null : q.data.follows ?? 'price';
    const money = !byHand && byShare() ? {} : { budget };
    const line = (uid) => q.data.lines.find((l) => l.user_id === uid) ?? newLine(person(uid));
    if (!helpers.length && !hoursOf(lead) && !picked) { // nothing to go by: the two who cost the client least help
      helpers = q.people.filter((u) => u.active && u.id !== lead).sort((a, b) => sellPrice(newLine(a), q.data) - sellPrice(newLine(b), q.data)).slice(0, 2).map((u) => u.id);
    }
    const ids = [lead, ...helpers];
    const typed = ids.filter(isFixed);
    if (roll && typed.length === ids.length) { toast('You typed all of these hours yourself, so the cube has nothing to change.'); return null; }
    const old = ids.map(hoursOf);
    const work = ids.reduce((s, uid, i) => s + old[i] * sellPrice(line(uid), q.data), 0) / 100;
    const fitted = (wished) => fitBudget(q.data, budget, sellPrice(line(lead), q.data), helpers.map((uid, n) => ({ sell: sellPrice(line(uid), q.data), ...(isFixed(uid) ? { hours: hoursOf(uid) / 100, fixed: true } : { hours: wished(n) }) })), isFixed(lead) ? hoursOf(lead) / 100 : null);
    // When the usual hours are too many for this budget: somewhat fewer than the most that fits, so the lead still does most.
    const most = fitted(() => HELPER_HOURS[0])?.slice(1).map((n) => n / 100);
    const small = most?.some((n) => n < HELPER_HOURS[0]);
    const usual = (i, at) => (small ? most[i] * between(0.6, 1, at) : between(...HELPER_HOURS, at));
    const wish = (i) => (!roll && old.every(Boolean) ? ((old[i + 1] / 100) * budget) / work : usual(i, roll ? Math.random() : 0.5));
    let hours;
    for (let i = 0; i < (roll ? 12 : 1); i++) { // a roll that gives the same hours again is no roll
      hours = fitted(wish);
      if (hours?.some((n, k) => n !== old[k])) break;
    }
    if (!hours) {
      toast(typed.length ? 'The hours you typed leave nothing in this budget for the others.' : 'That budget is too small for one hour of everyone.', 'error');
      return act((d) => Object.assign(d, { ...money, lead, follows }), { set: true });
    }
    remember();
    aim = byShare() && !byHand ? budget : null;
    picked = helpers;
    return act((d) => {
      Object.assign(d, { ...money, lead, follows });
      for (const l of d.lines) { l.hours = 0; l.fixed = typed.includes(l.user_id); }
      ids.forEach((uid, i) => {
        let l = d.lines.find((x) => x.user_id === uid);
        if (!l) d.lines.push(l = newLine(person(uid)));
        l.hours = hours[i];
      });
    }, { set: true });
  };
  // What the hours should come to: the budget, or without one the price it has now.
  let aim = null; // the same number for one roll after another
  const goal = () => (byShare() ? aim ?? priceQuote({ ...q.data, budget: null }).full : q.data.budget || priceQuote(q.data).price);
  const goBack = () => {
    const { hours, budget, follows, lead, keep, picked: helpers } = before.pop();
    picked = helpers;
    return act((d) => {
      Object.assign(d, { budget, follows, lead, keep });
      for (const l of d.lines) Object.assign(l, { hours: 0, fixed: false }, hours.get(l.user_id));
    }, { set: true });
  };
  // Prices, settings and extra costs stay.
  const canReset = () => !!(q.data.budget || q.data.lead || picked?.length || q.data.lines.some((l) => l.hours));
  const reset = () => {
    remember();
    picked = null;
    return act((d) => {
      Object.assign(d, { budget: null, follows: null, lead: null, keep: null });
      for (const l of d.lines) Object.assign(l, { hours: 0, fixed: false });
    });
  };
  const chooseHelper = (uid) => {
    const now = helperIds();
    const helpers = now.includes(uid) ? now.filter((x) => x !== uid) : [...now, uid];
    if (goal()) return fit(goal(), { helpers });
    picked = helpers;
    return draw();
  };
  const chooseLead = (uid) => (goal() ? fit(goal(), { lead: uid, helpers: [...helperIds(), ...[leadId()].filter(isFixed)].filter((x) => x !== uid) }) : act((d) => { d.lead = uid; }));

  function budgetBox(t) {
    const { budget } = q.data; // the most the client pays, whatever the hours come to
    const lead = leadId();
    const helpers = helperIds();
    const over = budget ? t.full - budget : 0;
    const field = moneyCell({ cents: budget ?? 0, key: 'budget', label: 'Client budget', save: (n) => (n ? fit(Math.round(n * 100), { typed: true }) : save((d) => { d.budget = null; d.follows = null; d.keep = null; for (const l of d.lines) l.fixed = false; })) });
    if (budget) {
      field.classList.toggle('typed', !loose());
      field.title = loose() ? 'It follows the hours. Type a number to lock it.' : 'You typed this, so it stays. Clear it to let the price follow the hours.';
    }
    // Typing the number that is already there locks it too.
    let written = null;
    field.addEventListener('input', () => { written = field.value; });
    field.addEventListener('blur', () => { if (written !== null && budget && loose() && Math.round(parseNumber(written) * 100) === budget) act((d) => { d.follows = null; }, { set: true }); });
    return h('div', { class: 'quote-budget' },
      h('div', { class: 'quote-budget-row' },
        h('label', { class: 'quote-goal' }, h('span', { class: 'muted small' }, 'Client budget'),
          field),
        h('div', {}, h('div', { class: 'muted small' }, 'Most of the work'),
          h('button', { class: 'btn', 'aria-label': 'Who does most of the work', onclick: (e) => choosePill(e.currentTarget, {
            list: q.people.filter((u) => u.active || u.id === lead).map((u) => u.id), now: lead, label: 'Most of the work', look: (uid) => person(uid).name, save: chooseLead,
          }) }, person(lead)?.name)),
        h('div', { class: 'grow' }, h('div', { class: 'muted small' }, 'Helpers'),
          h('div', { class: 'quote-helpers' }, q.people.filter((u) => u.id !== lead && (u.active || helpers.includes(u.id))).map((u) => h('button', {
            class: 'quote-helper', 'aria-pressed': String(helpers.includes(u.id)), onclick: () => chooseHelper(u.id),
          }, u.name)))),
        before.length > 0 && h('button', { class: 'btn quote-dice', title: 'Go back one step', 'aria-label': 'Go back one step', onclick: goBack }, icon('undo')),
        h('button', { class: 'btn quote-dice', title: 'Reset budget, helpers and hours', 'aria-label': 'Reset budget, helpers and hours', disabled: !canReset(), onclick: reset }, icon('reset')),
        h('button', {
          class: 'btn primary quote-dice', title: 'Another mix of hours for the same money', 'aria-label': 'Roll another mix',
          onclick: () => { if (goal()) fit(goal(), { roll: true }); else { toast('Type the client budget first.'); box.querySelector('[data-key="budget"]')?.focus(); } },
        }, icon('dice'))),
      h('div', { class: `small ${over > 0 ? 'danger-text' : 'muted'}` }, !budget ? 'Type what the client can pay and it fills in the hours. The cube gives another mix.'
        : loose() ? 'Nobody typed this budget, so it follows the hours. Type one to lock it.'
        : over > 0 ? `These hours cost ${money(over)} more than the client can pay.` : !t.hours ? 'No hours yet. The cube fills them in, or type them yourself.' : over ? `These hours come to ${money(t.full)}, ${money(-over)} less than the client pays.` : 'Exactly the budget.'));
  }

  // The percentage the studio keeps. With a client's budget the rest goes to an owner; without one it sets the price that gives it.
  const saveKeep = async (v) => {
    if (v === '') return save((d) => { d.keep = null; if (byShare()) { d.follows = 'price'; d.budget = followBudget(d); } }, { set: true });
    const n = parseNumber(v);
    if (!(n >= 0 && n <= 100)) throw new Error('Type a percentage from 0 to 100.');
    if (!q.data.budget || loose()) {
      const { people } = priceQuote(q.data);
      const part = 1 - (q.data.tax + n) / 100;
      if (!people) throw new Error('Type the client budget or someone\'s hours first.');
      if (part <= 0.01) throw new Error('That leaves nothing to pay people with.');
      remember();
      return save((d) => { d.follows = Math.round(n * 100) / 100; d.keep = null; }, { set: true });
    }
    const most = settle({ ...q.data, keep: 100 }).share;
    if (n > most) throw new Error(`The studio can keep ${Math.max(0, most)}% at most here. Taxes, costs and the others take the rest.`);
    return save((d) => { d.keep = Math.round(n * 100) / 100; });
  };
  function keepLine(t) {
    const chosen = keeps(q.data) ? q.data.keep : q.data.budget && byShare() ? q.data.follows : null;
    const typed = chosen !== null;
    const now = typed && Math.round(chosen) === t.share ? chosen : t.share;
    const input = textCell({ value: String(now), key: 'keep', label: 'Studio keeps, in percent', maxLength: 6, save: (v) => saveKeep(v).catch((e) => { draw(); throw e; }) }); // (a refused number goes back)
    input.inputMode = 'decimal';
    input.classList.toggle('typed', typed);
    input.title = typed ? 'You typed this. Clear it to go back to the usual.' : 'Type how much the studio keeps';
    input.addEventListener('focus', () => input.select());
    return h('div', { class: `quote-sum quote-keep ${t.keep < 0 ? 'danger-text' : ''}` }, h('span', {}, 'Studio keeps'), h('span', { class: 'grow' }, input, '%'), h('span', {}, money(t.keep)));
  }

  const addExtra = async () => {
    await act(({ extras }) => extras.push({ name: '', cents: 0 }));
    box.querySelector(`[data-key="x${q.data.extras.length - 1}"]`)?.focus();
  };
  const remove = (list, i, label) => h('button', { class: 'tool', title: 'Remove', 'aria-label': `Remove ${label}`, onclick: () => act((d) => d[list].splice(i, 1)) }, icon('trash'));

  // A line in the menu that takes this page away.
  const gone = (label, ask, call, red = true) => h('button', {
    class: `pop-item ${red ? 'danger-text' : 'muted'}`,
    onclick: () => {
      closePop();
      dialog({ ...ask, danger: true, onsubmit: async () => { await queue; await call(); location.hash = back(); } });
    },
  }, icon(red ? 'trash' : 'file'), label);
  const more = (e) => pop(e.currentTarget, () => h('div', { class: 'pop-list' },
    !q.preset && h('button', {
      class: 'pop-item',
      onclick: () => {
        closePop();
        dialog({
          title: 'Save as a preset', text: 'It keeps the people, hours and costs. Prices come from the defaults.', action: 'Save',
          fields: [field('Name', h('input', { name: 'name', required: true, maxLength: 200, value: q.name, autocomplete: 'off' }))],
          onsubmit: async ({ name }) => { await queue; await api('POST', '/quotes', { from: q.id, preset: true, name }); toast(`${name} is in the presets.`); },
        });
      },
    }, icon('list'), 'Save as a preset'),
    // Without numbers in reports there is only one thing to delete.
    owner && q.project?.on && gone('Delete numbers', {
      title: `Delete the numbers of ${q.name}?`, action: 'Delete',
      text: `They go to 0 in reports and in Earnings, and this calculation leaves the list. ${client() ? 'What is written in the report' : `The project ${q.project.name}`} stays. What is paid or was changed by hand there stays too. It cannot be undone.`,
    }, () => api('POST', `/quotes/${id}/clear`)),
    q.can_delete && (q.project && (!owner || q.project.on)
      ? gone('Remove from the list', { title: `Remove ${q.name} from the list?`, text: `Only this page goes. ${client() ? 'The month keeps' : 'The project stays, with'} the numbers it has. It cannot be undone.`, action: 'Remove' }, () => api('DELETE', `/quotes/${id}`), false)
      : gone('Delete', { title: `Delete ${q.name}?`, text: `${q.project && !client() ? 'Its project stays. ' : ''}It cannot be undone.`, action: 'Delete' }, () => api('DELETE', `/quotes/${id}`))),
    !(q.can_delete || !q.preset) && h('p', { class: 'muted pop-note' }, 'Only an owner can delete this.')), { label: 'More' });

  const createProject = () => dialog({
    title: 'Create the project',
    text: `Everyone with hours here becomes its maker.${me.role === 'owner' ? ` Their hours go into their reports, and ${money(priceQuote(q.data).price)} becomes its budget.` : ' An owner can then put the price into its budget.'}`,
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
  // ---------- its project ----------
  const link = async (projectId, bind = false) => {
    await queue;
    q = await api('PUT', `/quotes/${id}/link`, { project_id: projectId, bind });
    if (bind) showUpdated();
    draw();
  };
  // Shows an owner what goes into reports and Earnings, before it does.
  const askLink = async (p) => {
    await queue;
    const plan = await api('GET', `/quotes/${id}/link/${p.id}`);
    const line = (label, value) => h('div', { class: 'quote-sum' }, h('span', { class: 'grow' }, label), h('span', {}, value));
    const change = (from, to, look) => (from ? `${look(from)} → ${look(to)}` : look(to));
    const hrs = (n) => `${num(n / 100)} h`;
    const leaves = q.project?.on && q.project.id !== p.id;
    dialog({
      title: `Bind calculations to ${p.name}?`,
      text: `These numbers go into reports and Earnings, ${monthName(plan.month)}. After that, what you change here changes there too.`,
      fields: [
        h('div', { class: 'quote-plan' },
          plan.hours.map((x) => line(x.name, x.pay === null ? change(x.from, x.to, hrs) : `${x.from ? `${hrs(x.from)} → ` : ''}${money(x.pay)}`)),
          plan.costs && line('Extra costs', money(plan.costs.reduce((s, x) => s + x.cents, 0))),
          plan.budget && line(`Budget${plan.budget.monthly ? ' a month' : ''}`, change(plan.budget.from, plan.budget.to, money)),
          plan.tax && line(`Taxes ${num(plan.tax.percent)}%`, money(plan.tax.cents)),
          !plan.hours.length && !plan.costs && !plan.budget && h('p', { class: 'muted' }, 'Nothing changes yet. The numbers go in as you write them.')),
        plan.paid.length > 0 && h('p', { class: 'muted small' }, `Already paid, so it stays as it is: ${plan.paid.join(', ')}.`),
        leaves && h('p', { class: 'muted small' }, `The hours and costs it put in ${q.project.name} are removed there. That budget stays.`),
      ].filter(Boolean),
      action: 'Bind',
      onsubmit: () => link(p.id, true),
    });
  };
  const loadProjects = async () => (await api('GET', '/projects')).filter((p) => !p.parent_id && !p.archived).sort((a, b) => b.start.localeCompare(a.start) || b.id - a.id);
  // Choosing only selects it: the button under the price binds. From a project that has the numbers they move, so that asks first.
  const pickProject = (p) => { if (p.id !== q.project?.id) attempt(() => (owner && q.project?.on ? askLink(p) : link(p.id))); };
  // The name suggests projects while someone types it. Choosing one takes its name and connects it.
  function nameCell() {
    const cell = textCell({ value: q.name === 'Untitled' ? '' : q.name, key: 'name', label: 'Name', placeholder: q.preset ? 'Preset name' : 'Project or client', maxLength: 200, save: (v) => save(() => { q.name = v || 'Untitled'; }) });
    if (q.preset) return cell;
    let list = null;
    let at = -1; // the suggestion chosen with the arrow keys
    let found = [];
    const take = (p) => {
      closePop();
      found = [];
      cell.value = p.name;
      cell.dispatchEvent(new Event('change'));
      cell.blur();
      pickProject(p);
    };
    const show = () => {
      const typed = cell.value.trim().toLowerCase();
      const starts = (p) => Number(p.name.toLowerCase().startsWith(typed));
      found = typed && list ? list.filter((p) => p.id !== q.project?.id && p.name.toLowerCase().includes(typed)).sort((a, b) => starts(b) - starts(a)).slice(0, 6) : [];
      at = Math.min(at, found.length - 1);
      closePop();
      if (!found.length || document.activeElement !== cell) return;
      pop(cell, () => [h('div', { class: 'muted small pop-note' }, 'Connect to a project'), h('div', { class: 'pop-list' }, found.map((p, i) => h('button', {
        class: 'pop-item', 'aria-selected': String(i === at), onmousedown: (e) => e.preventDefault(), onclick: () => take(p),
      }, pageIcon(p.icon), h('span', { class: 'cut' }, p.name))))], { label: 'Matching projects', still: true });
    };
    cell.addEventListener('input', async () => { at = -1; list ??= await loadProjects().catch(() => null); show(); });
    cell.addEventListener('blur', () => { if (found.length) closePop(); found = []; if (late) setTimeout(draw); });
    cell.addEventListener('keydown', (e) => {
      if (!found.length) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        at = (at + (e.key === 'ArrowDown' ? 1 : -1) + found.length) % found.length;
        show();
      } else if (e.key === 'Enter' && at >= 0) { e.preventDefault(); e.stopImmediatePropagation(); take(found[at]); }
    }, true);
    return cell;
  }
  const chooseProject = async (e) => {
    const anchor = e.currentTarget;
    const list = await attempt(loadProjects);
    if (!list) return;
    const pick = (p) => { closePop(); pickProject(p); };
    const none = () => {
      closePop();
      if (!q.project.on) { attempt(() => link(null)); return; }
      dialog({
        title: `Take it out of ${q.project.name}?`, text: 'The hours and costs it put there are removed. What is paid or was changed by hand stays, and so does the budget.', action: 'Take out', danger: true,
        onsubmit: () => link(null),
      });
    };
    const item = (p) => h('button', { class: 'pop-item', 'aria-current': String(p.id === q.project?.id), onclick: () => pick(p) }, pageIcon(p.icon), h('span', { class: 'cut' }, p.name));
    const items = h('div', { class: 'pop-list' }, list.map(item));
    const find = h('input', {
      class: 'quote-find', placeholder: 'Find a project', 'aria-label': 'Find a project', autocomplete: 'off',
      oninput: () => items.replaceChildren(...list.filter((p) => p.name.toLowerCase().includes(find.value.trim().toLowerCase())).map(item)),
      onkeydown: (k) => { if (k.key === 'Enter') { k.preventDefault(); items.firstElementChild?.click(); } },
    });
    pop(anchor, () => [
      find, items,
      !q.project && h('button', { class: 'pop-item', onclick: () => { closePop(); createProject(); } }, icon('plus'), 'New project'),
      q.project && h('button', { class: 'pop-item muted', onclick: none }, 'No project'),
    ].filter(Boolean), { label: 'Project' });
    find.focus();
  };

  let late = false; // a refresh waits while someone types the name, or it would take the suggestions away
  function draw() {
    const at = document.activeElement;
    late = !!at && box.contains(at) && at.dataset.key === 'name' && at.value !== at.defaultValue;
    if (late) return;
    const { data: d } = q;
    const t = owner ? settle(d) : priceQuote(d);
    const set = (key) => (v) => save((now) => { now[key] = v; });
    const share = (key, label) => h('span', { class: 'percent' }, numberInput({ value: d[key], key, label, save: set(key) }), '%');
    const option = (label, hint, ...controls) => h('div', { class: 'quote-option' }, h('div', { class: 'grow' }, h('div', {}, label), h('div', { class: 'muted small' }, hint)), controls);
    // Everything is drawn again after a click, so the new one goes on sliding from where the old one got to.
    const toggle = (key, label) => {
      const on = !!d[key];
      const was = slid.get(key) ?? on;
      slid.set(key, on);
      const el = h('input', { type: 'checkbox', checked: was, 'aria-label': label, onchange: () => { clicked = performance.now(); act((now) => { now[key] = !on; }); } });
      if (was !== on) el.style.setProperty('--gone', `${-Math.round(Math.min(350, performance.now() - clicked))}ms`);
      if (was !== on) requestAnimationFrame(() => { getComputedStyle(el, '::before').backgroundPosition; el.checked = on; });
      return el;
    };
    const sum = (label, cents, kind = '') => h('div', { class: `quote-sum ${kind}` }, h('span', { class: 'grow' }, label), h('span', {}, money(cents)));
    const cell = (...inside) => h('td', { class: 'num' }, ...inside);
    const soft = (...inside) => h('td', { class: 'num soft' }, ...inside);
    const priced = !q.preset;
    const paid = priced && owner; // what the studio pays is only for owners
    const team = q.people.filter((u) => u.active || d.lines.some((l) => l.user_id === u.id && l.hours));
    // What is left of the price for the one who does most of the work, once everyone else, costs and taxes are paid.
    // When an owner gets what is left of the budget, that is it.
    const lead = paid && d.lines.find((l) => l.user_id === (t.rest?.user_id ?? leadId()) && l.hours);
    const left = lead && Math.round(((t.rest ? t.rest.cents + Math.min(0, t.keep) : t.keep + lineCost(lead)) * 100) / lead.hours);
    const all = !t.rest || keeps(d); // a budget that is too small shows only what is left
    const pickMarket = (e) => choosePill(e.currentTarget, {
      list: Object.keys(q.markets), now: d.market, label: 'Client from', look: (m) => `${m} × ${num(q.markets[m])}`,
      save: (m) => save((now) => { now.market = m; now.coef = q.markets[m]; }),
    });
    const hoursCell = (u, l) => {
      const locked = isFixed(u.id);
      // Clearing typed hours only gives them back to the cube. The number stays until it rolls, and so does the helper.
      const write = (n) => setLine(u, (x) => {
        if (n || !locked) x.hours = Math.round(n * 100);
        x.fixed = !!(q.data.budget && n);
      });
      const input = numberInput({ value: l.hours / 100, key: `h${u.id}`, label: `Hours of ${u.name}`, save: write });
      let typed = false;
      input.addEventListener('input', () => { typed = true; });
      // Typing the number that is already there keeps it from the cube too.
      input.addEventListener('blur', () => { if (typed && !locked && d.budget && l.hours && parseNumber(input.value) * 100 === l.hours) { typed = false; attempt(() => write(l.hours / 100)); } });
      if (locked) { input.classList.add('typed'); input.title = 'You typed this, so the cube leaves it. Clear it to give it back to the cube.'; }
      return cell(input);
    };
    const teamRow = (u) => {
      const l = d.lines.find((x) => x.user_id === u.id) ?? newLine(u);
      const loses = paid && l.hours > 0 && sellPrice(l, d) < l.rate;
      return h('tr', {},
        h('td', {}, h('div', { class: 'cut' }, u.name)),
        hoursCell(u, l),
        paid && soft(moneyCell({ cents: l.rate, key: `r${u.id}`, label: `Studio price of ${u.name}`, save: (n) => setLine(u, (x) => { x.rate = Math.round(n * 100) || u.rate; }) })),
        priced && soft(moneyCell({ cents: sellPrice(l, d), key: `s${u.id}`, label: `Sell price of ${u.name}`, save: (n) => setLine(u, (x) => { x.sell = n ? (n * 100) / q.data.coef : u.sell; }) })),
        paid && (t.rest?.user_id === u.id ? h('td', { class: 'num', title: `What is left of the budget. Usually ${money(lineCost(l))}.` }, money(t.rest.cents)) : cell(money(lineCost(l)))),
        priced && h('td', { class: `num ${loses ? 'danger-text' : ''}`, title: loses ? 'Sold for less than the studio pays' : null }, money(lineSell(l, d))));
    };

    swap(box,
      h('a', { class: 'link quote-back', href: back() }, earned && owner ? `‹ Earnings, ${monthName(earned)}` : client() || inside() ? `‹ ${q.project.client} - ${monthName(q.project.for_month)}` : '‹ Calculator'),
      h('div', { class: 'report-head' },
        client() || inside() ? h('h1', { class: 'quote-month' }, client() ? icon('list') : pageIcon(q.project.icon), h('span', { class: 'cut' }, client() ? 'Other work' : q.project.name), h('span', { class: 'muted quote-when' }, monthName(q.project.for_month))) : h('h1', {}, nameCell()),
        !client() && !inside() && !q.preset && h('button', { class: 'btn quote-link', 'aria-label': 'Project of this calculation', onclick: chooseProject }, q.project ? [pageIcon(q.project.icon), h('span', { class: 'cut' }, q.project.name)] : 'Choose a project'),
        q.preset && h('button', { class: 'btn', onclick: async () => { await queue; start(q.id); } }, 'Use this preset'),
        h('button', { class: 'tool', 'aria-label': 'More', title: 'More', onclick: more }, icon('more'))),
      q.preset && h('p', { class: 'muted' }, 'This is a preset. Changes here count for new calculations only.'),
      h('div', { class: `quote-split ${q.preset ? 'one' : ''}` },
        h('div', {},
          priced && budgetBox(t),
          h('div', { class: 'table-wrap' }, sizable(q.preset ? 'preset-people' : paid ? 'quote-people' : 'quote-sells', h('table', { class: `tasks quote-lines ${paid ? 'paid' : ''} ${q.preset ? 'preset' : ''}` },
            h('thead', {}, h('tr', {}, h('th', {}, 'Person'), h('th', { class: 'num' }, 'Hours'),
              paid && h('th', { class: 'num', title: 'What the studio pays for an hour' }, 'Studio price'), priced && h('th', { class: 'num', title: 'What the client pays for an hour' }, 'Sell price'),
              paid && h('th', { class: 'num' }, 'Studio pays'), priced && h('th', { class: 'num' }, 'Client pays'))),
            h('tbody', {}, team.map(teamRow)),
            h('tfoot', {}, h('tr', { class: 'sums' }, h('td', {}), cell(num(t.hours / 100)), paid && h('td', {}), priced && h('td', {}), paid && cell(money(t.people)), priced && cell(money(t.work))))), { fit: true })),
          priced && [
            h('h3', { class: 'quote-part' }, 'Price settings'),
            owner && option('Margin', 'Part of the sell price that stays after paying the person. Prices you typed yourself stay.', share('margin', 'Margin in percent')),
            option('Client from', 'Sell prices are multiplied by this', h('button', { class: 'btn', 'aria-label': 'Client from', onclick: pickMarket }, `${d.market} × ${num(d.coef)}`)),
            owner && option('Taxes', 'Taken from the client price, without extra costs', share('tax', 'Taxes in percent')),
            option('Rush', 'The client needs it fast', toggle('rush_on', 'Rush'), share('rush', 'Rush in percent')),
          ],
          h('h3', { class: 'quote-part' }, 'Extra costs'),
          h('div', { class: 'quote-extras' }, d.extras.map((x, i) => h('div', { class: 'quote-extra' },
            textCell({ value: x.name, key: `x${i}`, label: 'Extra cost', placeholder: 'Music, render farm, fonts', maxLength: 200, save: (v) => save(({ extras }) => { extras[i].name = v; }) }),
            moneyCell({ cents: x.cents, key: `c${i}`, label: `Price of ${x.name || 'this cost'}`, save: (n) => save(({ extras }) => { extras[i].cents = Math.round(n * 100); }) }),
            remove('extras', i, x.name || 'this cost')))),
          h('button', { class: 'new-line', onclick: addExtra }, icon('plus'), 'New cost')),
        !q.preset && h('aside', { class: 'quote-result' },
          sum('Work', t.work), t.rush > 0 && sum(`Rush ${percent(d.rush)}`, t.rush),
          t.extra > 0 && sum('Extra costs', t.extra),
          h('div', { class: 'quote-total' }, sum('Client price', t.price, 'total'), t.full > t.price && h('div', { class: 'muted' }, `(should cost ${money(t.full)})`)),
          paid && [
            all && sum('Studio pays people', t.people, 'muted'), t.extra > 0 && sum('Extra costs', t.extra, 'muted'),
            t.tax > 0 && sum(`Taxes ${percent(d.tax)}`, t.tax, 'muted'),
            all && keepLine(t),
            !t.rest && sum('Lowest without losing money', t.least, 'muted'),
            (lead || t.rest) && h('div', { class: `quote-left ${!all && !t.extra && !t.tax ? 'first' : ''}` }, t.rest && sum(`Left for ${person(t.rest.user_id).name}`, t.rest.cents), lead && sum(`Left per hour for ${person(lead.user_id).name}`, left, left < 0 ? 'danger-text' : ''),
              h('div', { class: 'muted small' }, `After helpers, costs${keeps(d) ? ', taxes and what the studio keeps' : ' and taxes'}.${lead?.rate ? ` Usual rate: ${money(lead.rate)}.` : ''}`)),
          ],
          q.project ? [
            !client() && h('button', { class: 'month-name quote-project', onclick: () => openCard(q.project.id, { me, onChange: load }) }, pageIcon(q.project.icon), h('span', { class: 'cut' }, q.project.name)),
            !owner ? h('p', { class: 'muted small' }, `An owner can bind its numbers to this ${client() ? 'month' : 'project'}.`)
              : !q.project.on ? h('button', { class: 'btn primary', onclick: () => attempt(() => askLink(q.project)) }, `Bind calculations to this ${client() ? 'month' : 'project'}`)
                : q.project.changes ? h('button', { class: 'btn', onclick: () => attempt(() => askLink(q.project)) }, 'Put the changes in reports')
                  : h('p', { class: `muted small quote-sent${(t.hours || d.budget) && green ? ' good' : ''}`, role: 'status' }, t.hours || d.budget ? sentText() : 'It is bound. Reports and Earnings change once someone has hours here.'),
            owner && q.project.on && q.project.paid.length > 0 && h('p', { class: 'muted small' }, `Already paid, so it stays as it is: ${q.project.paid.join(', ')}.`),
          ] : h('button', { class: 'btn primary', onclick: createProject }, 'Create project'))));
  }

  await load();
  return load;
}
