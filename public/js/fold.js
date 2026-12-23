// Foldable sections. The lines in a section have f and come right under its name.
// What is folded is remembered on this device only, so folding something never changes what others see.
import { textOf } from './text.js';

export function sectionEnd(blocks, i) {
  while (blocks[i + 1]?.f) i++;
  return i;
}
// Puts right which lines are in a section, after lines were added, moved or taken out.
export function settleSections(blocks) {
  let inside = false;
  for (const [i, b] of blocks.entries()) {
    if (b.t === 'fold') { inside = true; delete b.f; continue; }
    if (!inside) { delete b.f; continue; }
    if (b.f) continue;
    // A new line between lines of a section is in it too.
    const next = blocks.slice(i + 1).find((x) => x.f || x.t === 'fold');
    if (next?.f) b.f = 1; else inside = false;
  }
}

export function createFolds(name) {
  const key = `folded ${name}`;
  let closed;
  try { closed = new Set(JSON.parse(localStorage.getItem(key)) || []); } catch { closed = new Set(); }
  const keep = () => { if (closed.size) localStorage.setItem(key, JSON.stringify([...closed])); else localStorage.removeItem(key); };
  // Sections are known by their name. The second one with the same name counts apart.
  const idOf = (blocks, i) => {
    const text = textOf(blocks[i].s);
    return `${blocks.slice(0, i).filter((b) => b.t === 'fold' && textOf(b.s) === text).length} ${text}`;
  };
  const closedAt = (blocks, i) => blocks[i]?.t === 'fold' && closed.has(idOf(blocks, i));
  const set = (blocks, i, on) => { const id = idOf(blocks, i); if (on) closed.add(id); else closed.delete(id); keep(); };
  return {
    closedAt,
    toggle: (blocks, i) => set(blocks, i, !closedAt(blocks, i)),
    // Opens the section line i is in. Answers whether it was closed.
    reveal(blocks, i) {
      let k = i;
      while (blocks[k]?.f) k--;
      if (k === i || !closedAt(blocks, k)) return false;
      set(blocks, k, false);
      return true;
    },
    // A folded section stays folded while its name is changed.
    renamed(blocks, i, change) { const was = closedAt(blocks, i); if (was) set(blocks, i, false); change(); if (was) set(blocks, i, true); },
    apply(root, blocks) {
      let [inside, away] = [false, false];
      for (const [i, el] of [...root.childNodes].entries()) {
        const b = blocks[i];
        if (!b || !el.classList) return;
        if (b.t === 'fold') { inside = true; away = closedAt(blocks, i); el.classList.toggle('closed', away); el.classList.remove('in-fold', 'away'); continue; }
        if (!b.f) [inside, away] = [false, false];
        el.classList.toggle('in-fold', inside);
        el.classList.toggle('away', away);
      }
    },
  };
}
