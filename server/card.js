// The project card's page text and files.
import { randomBytes } from 'node:crypto';
import { createReadStream, createWriteStream, mkdirSync } from 'node:fs';
import { rename, rm, stat } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';

const BLOCKS = ['p', 'h1', 'h2', 'h3', 'h4', 'ul', 'ol', 'todo', 'quote'];
const MARKS = ['b', 'i', 'u', 's', 'c', 'o'];

// Only web and mail addresses, so a link can never run code.
export function safeLink(v) {
  if (typeof v !== 'string' || v.length > 4000) return null;
  try {
    const u = new URL(v);
    return ['http:', 'https:', 'mailto:'].includes(u.protocol) ? u.href : null;
  } catch { return null; }
}

// Page text is a list of blocks, each with styled pieces of text: [{ t: 'h1', s: [{ x: 'Hi', b: 1 }] }].
// It is rebuilt from the known parts only. Returns null when it isn't page text.
export function cleanBody(v) {
  if (!Array.isArray(v) || v.length > 5000) return null;
  const out = [];
  for (const block of v) {
    if (block?.t === 'photos') {
      const good = Array.isArray(block.p) && block.p.length > 0 && block.p.length <= 3
        && block.p.every((x) => /^[0-9a-f]{32}$/.test(x?.f) && [x.w, x.h].every((n) => Number.isInteger(n) && n > 0 && n < 100_000));
      if (!good) return null;
      out.push({ t: 'photos', s: [], p: block.p.map(({ f, w, h }) => ({ f, w, h })) });
      continue;
    }
    if (!block || !BLOCKS.includes(block.t) || !Array.isArray(block.s)) return null;
    const spans = [];
    for (const span of block.s) {
      if (!span || typeof span.x !== 'string') return null;
      const clean = { x: span.x };
      for (const m of MARKS) if (span[m]) clean[m] = 1;
      if (span.a !== undefined) {
        const link = safeLink(span.a);
        if (link) clean.a = link; else delete clean.o;
      }
      if (clean.x) spans.push(clean);
    }
    out.push({ t: block.t, s: spans, ...(block.t === 'todo' && block.d ? { d: 1 } : {}) });
  }
  return out;
}

export const notesToBody = (notes) =>
  (notes.trim() ? notes.trimEnd().split(/\r?\n/).map((x) => ({ t: 'p', s: x ? [{ x }] : [] })) : []);

const IMAGES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' };

export const isImage = (name) => extname(name).toLowerCase() in IMAGES;

export function createFiles(dir) {
  mkdirSync(dir, { recursive: true });
  return {
    // Stops and leaves nothing behind when it's over the limit or the connection breaks.
    async save(req, max) {
      const id = randomBytes(16).toString('hex');
      const part = join(dir, `${id}.part`);
      let bytes = 0;
      try {
        await pipeline(req, async function* count(source) {
          for await (const c of source) {
            bytes += c.length;
            if (bytes > max) throw Object.assign(new Error('too big'), { tooBig: true });
            yield c;
          }
        }, createWriteStream(part, { flags: 'wx' }));
        await rename(part, join(dir, id));
      } catch (e) {
        await rm(part, { force: true });
        throw e;
      }
      return { id, bytes };
    },
    // Pictures open in the browser. Everything else is only ever downloaded, never run as a page.
    async send(res, asset) {
      const file = join(dir, asset.file);
      const { size } = await stat(file);
      const image = IMAGES[extname(asset.name).toLowerCase()];
      res.setHeader('Content-Type', image || 'application/octet-stream');
      res.setHeader('Content-Length', size);
      res.setHeader('Content-Disposition',
        `${image ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(asset.name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}`);
      await pipeline(createReadStream(file), res).catch(() => {}); // (they closed the tab)
    },
    remove: (names) => Promise.all(names.map((n) => rm(join(dir, n), { force: true }).catch(() => {}))),
  };
}
