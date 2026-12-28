// onlyOwnStoresAndPlainReads decides whether a reassigned STRING local may be freed at the end of its
// block. It used to answer "does this expression mention the local?" by comparing every string in the
// subtree to the name, so a string literal equal to the local's name counted as a mention no rule
// allows and the free was refused. The three cases below are the whole argument:
//   1. a colliding literal (`print("s")`) costs 1.00 block an iteration before the fix and 0.00 after
//   2. the same program without the literal is flat on both sides - the control, so case 1's number is
//      the literal's cost and not the loop's
//   3. a format hole holding a call the allowed rules do not recognise (`{string::char_len(s)}`) is
//      REFUSED today and must still be refused: a hole holding more than a bare name or a recognised
//      read is a separate question and this conversion does not answer it
// The slope is measured at two sizes rather than one, because a single size cannot tell a per-iteration
// leak from a fixed cost.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const have = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const dirs = [];
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-osp-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

function shim() {
  const d = tempDir();
  const so = join(d, 'mtrack_live.so');
  const r = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return so;
}

function run(body, n, so) {
  const src = `fn main() {\n  var i: int64 = 0;\n  var t: int64 = 0;\n  while i < ${n} {\n    var s: string = "";\n    s = "ab" + to_string(i % 10);\n${body}\n    t = t + (len(s) as int64);\n    i = i + 1;\n  }\n  print(to_string(t));\n}\n`;
  const d = tempDir();
  const file = join(d, 'main.ruu');
  writeFileSync(file, src);
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', '--backend=llvm', `--out=${join(d, 'out')}`, file], { encoding: 'utf8' });
  assert.equal(b.status, 0, `${b.stdout}${b.stderr}`);
  const r = spawnSync(join(d, 'out/program'), [], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so } });
  assert.equal(r.status, 0, `exited ${r.status}: ${r.stdout}${r.stderr}`);
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
  assert.ok(m, `no counter line: ${r.stderr}`);
  return { blocks: Number(m[1]), bytes: Number(m[2]) };
}

function slope(body, so) {
  const a = run(body, 1000, so), b = run(body, 2000, so);
  return { blocks: (b.blocks - a.blocks) / 1000, bytes: (b.bytes - a.bytes) / 1000 };
}

test('a colliding literal is not a mention; a hole with an unrecognised call still is', { timeout: 900000 }, () => {
  assert.ok(zigOk, 'zig is missing: this test is the only guard for the string-local free and must not be skipped silently');
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c)');
  const so = shim();
  const control = slope('', so);
  assert.equal(control.blocks.toFixed(2), '0.00', `control blocks per iteration ${control.blocks} want 0.00`);
  const collide = slope('    print("s");', so);
  assert.equal(collide.blocks.toFixed(2), '0.00', `a literal equal to the local's name must not refuse the free: ${collide.blocks} blocks an iteration`);
  const holed = slope('    print("x={string::char_len(s)}");', so);
  assert.equal(holed.blocks.toFixed(2), '1.00', `a hole holding an unrecognised call must still refuse: ${holed.blocks} blocks an iteration`);
});
