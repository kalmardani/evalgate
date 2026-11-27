#!/usr/bin/env node
// A tiny model free agent that speaks the evalgate target protocol: one JSON
// request per line on stdin, one JSON response per line on stdout. It answers
// with the corpus paragraph that shares the most words with the question. It
// exists to show the protocol and to give the tests a real child process.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const corpus = path.resolve(process.argv[2] ?? path.join(here, '..', 'corpus'));
const words = (s) => new Set(String(s).toLowerCase().match(/[a-z0-9.]+/g) ?? []);

const paragraphs = [];
for (const name of fs.readdirSync(corpus).filter((n) => n.endsWith('.md'))) {
  const text = fs.readFileSync(path.join(corpus, name), 'utf8').replace(/\r\n/g, '\n');
  const id = /\nid: ([a-z0-9-]+)/.exec(`\n${text}`)?.[1] ?? name;
  const body = text.split(/\n---\n/).slice(1).join('\n');
  for (const p of body.split(/\n{2,}/).map((s) => s.trim()).filter(Boolean)) paragraphs.push({ id, text: p, words: words(p) });
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', (line) => {
  if (!line.trim()) return;
  let req;
  try {
    req = JSON.parse(line);
  } catch {
    process.stdout.write(`${JSON.stringify({ id: null, error: 'bad request line' })}\n`);
    return;
  }
  const q = words(typeof req.input === 'string' ? req.input : JSON.stringify(req.input));
  let best = null;
  let bestScore = 0;
  for (const p of paragraphs) {
    let s = 0;
    for (const w of q) if (w.length > 3 && p.words.has(w)) s++;
    if (s > bestScore) {
      best = p;
      bestScore = s;
    }
  }
  const output = best ? `${best.text} [${best.id}]` : 'The documents do not cover this question.';
  process.stdout.write(`${JSON.stringify({ id: req.id, output, citations: best ? [best.id] : [], usage: { input_tokens: 0, output_tokens: 0, cost_usd: 0 } })}\n`);
});
