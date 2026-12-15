// A string local in a function's base block is freed on the way out when the return does not name it.
//
// It was not: FREE_DENY carried 'Return', so onlyPlainReads refused every local in a block that ends
// in a return, and the only drop entry those locals had was the appendCell one, which emitExitFrees
// skips deliberately. `let t = to_string(n); let u = t + ":"; return u;` therefore leaked t - one
// 32 B block per call, the intermediate of every helper that builds a string out of another string -
// while u, the returned block, went to the caller correctly. That is why the leak was 32 B and not 64.
//
// The two fixtures are the two halves of the rule, and neither one alone would catch a wrong gate:
//   intermediate  the return names u, so t is dead at the ret and must be freed before it
//   retparam      the return names t, so t leaves the frame and must NOT be freed
// A rule that freed everything would fail retparam; the rule as it was failed intermediate.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const fixtures = join(here, 'base-scope-return');

function build(name, fnName) {
  const out = join(mkdtempSync(join(tmpdir(), 'ruu-baseret-')), 'out');
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', join(fixtures, `${name}.ruu`), '--backend=llvm', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, `${name} build: ${b.stdout}${b.stderr}`);
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8', env: { ...process.env, MALLOC_CHECK_: '3' } });
  assert.equal(r.status, 0, `${name} run: ${r.stderr}`);
  const ir = readFileSync(join(out, 'program.ll'), 'utf8');
  const start = ir.indexOf(`@${fnName}(`);
  assert.ok(start > 0, `${name}: the module has @${fnName}`);
  const body = ir.slice(ir.lastIndexOf('define', start), ir.indexOf('\n}', start));
  return { body, out: r.stdout };
}
const plainFrees = (body) => (body.match(/call void @ruu_rt_free\(/g) ?? []).length;

test('a base-block local the return does not name is freed before the ret', { timeout: 900000 }, () => {
  const m = build('intermediate', 'ruuf_mk');
  assert.equal(plainFrees(m.body), 1, 'intermediate: exactly one plain free, the intermediate t');
  assert.ok(m.body.indexOf('call void @ruu_rt_free(') < m.body.indexOf('ret ptr'), 'intermediate: the free is emitted before the ret, on the return path');
  assert.equal(m.out.trim(), '<3:>', 'intermediate: the returned string is intact');

  // The half that must keep refusing: the return names t, so t leaves the frame.
  const p = build('retparam', 'ruuf_mk');
  assert.equal(plainFrees(p.body), 0, 'retparam: a local the return names is not freed');
  assert.equal(p.out.trim(), '<3>', 'retparam: the returned string is intact');
});
