// `evalgate lint`. Finds what makes a dataset lie about quality: invalid or
// incomplete cases, duplicates that count one case twice, and leakage, where a
// case in one split (for example the one used to tune prompts) also appears in
// another split (the one used to measure).
import { parseDataset } from './schema.js';
import { normalizeText } from '../scorers/deterministic.js';

const NEAR_DUP = 0.9;
const NEAR_LEAK = 0.8;
const MAX_PAIRWISE = 2000;

const inputText = (c) => normalizeText(typeof c.input === 'string' ? c.input : JSON.stringify(c.input));
const contextText = (c) => (c.context === undefined ? '' : normalizeText(Array.isArray(c.context) ? c.context.join('\n') : c.context));

function shingles(text) {
  const words = text.split(' ').filter(Boolean);
  const set = new Set();
  if (words.length < 3) for (const w of words) set.add(w);
  for (let i = 0; i + 3 <= words.length; i++) set.add(words.slice(i, i + 3).join(' '));
  return set;
}

export function jaccard(a, b) {
  if (a.size === 0 && b.size === 0) return 1;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}

/**
 * @returns {{findings: {level: 'error'|'warning'|'info', code: string, message: string}[], cases: number, splits: object, tags: object}}
 */
export function lintDataset(text) {
  const { cases, errors, lines } = parseDataset(text);
  const findings = errors.map((message) => ({ level: 'error', code: /repeats the id/.test(message) ? 'duplicate_id' : 'schema', message }));
  const lineOf = new Map(cases.map((c, i) => [c.id, lines[i]]));
  const where = (c) => `${c.id} (line ${lineOf.get(c.id)})`;

  const byKey = new Map();
  for (const c of cases) {
    const key = `${inputText(c)}\u0000${contextText(c)}`;
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key).push(c);
  }
  const exactPairs = new Set();
  for (const group of byKey.values()) {
    if (group.length < 2) continue;
    for (let i = 1; i < group.length; i++) {
      const a = group[0];
      const b = group[i];
      exactPairs.add(`${a.id}\u0000${b.id}`);
      if (a.split === b.split) {
        findings.push({ level: 'error', code: 'duplicate', message: `${where(b)} has the same input as ${where(a)} in split ${a.split}` });
      } else {
        findings.push({ level: 'error', code: 'leakage', message: `${where(b)} in split ${b.split} has the same input as ${where(a)} in split ${a.split}` });
      }
    }
  }

  if (cases.length <= MAX_PAIRWISE) {
    const sh = cases.map((c) => shingles(inputText(c)));
    for (let i = 0; i < cases.length; i++) {
      for (let j = i + 1; j < cases.length; j++) {
        const a = cases[i];
        const b = cases[j];
        if (exactPairs.has(`${a.id}\u0000${b.id}`) || exactPairs.has(`${b.id}\u0000${a.id}`)) continue;
        const sim = jaccard(sh[i], sh[j]);
        if (a.split === b.split && sim >= NEAR_DUP) {
          findings.push({ level: 'warning', code: 'near_duplicate', message: `${where(b)} is nearly the same input as ${where(a)} (similarity ${sim.toFixed(2)})` });
        } else if (a.split !== b.split && sim >= NEAR_LEAK) {
          findings.push({ level: 'warning', code: 'near_leakage', message: `${where(b)} in split ${b.split} nearly repeats ${where(a)} in split ${a.split} (similarity ${sim.toFixed(2)})` });
        }
      }
    }
  } else {
    findings.push({ level: 'info', code: 'near_skipped', message: `near duplicate search skipped above ${MAX_PAIRWISE} cases` });
  }

  for (const a of cases) {
    const ans = normalizeText(a.expected ?? '');
    if (ans.length < 20) continue;
    for (const b of cases) {
      if (b.split === a.split) continue;
      if (`${inputText(b)} ${contextText(b)}`.includes(ans)) {
        findings.push({ level: 'warning', code: 'answer_leakage', message: `the expected answer of ${where(a)} (split ${a.split}) appears in the input or context of ${where(b)} (split ${b.split})` });
      }
    }
  }

  for (const c of cases) {
    if (c.tags.length === 0) findings.push({ level: 'warning', code: 'no_tags', message: `${where(c)} has no tags, so it shows up in no per tag score` });
    const judgeOnly = c.scorers.every((s) => s.type === 'judge');
    if (judgeOnly && !c.expected && !c.facts) {
      findings.push({ level: 'warning', code: 'judge_without_reference', message: `${where(c)} is scored by the judge alone and gives it no expected answer or facts` });
    }
  }

  const splits = {};
  const tags = {};
  for (const c of cases) {
    splits[c.split] = (splits[c.split] ?? 0) + 1;
    for (const t of c.tags) tags[t] = (tags[t] ?? 0) + 1;
  }
  if (cases.length > 0 && cases.length < 20) {
    findings.push({ level: 'info', code: 'small', message: `${cases.length} cases. Below about 20 the confidence intervals are too wide to catch most regressions` });
  }
  return { findings, cases: cases.length, splits, tags };
}

export function renderLint(result, file) {
  const out = [`${file}: ${result.cases} valid case(s), splits ${JSON.stringify(result.splits)}`];
  for (const f of result.findings) out.push(`${f.level.padEnd(7)} ${f.code.padEnd(24)} ${f.message}`);
  const e = result.findings.filter((f) => f.level === 'error').length;
  const w = result.findings.filter((f) => f.level === 'warning').length;
  out.push(`${e} error(s), ${w} warning(s)`);
  return `${out.join('\n')}\n`;
}
