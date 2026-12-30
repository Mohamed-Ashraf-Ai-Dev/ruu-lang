// A STRING LITERAL EQUAL TO A LOCAL'S NAME IS NOT A USE OF THAT LOCAL, in the walk that decides
// whether the local's block can be freed at the end of its block (mentionsName).
//
//   literal-closure  a struct local `v` and a closure whose body only carries the string "v".
//                    On main fc85a6b: 1.00 block / 8.00 B an iteration - the literal
//                    counted as a mention, the free was refused, and the struct's block leaked.
//                    With the path matcher: flat, and the answer is unchanged.
//
// The answer is asserted at both n, so a matcher that went blind and freed a live block shows here
// instead of passing as "flat".
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const fixtures = join(root, 'tests/mentions-name');
const have = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const dirs = [];
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-mentionlit-')); dirs.push(d); return d; };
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

test('a string literal inside a closure is not a mention of a local with the same text', { timeout: 600000 }, () => {
  assert.ok(zigOk, 'zig is missing: this test guards a free and must not be skipped');
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c)');
  const so = shim();
  const per = (k) => 4 * k;
  const a = run('literal-closure', 2000, so, per);
  const b = run('literal-closure', 4000, so, per);
  assert.equal(((b.blocks - a.blocks) / 2000).toFixed(2), '0.00', `${(b.blocks - a.blocks) / 2000} blocks per iteration - the struct block was not freed`);
  assert.equal(((b.bytes - a.bytes) / 2000).toFixed(2), '0.00', `${(b.bytes - a.bytes) / 2000} bytes per iteration - the struct block was not freed`);
});
