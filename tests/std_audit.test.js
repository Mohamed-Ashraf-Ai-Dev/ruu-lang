import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, copyFileSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';
import { compileFileToIr } from '../compiler/ir/run.js';

// WHAT THIS SWEEP DOES AND DOES NOT PROVE: it walks tests/fixtures/std_audit, so the files run
// without being named by any test, and it asserts that the interpreter and the js backend agree on
// stdout, exit status and trap position. It asserts no cost and no leak - a fixture here that was
// written to guard a number would need a counter, not this comparison. See tests/fixtures/README.md.
//
// Stdlib audit: every std function that earlier had no direct test, or only appeared in a
// documentation example, is called here by a Ruu program that runs on the interpreter AND on
// the js backend. The two must agree on stdout, exit status and trap position. Programs that
// touch the filesystem run in their own temporary directory (fs:: is rooted at the source).

const FIX = new URL('./fixtures/std_audit/', import.meta.url).pathname;
const CLI = new URL('../bin/ruu.js', import.meta.url).pathname;
const dirs = [];
const tmp = (p) => { const d = mkdtempSync(join(tmpdir(), p)); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

const INPUT = 'line1\nrest of\ninput\n';
// Error text may carry the absolute temp directory; that is the host's, not the language's.
const norm = (s) => s.replaceAll(/\/tmp\/[A-Za-z0-9._-]+/g, '<tmp>');
const trap = (stderr) => (stderr.match(/:(\d+):(\d+): runtime error (.*)$/m) ?? []).slice(1).join(':');

function both(name) {
  const di = tmp('sa-i-'), dj = tmp('sa-j-');
  copyFileSync(join(FIX, name), join(di, 'p.ruu'));
  copyFileSync(join(FIX, name), join(dj, 'p.ruu'));
  const a = spawnSync(process.execPath, [CLI, 'run', join(di, 'p.ruu')], { encoding: 'utf8', cwd: di, input: INPUT });
  const { optimized } = compileFileToIr(join(dj, 'p.ruu'));
  const art = getBackend('js').emit(optimized);
  const out = tmp('sa-o-');
  for (const f of art.files) writeFileSync(join(out, f.path), f.contents);
  const b = spawnSync(process.execPath, [join(out, art.entry)], { encoding: 'utf8', cwd: dj, input: INPUT });
  return { a, b };
}

for (const name of readdirSync(FIX).filter((f) => f.endsWith('.ruu')).sort()) {
  test(`std audit ${name}: interpreter and js agree`, () => {
    const { a, b } = both(name);
    assert.equal(norm(b.stdout), norm(a.stdout), 'stdout');
    assert.equal(b.status, a.status, 'exit status');
    assert.equal(trap(b.stderr), trap(a.stderr), 'trap position');
    assert.ok(a.stdout.length > 0, 'the program printed something');
  });
}

test('std audit: spot values that are the language\'s promise, not only agreement', () => {
  const core = both('core.ruu').a.stdout.split('\n');
  assert.ok(core.includes('[4, 5, 6]'), 'core::clone copies');
  assert.ok(core.includes('7'), 'core::or_else falls back on none');
  assert.ok(core.includes('std::bad_number'), 'error_code reads a Result');
  const conv = both('conv.ruu').a.stdout;
  assert.match(conv, /std::overflow/, 'to_int refuses a value outside int64');
  assert.match(conv, /non-finite/, 'to_int refuses NaN');
  const fsio = both('fsio.ruu').a.stdout;
  assert.match(fsio, /fs::outside_root/, 'a path outside the root is refused');
  assert.match(fsio, /fs::not_found/, 'a missing file is a code, not a crash');
});
