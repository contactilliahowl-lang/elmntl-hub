// The project card: opens over the page, like a page in Notion.
import { MONTHS, STAGES, api, attempt, avatar, dayNumber, dialog, fromDayNumber, h, showDate, stagePill, toast, today } from './util.js';
import { COLORS, EMOJI, SHAPE_NAMES, closePop, icon, pageIcon, pop, popIsOpen } from './pop.js';
import { createEditor, showText } from './editor.js';
import { linkify } from './text.js';

let current = null;
export const closeCard = () => current?.close();
export const refreshCard = () => current?.refresh();

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || document.querySelector('dialog[open]')) return;
  if (popIsOpen()) closePop(); else closeCard();
});
window.addEventListener('beforeunload', (e) => { if (current?.unsaved()) { current.save(); e.preventDefault(); } });

// fresh: just made with "New". It goes away again if it's closed without being touched.
export async function openCard(id, { me, onChange, fresh = false }) {
  if (current && !(await current.close())) return;
  const loaded = await attempt(() => Promise.all([api('GET', `/projects/${id}`), api('GET', '/projects'), api('GET', '/users')]));
  if (!loaded || current) return;
  let [p, projects, userList] = loaded;
  let users = new Map(userList.map((u) => [u.id, u]));
  const canEdit = p.can_edit;
  let touched = !fresh;
  let showAll = false;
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
  const pickProjects = (anchor, label, list, isOn, toggle, { single, first } = {}) => {
    let q = '';
    pop(anchor, (redraw) => [
      searchBox('q', 'Search projects', () => q, (v) => { q = v; redraw(); }),
      first,
      h('div', { class: 'pop-list' }, list().filter((x) => x.name.toLowerCase().includes(q.toLowerCase())).slice(0, 60).map((x) => h('button', {
        class: 'pop-item', 'aria-pressed': String(isOn(x)),
        onclick: async () => { await toggle(x); if (single) closePop(); else redraw(); },
      }, pageIcon(x.icon), h('span', { class: 'grow cut' }, x.name), isOn(x) && icon('todo'))))], { label });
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

  const pickType = (e) => {
    let q = '';
    pop(e.currentTarget, (redraw) => {
      const known = [...new Set([...p.type, ...projects.flatMap((x) => x.type)])].sort();
      const name = q.trim();
      const toggle = async (t) => { q = ''; await save({ type: flip(p.type, t) }); redraw(); };
      const isNew = name && !known.some((t) => t.toLowerCase() === name.toLowerCase());
      return [
        searchBox('q', 'Find or create a type', () => q, (v) => { q = v; redraw(); }, () => { if (name) toggle(known.find((t) => t.toLowerCase() === name.toLowerCase()) || name); }),
        h('div', { class: 'pop-list' },
          known.filter((t) => t.toLowerCase().includes(name.toLowerCase())).map((t) => h('button', { class: 'pop-item', 'aria-pressed': String(p.type.includes(t)), onclick: () => toggle(t) },
            h('span', { class: 'tag' }, t), h('span', { class: 'grow' }), p.type.includes(t) && icon('todo'))),
          isNew && h('button', { class: 'pop-item', onclick: () => toggle(name) }, 'Create ', h('span', { class: 'tag' }, name)))];
    }, { label: 'Type' });
  };

  let iconColor = p.icon.startsWith('i:') ? p.icon.split(':')[2] : 'blue';
  const pickIcon = (e) => pop(e.currentTarget, (redraw) => {
    const set = (v) => { closePop(); save({ icon: v }); };
    return h('div', { class: 'icons' },
      h('div', { class: 'swatches' }, Object.entries(COLORS).map(([name, c]) => h('button', {
        class: 'swatch', style: { background: c }, title: name, 'aria-label': name, 'aria-pressed': String(name === iconColor), onclick: () => { iconColor = name; redraw(); },
      }))),
      h('div', { class: 'icon-grid' }, SHAPE_NAMES.map((n) => h('button', { 'aria-label': n, title: n, onclick: () => set(`i:${n}:${iconColor}`) }, pageIcon(`i:${n}:${iconColor}`))),
        EMOJI.map((c) => h('button', { onclick: () => set(`e:${c}`) }, pageIcon(`e:${c}`)))),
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
    canEdit && h('button', {
      class: 'pop-item danger-text',
      onclick: () => {
        closePop();
        const kids = projects.some((x) => x.parent_id === p.id);
        dialog({
          title: `Delete ${p.name}?`,
          text: `This also deletes its text, comments and uploaded files${kids ? ', and its sub-items' : ''}. It cannot be undone.`,
          action: 'Delete',
          danger: true,
          onsubmit: async () => { await api('DELETE', `/projects/${p.id}`); remove(); await attempt(async () => onChange?.()); },
        });
      },
    }, icon('trash'), 'Delete')), { label: 'More' });

  // ---------- parts of the page ----------
  const go = (x) => h('button', { class: 'rel', onclick: () => openCard(x.id, { me, onChange }) }, pageIcon(x.icon), h('span', { class: 'cut' }, x.name));
  const person = (uid) => { const u = users.get(uid); return u && h('span', { class: 'who' }, avatar(u), u.name); };
  const byId = (list) => list.map((i) => projects.find((x) => x.id === i)).filter(Boolean);
  // A value can hold links to other cards. Clicking one opens it, clicking beside it changes the value.
  const value = (content, edit, label) => {
    const inside = content.filter(Boolean);
    const shown = inside.length ? inside : h('span', { class: 'empty-value' }, 'Empty');
    if (!canEdit || !edit) return h('div', { class: 'value' }, shown);
    return h('div', {
      class: 'value can', role: 'button', tabIndex: 0, 'aria-label': `${label}: change`,
      onclick: (e) => { if (!e.target.closest('.rel')) edit(e); },
      onkeydown: (e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); edit(e); } },
    }, shown);
  };

  const top = h('div', { class: 'peek-top' });
  const head = h('div');
  const propsBox = h('div');
  const assetsBox = h('section', { class: 'peek-part' });
  const talkBox = h('section', { class: 'peek-part talk' });

  const title = canEdit
    ? h('textarea', {
      class: 'peek-title', rows: 1, maxLength: 200, 'aria-label': 'Project name', placeholder: 'New page', value: p.name === 'Untitled' ? '' : p.name,
      oninput: () => { touched = true; fit(title); },
      onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); title.blur(); if (editor) editor.focus(); } },
      onchange: () => save({ name: title.value }),
    })
    : h('h1', { class: 'peek-title' }, p.name);
  const fit = (el) => { el.style.height = 'auto'; el.style.height = `${el.scrollHeight}px`; };

  function draw() {
    top.replaceChildren(
      h('button', { class: 'tool', title: 'Full page', 'aria-label': 'Full page', onclick: () => { wrap.classList.toggle('full'); fit(title); } }, icon('expand')),
      h('span', { class: 'grow' }),
      h('span', { class: 'muted small saved' }, savedText),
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

    head.replaceChildren(...[p.icon
      ? h(canEdit ? 'button' : 'div', { class: 'page-icon', 'aria-label': 'Icon', onclick: canEdit && pickIcon }, pageIcon(p.icon))
      : canEdit && h('button', { class: 'add-icon', onclick: pickIcon }, icon('smile'), 'Add icon')].filter(Boolean));

    const lead = p.lead_id && person(p.lead_id);
    const parent = projects.find((x) => x.id === p.parent_id);
    const kids = projects.filter((x) => x.parent_id === p.id);
    const relation = (key, label) => (e) => pickProjects(e.currentTarget, label, () => projects.filter((x) => x.id !== p.id),
      (x) => p[key].includes(x.id), (x) => save({ [key]: flip(p[key], x.id) }));
    const rows = [
      ['people', 'Task Lead', [lead], (e) => pickPeople(e.currentTarget, 'Task Lead', (u) => u === p.lead_id, (u) => save({ lead_id: u === p.lead_id ? null : u }), true)],
      ['people', 'Makers', p.members.map(person), (e) => pickPeople(e.currentTarget, 'Makers', (u) => p.members.includes(u), (u) => save({ members: flip(p.members, u) }))],
      ['list', 'Type', p.type.map((t) => h('span', { class: 'tag' }, t)), pickType],
      ['relation', 'Blocked by', byId(p.blocked_by).map(go), relation('blocked_by', 'Blocked by')],
      ['relation', 'Blocking', byId(p.blocking).map(go), relation('blocking', 'Blocking')],
      !kids.length && ['relation', 'Parent item', [parent && go(parent)], (e) => pickProjects(e.currentTarget, 'Parent item',
        () => projects.filter((x) => !x.parent_id && x.id !== p.id), (x) => x.id === p.parent_id, (x) => save({ parent_id: x.id === p.parent_id ? null : x.id }), { single: true })],
      !p.parent_id && ['relation', 'Sub-item', kids.map(go), (e) => pickProjects(e.currentTarget, 'Sub-item',
        () => projects.filter((x) => x.id !== p.id && (x.parent_id === p.id || (!x.parent_id && !projects.some((k) => k.parent_id === x.id)))),
        (x) => x.parent_id === p.id,
        async (x) => {
          if (await attempt(() => api('PATCH', `/projects/${x.id}`, { parent_id: x.parent_id === p.id ? null : p.id }))) await took(await attempt(() => api('GET', `/projects/${p.id}`)));
        },
        { first: h('button', { class: 'pop-item', onclick: () => { closePop(); newProject({ me, onChange, parent: p }); } }, icon('plus'), 'New sub-item') })],
    ].filter(Boolean);
    const filled = rows.filter(([, label, content]) => label === 'Makers' || content.some(Boolean));
    const hidden = rows.length - filled.length;
    propsBox.replaceChildren(
      h('div', { class: 'peek-main' },
        h('div', {}, h('div', { class: 'prop-top' }, icon('status'), 'Status'),
          h(canEdit ? 'button' : 'div', { class: 'main-value', onclick: canEdit && pickStage, 'aria-label': 'Status' }, stagePill(p.stage))),
        h('div', {}, h('div', { class: 'prop-top' }, icon('date'), 'Start date'),
          h(canEdit ? 'button' : 'div', { class: 'main-value', onclick: canEdit && pickDates, 'aria-label': 'Dates' }, `${showDate(p.start)} → ${showDate(p.end)}`))),
      h('div', { class: 'peek-part' }, h('div', { class: 'part-name' }, 'Properties'),
        (showAll ? rows : filled).map(([ico, label, content, edit]) => h('div', { class: 'peek-prop' },
          h('div', { class: 'prop-label' }, icon(ico), label), value(content, edit, label))),
        hidden > 0 && h('button', { class: 'more-props', onclick: () => { showAll = !showAll; draw(); } }, icon(showAll ? 'up' : 'down'),
          `${showAll ? 'Hide ' : ''}${hidden}${showAll ? '' : ' more'} ${hidden === 1 ? 'property' : 'properties'}`)));

    assetsBox.replaceChildren(...[
      h('div', { class: 'part-name' }, icon('assets'), 'Assets'),
      p.assets.map((a) => h('div', { class: 'asset' },
        h('a', { href: a.url || `/api/files/${a.id}`, target: '_blank', rel: 'noopener noreferrer', class: 'cut' }, icon(a.url ? 'link' : 'file'), h('span', { class: 'cut' }, a.name.replace(/^https?:\/\/(www\.)?/, ''))),
        a.bytes !== null && h('span', { class: 'muted small' }, fileSize(a.bytes)),
        canEdit && h('button', {
          class: 'tool', 'aria-label': `Remove ${a.name}`, title: 'Remove',
          onclick: () => {
            const drop = async () => took(await api('DELETE', `/assets/${a.id}`));
            if (a.url) attempt(drop);
            else dialog({ title: `Delete ${a.name}?`, text: 'The uploaded file is deleted too. It cannot be undone.', action: 'Delete', danger: true, onsubmit: drop });
          },
        }, icon('close')))),
      uploads.map((u) => h('div', { class: 'asset muted' }, icon('file'), h('span', { class: 'cut' }, u.name), h('span', { class: 'small' }, `${u.done}%`))),
      canEdit ? h('button', { class: 'empty-button', onclick: addAsset }, p.assets.length || uploads.length ? '+ Add a file or link' : 'Empty')
        : !p.assets.length && h('span', { class: 'empty-value pad' }, 'Empty')].flat().filter(Boolean));

    talkList.replaceChildren(...p.comments.map((c) => h('div', { class: 'comment' }, avatar({ name: c.user_name }),
      h('div', { class: 'grow' }, h('div', { class: 'comment-top' }, h('b', {}, c.user_name), h('span', { class: 'muted small' }, when(c.created_at)),
        c.can_delete && h('button', {
          class: 'tool', 'aria-label': 'Delete comment', title: 'Delete',
          onclick: () => dialog({ title: 'Delete this comment?', action: 'Delete', danger: true, onsubmit: async () => took(await api('DELETE', `/comments/${c.id}`)) }),
        }, icon('trash'))), showText(commentText(c.text))))));
  }

  // ---------- assets ----------
  const uploads = [];
  const upload = (file) => new Promise((done) => {
    const u = { name: file.name, done: 0 };
    uploads.push(u);
    const x = new XMLHttpRequest();
    x.open('POST', `/api/projects/${p.id}/files`);
    x.setRequestHeader('Content-Type', 'application/octet-stream');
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
      const url = /^[a-z]+:/i.test(v) ? v : `https://${v}`;
      if (await took(await attempt(() => api('POST', `/projects/${p.id}/links`, { url })))) closePop();
    };
    const link = h('input', { placeholder: 'Paste a link', 'aria-label': 'Link', onkeydown: (ev) => { if (ev.key === 'Enter') add(); } });
    pop(e.currentTarget, () => [
      h('div', { class: 'row' }, link, h('button', { class: 'btn', onclick: add }, 'Add')),
      h('button', { class: 'pop-item', onclick: () => { closePop(); fileInput.click(); } }, icon('file'), 'Upload files')], { label: 'Assets' });
  }

  // ---------- comments ----------
  const talkList = h('div', { class: 'comments' });
  const say = async () => {
    const v = write.value.trim();
    if (!v || send.disabled) return;
    send.disabled = true;
    if (await took(await attempt(() => api('POST', `/projects/${p.id}/comments`, { text: v })))) { write.value = ''; fit(write); }
    send.disabled = !write.value.trim();
  };
  const write = h('textarea', {
    rows: 1, placeholder: 'Add a comment...', 'aria-label': 'Add a comment', maxLength: 5000,
    oninput: () => { fit(write); send.disabled = !write.value.trim(); },
    onkeydown: (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); say(); } },
  });
  const send = h('button', { class: 'tool', 'aria-label': 'Send', title: 'Send', disabled: true, onclick: say }, icon('send'));
  talkBox.append(h('div', { class: 'part-name' }, 'Discussions'), talkList, h('div', { class: 'comment-new' }, avatar(me), write, send));

  // ---------- the text ----------
  let savedText = '';
  let dirty = false;
  let busy = null;
  let timer = 0;
  let conflict = false;
  const showSaved = (t) => { savedText = t; const el = top.querySelector('.saved'); if (el) el.textContent = t; };
  const saveText = async () => {
    clearTimeout(timer);
    if (busy) await busy;
    if (!dirty || conflict) return;
    dirty = false;
    busy = api('PUT', `/projects/${p.id}/body`, { rev: p.rev, body: editor.get() }).then((r) => { p.rev = r.rev; showSaved(''); }, (e) => {
      dirty = true;
      if (e.status === 409) { conflict = true; clash.hidden = false; showSaved('Not saved'); return; }
      if (savedText !== 'Not saved') toast(e.message, 'error');
      showSaved('Not saved');
      timer = setTimeout(saveText, 5000);
    });
    await busy;
    busy = null;
  };
  const editor = canEdit && createEditor({
    blocks: p.body,
    label: 'Project text',
    onChange: () => { touched = true; dirty = true; if (!conflict) { showSaved('Saving...'); clearTimeout(timer); timer = setTimeout(saveText, 700); } },
  });
  const settle = async (mine) => {
    const now = await attempt(() => api('GET', `/projects/${p.id}`));
    if (!now) return;
    p.rev = now.rev;
    conflict = false;
    clash.hidden = true;
    if (mine) await saveText(); else { dirty = false; editor.set(now.body); showSaved(''); }
  };
  const clash = h('div', { class: 'clash', hidden: true, role: 'alert' }, h('span', { class: 'grow' }, 'Someone else changed this text while you were writing.'),
    h('button', { class: 'btn', onclick: () => settle(false) }, 'Show theirs'), h('button', { class: 'btn', onclick: () => settle(true) }, 'Keep mine'));
  const textBox = h('div', { class: 'peek-text' }, clash, editor ? editor.el : showText(p.body));

  // ---------- putting it together ----------
  const page = h('div', { class: 'peek-page' }, head, title, propsBox, assetsBox, talkBox, h('hr'), textBox);
  const card = h('article', {
    class: 'peek', role: 'dialog', 'aria-modal': 'true', 'aria-label': p.name, tabIndex: -1,
    ondragover: (e) => { if (canEdit && e.dataTransfer.types.includes('Files')) e.preventDefault(); },
    ondrop: (e) => { if (canEdit && e.dataTransfer.files.length) { e.preventDefault(); uploadAll([...e.dataTransfer.files]); } },
  }, top, h('div', { class: 'peek-scroll', onscroll: () => { closePop(); } }, page), fileInput);
  const wrap = h('div', { class: 'peek-wrap', onpointerdown: (e) => { if (e.target === wrap && !popIsOpen()) closeCard(); } }, card, editor && editor.popups);

  const remove = () => {
    closePop();
    clearTimeout(timer);
    editor?.destroy?.();
    wrap.remove();
    current = null;
    if (/^#\/project\//.test(location.hash)) history.replaceState(null, '', '#/timeline');
    if (before?.isConnected) before.focus({ preventScroll: true });
  };
  current = {
    unsaved: () => dirty || !!busy,
    save: saveText,
    // Answers false when the text could not be saved, and then the card stays.
    async close() {
      closePop();
      if (card.contains(document.activeElement)) document.activeElement.blur(); // leaving the name saves it
      await saveText();
      if (dirty) { toast('The text is not saved yet, so the card stays open.', 'error'); return false; }
      if (current?.id !== p.id) return true;
      const unused = !touched && !uploads.length;
      remove();
      if (unused) { await attempt(() => api('DELETE', `/projects/${p.id}`)); await attempt(async () => onChange?.()); }
      return true;
    },
    async refresh() {
      const [now, list, people] = await Promise.all([api('GET', `/projects/${p.id}`), api('GET', '/projects'), api('GET', '/users')]);
      if (current?.id !== p.id) return;
      [projects, users] = [list, new Map(people.map((u) => [u.id, u]))];
      const { rev, body, ...rest } = now;
      Object.assign(p, rest);
      if (document.activeElement !== title && canEdit) { title.value = p.name === 'Untitled' ? '' : p.name; fit(title); }
      if (rev !== p.rev && !dirty && !busy) { p.rev = rev; if (editor) editor.set(body); else textBox.replaceChildren(showText(body)); }
      if (!popIsOpen()) draw();
    },
    id: p.id,
  };
  draw();
  document.body.append(wrap);
  if (canEdit) fit(title);
  if (fresh && canEdit) title.focus(); else card.focus({ preventScroll: true });
}

export async function newProject({ me, onChange, parent = null, start = today(), end }) {
  const made = await attempt(() => api('POST', '/projects', {
    start: parent ? parent.start : start, end: parent ? parent.end : end || fromDayNumber(dayNumber(start) + 6), parent_id: parent?.id ?? null,
  }));
  if (!made) return;
  await openCard(made.id, { me, onChange, fresh: true });
  await attempt(async () => onChange?.());
}

const commentText = (text) => text.split('\n').map((x) => ({ t: 'p', s: linkify([{ x }]) }));
const fileSize = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1000))} KB`);
const when = (iso) => {
  const min = Math.floor((Date.now() - Date.parse(iso)) / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min}m ago`;
  if (min < 1440) return `${Math.floor(min / 60)}h ago`;
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
};
