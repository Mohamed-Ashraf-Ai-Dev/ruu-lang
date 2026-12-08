// The guard for backend free/ownership changes.
//
// The list of files to run is computed from the tree every time, never written down. A hand-written
// list of names is an enumeration: it is right the day it is written and silently wrong the first
// time a test that belongs in it lands. That is exactly how a stale assertion in
// tests/vec_owned_field_walk.test.js shipped red at 6563e84 - the guard was a glob over the two
// families being edited and never looked at the third.
//
// Two rules, both evaluated at run time:
//   filename: free|owned|borrow|drop|leak|string|closure|vec|reference
//   body:     names a backend free decision or a leak/double-free tracker
//
// --rule=literal uses the filename rule over the body text as well (any mention of "string", "vec",
// "free"). That matches 349 of 455 files, which is the whole tree in practice; the tightened body
// predicate matches 93. --list prints the selection and the reason for each file, so the rule can be
// read and argued with instead of trusted.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ROOT = new URL('../..', import.meta.url).pathname;
const TESTS = join(ROOT, 'tests');

const FILENAME = /free|owned|borrow|drop|leak|string|closure|vec|reference/;
const BODY = /ruu_rt_closure_free|ruu_rt_vec_free|ruu_rt_free|freeStructFields|ownedStructFieldFrees|elemStructWithArrayFields|onlyFieldReadsOrDroppedArg|mtrack|LIVE total|DFREE/;
const LITERAL_BODY = /free|owned|borrow|drop|leak|string|closure|vec|reference/;

const argv = process.argv.slice(2);
const flag = (n, d) => {
  const hit = argv.find((a) => a.startsWith(`--${n}=`));
  return hit ? hit.slice(n.length + 3) : d;
};
const list = argv.includes('--list');
const rule = flag('rule', 'strict');
const batch = Number(flag('batch', '25'));

function select() {
  const body = rule === 'literal' ? LITERAL_BODY : BODY;
  const out = [];
  for (const name of readdirSync(TESTS).sort()) {
    if (!name.endsWith('.test.js')) continue;
    const path = join(TESTS, name);
    if (!statSync(path).isFile()) continue;
    if (FILENAME.test(name)) { out.push({ name, why: 'filename' }); continue; }
    const src = readFileSync(path, 'utf8');
    if (body.test(src)) out.push({ name, why: 'body' });
  }
  return out;
}

const picked = select();
const total = readdirSync(TESTS).filter((n) => n.endsWith('.test.js')).length;

if (list) {
  for (const p of picked) console.log(`${p.name}\t${p.why}`);
  console.log(`# ${picked.length} of ${total} test files selected (rule=${rule})`);
  process.exit(0);
}

if (!process.env.RUU_ZIG) {
  console.error('RUU_ZIG is not set: the tests build with the pinned zig');
  process.exit(2);
}

console.log(`# guard: ${picked.length} of ${total} test files, rule=${rule}, batch=${batch}`);
let failed = 0;
for (let i = 0; i < picked.length; i += batch) {
  const slice = picked.slice(i, i + batch).map((p) => join('tests', p.name));
  const r = spawnSync(process.execPath, ['--test', ...slice], {
    cwd: ROOT, encoding: 'utf8', env: process.env, maxBuffer: 64 * 1024 * 1024,
  });
  const text = `${r.stdout}${r.stderr}`;
  const counts = text.split('\n').filter((l) => /^# (tests|pass|fail|skipped) /.test(l)).join('  ');
  const red = text.split('\n').filter((l) => l.startsWith('not ok')).map((l) => l.trim());
  // A skipped test prints as `ok N - <name> # SKIP <reason>`: it is an ok line, so without this the
  // batch shows a pass count below its test count and nothing says which test did not run. The name
  // is the part worth printing - a count says something did not run, a name says what - so a suite
  // that silently stopped running shows up here as a name rather than as arithmetic nobody checks.
  const skipped = text.split('\n').filter((l) => /^ok \d+ - .* # SKIP/.test(l)).map((l) => l.trim());
  console.log(`batch ${i / batch + 1}: ${slice.length} files  ${counts}`);
  for (const line of red) console.log(`  ${line}`);
  for (const line of skipped) console.log(`  skipped: ${line}`);
  if (r.status !== 0) failed += 1;
}
console.log(failed ? `# guard FAILED in ${failed} batch(es)` : '# guard passed');
process.exit(failed ? 1 : 0);
