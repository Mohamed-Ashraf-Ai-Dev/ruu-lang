// An enum local's 16-byte box is freed at the end of its block, when nothing can carry it out.
//
// THE HOLE: the only rule that freed an enum's box was `isResultCtorCall(st.init) && onlyResultReads(...)`
// - a local bound DIRECTLY to Result::Ok(...) or Result::Err(...). An enum bound to a call, to a clone
// or to another binding had no owner at all, so its box was stranded on every pass. This is the rule
// generalised to any enum local, with the same reads-only proof.
//
// WHAT IT FREES: the box, and nothing else. A payload slot points at a block with a layout of its own
// - a string is NUL-terminated, a bytes is length-prefixed - so freeing one without proving which
// value owns it is a double free. The payload drop is a separate change with its own read-back
// fixtures.
//
// WHAT THE PROOF CANNOT SEE, stated here because the commit message is not where the next person
// looks: onlyResultReads allows a mention as a match scrutinee or as the object of a field read, and
// declines everything else. So it DECLINES, and leaves the box to leak, when the value is
//   - mentioned as a binding initialiser, `let b = a` - which is why the fixture below frees one box
//     per iteration and not two,
//   - returned, borrowed, or captured by a closure,
//   - passed anywhere as an argument.
// A declined box is a leak. That is the honest direction: a free it cannot prove is a double free.
//
// THE TWO ASSERTIONS THAT MAKE THIS SAFE RATHER THAN MERELY SMALLER:
//   1. two enum values in one scope, one cloned from the other, BOTH going out of scope - a rule that
//      frees one box twice aborts here, and the harness treats a non-zero exit as that signal;
//   2. a value CARRIED OUT of its block and matched by the caller - the proof must decline it, and it
//      must still exit 0, which shows the rule holds the line instead of passing because nothing was
//      carried.
// Both fixtures also pin their printed answer, so a compiler that deleted the work cannot pass.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const have = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };

const dirs = [];
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-enum-box-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

function shim() {
  const d = tempDir();
  const so = join(d, 'mtrack_live.so');
  const r = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return so;
}

// Both fixtures take n as argv[0] so the two sizes come from one binary.
const BOX = `enum E { A(string), B }
fn make(i: int64) -> E { return E::A(to_string(i)); }
fn main() {
  let args = os::args();
  match string::parse_int(args[0]) {
    Ok(kk) => {
      var sink: int64 = 0;
      var i: int64 = 0;
      let n = kk as int64;
      while i < n {
        let a = make(i);
        let b = a;
        match a { A(s) => { sink = sink + string::char_len(s) as int64; }, B => {} }
        match b { A(s) => { sink = sink + string::char_len(s) as int64; }, B => {} }
        i += 1;
      }
      print("box " + to_string(n) + " sink " + to_string(sink));
    }
    Err(_) => { print("bad"); }
  }
}
`;

const CARRY = `enum E { A(string), B }
fn make(i: int64) -> E { return E::A(to_string(i)); }
fn carry(i: int64) -> E {
  let a = make(i);
  return a;
}
fn main() {
  let args = os::args();
  match string::parse_int(args[0]) {
    Ok(kk) => {
      var sink: int64 = 0;
      var i: int64 = 0;
      let n = kk as int64;
      while i < n {
        let c = carry(i);
        match c { A(s) => { sink = sink + string::char_len(s) as int64; }, B => {} }
        i += 1;
      }
      print("carry " + to_string(n) + " sink " + to_string(sink));
    }
    Err(_) => { print("bad"); }
  }
}
`;

function run(src, rounds, so) {
  const d = tempDir();
  const file = join(d, 'main.ruu');
  writeFileSync(file, src);
  const out = join(d, 'out');
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', file, '--backend=llvm',
    '--module-root=compiler/stdruu', `--out=${out}`, '--cap=args'], { cwd: root, encoding: 'utf8' });
  assert.equal(b.status, 0, b.stdout + b.stderr);
  const r = spawnSync(join(out, 'program'), [String(rounds)], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so } });
  // A non-zero exit is the double-free signal: a box freed that was still owned.
  assert.equal(r.status, 0, `exited ${r.status} at n=${rounds}: a box was freed twice or was not owned: ${r.stdout}${r.stderr}`);
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
  assert.ok(m, `no counter line: ${r.stderr}`);
  return { blocks: Number(m[1]), bytes: Number(m[2]), out: r.stdout.trim() };
}

function slope(src, so) {
  const a = run(src, 500, so), b = run(src, 1000, so);
  return { blocks: (b.blocks - a.blocks) / 500, bytes: (b.bytes - a.bytes) / 500, out: b.out };
}

test('an enum box is freed at the end of its block, and two values in one scope do not double free', { timeout: 900000 }, () => {
  assert.ok(zigOk, 'zig is missing: this test is the regression guard for the enum box free and must not be skipped silently');
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c)');
  const s = slope(BOX, shim());
  assert.equal(s.out, 'box 1000 sink 5780', 'the program answer moved: the fix changes what is freed, not what is computed');
  // One box a round is freed: `b` is only matched, `a` is also mentioned as `b`'s initialiser and the
  // proof declines it. The payload string is not freed by this change, so the slope is not zero.
  // 5.00 -> 4.00 when the payload drop landed: the clone copies a payload, which made this 5.00
  // where main is 4.00, and the drop takes it back to main's 4.00 with 11.0 fewer bytes per
  // iteration. The pin is main's number, and the commit that moved it says so.
  assert.equal(s.blocks, 4, `the box slope moved: ${s.blocks} blocks per iteration`);
});

test('a value carried out of its block is declined, and declining it does not abort', { timeout: 900000 }, () => {
  assert.ok(zigOk, 'zig is missing: this test is the control for the carried-out shape and must not be skipped silently');
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c)');
  const s = slope(CARRY, shim());
  assert.equal(s.out, 'carry 1000 sink 2890', 'the carried-out fixture answer moved');
  assert.equal(s.blocks, 4, `the carried-out shape changed: ${s.blocks} blocks per iteration`);
});
