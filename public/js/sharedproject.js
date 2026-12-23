// One project as the client sees it, behind the link of that project. It only shows, nothing here changes anything.
import { h, showDate, stagePill } from './util.js';
import { icon, pageIcon } from './pop.js';
import { showText } from './editor.js';
import { shortLink } from './assets.js';

// el gets the page, and files is where its files come from.
export function createSharedProject(el, files) {
  let drawn = '';
  const out = { target: '_blank', rel: 'noopener noreferrer' };
  const asset = (a) => {
    const address = a.url || files + a.id;
    return h('div', { class: `asset ${a.picture ? 'with-picture' : ''}` }, h('a', { class: 'asset-in', href: address, title: a.name, ...out },
      a.picture ? h('img', { src: address, alt: '', draggable: false }) : icon(a.url ? 'link' : 'file'), h('span', { class: 'cut' }, shortLink(a.name))));
  };
  const field = (picture, name, value) => h('div', {}, h('div', { class: 'prop-top' }, icon(picture), name), h('div', { class: 'main-value' }, value));
  const part = (picture, name, inside) => h('section', { class: 'peek-part' }, h('div', { class: 'part-name' }, icon(picture), name), inside);
  function draw(p) {
    document.title = `${p.name} · ELMNTL Studio`;
    const at = el.querySelector('.peek-scroll')?.scrollTop ?? 0; // news don't move what is being read
    const scroll = h('div', { class: 'peek-scroll' }, h('main', { class: `peek-page of-project${p.icon ? ' with-icon' : ''}` },
      p.icon && h('div', { class: 'page-icon' }, pageIcon(p.icon)),
      h('h1', { class: 'peek-title' }, p.name),
      h('div', { class: 'peek-main' }, field('status', 'Status', stagePill(p.stage)), field('date', 'Dates', `${showDate(p.start)} → ${showDate(p.end)}`)),
      p.assets.length > 0 && part('assets', 'Assets', h('div', { class: 'assets' }, p.assets.map(asset))),
      p.master && part('archive', 'Master export drive', h('div', { class: 'master' }, icon('link'), h('a', { class: 'cut', href: p.master, title: p.master, ...out }, shortLink(p.master)))),
      p.body.length > 0 && [h('hr'), h('div', { class: 'peek-text' }, showText(p.body, { name: 'share-project' }))]));
    el.replaceChildren(h('div', { class: 'share' }, h('div', { class: 'peek inline' },
      h('div', { class: 'peek-top' }, h('span', { class: 'grow' }), h('img', { class: 'share-logo', src: '/logo.png', alt: 'ELMNTL Studio' })), scroll)));
    scroll.scrollTop = at;
  }
  return {
    show(p) {
      const text = JSON.stringify(p);
      if (text === drawn) return;
      drawn = text;
      draw(p);
    },
    clear: () => { drawn = ''; },
    isShown: () => !!drawn,
  };
}
