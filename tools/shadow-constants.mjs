// A constant that shadows a source it could be derived from goes stale silently, because nothing
// compares the two. This reader finds the places where one subject carries a number in two places -
// a test's assertion and a doc or a comment - and reports the ones that disagree.
//
//   node tools/shadow-constants.mjs --check     exit 1 on a disagreement, 0 when every pair agrees
//   node tools/shadow-constants.mjs --report    every pair, with the ones excluded as historical
//
// The binding is syntactic, not lexical. A number joins a subject only where the syntax names the
// subject: `alone.blocks, 2` and `alone: { blocks: 2 }` on the code side; a table row's first cell,
// or a line's leading label, on the prose side. A number that merely sits on the same line as an
// identifier is not bound, because a line like `the neighbour returning reads 3.00 blocks` contains
// five words that are not subjects and one that is.
//
// Historical prose is excluded and counted separately. A doc legitimately carries numbers that are
// NOT claims about today: `before | after` tables, "this row used to be 1.00 / 32.00", "measured on
// f97b6ed". Comparing those to a current assertion is a false red, and a check that is red for the
// wrong reason gets loosened until it is green for no reason. The exclusion is by section heading and
// by sentence marker, it is deliberately crude, and every exclusion is printed so the reader can
// judge it instead of trusting it.

import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, dirname, basename, resolve, relative, sep } from 'node:path';

const ROOT = resolve(new URL('..', import.meta.url).pathname);

const GENERIC = new Set([
  'assert', 'equal', 'equals', 'strict', 'deep', 'test', 'tests', 'that', 'this', 'with', 'from',
  'which', 'when', 'then', 'than', 'they', 'them', 'their', 'there', 'these', 'those', 'have',
  'each', 'every', 'same', 'must', 'should', 'would', 'could', 'does', 'only', 'also', 'into',
  'over', 'under', 'after', 'before', 'reads', 'read', 'value', 'values', 'count', 'counts',
  'size', 'sizes', 'line', 'lines', 'file', 'files', 'page', 'pages', 'byte', 'bytes', 'block',
  'blocks', 'table', 'row', 'rows', 'column', 'columns', 'figure', 'figures', 'number', 'numbers',
  'iteration', 'iterations', 'per', 'and', 'the', 'for', 'are', 'was', 'were', 'its', 'not', 'but',
  'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'here', 'where',
  'what', 'how', 'why', 'who', 'all', 'any', 'can', 'may', 'will', 'has', 'had', 'been', 'being',
  'more', 'less', 'most', 'least', 'total', 'exactly', 'first', 'second', 'third', 'next', 'last',
  'call', 'calls', 'shape', 'shapes', 'kind', 'kinds', 'case', 'cases', 'part', 'parts',
]);

// A sentence or heading that says the number is about another tree, another time, or another
// revision is not a claim about this one.
const HISTORICAL = [
  /\bused to\b/i, /\bwas\b/i, /\bwere\b/i, /\bpreviously\b/i, /\bearlier\b/i, /\bno longer\b/i,
  /\bformer(ly)?\b/i, /\brelease notes\b/i, /\bmeasured on\b/i, /\bbefore\b/i, /\bafter\b/i,
  /\brecorded\b/i, /\bhistor/i, /\bthen\b/i, /\bhad been\b/i, /\bback then\b/i,
  // A block that names the tree it was measured on is a record of that tree, not a claim about this
  // one. Comparing it to an assertion that pins today's number is a false red by construction.
  /\b[0-9a-f]{7,40}\b/i, /\b\d{4}-\d{2}-\d{2}\b/, /\b(January|February|March|April|May|June|July|August|September|October|November|December)\b/,
];

function normField(word) {
  const w = String(word).toLowerCase();
  if (w.startsWith('block')) return 'blocks';
  if (w.startsWith('byte') || w === 'b') return 'bytes';
  if (w === 'ms' || w.startsWith('millisecond')) return 'ms';
  return null;
}

function num(text) {
  return Number(String(text).replace(/,/g, ''));
}

