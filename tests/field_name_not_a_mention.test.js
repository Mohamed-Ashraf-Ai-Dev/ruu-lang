// A FIELD NAME IS NOT A MENTION OF A LOCAL WITH THE SAME TEXT, in the proof that decides a struct
// local's scope-end free (onlyFieldReadsOrDroppedArg).
//
// Three programs, because one is not evidence for a conversion that can only GRANT:
//   collision  the shape where the non-use string used to match: `let x = S { a: 1, b: 2 }` beside
//              `let t = T { x: "k" }`. Measured on main 1c24d5a6: 2,001 blocks / 36,096 B at n=2,000
//              and 4,001 / 68,096 at n=4,000 - 1.00 block / 16.00 B a call, leaking. After the
//              conversion both n read 1 block / 4,096 B.
//   plain      the control that the free still HAPPENS: the same local with only its real field
//              read, flat on main and flat after. The proof also requires at least one mention, so a
//              conversion that stopped counting the real read would leak here.
//   keeps      the other direction: the local is handed to a function that stores it, so the free
//              must still be REFUSED. A wrong free reads perturbed bytes and exits 3.
//
// Exit status and the printed answer are asserted before any number is read, and the counter's own
// line is required, so a program that exits early cannot read as flat.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const fixtures = join(root, 'tests/field-name');
const have = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const dirs = [];
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-fieldname-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

function shim() {
  const d = tempDir();
  const so = join(d, 'mtrack.so');
  const r = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return so;
}

function run(name, n, so, { expectAnswer = null } = {}) {
  const d = tempDir();
  const src = readFileSync(join(fixtures, `${name}.ruu`), 'utf8').replace('i < 2000', `i < ${n}`);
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
    const said = new RegExp(`done field-name-${name} (\\d+)`).exec(r.stdout);
    assert.ok(said, `${name}: no summary line: ${r.stdout}`);
    assert.equal(Number(said[1]), expectAnswer(n), `${name}: answered ${said[1]}, not ${expectAnswer(n)} for n=${n}`);
  }
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
  assert.ok(m, `${name}: no counter line: ${r.stderr}`);
  return { blocks: Number(m[1]), bytes: Number(m[2]) };
}

test('a field name is not a mention of a struct local with the same text', { timeout: 600000 }, () => {
  assert.ok(zigOk, 'zig is missing: this test guards a free and must not be skipped');
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c)');
  const so = shim();
  // (a) the verdict moves: the label no longer refuses the free.
  for (const [name, per] of [['collision', (k) => 2 * k], ['plain', (k) => k]]) {
    const a = run(name, 2000, so, { expectAnswer: per });
    const b = run(name, 4000, so, { expectAnswer: per });
    assert.equal(((b.blocks - a.blocks) / 2000).toFixed(2), '0.00', `${name}: ${(b.blocks - a.blocks) / 2000} blocks per call - the local's free was refused`);
    assert.equal(((b.bytes - a.bytes) / 2000).toFixed(2), '0.00', `${name}: ${(b.bytes - a.bytes) / 2000} bytes per call - the local's free was refused`);
  }
  // (b) the real use still refuses the free: a wrong one aborts under MALLOC_PERTURB_.
  run('keeps', 1, so);
});
