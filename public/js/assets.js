// Links and files of a page: a project, a meeting or a client.
import { PAGE, api, attempt, dialog, h, toast } from './util.js';
import { atMouse, closePop, icon, pop } from './pop.js';

export const shortLink = (v) => v.replace(/^https?:\/\/(www\.)?/, '');
export const asLink = (v) => (!v || /^[a-z]+:/i.test(v) ? v : `https://${v}`);
export const fileSize = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1000))} KB`);

let sending = 0; // files on their way, in the whole page
addEventListener('beforeunload', (e) => { if (sending) e.preventDefault(); });
// Uploads files one after another. uploads holds those that are on their way: { name, size, done }.
export function createUploads({ to, took, draw, most, mostSaid }) {
  const uploads = [];
  const upload = (file, u) => new Promise((done) => {
    const x = new XMLHttpRequest();
    x.open('POST', to);
    x.setRequestHeader('Content-Type', 'application/octet-stream');
    x.setRequestHeader('X-Page', PAGE);
    x.setRequestHeader('X-File-Name', encodeURIComponent(file.name));
    x.upload.onprogress = (e) => { u.done = Math.floor((e.loaded / e.total) * 100); draw(); };
    x.onloadend = async () => {
      sending--;
      uploads.splice(uploads.indexOf(u), 1);
      let answer = {};
      try { answer = JSON.parse(x.responseText); } catch { /* the connection broke */ }
      u.ok = x.status === 200;
      u.over = true;
      if (u.ok) await took(answer);
      else { toast(answer.error || `Could not upload ${file.name}.`, 'error'); draw(); }
      done();
    };
    x.send(file);
  });
  const uploadAll = async (list) => {
    const all = list.filter((f) => {
      if (most && f.size > most) { toast(`${f.name} is over ${mostSaid}.`, 'error'); return false; }
      return true;
    }).map((file) => [file, { name: file.name, size: file.size, done: 0 }]);
    sending += all.length;
    uploads.push(...all.map(([, u]) => u));
    draw();
    for (const [file, u] of all) await upload(file, u);
  };
  return { uploads, uploadAll };
}

export const teamOnly = () => h('span', { class: 'team-only', title: 'Hidden from the client' }, 'Team only');

// p is the page, kept up to date by took(answer), and draw shows it anew.
export function createAssets({ p, took, draw, canEdit }) {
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
      }, shown || icon(a.url ? 'link' : 'file'), h('span', { class: 'cut' }, shortLink(a.name)), a.team_only && teamOnly()),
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
      canEdit && a.url && h('button', { class: 'pop-item', onclick: () => editLink(box, a) }, icon('link'), 'Edit link'),
      canEdit && ['client', 'project'].includes(p.kind) && h('button', { class: 'pop-item', onclick: () => { closePop(); attempt(async () => took(await api('PATCH', `/assets/${a.id}`, { team_only: !a.team_only }))); } },
        icon('people'), a.team_only ? 'Show to the client' : 'Hide from the client'),
      canEdit && h('button', {
        class: 'pop-item',
        onclick: () => {
          closePop();
          if (a.url) attempt(drop);
          else dialog({ title: `Delete ${a.name}?`, text: 'The uploaded file is deleted too. It cannot be undone.', action: 'Delete', danger: true, onsubmit: drop });
        },
      }, icon('trash'), 'Delete')), { label: a.name });
  }
  // A wrong address keeps the field open, so it can be put right.
  function editLink(box, a) {
    const save = async () => {
      const url = asLink(input.value.trim());
      if (!url || url === a.url) { closePop(); return; }
      if (await took(await attempt(() => api('PATCH', `/assets/${a.id}`, { url })))) closePop();
    };
    const input = h('input', { value: a.url, 'aria-label': 'Link', autocomplete: 'off', onkeydown: (e) => { if (e.key === 'Enter') save(); } });
    pop(box, () => h('div', { class: 'row' }, input, h('button', { class: 'btn', onclick: save }, 'Save')), { label: 'Edit link' });
    input.select();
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

  const { uploads, uploadAll } = createUploads({ to: `/api/projects/${p.id}/files`, took, draw });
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
  const waiting = () => uploads.map((u) => h('div', { class: 'asset muted' }, h('div', { class: 'asset-in' }, icon('file'), h('span', { class: 'cut' }, u.name), h('span', { class: 'small' }, `${u.done}%`))));
  return { card: assetCard, menu: assetMenu, menuAt: (e, box, a) => assetMenu(atMouse(e), box, a), add: addAsset, input: fileInput, uploads, uploadAll, waiting };
}
