// Corpus loading and retrieval for the reference agents. Each document is a
// markdown file with a small header block (id, title, effective date). Documents
// are cut into paragraph chunks of at most about 500 characters and ranked with
// BM25 over lowercase tokens with a plural s removed. That is deterministic and
// needs no embedding model.
import fs from 'node:fs';
import path from 'node:path';
import { InputError } from '../dataset/schema.js';

const STOP = new Set('a an and are as at be by can do does for from has have how i if in is it its may of on or our the to was what when where which who will with you your'.split(' '));
const CHUNK_CHARS = 500;
const ID_RE = /^[a-z0-9][a-z0-9-]{0,40}$/;

export function tokenize(s) {
  return String(s)
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}.]+/gu, ' ')
    .split(' ')
    .map((t) => t.replace(/^\.+|\.+$/g, ''))
    .filter((t) => t && !STOP.has(t))
    .map((t) => (t.length > 3 && t.endsWith('s') && !t.endsWith('ss') ? t.slice(0, -1) : t));
}

function parseDoc(text, file) {
  const s = text.replace(/\r\n?/g, '\n');
  const m = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(s);
  if (!m) throw new InputError(`corpus file ${path.basename(file)} needs a header block between --- lines`);
  const meta = {};
  for (const line of m[1].split('\n')) {
    const i = line.indexOf(':');
    if (i > 0) meta[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  if (!ID_RE.test(meta.id ?? '')) throw new InputError(`corpus file ${path.basename(file)} needs an id of lowercase letters, digits and -`);
  return { id: meta.id, title: meta.title ?? meta.id, effective: meta.effective ?? null, body: m[2].trim() };
}

function chunkDoc(doc) {
  const paras = doc.body.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  const chunks = [];
  let cur = '';
  for (const p of paras) {
    if (cur && cur.length + p.length + 2 > CHUNK_CHARS) {
      chunks.push(cur);
      cur = '';
    }
    cur = cur ? `${cur}\n\n${p}` : p;
  }
  if (cur) chunks.push(cur);
  return chunks.map((text, i) => ({ id: `${doc.id}#${i + 1}`, doc: doc.id, title: doc.title, effective: doc.effective, text }));
}

/** Load every .md file of a folder as a corpus. */
export function loadCorpus(dir) {
  let names;
  try {
    names = fs.readdirSync(dir).filter((n) => n.endsWith('.md')).sort();
  } catch {
    throw new InputError(`corpus folder not found: ${dir}`);
  }
  if (names.length === 0) throw new InputError(`corpus folder ${dir} has no .md files`);
  const docs = names.map((n) => parseDoc(fs.readFileSync(path.join(dir, n), 'utf8'), n));
  const seen = new Set();
  for (const d of docs) {
    if (seen.has(d.id)) throw new InputError(`corpus has two documents with the id ${d.id}`);
    seen.add(d.id);
  }
  const chunks = docs.flatMap(chunkDoc);
  return buildIndex(chunks);
}

/** BM25 index over chunks (k1 1.5, b 0.75). */
export function buildIndex(chunks) {
  const tokens = chunks.map((c) => tokenize(`${c.title} ${c.text}`));
  const df = new Map();
  for (const ts of tokens) for (const t of new Set(ts)) df.set(t, (df.get(t) ?? 0) + 1);
  const avg = tokens.reduce((s, t) => s + t.length, 0) / Math.max(1, tokens.length);
  const tf = tokens.map((ts) => {
    const m = new Map();
    for (const t of ts) m.set(t, (m.get(t) ?? 0) + 1);
    return m;
  });
  return {
    chunks,
    search(query, k = 4) {
      const q = [...new Set(tokenize(query))];
      const N = chunks.length;
      const scored = chunks.map((c, i) => {
        let s = 0;
        for (const t of q) {
          const f = tf[i].get(t);
          if (!f) continue;
          const n = df.get(t);
          const idf = Math.log(1 + (N - n + 0.5) / (n + 0.5));
          s += (idf * f * 2.5) / (f + 1.5 * (0.25 + (0.75 * tokens[i].length) / avg));
        }
        return { chunk: c, score: s, i };
      });
      return scored
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score || a.i - b.i)
        .slice(0, k)
        .map((x) => x.chunk);
    },
  };
}
