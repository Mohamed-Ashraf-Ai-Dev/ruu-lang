// A STRUCT LITERAL BOUND IN A CLOSURE BODY IS BUILT THERE, SO THE BINDING TAKES ITS BLOCK.
//
//   literal-struct  `let t = T { v: 5 }` inside a closure. On main fc85a6b: 1.00 block / 8.00 B an
//                   iteration, because the takes pass marks a literal node $owned (takes.js 354)
//                   and never walks a closure body, so the binding cloned the literal and the
//                   block it cloned from was orphaned. After: flat, with the answer asserted.
//   ret-literal     the same literal RETURNED from the closure. That block belongs to the caller,
//                   so the closure must not free it: the rate must stay at 2.00 blocks / 16.00 B an
//                   iteration and the answer must stay right, because a wrong free there is read
//                   back through `t` under MALLOC_PERTURB_=165.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const fixtures = join(root, 'tests/closure-literal-bind');
const have = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const dirs = [];
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-clolit-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

function shim() {
  const d = tempDir();
  const so = join(d, 'mtrack.so');
  const r = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return so;
}

function run(name, n, so, expectAnswer) {
  const d = tempDir();
  const raw = readFileSync(join(fixtures, `${name}.ruu`), 'utf8');
  writeFileSync(join(d, 'main.ruu'), raw.replace('i < 2000', `i < ${n}`));
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', join(d, 'main.ruu'), '--backend=llvm', `--out=${join(d, 'out')}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, `${name}: ${b.stdout}${b.stderr}`);
  const r = spawnSync(join(d, 'out/program'), [], {
    encoding: 'utf8',
    env: { ...process.env, LD_PRELOAD: so, MALLOC_PERTURB_: '165', MALLOC_CHECK_: '3' },
  });
  assert.equal(r.status, 0, `${name}: exited ${r.status}: ${r.stdout}${r.stderr}`);
  const said = new RegExp(`done ${name} (\\d+)`).exec(r.stdout);
  assert.ok(said, `${name}: no summary line: ${r.stdout}`);
  assert.equal(Number(said[1]), expectAnswer(n), `${name}: answered ${said[1]}, not ${expectAnswer(n)} for n=${n}`);
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
  assert.ok(m, `${name}: no counter line: ${r.stderr}`);
  return { blocks: Number(m[1]), bytes: Number(m[2]) };
}

test('a struct literal bound in a closure body does not orphan its block', { timeout: 600000 }, () => {
  assert.ok(zigOk, 'zig is missing: this test guards a free and must not be skipped');
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c)');
  const so = shim();
  const a = run('literal-struct', 2000, so, (k) => 6 * k);
  const b = run('literal-struct', 4000, so, (k) => 6 * k);
  assert.equal(((b.blocks - a.blocks) / 2000).toFixed(2), '0.00', `${(b.blocks - a.blocks) / 2000} blocks per iteration - the literal's block was not freed`);
  assert.equal(((b.bytes - a.bytes) / 2000).toFixed(2), '0.00', `${(b.bytes - a.bytes) / 2000} bytes per iteration - the literal's block was not freed`);
  // THE CONTROL. The literal leaves the closure, so it is the caller's block and the closure must
  // not free it. The answer is asserted above the rate: a wrong free is read back through `t`.
  const c = run('ret-literal', 2000, so, (k) => 5 * k);
  const d2 = run('ret-literal', 4000, so, (k) => 5 * k);
  const perBlocks = (d2.blocks - c.blocks) / 2000;
  assert.ok(perBlocks >= 1.9, `ret-literal: ${perBlocks} blocks per iteration - the returned literal's block must stay the caller's`);
});
