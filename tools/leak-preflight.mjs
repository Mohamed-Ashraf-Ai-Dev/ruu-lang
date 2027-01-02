// BEFORE YOU PUSH A LEAK ROW, RUN IT AT THE SIZES THE ANSWER CHECK JUDGES.
//
// Two rows went red on 2 January for the same reason in one night: elem-store-aliased declared
// "done swap n 3n" (the first iteration's contribution, not the loop's) and struct-string-share
// declared a total computed from another fixture's base. Both were REASONED from the code and both
// were wrong, and both were caught by tests/leak_answer_coverage.test.js after a full CI run rather
// than by their author in the ten seconds it takes to run two builds.
//
// So this is the mechanical half of that lesson. It selects the rows a change touched - or the ones
// named with --rows - builds each fixture, runs it at the two sizes the answer check uses (137 and
// 1,001, neither of them the gate's n and both crossing a decimal-length boundary), and refuses when
// the lines printed differ from what the row declares. It says nothing about the leak: the count is
// leak-check's job and this is the assertion that the program still computes what it claims.
//
// usage:
//   node tools/leak-preflight.mjs                 # rows whose declaration changed against origin/main
//   node tools/leak-preflight.mjs --rows=a,b      # named rows
//   node tools/leak-preflight.mjs --base=HEAD~3   # a different base to diff against
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SHAPES } from './leak/shapes.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const argOf = (name, dflt) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : dflt;
};
const SIZES = [137, 1001];

function changedRows(base) {
  const r = spawnSync('git', ['diff', '-U0', base, '--', 'tools/leak/shapes.mjs'], { cwd: root, encoding: 'utf8' });
  if (r.status !== 0) {
    console.error(`leak preflight: cannot diff against ${base} (${(r.stderr || '').trim().split('\n')[0]})`);
    process.exit(2);
  }
  const names = new Set();
  for (const line of r.stdout.split('\n')) {
    if (!line.startsWith('+') || line.startsWith('+++')) continue;
    for (const m of line.matchAll(/shape: '([^']+)'/g)) names.add(m[1]);
  }
  return [...names];
}

const named = argOf('rows', '');
const base = argOf('base', 'origin/main');
const wanted = named ? named.split(',').map((s) => s.trim()).filter(Boolean) : changedRows(base);
if (wanted.length === 0) {
  console.log(`leak preflight: no row declarations changed against ${base}, nothing to run`);
  process.exit(0);
}
const rows = wanted.map((name) => {
  const row = SHAPES.find((s) => s.shape === name);
  if (!row) { console.error(`leak preflight: no row named ${name}`); process.exit(2); }
  return row;
});

const declared = (row, k) => (typeof row.answerLines === 'function' ? row.answerLines(k)
  : typeof row.ranAnswer === 'function' ? row.ranAnswer(k) : null);

let failed = 0;
let measured = 0;
const skipped = [];
const work = mkdtempSync(join(tmpdir(), 'ruu-leakpreflight-'));
try {
  for (const row of rows) {
    if (!row.src) { skipped.push(`${row.shape} (no fixture of its own: it shares examples/leak/leakcheck.ruu)`); continue; }
    const src = join(root, row.src);
    let source;
    try { source = readFileSync(src, 'utf8'); } catch { skipped.push(`${row.shape} (${row.src} is not in this tree)`); continue; }
    if (source.includes('ruu_probe_phase')) { skipped.push(`${row.shape} (needs the alloc probe shim, which this tool does not link)`); continue; }
    const out = join(work, row.shape);
    const build = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', src, '--backend=llvm', `--out=${out}`, '--target=host', '--cap=args'], { encoding: 'utf8' });
    if (build.status !== 0) {
      failed++;
      console.error(`FAIL ${row.shape}: the fixture did not build\n  ${(build.stdout + build.stderr).trim().split('\n').slice(-3).join('\n  ')}`);
      continue;
    }
    for (const k of SIZES) {
      const want = declared(row, k);
      if (want === null) { skipped.push(`${row.shape} (declares no answer)`); break; }
      const run = spawnSync(join(out, 'program'), row.args(k), { encoding: 'utf8' });
      const got = run.stdout.trim().split('\n');
      const expected = (Array.isArray(want) ? want : String(want).split('\n')).map((l) => String(l).trim());
      measured++;
      const ok = expected.length === got.length && expected.every((l, i) => l === got[i]);
      if (!ok) {
        failed++;
        console.error(`FAIL ${row.shape} at n=${k}\n  declared: ${expected.join(' | ')}\n  printed : ${got.join(' | ')}`);
      } else {
        console.log(`ok   ${row.shape} at n=${k}: ${got.join(' | ')}`);
      }
    }
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
for (const s of skipped) console.log(`skip ${s}`);
console.log(`\nleak preflight: ${measured} measurement(s) of ${rows.length} row(s), ${failed} mismatch(es)${skipped.length ? `, ${skipped.length} skipped` : ''}`);
if (failed) {
  console.error('A ROW\'S DECLARED ANSWER IS ITS ASSERTION: fix the declaration to what the fixture prints, or fix the fixture. Do not push a row whose answer was reasoned rather than run.');
  process.exit(1);
}
