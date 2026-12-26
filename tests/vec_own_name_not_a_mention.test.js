// A STRING LITERAL IS NOT A MENTION OF A Vec LOCAL WITH THE SAME TEXT, in onlyOwnStoresAndVecReads -
// the proof that decides whether a reassigned Vec local owns the header it holds at the end.
//
//   collision  the shape where the non-use string used to match: a reassigned Vec called `out` with
//              `print("out")` in the same body. Measured on main 1c24d5a6: 8,001 blocks / 276,096 B
//              at n=2,000 and 16,001 / 548,096 at n=4,000 - 4.00 blocks / 136.00 B a call. After:
//              1 block / 4,096 B at both n.
//   plain      the control that the free still happens with the same body and no literal.
//   keeps      the other direction: the Vec is returned, so the free must still be refused; a wrong
//              one reads perturbed bytes and exits 3.
// NOTE ON THE LABEL SHAPE: a struct literal's field label does NOT reach this proof - the `name` key
// exclusion at llvm.js:4193 already covers it, measured, verdict unchanged with and without the
// label - so the literal is the shape that moves it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const fixtures = join(root, 'tests/vec-own-name');
const have = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const dirs = [];
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-vecown-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

function shim() {
  const d = tempDir();
  const so = join(d, 'mtrack.so');
  const r = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return so;
}

function run(name, n, so, { expectAnswer = null, substitute = true } = {}) {
  const d = tempDir();
  const raw = readFileSync(join(fixtures, `${name}.ruu`), 'utf8');
  const src = substitute ? raw.replace('i < 2000', `i < ${n}`) : raw;
  const file = join(d, 'main.ruu');
  writeFileSync(file, src);
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', file, '--backend=llvm', `--out=${join(d, 'out')}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, `${name}: ${b.stdout}${b.stderr}`);
  const r = spawnSync(join(d, 'out/program'), [], {
    encoding: 'utf8',
    env: { ...process.env, LD_PRELOAD: so, MALLOC_PERTURB_: '165', MALLOC_CHECK_: '3' },
  });
  assert.equal(r.status, 0, `${name}: exited ${r.status}: ${r.stdout}${r.stderr}`);
  if (expectAnswer !== null) {
    const said = new RegExp(`done vec-own-${name} (\\d+)`).exec(r.stdout);
    assert.ok(said, `${name}: no summary line: ${r.stdout}`);
    assert.equal(Number(said[1]), expectAnswer(n), `${name}: answered ${said[1]}, not ${expectAnswer(n)} for n=${n}`);
  }
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
  assert.ok(m, `${name}: no counter line: ${r.stderr}`);
  return { blocks: Number(m[1]), bytes: Number(m[2]) };
}

const tri = (k) => (k * (k - 1)) / 2;

test('a string literal is not a mention of a Vec local with the same text', { timeout: 600000 }, () => {
  assert.ok(zigOk, 'zig is missing: this test guards a free and must not be skipped');
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c)');
  const so = shim();
  for (const [name, per] of [['collision', tri], ['plain', tri]]) {
    const a = run(name, 2000, so, { expectAnswer: per });
    const b = run(name, 4000, so, { expectAnswer: per });
    assert.equal(((b.blocks - a.blocks) / 2000).toFixed(2), '0.00', `${name}: ${(b.blocks - a.blocks) / 2000} blocks per call - the header was not freed`);
    assert.equal(((b.bytes - a.bytes) / 2000).toFixed(2), '0.00', `${name}: ${(b.bytes - a.bytes) / 2000} bytes per call - the header was not freed`);
  }
  run('keeps', 0, so, { substitute: false });
});
