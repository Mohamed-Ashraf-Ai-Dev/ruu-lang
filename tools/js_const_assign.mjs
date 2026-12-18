// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
//
// A static check over GENERATED JavaScript for the shape that produced the worst js defect of
// this release: the emitter created a `const` and a later line assigned it, so a program that
// typechecked, built and linked died at run with the host's own message - "Assignment to
// constant variable." - and no file, line or Ruu framing. That was not a `throw` site in the
// emitter; it was an emitted operation the host rejects. This looks for the same shape
// everywhere rather than in the one fixture that was found.
//
// WHAT IT IS NOT: a parser. It reads the generated file line by line, collects the bindings the
// emitter declared with `const`, and reports every later line that assigns one. That is exact
// for the shape it looks for and it says so; a name the file also binds with `let` or `var`
// somewhere is reported as AMBIGUOUS rather than as a finding, because a shadowing binding would
// make the assignment legal and a textual check cannot see scopes. An ambiguous row is a lead,
// not a defect.
//
// Usage:
//   node tools/js_const_assign.mjs                       # tests/ and examples/, every *.ruu
//   node tools/js_const_assign.mjs --dir tests/jsdiv     # one directory
//   node tools/js_const_assign.mjs --limit 40 --json
//
// Exit code 1 when a finding is real (a const that is assigned and is not also let/var
// anywhere), 0 when there is none. Files that do not build for js are counted and skipped: this
// measures the emitter, not the corpus's buildability.

import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const RUU = join(ROOT, 'bin', 'ruu.js');

const args = process.argv.slice(2);
const dirArg = args.find((a) => a.startsWith('--dir='));
const limArg = args.find((a) => a.startsWith('--limit='));
const JSON_OUT = args.includes('--json');
const LIMIT = limArg ? Number(limArg.split('=')[1]) : Infinity;
const DIRS = dirArg ? [resolve(dirArg.split('=')[1])] : [join(ROOT, 'tests'), join(ROOT, 'examples')];

// A declaration line starts a binding; it is not an assignment to it.
const DECL = /^\s*(const|let|var)\s+([A-Za-z_$][\w$]*)\s*(=|;|,)/;
// An assignment to a bare name. The lookbehind keeps `==`, `<=`, `a.b =` and `obj[x] =` out.
const ASSIGN = /(?<![=!<>+\-*/%&|^?.\w$])([A-Za-z_$][\w$]*)\s*(=|\+=|-=|\*=|\/=|%=|\*\*=|<<=|>>=|&=|\|=|\^=|\?\?=|\|\|=|&&=)(?!=)/g;

export function scan(text) {
  const lines = text.split('\n');
  const consts = new Map();
  const rebound = new Set();
  for (const l of lines) {
    const m = l.match(DECL);
    if (!m) continue;
    if (m[1] === 'const') { if (!consts.has(m[2])) consts.set(m[2], lines.indexOf(l) + 1); }
    else rebound.add(m[2]);
  }
  // The indexOf above is wrong for duplicate lines, so redo it positionally.
  consts.clear();
  rebound.clear();
  lines.forEach((l, i) => {
    const m = l.match(DECL);
    if (!m) return;
    if (m[1] === 'const') { if (!consts.has(m[2])) consts.set(m[2], i + 1); }
    else rebound.add(m[2]);
  });
  const findings = [];
  const ambiguous = [];
  lines.forEach((l, i) => {
    if (DECL.test(l)) return;
    if (/^\s*(\/\/|\*)/.test(l)) return;
    ASSIGN.lastIndex = 0;
    let m;
    while ((m = ASSIGN.exec(l))) {
      const name = m[1];
      if (!consts.has(name)) continue;
      const declLine = consts.get(name);
      if (declLine > i + 1) continue;
      // TWO KINDS, AND THE DIFFERENCE IS REACHABILITY. An assignment in straight-line code
      // runs whenever the program reaches that line, so it is live. An assignment inside the
      // setter closure of an `R.ref(getter, setter)` runs only if something writes through that
      // reference, so it is latent: the checker refuses `&mut` on a binding that is not a `var`
      // (`error[E0300] cannot borrow as mutable`), which is what keeps today's 32 of them from
      // firing. A latent one is still this class - one relaxation of that rule, or one emitter
      // that writes through an immutable ref, and it is a host message with no file and no line.
      const latent = /R\.ref\(\s*\(\)\s*=>/.test(l);
      const rec = { name, declLine, assignLine: i + 1, latent, text: l.trim().slice(0, 140) };
      (rebound.has(name) ? ambiguous : findings).push(rec);
    }
  });
  return { findings, live: findings.filter((f) => !f.latent), ambiguous, constCount: consts.size };
}

function* ruuFiles(dir) {
  let entries;
  try { entries = readdirSync(dir); } catch { return; }
  for (const e of entries.sort()) {
    const p = join(dir, e);
    const st = statSync(p);
    if (st.isDirectory()) { if (e !== 'out' && e !== 'node_modules') yield* ruuFiles(p); }
    else if (e.endsWith('.ruu')) yield p;
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const work = mkdtempSync(join(tmpdir(), 'ruu-const-assign-'));
  const files = [];
  for (const d of DIRS) for (const f of ruuFiles(d)) { if (files.length >= LIMIT) break; files.push(f); }
  let built = 0, skipped = 0, consts = 0;
  const findings = [], ambiguous = [];
  let live = 0;
  for (const file of files) {
    const out = join(work, `p${built + skipped}`);
    const b = spawnSync(process.execPath, [RUU, 'build', '--backend=js', `--out=${out}`, file], { encoding: 'utf8' });
    if (b.status !== 0) { skipped++; continue; }
    built++;
    let text;
    try { text = readFileSync(join(out, 'program.mjs'), 'utf8'); } catch { skipped++; built--; continue; }
    const r = scan(text);
    consts += r.constCount;
    for (const f of r.findings) { findings.push({ file: relative(ROOT, file), ...f }); if (!f.latent) live++; }
    for (const a of r.ambiguous) ambiguous.push({ file: relative(ROOT, file), ...a });
  }
  rmSync(work, { recursive: true, force: true });
  const rec = { when: new Date().toISOString(), dirs: DIRS.map((d) => relative(ROOT, d)), files: files.length, built, skipped, const_bindings: consts, live, findings, ambiguous };
  if (JSON_OUT) console.log(JSON.stringify(rec, null, 2));
  else {
    console.log(`generated-JavaScript const/assign check: ${files.length} .ruu files, ${built} built for js, ${skipped} did not build`);
    console.log(`  ${consts} const bindings in the emitted programs, ${findings.length} assigned later (${live} live, ${findings.length - live} latent in a ref setter), ${ambiguous.length} ambiguous`);
    for (const f of findings) console.log(`  ${f.latent ? 'latent  ' : 'LIVE    '} ${f.file}  ${f.name} declared line ${f.declLine}, assigned line ${f.assignLine}\n            ${f.text}`);
    for (const a of ambiguous) console.log(`  ambiguous ${a.file}  ${a.name} line ${a.assignLine} (also bound with let/var somewhere; a lead, not a defect)`);
  }
  // Only a live one is a defect. A latent one is reported and counted, not failed on: it cannot
  // fire while the checker refuses `&mut` on a binding that is not a `var`, and failing the build
  // for it would make this check the thing people disable.
  process.exit(live ? 1 : 0);
}