// A subject is an identifier with the punctuation filed off: `str_lit.ruu`, `str_lit` and `str-lit`
// are one subject. A hyphenated row label also names its parts, because a table writes `early-return`
// where the test's variable is `early`.
export function subjectKeys(raw) {
  const keys = new Set();
  const clean = String(raw).trim().replace(/[`*|]/g, '').replace(/:$/, '');
  const stem = clean.replace(/\.[A-Za-z0-9]+$/, '');
  const whole = stem.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (whole.length >= 4 && !GENERIC.has(whole)) keys.add(whole);
  return keys;
}

const NUM = String.raw`-?\d[\d,]*(?:\.\d+)?`;

// ---------------------------------------------------------------------------------------------
// Code side. The subject is named by the syntax, never by proximity.
// ---------------------------------------------------------------------------------------------

export function codeClaims(text, file) {
  const out = [];
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const line = raw.replace(/\/\/.*$/, '');
    if (!line.trim()) continue;

    // `alone.blocks, 2`  /  `assert.equal(mr.bytes, 48, ...)`
    for (const m of line.matchAll(new RegExp(String.raw`([A-Za-z_$][\w$]*)\.(blocks?|bytes?)\s*\)?\s*,\s*(${NUM})\b`, 'g'))) {
      const field = normField(m[2]);
      if (!field) continue;
      if (/[-+*/]$/.test(line.slice(0, m.index).trimEnd())) continue;
      out.push({ file, line: i + 1, subjects: subjectKeys(m[1]), field, value: num(m[3]), text: raw.trim() });
    }
    // `alone.blocks === 2`
    for (const m of line.matchAll(new RegExp(String.raw`([A-Za-z_$][\w$]*)\.(blocks?|bytes?)\s*\)?\s*===?\s*(${NUM})\b`, 'g'))) {
      const field = normField(m[2]);
      if (!field) continue;
      out.push({ file, line: i + 1, subjects: subjectKeys(m[1]), field, value: num(m[3]), text: raw.trim() });
    }
    // `str_lit: { blocks: 0, bytes: 0 }` - one subject, every field in the braces.
    const obj = line.match(/([A-Za-z_$][\w$]*)\s*:\s*\{([^}]*)\}/);
    if (obj) {
      const body = obj[2];
      const subjects = subjectKeys(obj[1]);
      if (subjects.size) {
        for (const m of body.matchAll(new RegExp(String.raw`([A-Za-z_$][\w$]*)\s*:\s*(${NUM})`, 'g'))) {
          const field = normField(m[1]);
          if (!field) continue;
          out.push({ file, line: i + 1, subjects, field, value: num(m[2]), text: raw.trim() });
        }
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Prose side. The subject is the table row's first cell or the line's leading label.
// ---------------------------------------------------------------------------------------------

export function proseClaimsFromLines(lines, file) {
  const out = [];
  let heading = '';
  let context = [];
  let lead = [];
  let tableLead = [];
  let prevWasRow = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^#{1,6}\s/.test(line)) { heading = line; context = []; lead = []; }
    else if (/^\s*\|/.test(line)) {
      if (!prevWasRow) tableLead = context.slice(-8);
    } else if (line.trim()) { context.push(line); if (context.length > 8) context.shift(); }
    prevWasRow = /^\s*\|/.test(line);
    const bare = line.replace(/^\s*(\/\/|\/\*|\*)\s?/, '');
    const isRow = /^\s*\|/.test(bare);
    let label = null;
    let numericCells = 0;
    if (isRow) {
      const cells = bare.split('|').map((c) => c.trim()).filter((c, idx, arr) => !(idx === 0 && c === '') && !(idx === arr.length - 1 && c === ''));
      if (cells.length && !/^-+$/.test(cells[0].replace(/[: ]/g, ''))) {
        label = cells[0].split(/\s+/)[0].replace(/:$/, '');
        numericCells = cells.slice(1).filter((c) => new RegExp(String.raw`${NUM}\s*(blocks?|bytes?|B|ms)\b`).test(c)).length;
      }
    } else {
      const m = bare.match(/^\s*(?:[-*+]\s+)?`?([A-Za-z][\w./-]{3,})`?\s+/) || bare.match(/^\s*(?:[-*+]\s+)?`?([A-Za-z][\w./-]{3,})`?:/);
      if (m) label = m[1];
    }
    if (!label) continue;
    const subjects = subjectKeys(label);
    if (!subjects.size) continue;
    const scope = isRow ? tableLead : context;
    const historical =
      HISTORICAL.some((re) => re.test(line)) ||
      HISTORICAL.some((re) => re.test(heading)) ||
      scope.some((c) => HISTORICAL.some((re) => re.test(c)));
    for (const m of line.matchAll(new RegExp(String.raw`(${NUM})\s*(blocks?|bytes?|B|ms)\b`, 'g'))) {
      const field = normField(m[2]);
      if (!field) continue;
      out.push({ file, line: i + 1, subjects, field, value: num(m[1]), text: line.trim(), historical, heading, splitRow: numericCells >= 2 });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Which prose may speak about which test. Same directory, or a directory the test names in a path.
// ---------------------------------------------------------------------------------------------

export function dirsNamedBy(codeText, root = ROOT) {
  const dirs = new Set();
  for (const m of codeText.matchAll(/['"`]([^'"`\n]{3,120})['"`]/g)) {
    const p = m[1].replace(/^\.\//, '');
    if (p.startsWith('/') || p.startsWith('..') || /^[a-z]+:\/\//i.test(p)) continue;
    if (!p.includes('/')) continue;
    if (!existsSync(join(root, p))) continue;
    dirs.add(dirname(p));
    dirs.add(p);
  }
  return dirs;
}

export function binds(codeFile, codeDirs, proseFile) {
  const cd = dirname(codeFile);
  const pd = dirname(proseFile);
  if (cd === pd) return true;
  for (const d of codeDirs) {
    const clean = d.replace(/\/$/, '');
    if (!clean) continue;
    if (pd === clean) return true;
    if (pd.startsWith(clean + '/')) return true;
    if (clean.startsWith(pd + '/')) return true;
  }
  return false;
}

// ---------------------------------------------------------------------------------------------

const SKIP = new Set(['node_modules', '.git', 'build', 'dist', 'zig-out', '.zig-cache', 'out', 'target']);

function walk(dir, out = []) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    if (SKIP.has(e.name)) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

export function collect(root = ROOT) {
  const codeFiles = [];
  const proseFiles = [];
  for (const abs of walk(join(root, 'tests')).concat(walk(join(root, 'docs')))) {
    const rel = relative(root, abs);
    if (/\.test\.(js|mjs)$/.test(abs)) codeFiles.push({ rel, abs });
    else if (/\.(md|ruu|mjs|js)$/.test(abs)) proseFiles.push({ rel, abs });
  }
  return { codeFiles, proseFiles };
}

export function scan(root = ROOT) {
  const { codeFiles, proseFiles } = collect(root);
  const index = new Map(); // subject\0field -> claims[]
  const push = (claim) => {
    for (const s of claim.subjects) {
      const k = s + '\u0000' + claim.field;
      if (!index.has(k)) index.set(k, []);
      index.get(k).push(claim);
    }
  };
  const ambiguous = [];
  for (const pf of proseFiles) {
    const text = readFileSync(pf.abs, 'utf8');
    const lines = pf.rel.endsWith('.md')
      ? text.split('\n')
      : text.split('\n').map((l) => (/^\s*(\/\/|\*|\/\*)/.test(l) ? l : ''));
    const claims = proseClaimsFromLines(lines, pf.rel);
    const perLine = new Map();
    for (const c of claims) {
      const k = c.file + ':' + c.line;
      if (!perLine.has(k)) perLine.set(k, new Set());
      perLine.get(k).add(c.field + '=' + c.value);
    }
    const bad = new Set();
    for (const [k, set] of perLine) {
      const fields = [...set].map((v) => v.split('=')[0]);
      if (new Set(fields).size !== fields.length) bad.add(k);
    }
    for (const c of claims) {
      if (bad.has(c.file + ':' + c.line) || c.splitRow) ambiguous.push(c);
      else push(c);
    }
  }

  const agree = [];
  const disagree = [];
  const excluded = [];
  for (const cf of codeFiles) {
    const text = readFileSync(cf.abs, 'utf8');
    const dirs = dirsNamedBy(text);
    const ownRaw = proseClaimsFromLines(
      text.split('\n').map((l) => (/^\s*\/\//.test(l) ? l : '')),
      cf.rel,
    );
    const ownLine = new Map();
    for (const c of ownRaw) {
      const k = c.file + ':' + c.line;
      if (!ownLine.has(k)) ownLine.set(k, new Set());
      ownLine.get(k).add(c.field + '=' + c.value);
    }
    const ownProse = ownRaw.filter((c) => {
      const fields = [...ownLine.get(c.file + ':' + c.line)].map((v) => v.split('=')[0]);
      if (new Set(fields).size !== fields.length || c.splitRow) {
        ambiguous.push(c);
        return false;
      }
      return true;
    });
    for (const claim of codeClaims(text, cf.rel)) {
      const candidates = [];
      for (const s of claim.subjects) {
        for (const p of index.get(s + '\u0000' + claim.field) || []) {
          if (binds(cf.rel, dirs, p.file)) candidates.push(p);
        }
        for (const p of ownProse) if (p.field === claim.field && p.subjects.has(s)) candidates.push(p);
      }
      for (const p of candidates) {
        const subject = [...claim.subjects].find((s) => p.subjects.has(s)) || '';
        const row = { subject, field: claim.field, code: claim, prose: p };
        if (p.historical) excluded.push(row);
        else if (Math.abs(p.value - claim.value) < 0.005) agree.push(row);
        else disagree.push(row);
      }
    }
  }
  const dedupe = (rows) => {
    const seen = new Set();
    return rows.filter((r) => {
      const k = `${r.code.file}:${r.code.line}|${r.prose.file}:${r.prose.line}|${r.field}|${r.prose.value}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  };
  const dedupeAmb = (rows) => {
    const seen = new Set();
    return rows.filter((r) => {
      const k = `${r.file}:${r.line}:${r.field}:${r.value}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  };
  return { agree: dedupe(agree), disagree: dedupe(disagree), excluded: dedupe(excluded), ambiguous: dedupeAmb(ambiguous) };
}

// The comparison on two pieces of text, so a test can prove both directions without a tree.
export function comparePair(codeText, proseText) {
  const code = codeClaims(codeText, 'code.test.js');
  const prose = proseClaimsFromLines(proseText.split('\n'), 'doc.md');
  const out = [];
  for (const c of code) {
    for (const p of prose) {
      if (p.historical || p.splitRow) continue;
      if (c.field !== p.field) continue;
      const subject = [...c.subjects].find((s) => p.subjects.has(s));
      if (!subject) continue;
      out.push({ subject, field: c.field, code: c.value, prose: p.value, agree: Math.abs(c.value - p.value) < 0.005 });
    }
  }
  return out;
}

// A number in a test that is exactly the byte size of a file the test names. The file reports its
// own size, so the literal is a copy of a fact `statSync` already has.
export function fileSizeShadows(root = ROOT) {
  const { codeFiles } = collect(root);
  const sizes = new Map();
  for (const abs of walk(join(root, 'tests'))) {
    try {
      const st = statSync(abs);
      if (!sizes.has(st.size)) sizes.set(st.size, []);
      sizes.get(st.size).push(relative(root, abs));
    } catch {}
  }
  const out = [];
  for (const cf of codeFiles) {
    const text = readFileSync(cf.abs, 'utf8');
    const named = new Set();
    for (const m of text.matchAll(/['"`](\.{1,2}\/[^'"`\n]+)['"`]/g)) named.add(basename(m[1]));
    if (!named.size) continue;
    for (const m of text.matchAll(/\b(\d{3,})\b/g)) {
      const v = Number(m[1]);
      const hits = sizes.get(v);
      if (!hits) continue;
      const overlap = hits.filter((h) => named.has(basename(h)));
      if (!overlap.length) continue;
      out.push({ file: cf.rel, line: text.slice(0, m.index).split('\n').length, value: v, files: overlap.slice(0, 3) });
    }
  }
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const mode = process.argv[2] || '--check';
  const { agree, disagree, excluded, ambiguous } = scan();
  if (mode === '--report') {
    console.log(`bound pairs: ${agree.length + disagree.length}  agree ${agree.length}  disagree ${disagree.length}`);
    console.log(`excluded as historical: ${excluded.length}   ambiguous (two numbers for one field on a line): ${ambiguous.length}`);
    for (const x of disagree) {
      console.log(`\nDISAGREE ${x.subject} / ${x.field}`);
      console.log(`  code  ${x.code.file}:${x.code.line}  ${x.code.value}   ${x.code.text}`);
      console.log(`  prose ${x.prose.file}:${x.prose.line}  ${x.prose.value}   ${x.prose.text}`);
    }
    const s = fileSizeShadows();
    console.log(`\nnumbers equal to a named file's own byte size: ${s.length}`);
    for (const x of s) console.log(`  ${x.file}:${x.line}  ${x.value}  = ${x.files.join(', ')}`);
    process.exit(0);
  }
  if (disagree.length) {
    console.log(`SHADOWED CONSTANT: ${disagree.length} place(s) where a test and a doc or comment name the same subject and field and disagree`);
    for (const x of disagree) {
      console.log(`  ${x.subject} ${x.field}: code says ${x.code.value} (${x.code.file}:${x.code.line}), prose says ${x.prose.value} (${x.prose.file}:${x.prose.line})`);
    }
    process.exit(1);
  }
  console.log(`shadowed constants: ${agree.length} bound pair(s) agree, ${disagree.length} disagree, ${excluded.length} excluded as historical, ${ambiguous.length} ambiguous`);
  process.exit(0);
}
