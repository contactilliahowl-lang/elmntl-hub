// The project card: opens over the page, like a page in Notion.
import { MONTHS, PAGE, STAGES, api, attempt, avatar, dayNumber, dialog, fadeOut, fromDayNumber, h, showDate, stagePill, toast, today } from './util.js';
import { COLORS, ICON_NAMES, atMouse, closePop, icon, pageIcon, pop, popIsOpen } from './pop.js';
import { createEditor, redrawText, showText } from './editor.js';
import { createCursors, onLive } from './live.js';
import { follow, mergeLine } from './merge.js';
import { createTalk } from './talk.js';
import { isPhoto, savePhoto } from './photos.js';

let current = null;
export const closeCard = () => current?.close();
export const refreshCard = () => current?.refresh();
export const openCardId = () => current?.id ?? null;
onLive((e) => current?.hear(e));

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || document.querySelector('dialog[open]')) return;
  if (popIsOpen()) closePop(); else closeCard();
});
window.addEventListener('beforeunload', (e) => { if (current?.unsaved()) { current.save(); e.preventDefault(); } });

// fresh: just made with "New". It goes away again if it's closed without being touched.
export async function openCard(id, { me, onChange, fresh = false }) {
  if (current && !(await current.close())) return;
  const loaded = await attempt(() => Promise.all([api('GET', `/projects/${id}`), api('GET', '/projects'), api('GET', '/users')]));
  // The address names the open card, so refreshing the page opens it again. Closing puts back what was there.
  const here = `#/project/${id}`;
  const back = /^#\/project\//.test(location.hash) ? '#/timeline' : location.hash || '#/timeline';
  const leave = () => { if (location.hash === here) history.replaceState(null, '', back); };
  if (!loaded) leave();
  if (!loaded || current) return;
  history.replaceState(null, '', here);
  let [p, projects, userList] = loaded;
  let users = new Map(userList.map((u) => [u.id, u]));
  const canEdit = p.can_edit;
  let touched = !fresh;
  const before = document.activeElement;

  // ---------- saving ----------
  const took = async (answer) => {
    if (!answer) return false;
    touched = true;
    const { rev, body, ...rest } = answer; // the text has its own saving
    Object.assign(p, rest);
    draw();
    await attempt(async () => { projects = await api('GET', '/projects'); draw(); await onChange?.(); });
    return true;
  };
  const save = async (change) => {
    touched = true;
    return took(await attempt(() => api('PATCH', `/projects/${p.id}`, change)));
  };

  // Only owners get p.monthly, because only they see the money.
  const payChoice = () => h('div', { class: 'switch', role: 'group', 'aria-label': 'Client pays' }, [[false, 'One time'], [true, 'Monthly']].map(([monthly, label]) => h('button', {
    'aria-pressed': String(p.monthly === monthly), data: { pay: String(monthly) },
    onclick: async (e) => {
      if (p.monthly === monthly) return;
      for (const b of e.currentTarget.parentElement.children) b.setAttribute('aria-pressed', String(b === e.currentTarget));
      touched = true;
      const done = await attempt(() => api('PUT', `/projects/${p.id}/money`, { monthly }));
      if (!done) { draw(); return; }
      p.monthly = done.monthly;
      await attempt(async () => onChange?.());
    },
  }, label)));

  // ---------- pop-ups ----------
  const searchBox = (key, placeholder, get, set, onEnter) => h('input', {
    placeholder, 'aria-label': placeholder, data: { key }, value: get(), autocomplete: 'off',
    oninput: (e) => set(e.target.value), onkeydown: (e) => { if (e.key === 'Enter') onEnter?.(); },
  });
  const pickPeople = (anchor, label, isOn, toggle, single) => {
    let q = '';
    pop(anchor, (redraw) => [
      searchBox('q', 'Search people', () => q, (v) => { q = v; redraw(); }),
      h('div', { class: 'pop-list' }, [...users.values()].filter((u) => (u.active || isOn(u.id)) && u.name.toLowerCase().includes(q.toLowerCase())).map((u) => h('button', {
        class: 'pop-item', 'aria-pressed': String(isOn(u.id)),
        onclick: async () => { await toggle(u.id); if (single) closePop(); else redraw(); },
      }, avatar(u), h('span', { class: 'grow' }, u.name), isOn(u.id) && icon('todo'))))], { label });
  };
  const flip = (list, x) => (list.includes(x) ? list.filter((y) => y !== x) : [...list, x]);

  const pickStage = (e) => pop(e.currentTarget, () => h('div', { class: 'pop-list' }, STAGES.map(([s]) => h('button', {
    class: 'pop-item', 'aria-pressed': String(s === p.stage), onclick: () => { closePop(); save({ stage: s }); },
  }, stagePill(s)))), { label: 'Status' });

  const pickDates = (e) => {
    let { start, end } = p;
    let half = false; // the first day is chosen, waiting for the second
    let [y, m] = start.split('-').map(Number);
    const send = () => { if (start !== p.start || end !== p.end) save({ start, end }); };
    const typed = (key) => h('input', {
      value: showDate(key === 'start' ? start : end), inputMode: 'numeric', maxLength: 10, 'aria-label': key === 'start' ? 'Start date, day/month/year' : 'End date, day/month/year',
      onkeydown: (ev) => { if (ev.key === 'Enter') ev.target.blur(); },
      onchange: (ev) => {
        const [, d, mo, yr] = /^(\d{1,2})[./-](\d{1,2})[./-](20\d{2})$/.exec(ev.target.value.trim()) || [];
        const v = d && `${yr}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}`;
        if (!v || Number.isNaN(Date.parse(v)) || new Date(v).toISOString().slice(0, 10) !== v) { toast('Type a date like 22/11/2026.', 'error'); repaint(); return; }
        if (key === 'start') { start = v; if (end < v) end = v; } else { end = v; if (start > v) start = v; }
        half = false;
        [y, m] = v.split('-').map(Number);
        repaint();
      },
    });
    let repaint;
    pop(e.currentTarget, (redraw) => {
      repaint = redraw;
      const first = Date.UTC(y, m - 1, 1) / 86400000;
      const from = first - ((new Date(first * 86400000).getUTCDay() + 6) % 7);
      const go = (n) => () => { m += n; if (m < 1) { m = 12; y--; } if (m > 12) { m = 1; y++; } redraw(); };
      return h('div', { class: 'cal' },
        h('div', { class: 'cal-in' }, typed('start'), typed('end')),
        h('div', { class: 'cal-top' }, h('b', { class: 'grow' }, `${MONTHS[m - 1]} ${y}`),
          h('button', { class: 'tool', 'aria-label': 'Earlier month', onclick: go(-1) }, icon('left')), h('button', { class: 'tool', 'aria-label': 'Later month', onclick: go(1) }, icon('right'))),
        h('div', { class: 'cal-grid' }, ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'].map((d) => h('span', { class: 'muted small' }, d)),
          Array.from({ length: 42 }, (_, n) => {
            const d = fromDayNumber(from + n);
            const cls = [d === start || d === end ? 'edge-day' : d > start && d < end ? 'in' : '', Number(d.slice(5, 7)) === m ? '' : 'out', d === today() ? 'now' : ''].join(' ');
            return h('button', {
              class: `day ${cls}`, 'aria-label': showDate(d),
              onclick: () => {
                if (!half) { start = d; end = d; half = true; } else { [start, end] = [start, d].sort(); half = false; }
                redraw();
              },
            }, String(Number(d.slice(8))));
          })),
        h('p', { class: 'muted small' }, half ? 'Now choose the last day.' : `${dayNumber(end) - dayNumber(start) + 1} days`));
    }, { label: 'Dates', onClose: send });
  };

  let iconColor = p.icon.startsWith('i:') ? p.icon.split(':')[2] : 'blue';
  const pickIcon = (e) => pop(e.currentTarget, (redraw) => {
    const set = (v) => { closePop(); save({ icon: v }); };
    return h('div', { class: 'icons' },
      h('div', { class: 'swatches' }, Object.entries(COLORS).map(([name, c]) => h('button', {
        class: 'swatch', style: { background: c }, title: name, 'aria-label': name, 'aria-pressed': String(name === iconColor), onclick: () => { iconColor = name; redraw(); },
      }))),
      h('div', { class: 'icon-grid' }, ICON_NAMES.map((n) => h('button', { 'aria-label': n, title: n, onclick: () => set(`i:${n}:${iconColor}`) }, pageIcon(`i:${n}:${iconColor}`)))),
      p.icon && h('button', { class: 'pop-item', onclick: () => set('') }, icon('trash'), 'Remove icon'));
  }, { label: 'Icon' });

  const copyLink = async () => {
    const link = `${me.address || location.origin}/#/project/${p.id}`;
    // Browsers only allow the easy way on secure addresses, and the studio network isn't one.
    try { await navigator.clipboard.writeText(link); } catch {
      const t = h('textarea', { value: link });
      wrap.append(t);
      t.select();
      document.execCommand('copy');
      t.remove();
    }
    toast('Link copied.');
  };
  const more = (e) => pop(e.currentTarget, () => h('div', { class: 'pop-list' },
    h('button', { class: 'pop-item', onclick: () => { closePop(); copyLink(); } }, icon('link'), 'Copy link'),
    canEdit && !p.parent_id && h('button', {
      class: 'pop-item', onclick: () => { closePop(); save({ archived: !p.archived }); },
    }, icon(p.archived ? 'restore' : 'archive'), p.archived ? 'Restore from archive' : 'Archive'),
    canEdit && h('button', {
      class: 'pop-item danger-text',
      onclick: () => {
        closePop();
        const kids = projects.some((x) => x.parent_id === p.id);
        dialog({
          title: `Move ${p.name} to the Trash?`,
          text: `${kids ? 'Its sub-items go along. ' : ''}You can restore it for 30 days from the Trash, at the bottom of the timeline.`,
          action: 'Move to Trash',
          danger: true,
          onsubmit: async () => { await api('DELETE', `/projects/${p.id}`); remove(); await attempt(async () => onChange?.()); },
        });
      },
    }, icon('trash'), 'Delete')), { label: 'More' });

  // ---------- parts of the page ----------
  const person = (uid) => { const u = users.get(uid); return u && h('span', { class: 'who' }, avatar(u), u.name); };
  const value = (content, edit, label) => {
    const inside = content.filter(Boolean);
    const shown = inside.length ? inside : h('span', { class: 'empty-value' }, 'Empty');
    if (!canEdit || !edit) return h('div', { class: 'value' }, shown);
    return h('div', {
      class: 'value can', role: 'button', tabIndex: 0, 'aria-label': `${label}: change`,
      onclick: edit,
      onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); edit(e); } },
    }, shown);
  };

  const top = h('div', { class: 'peek-top' });
  const head = h('div');
  const propsBox = h('div');
  const assetsBox = h('section', { class: 'peek-part' });
  const masterBox = h('section', { class: 'peek-part' });

  // The name is saved while it is typed. nameBase is the name others have.
  const shownName = (n) => (n === 'Untitled' ? '' : n);
  let nameBase = shownName(p.name);
  let nameDirty = false;
  let nameTimer = 0;
  let nameBusy = null;
  const sendName = async () => {
    clearTimeout(nameTimer);
    nameTimer = 0;
    while (nameBusy) await nameBusy;
    if (!nameDirty) return;
    nameDirty = false;
    const sent = title.value;
    nameBusy = attempt(() => api('PATCH', `/projects/${p.id}`, { name: sent }));
    const answer = await nameBusy;
    nameBusy = null;
    if (answer) { p.name = answer.name; nameBase = sent; }
  };
  const nameLater = () => { nameTimer ||= setTimeout(sendName, 350); };
  const hearName = (name) => {
    p.name = name;
    const now = shownName(name);
    if (!canEdit) { title.textContent = name; drawCursors(); return; }
    if (now === nameBase.trim()) return;
    const own = nameDirty || !!nameBusy;
    const { text, mine } = mergeLine(nameBase, title.value, now);
    const next = own ? text : now;
    nameBase = now;
    if (next === title.value) return;
    const [from, to] = [mine(title.selectionStart), mine(title.selectionEnd)];
    title.value = next;
    if (document.activeElement === title) title.setSelectionRange(from, to);
    fit(title);
    if (own) { nameDirty = true; nameLater(); }
    drawCursors();
  };
  const title = canEdit
    ? h('textarea', {
      class: 'peek-title', rows: 1, maxLength: 200, 'aria-label': 'Project name', placeholder: 'New page', value: shownName(p.name),
      oninput: () => { touched = true; nameDirty = true; fit(title); nameLater(); tellCaret(); drawCursors(); },
      onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); title.blur(); if (editor) editor.focus(); } },
      onblur: () => { sendName(); tellCaret(); },
      onfocus: () => tellCaret(), onkeyup: () => tellCaret(), onclick: () => tellCaret(), onselect: () => tellCaret(),
    })
    : h('h1', { class: 'peek-title' }, p.name);
  // The same name, laid out the same way but not visible: a text box can't say where its letters are.
  const mirrorLine = h('div');
  const nameMirror = h('div', { class: 'peek-title name-mirror', 'aria-hidden': 'true' }, mirrorLine);
  const nameCursors = createCursors(nameMirror);
  const fit = (el) => { el.style.height = 'auto'; el.style.height = `${el.scrollHeight}px`; };

  function draw() {
    top.replaceChildren(
      h('button', { class: 'tool', title: 'Full page', 'aria-label': 'Full page', onclick: () => { wrap.classList.toggle('full'); fit(title); } }, icon('expand')),
      h('span', { class: 'grow' }),
      h('span', { class: 'muted small saved' }, savedText),
      hereBox,
      h('button', { class: 'tool', title: 'Copy link', 'aria-label': 'Copy link', onclick: copyLink }, icon('link')),
      h('button', {
        class: `tool ${p.favorite ? 'starred' : ''}`, title: p.favorite ? 'Remove from favorites' : 'Add to favorites', 'aria-label': 'Favorite', 'aria-pressed': String(p.favorite),
        onclick: async () => {
          if (!(await attempt(() => api('PUT', `/projects/${p.id}/favorite`, { on: !p.favorite })))) return;
          p.favorite = !p.favorite;
          draw();
          window.dispatchEvent(new Event('favorites'));
        },
      }, icon('star')),
      h('button', { class: 'tool', title: 'More', 'aria-label': 'More', onclick: more }, icon('more')),
      h('button', { class: 'tool close-card', title: 'Close', 'aria-label': 'Close', onclick: () => closeCard() }, icon('close')));

    head.replaceChildren(...[p.archived && h('div', { class: 'archived-note' }, icon('archive'), h('span', { class: 'grow' }, 'This project is in the archive.'),
      canEdit && h('button', { class: 'btn', onclick: () => save({ archived: false }) }, 'Restore')), p.icon
      ? h(canEdit ? 'button' : 'div', { class: 'page-icon', 'aria-label': 'Icon', onclick: canEdit && pickIcon }, pageIcon(p.icon))
      : canEdit && h('button', { class: 'add-icon', onclick: pickIcon }, icon('smile'), 'Add icon')].filter(Boolean));

    const lead = p.lead_id && person(p.lead_id);
    const rows = [
      ['Task Lead', [lead], (e) => pickPeople(e.currentTarget, 'Task Lead', (u) => u === p.lead_id, (u) => save({ lead_id: u === p.lead_id ? null : u }), true)],
      ['Makers', p.members.map(person), (e) => pickPeople(e.currentTarget, 'Makers', (u) => p.members.includes(u), (u) => save({ members: flip(p.members, u) }))],
    ];
    propsBox.replaceChildren(
      h('div', { class: 'peek-main' },
        h('div', {}, h('div', { class: 'prop-top' }, icon('status'), 'Status'),
          h(canEdit ? 'button' : 'div', { class: 'main-value', onclick: canEdit && pickStage, 'aria-label': 'Status' }, stagePill(p.stage))),
        h('div', {}, h('div', { class: 'prop-top' }, icon('date'), 'Start date'),
          h(canEdit ? 'button' : 'div', { class: 'main-value', onclick: canEdit && pickDates, 'aria-label': 'Dates' }, `${showDate(p.start)} → ${showDate(p.end)}`)),
        p.monthly !== undefined && h('div', {}, h('div', { class: 'prop-top' }, 'Client pays'), payChoice())),
      h('div', { class: 'peek-part' }, h('div', { class: 'part-name' }, 'Properties'),
        rows.map(([label, content, edit]) => h('div', { class: 'peek-prop' },
          h('div', { class: 'prop-label' }, icon('people'), label), value(content, edit, label)))));

    assetsBox.replaceChildren(...[
      h('div', { class: 'part-name' }, icon('assets'), 'Assets'),
      p.assets.length || uploads.length
        ? h('div', { class: 'assets' }, p.assets.map(assetCard),
          uploads.map((u) => h('div', { class: 'asset muted' }, h('div', { class: 'asset-in' }, icon('file'), h('span', { class: 'cut' }, u.name), h('span', { class: 'small' }, `${u.done}%`)))),
          canEdit && h('button', { class: 'asset asset-add', onclick: addAsset, 'aria-label': 'Add a file or link', title: 'Add a file or link' }, icon('plus')))
        : canEdit ? h('button', { class: 'empty-button', onclick: addAsset }, 'Empty') : h('span', { class: 'empty-value pad' }, 'Empty')]);
    drawMaster();

    talk.draw(p.comments, `project/${p.id}`);
  }

  // ---------- assets ----------
  const shortLink = (v) => v.replace(/^https?:\/\/(www\.)?/, '');
  const asLink = (v) => (!v || /^[a-z]+:/i.test(v) ? v : `https://${v}`);
  const pictures = new Map(); // kept, so they don't blink when the card is drawn again
  const picture = (a) => {
    if (!a.picture) return null;
    if (!pictures.has(a.picture)) {
      pictures.set(a.picture, h('img', { alt: '', draggable: false, src: `/api/photos/${a.picture}`, onerror: () => { pictures.set(a.picture, null); draw(); } }));
    }
    return pictures.get(a.picture);
  };
  const address = (a) => a.url || `/api/files/${a.id}`;
  function assetCard(a) {
    const shown = picture(a);
    const box = h('div', { class: `asset ${shown ? 'with-picture' : ''}`, oncontextmenu: (e) => { e.preventDefault(); assetMenu(atMouse(e), box, a); } },
      h('a', {
        class: 'asset-in', href: address(a), target: '_blank', rel: 'noopener noreferrer', draggable: false,
        title: a.bytes === null ? a.name : `${a.name}, ${fileSize(a.bytes)}`,
      }, shown || icon(a.url ? 'link' : 'file'), h('span', { class: 'cut' }, shortLink(a.name))),
      h('button', { class: 'tool', 'aria-label': `More: ${a.name}`, title: 'More', onclick: (e) => assetMenu(e.currentTarget, box, a) }, icon('more')));
    return box;
  }
  function assetMenu(anchor, box, a) {
    const link = (name, label, more) => h('a', { class: 'pop-item', href: address(a), onclick: () => closePop(), ...more }, icon(name), label);
    const drop = async () => took(await api('DELETE', `/assets/${a.id}`));
    pop(anchor, () => h('div', { class: 'pop-list' },
      (a.url || a.picture) && link('relation', 'View original', { target: '_blank', rel: 'noopener noreferrer' }),
      !a.url && link('download', 'Download', { download: a.name }),
      canEdit && h('button', { class: 'pop-item', onclick: () => renameAsset(box, a) }, icon('rename'), 'Rename'),
      canEdit && h('button', {
        class: 'pop-item',
        onclick: () => {
          closePop();
          if (a.url) attempt(drop);
          else dialog({ title: `Delete ${a.name}?`, text: 'The uploaded file is deleted too. It cannot be undone.', action: 'Delete', danger: true, onsubmit: drop });
        },
      }, icon('trash'), 'Delete')), { label: a.name });
  }
  // The ending of a file (.pdf) is shown next to the field and always stays.
  function renameAsset(box, a) {
    const ending = a.url ? '' : /[^.](\.[^.]+)$/.exec(a.name)?.[1] || '';
    const old = a.name === a.url ? '' : a.name.slice(0, a.name.length - ending.length);
    let keep = true;
    const input = h('input', {
      value: old, maxLength: 200, placeholder: a.url ? shortLink(a.url) : 'Name', 'aria-label': 'Name', autocomplete: 'off',
      onkeydown: (e) => { if (e.key === 'Enter') closePop(); if (e.key === 'Escape') keep = false; },
    });
    pop(box, () => h('div', { class: 'rename' }, input, ending && h('span', { class: 'muted' }, ending)), {
      label: 'Rename',
      onClose: async () => {
        const name = input.value.trim();
        if (!keep || name === old || (!name && !a.url)) return;
        await took(await attempt(() => api('PATCH', `/assets/${a.id}`, { name: name && name + ending })));
      },
    });
    input.select();
  }

  // The link to the final exports. While it is being typed, nothing else draws over it.
  let masterOpen = false;
  function drawMaster(edit = false) {
    if (masterOpen) return;
    masterOpen = edit;
    const input = canEdit && (edit || !p.master) && h('input', {
      value: p.master, placeholder: 'Paste a link', 'aria-label': 'Master export drive', inputMode: 'url', autocomplete: 'off', maxLength: 4000,
      onfocus: () => { masterOpen = true; },
      onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); input.blur(); } },
      onpaste: () => { if (!input.value) setTimeout(() => input.blur()); },
      onblur: async () => {
        const master = asLink(input.value.trim());
        if (master !== p.master && !(await save({ master }))) return; // what was typed stays, to correct it
        masterOpen = false;
        drawMaster();
      },
    });
    masterBox.replaceChildren(
      h('div', { class: 'part-name' }, icon('archive'), 'Master export drive'),
      input ? h('div', { class: 'master' }, icon('link'), input)
        : p.master ? h('div', { class: 'master' }, icon('link'),
          h('a', { href: p.master, target: '_blank', rel: 'noopener noreferrer', class: 'cut', title: p.master }, shortLink(p.master)),
          canEdit && h('button', { class: 'tool', title: 'Change the link', 'aria-label': 'Change the master export link', onclick: () => drawMaster(true) }, icon('rename')))
          : h('span', { class: 'empty-value pad' }, 'Empty'));
    if (edit) { input.focus(); input.select(); }
  }

  const uploads = [];
  const upload = (file) => new Promise((done) => {
    const u = { name: file.name, done: 0 };
    uploads.push(u);
    const x = new XMLHttpRequest();
    x.open('POST', `/api/projects/${p.id}/files`);
    x.setRequestHeader('Content-Type', 'application/octet-stream');
    x.setRequestHeader('X-Page', PAGE);
    x.setRequestHeader('X-File-Name', encodeURIComponent(file.name));
    x.upload.onprogress = (e) => { u.done = Math.floor((e.loaded / e.total) * 100); draw(); };
    x.onloadend = async () => {
      uploads.splice(uploads.indexOf(u), 1);
      let answer = {};
      try { answer = JSON.parse(x.responseText); } catch { /* the connection broke */ }
      if (x.status === 200) await took(answer);
      else { toast(answer.error || `Could not upload ${file.name}.`, 'error'); draw(); }
      done();
    };
    x.send(file);
    draw();
  });
  const uploadAll = async (list) => { for (const f of list) await upload(f); };
  const fileInput = h('input', { type: 'file', multiple: true, hidden: true, onchange: () => { uploadAll([...fileInput.files]); fileInput.value = ''; } });
  function addAsset(e) {
    const add = async () => {
      const v = link.value.trim();
      if (!v) return;
      const url = asLink(v);
      if (await took(await attempt(() => api('POST', `/projects/${p.id}/links`, { url })))) closePop();
    };
    const link = h('input', { placeholder: 'Paste a link', 'aria-label': 'Link', onkeydown: (ev) => { if (ev.key === 'Enter') add(); } });
    pop(e.currentTarget, () => [
      h('div', { class: 'row' }, link, h('button', { class: 'btn', onclick: add }, 'Add')),
      h('button', { class: 'pop-item', onclick: () => { closePop(); fileInput.click(); } }, icon('file'), 'Upload files')], { label: 'Assets' });
  }

  // ---------- comments ----------
  const talk = createTalk({
    me,
    post: async (text) => took(await attempt(() => api('POST', `/projects/${p.id}/comments`, { text }))),
    remove: async (cid) => took(await api('DELETE', `/comments/${cid}`)),
  });

  // ---------- the text ----------
  // base is the newest text the app is known to have, and p.rev its number. What is written here goes out
  // a few times a second. When someone else was first, both texts are joined and it goes out again.
  let base = p.body;
  let savedText = '';
  let dirty = false;
  let busy = null;
  let timer = 0;
  let sending = null;
  let unsure = false; // a save got no answer, so it may or may not have arrived
  let waiting = null; // news that came in the middle of a half-written letter
  const showSaved = (t) => { savedText = t; const el = top.querySelector('.saved'); if (el) el.textContent = t; };
  const newBase = (rev, body) => {
    const move = follow(base, body);
    for (const o of others) if (o.caret?.in === 'text') o.caret = { ...o.caret, from: move(o.caret.from), to: move(o.caret.to) };
    base = body;
    p.rev = rev;
  };
  const saved = (rev) => { if (sending && rev === p.rev + 1) newBase(rev, sending); };
  const hearText = (rev, body) => {
    if (rev <= p.rev) return;
    if (!editor) { newBase(rev, body); redrawText(textEl, body); return; }
    if (editor.composing()) { waiting = { rev, body }; return; }
    waiting = null;
    editor.join(base, body, dirty || !!busy, unsure);
    unsure = false;
    newBase(rev, body);
    tellCaret();
  };
  const saveLater = (ms = Math.max(250, JSON.stringify(base).length / 200)) => { timer ||= setTimeout(saveText, ms); };
  // Answers true when it should be sent again right away.
  const sendText = async () => {
    sending = editor.get();
    dirty = false;
    try {
      const { rev } = await api('PUT', `/projects/${p.id}/body`, { rev: p.rev, body: sending, caret: editor.caret() });
      saved(rev);
      unsure = false;
      if (!editor.uploading()) showSaved('');
      return false;
    } catch (e) {
      dirty = true;
      if (e.status === 409) { hearText(e.data.rev, e.data.body); return !waiting; }
      unsure ||= !e.status;
      if (savedText !== 'Not saved') toast(e.message, 'error');
      showSaved('Not saved');
      saveLater(5000);
      return false;
    } finally { sending = null; }
  };
  const saveText = async () => {
    clearTimeout(timer);
    timer = 0;
    while (busy) await busy;
    for (let more = true; more && dirty && !editor.composing();) {
      busy = sendText();
      more = await busy;
      busy = null;
    }
    if (dirty) saveLater();
  };
  const editor = canEdit && createEditor({
    blocks: p.body,
    me,
    name: String(p.id),
    label: 'Project text',
    savePhoto: (file, progress) => savePhoto(p.id, file, progress),
    onUpload: (t) => { touched = true; showSaved(t); },
    onChange: () => {
      touched = true;
      dirty = true;
      if (waiting) hearText(waiting.rev, waiting.body);
      saveLater();
      drawCursors();
    },
    onCaret: () => tellCaret(),
  });
  // Those who can't write can still tick to-dos.
  const tick = async (i, text, done) => {
    const answer = await attempt(() => api('POST', `/projects/${p.id}/tick`, { i, text, done }));
    if (answer) hearText(answer.rev, answer.body); else redrawText(textEl, base);
  };
  const textEl = editor ? editor.el : showText(p.body, { name: String(p.id), onTick: tick });
  const textCursors = createCursors(textEl);
  const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const makeTodos = () => {
    if (editor.composing()) return;
    const { lists, points } = editor.makeTodos();
    toast(points ? `Made ${count(lists, 'to-do list')} with ${count(points, 'point')}. Ctrl+Z takes it back.` : 'No lists found. Points start with 1), 1. or -');
  };
  const todoButton = canEdit && h('button', { class: 'text-tool', title: 'Find the lists in the text and turn them into to-dos', onclick: makeTodos }, icon('todo'), 'Make to-do lists');
  const textBox = h('div', { class: 'peek-text' }, todoButton, textEl, textCursors.el);
  if (editor) editor.hover(textBox);

  // ---------- who else is here ----------
  let others = []; // [{ page, id, name, caret }], with carets as places in base
  const hereBox = h('span', { class: 'here' });
  let frame = 0;
  function drawCursors() {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      const at = (where) => others.filter((o) => o.caret?.in === where).map(({ caret, ...o }) => ({ ...o, from: caret.from, to: caret.to }));
      const inText = at('text');
      const move = inText.length && editor && (dirty || busy) ? follow(base, editor.get()) : (x) => x;
      textCursors.draw(inText.map((o) => ({ ...o, from: move(o.from), to: move(o.to) })));
      mirrorLine.textContent = canEdit ? title.value : p.name;
      nameCursors.draw(at('name'));
    });
  }
  const sizes = new ResizeObserver(drawCursors);
  sizes.observe(textEl);
  window.addEventListener('folded', drawCursors);
  sizes.observe(title);
  const setOthers = (people) => {
    // A cursor that was not moved by its owner has already been moved along with the text here.
    const known = new Map(others.map((o) => [o.page, o]));
    others = people.filter((o) => o.page !== PAGE).map((o) => {
      const told = JSON.stringify(o.caret);
      const old = known.get(o.page);
      return { ...o, told, caret: old?.told === told ? old.caret : o.caret };
    });
    const faces = new Map(others.filter((o) => o.id !== me.id).map((o) => [o.id, o]));
    hereBox.replaceChildren(...[...faces.values()].map((p) => avatar(p)));
    drawCursors();
  };
  // Unsent writing takes the cursor along with it, so it is only sent by itself when all is saved.
  const myCaret = () => {
    if (!canEdit) return null;
    if (document.activeElement !== title) return editor.caret();
    return { in: 'name', from: { i: 0, o: title.selectionStart }, to: { i: 0, o: title.selectionEnd } };
  };
  let caretTimer = 0;
  let lastCaret = 'null';
  const tellHere = async () => {
    lastCaret = JSON.stringify(myCaret());
    const r = await api('POST', '/live/here', { project: p.id, caret: JSON.parse(lastCaret) }).catch(() => null);
    if (r?.rev > p.rev && !busy && current?.id === p.id) await attempt(current.refresh);
  };
  function tellCaret() {
    caretTimer ||= setTimeout(() => {
      caretTimer = 0;
      if (current?.id !== p.id || JSON.stringify(myCaret()) === lastCaret) return;
      if (dirty || busy) tellCaret(); else tellHere();
    }, 120);
  }

  // ---------- putting it together ----------
  const page = h('div', { class: 'peek-page' }, head, h('div', { class: 'name-box' }, title, nameMirror, nameCursors.el), propsBox, assetsBox, masterBox, talk.el, h('hr'), textBox);
  const card = h('article', {
    class: 'peek', role: 'dialog', 'aria-modal': 'true', 'aria-label': p.name, tabIndex: -1,
    ondragover: (e) => { if (canEdit && e.dataTransfer.types.includes('Files')) e.preventDefault(); },
    ondrop: (e) => { if (canEdit && e.dataTransfer.files.length) { e.preventDefault(); uploadAll([...e.dataTransfer.files].filter((f) => !textEl.contains(e.target) || !isPhoto(f))); } },
    onpaste: (e) => { // with nothing being written, a pasted photo goes to the end of the text
      const photos = [...e.clipboardData.files].filter(isPhoto);
      if (!editor || !photos.length || e.target.closest('input, textarea, .text')) return;
      e.preventDefault();
      editor.addPhotos(photos);
    },
  }, top, h('div', { class: 'peek-scroll', onscroll: () => { closePop(); } }, page), fileInput);
  const wrap = h('div', { class: 'peek-wrap', onpointerdown: (e) => { if (e.target === wrap && !popIsOpen()) closeCard(); } }, card, editor && editor.popups);

  const remove = () => {
    closePop();
    for (const t of [timer, nameTimer, caretTimer]) clearTimeout(t);
    cancelAnimationFrame(frame);
    sizes.disconnect();
    window.removeEventListener('folded', drawCursors);
    api('POST', '/live/here', { project: null }).catch(() => {});
    editor?.destroy?.();
    fadeOut(wrap);
    current = null;
    leave();
    window.dispatchEvent(new Event('card'));
    if (before?.isConnected) before.focus({ preventScroll: true });
  };
  current = {
    unsaved: () => editor?.uploading?.() || dirty || !!busy || nameDirty,
    save: () => { sendName(); saveText(); },
    // Answers false when the text could not be saved, and then the card stays.
    async close() {
      closePop();
      if (card.contains(document.activeElement)) document.activeElement.blur(); // leaving the name saves it
      if (canEdit) { await sendName(); await editor.settled(); await saveText(); }
      if (dirty) { toast('The text is not saved yet, so the card stays open.', 'error'); return false; }
      if (current?.id !== p.id) return true;
      const unused = !touched && !uploads.length;
      remove();
      if (unused) { await attempt(() => api('DELETE', `/projects/${p.id}`)); await attempt(async () => onChange?.()); }
      return true;
    },
    async refresh() {
      let news;
      try { news = await Promise.all([api('GET', `/projects/${p.id}`), api('GET', '/projects'), api('GET', '/users')]); } catch (e) {
        if (e.status !== 404 || current?.id !== p.id) throw e;
        dirty = false;
        remove();
        toast('This project was deleted.');
        return;
      }
      const [now, list, people] = news;
      if (current?.id !== p.id) return;
      [projects, users] = [list, new Map(people.map((u) => [u.id, u]))];
      const { rev, body, name, ...rest } = now;
      Object.assign(p, rest);
      if (!nameDirty && !nameBusy) hearName(name);
      unsure ||= !!busy;
      hearText(rev, body);
      drawSoon();
    },
    hear(e) {
      if (e.type === 'open') { tellHere(); refreshSoon(); }
      if (e.project !== p.id) return;
      if (e.type === 'here') setOthers(e.people);
      if (e.type === 'text') {
        if (e.by === PAGE) { saved(e.rev); return; }
        hearText(e.rev, e.body);
        const who = others.find((o) => o.page === e.by);
        if (who && !waiting) Object.assign(who, { caret: e.caret, told: JSON.stringify(e.caret) });
        drawCursors();
      }
      if (e.type === 'change' && e.by !== PAGE) { if (e.name !== undefined) hearName(e.name); refreshSoon(); }
    },
    id: p.id,
  };
  // Several changes in a row are fetched once, and an open menu is left alone until it closes.
  let refreshTimer = 0;
  const refreshSoon = () => { refreshTimer ||= setTimeout(() => { refreshTimer = 0; if (current?.id === p.id) attempt(current.refresh); }, 300); };
  const drawSoon = () => { if (current?.id !== p.id) return; if (popIsOpen()) setTimeout(drawSoon, 400); else draw(); };
  draw();
  document.body.append(wrap);
  window.dispatchEvent(new Event('card'));
  if (canEdit) fit(title);
  if (fresh && canEdit) title.focus(); else card.focus({ preventScroll: true });
  tellHere();
}

export async function newProject({ me, onChange, parent = null, start = parent?.start ?? today(), end }) {
  const made = await attempt(() => api('POST', '/projects', {
    start, end: end || fromDayNumber(dayNumber(start) + 6), parent_id: parent?.id ?? null,
  }));
  if (!made) return;
  await openCard(made.id, { me, onChange, fresh: true });
  await attempt(async () => onChange?.());
}

const fileSize = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1000))} KB`);
