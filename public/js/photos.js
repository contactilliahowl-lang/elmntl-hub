// Photos in the page text. A row is a block { t: 'photos', s: [], p: [{ f: file, w, h }] } with up to three side by side.
import { PAGE, fadeOut, h } from './util.js';
import { icon } from './pop.js';

export const IN_ROW = 3;
const GAP = 8;
let source = '/api/photos/';
export const photosFrom = (path) => { source = path; }; // a client's link has its own
const address = (photo) => source + photo.f;

export const isPhoto = (file) => file.type.startsWith('image/') && !file.type.includes('svg');
export const readRow = (json) => {
  try {
    const list = JSON.parse(json);
    const good = Array.isArray(list) && list.length && list.length <= IN_ROW && list.every((x) => /^[0-9a-f]{32}$/.test(x.f) && x.w > 0 && x.h > 0);
    return good ? list.map(({ f, w, h: high }) => ({ f, w, h: high })) : null;
  } catch { return null; }
};

// Splits many photos into rows, never leaving one alone at the end.
export function rowsOf(photos) {
  const rows = [];
  for (let at = 0; at < photos.length;) {
    const left = photos.length - at;
    const n = left === 4 ? 2 : Math.min(IN_ROW, left);
    rows.push({ t: 'photos', s: [], p: photos.slice(at, at + n) });
    at += n;
  }
  return rows;
}

// Photos in a row are equally high, and a row is never higher than it needs to be.
export function drawRow(b, edit) {
  const wide = b.p.reduce((sum, x) => sum + x.w / x.h, 0);
  const most = b.p.length === 1 ? Math.min(b.p[0].w, wide * 420) : wide * 320 + GAP * (b.p.length - 1);
  return h('div', { class: 'b b-photos', data: { t: 'photos', p: JSON.stringify(b.p), ...(b.f ? { f: '1' } : {}) } },
    h('div', { class: 'photo-row', contentEditable: 'false', style: { maxWidth: `${Math.round(most)}px` } },
      b.p.map((x) => h('div', { class: 'photo', draggable: !!edit, style: { flex: `${x.w / x.h} 1 0`, aspectRatio: `${x.w} / ${x.h}` } },
        h('img', { src: address(x), alt: 'Photo' }),
        edit && h('button', { type: 'button', class: 'photo-tool', title: 'Remove', 'aria-label': 'Remove photo', data: { act: 'remove' } }, icon('close')))),
      edit && b.p.length < IN_ROW && h('button', { type: 'button', class: 'photo-tool photo-add', title: 'Add a photo next to it', 'aria-label': 'Add a photo to this row', data: { act: 'add' } }, icon('plus'))));
}

// Shows one photo big. The arrow keys go through all of them.
export function viewPhoto(img, root) {
  const all = [...root.querySelectorAll('.photo img')];
  let at = all.indexOf(img);
  const big = h('img', { src: img.src, alt: 'Photo' });
  const go = (n) => { at = (at + n + all.length) % all.length; big.src = all[at].src; };
  const box = h('dialog', {
    class: 'photo-view', 'aria-label': 'Photo', onclick: () => box.close(), onclose: () => fadeOut(box),
    onkeydown: (e) => { const n = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (n) { e.preventDefault(); go(n); } },
  }, big);
  document.body.append(box);
  box.showModal();
}

const ENDINGS = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' };
// Stores a photo with the project and answers how it is written in the text. progress gets 0 to 100.
export async function savePhoto(project, file, progress) {
  const picture = await createImageBitmap(file).catch(() => {
    throw new Error('This photo could not be read. Save it as JPG or PNG and try again.');
  });
  const { width: w, height: high } = picture;
  let data = file;
  let ending = ENDINGS[file.type];
  if (!ending) { // a kind that not every browser shows
    const canvas = h('canvas', { width: w, height: high });
    canvas.getContext('2d').drawImage(picture, 0, 0);
    data = await new Promise((done) => { canvas.toBlob(done, 'image/png'); });
    ending = 'png';
  }
  picture.close();
  return new Promise((done, fail) => {
    const x = new XMLHttpRequest();
    x.open('POST', `/api/projects/${project}/photos`);
    x.setRequestHeader('Content-Type', 'application/octet-stream');
    x.setRequestHeader('X-Page', PAGE);
    x.setRequestHeader('X-File-Name', `photo.${ending}`);
    x.upload.onprogress = (e) => progress(Math.floor((e.loaded / e.total) * 100));
    x.onloadend = () => {
      let answer = {};
      try { answer = JSON.parse(x.responseText); } catch { /* the connection broke */ }
      if (x.status === 200) done({ f: answer.file, w, h: high });
      else fail(new Error(answer.error || 'The photo could not be uploaded.'));
    };
    x.send(data);
  });
}
