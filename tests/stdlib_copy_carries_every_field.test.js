// A copy-shaped function must carry every field of the struct it returns.
//
// THE CLASS, from the defect this file exists for: glyphatlas::translated_copy built its result with
// `paths::new()` and then pushed the four vectors, never touching `open`, `cx` or `cy`. The copy of a
// CLOSED subpath therefore came back looking unfinished, and a later line_to on it started a new
// subpath instead of continuing the one that was there - in the drawing path, on every machine, with no
// error. The shapedraw mask copy had the same shape. Both were fixed by giving paths a `copy` that
// cannot be partial; this test is what stops the next one.
//
// THE RULE, narrow on purpose: a function whose NAME says it copies (copy, clone, dup, translated,
// mirror, snapshot, with_) and whose return type is a struct defined in the same module must mention
// every one of that struct's fields, either as `.field` or as `field:` in a literal - UNLESS it uses the
// whole-struct copy, `var o = <a parameter>;`, which carries every field by construction and cannot go
// stale when the struct grows. That second form is the one to reach for: kit::with_image and its
// neighbours already use it, and they are why this file does not fire on eighteen of their fields.
//
// What it deliberately does not do: judge constructors (a `new` sets what it sets), or functions that
// read some fields of a parameter and return something else. A heuristic that fires on those would be
// turned off within a week, which is the same argument the tz table guard is built on.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');

const SOURCES = [
  ...readdirSync(join(root, 'compiler', 'stdruu')).filter((f) => f.endsWith('.ruu')).map((f) => join('compiler', 'stdruu', f)),
  ...readdirSync(join(root, 'engine', 'gpu')).filter((f) => f.endsWith('.ruu')).map((f) => join('engine', 'gpu', f)),
];

// A struct's fields, skipping generic structs: their field lists carry function types whose arrows and
// commas defeat a line-level split, and none of them is copied field by field anyway.
function structsIn(src) {
  const out = new Map();
  const re = /(?:^|\n)(?:pub )?struct (\w+)(<[^>\n]*>)? \{\n([\s\S]*?)\n\}/g;
  let m;
  while ((m = re.exec(src))) {
    if (m[2]) continue;
    const body = m[3].replace(/\/\/[^\n]*/g, '');
    const fields = [];
    let depth = 0;
    let cur = '';
    for (const ch of body) {
      if (ch === '<' || ch === '(' || ch === '[') depth++;
      else if (ch === '>' || ch === ')' || ch === ']') depth--;
      if (ch === ',' && depth === 0) { fields.push(cur); cur = ''; } else cur += ch;
    }
    if (cur.trim()) fields.push(cur);
    const names = fields.map((p) => /^\s*(?:pub\s+)?(\w+)\s*:/.exec(p)).filter(Boolean).map((x) => x[1]);
    if (names.length) out.set(m[1], names);
  }
  return out;
}

// Every function in the file: name, declared return type and body.
function functionsIn(src) {
  const out = [];
  const re = /(?:^|\n)(?:pub )?fn (\w+)(?:<[^>\n]*>)?\(([^)]*)\)(?: -> ([^{\n]+))?[ \t]*\{/g;
  let m;
  while ((m = re.exec(src))) {
    const start = src.indexOf('{', m.index + m[0].length - 1);
    let depth = 0;
    let i = start;
    for (; i < src.length; i++) {
      if (src[i] === '{') depth++;
      else if (src[i] === '}') { depth--; if (depth === 0) break; }
    }
    out.push({ name: m[1], params: m[2], ret: (m[3] || '').trim(), body: src.slice(start, i + 1), line: src.slice(0, m.index).split('\n').length });
  }
  return out;
}

const COPY_NAME = /copy|clone|dup|translated|mirror|snapshot|with_/i;

// Structs across the whole tree, because the copy that started this file lived in glyphatlas and the
// struct lived in paths: a same-module rule would have missed the exact case it exists for.
const ALL = new Map();
for (const rel of SOURCES) {
  const mod = rel.split('/').pop().replace(/\.ruu$/, '');
  for (const [name, fields] of structsIn(readFileSync(join(root, rel), 'utf8'))) {
    if (!ALL.has(name)) ALL.set(name, []);
    ALL.get(name).push({ mod, rel, fields });
  }
}

// The struct a return type names: `paths::Path` picks paths' Path, a bare name is used only when one
// module defines it. An ambiguous bare name is skipped rather than guessed at.
function resolveStruct(ret) {
  const q = /([a-z_0-9]+)::(\w+)/.exec(ret);
  if (q) {
    const hit = (ALL.get(q[2]) || []).find((x) => x.mod === q[1]);
    return hit ? [q[2], hit.fields] : null;
  }
  const bare = /(^|[^\w:])([A-Z]\w*)/.exec(ret);
  if (!bare) return null;
  const defs = ALL.get(bare[2]) || [];
  return defs.length === 1 ? [bare[2], defs[0].fields] : null;
}

const offenders = [];
for (const rel of SOURCES) {
  const src = readFileSync(join(root, rel), 'utf8');
  for (const fn of functionsIn(src)) {
    if (!COPY_NAME.test(fn.name)) continue;
    // The whole-struct copy: `var o = b;` where b is one of the parameters. Every field comes along,
    // including one added after this function was written, so there is nothing to check.
    const params = fn.params.split(',').map((p) => (/\s*(\w+)\s*:/.exec(p) || [])[1]).filter(Boolean);
    // Either the struct itself (`var o = b;`) or another copy-shaped function of it
    // (`var q = paths::copy(p);`): both carry every field by construction.
    const whole = params.some((p) => new RegExp(`(?:var|let)\\s+\\w+\\s*=\\s*(?:${p}\\s*;|[\\w:]*\\b(?:copy|clone|dup)\\w*\\([^)]*\\b${p}\\b)`).test(fn.body));
    if (whole) continue;
    const target = resolveStruct(fn.ret);
    if (!target) continue;
    const [name, fields] = target;
    const missing = fields.filter((f) => !new RegExp(`(\\.${f}\\b|(?<![\\w.])${f}\\s*:)`).test(fn.body));
    if (missing.length) offenders.push(`${rel}:${fn.line} ${fn.name} returns ${name} and never mentions ${missing.join(', ')}`);
  }
}

test('every copy-shaped function carries every field of the struct it returns', () => {
  assert.deepEqual(offenders, [], `a copy drops a field:\n  ${offenders.join('\n  ')}`);
});

test('the check can fail: a copy that drops a field is reported', () => {
  // Negative control, so a broken parser cannot pass this file by finding nothing at all. It is the
  // pre-fix shape of translated_copy: a new path with the vectors copied and `open` left behind.
  const src = [
    'pub struct P {',
    '  pub xs: Vec<int64>,',
    '  pub open: bool,',
    '}',
    '',
    'pub fn translated_copy(p: &P) -> P {',
    '  var q = paths::new();',
    '  var i: uint64 = 0;',
    '  while i < p.xs.len() { q.xs.push(p.xs[i]); i += 1; }',
    '  return q;',
    '}',
  ].join('\n');
  const structs = structsIn(src);
  assert.equal(structs.get('P').length, 2, 'the parser read both fields');
  const fn = functionsIn(src)[0];
  const missing = structs.get('P').filter((f) => !new RegExp(`(\\.${f}\\b|(?<![\\w.])${f}\\s*:)`).test(fn.body));
  assert.deepEqual(missing, ['open'], 'the control copy is reported as dropping `open`');
});
