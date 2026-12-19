// paths::close is total, and a Path cannot be in the state that made it trap.
//
// THE DEFECT, as CI found it on a host with no /system/fonts: close() read
// `p.closed[p.closed.len() - 1]` behind a guard that only asked `p.open`. With `closed` empty the index
// is an unsigned -1, and the trap it raised - "integer overflow: -1 does not fit in uint64" - named
// neither paths, nor closing, nor the caller. `open` is a public field, so the state is reachable by any
// caller, which is why the guard is on the length and not on the caller being careful.
//
// Two things are pinned here. close() answers rather than trapping in that state, and the invariant a
// Path is supposed to keep holds after every operation: xs and ys the same length, start and closed the
// same length, and `open` only when there is a subpath for it to be about. The invariant is what makes
// the trap unrepresentable rather than merely unguarded; the length check in close() is the belt.
//
// The first case is the red one: before the fix it traps, and it is the exact state the suite reached.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { llvmInternals } from '../compiler/backend/llvm.js';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const ruu = join(root, 'bin', 'ruu.js');
const dir = mkdtempSync(join(tmpdir(), 'ruu-paths-close-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const zig = process.env.RUU_ZIG || (() => { try { return llvmInternals.findZig(); } catch { return null; } })();

// A Path with `open` set and nothing in `closed`: the state close() used to trap on. The field is
// public, so this is not a contrivance - it is a state any caller can reach, and one the suite reached
// through an empty font chain.
const TRAP_CASE = `import paths;

fn main() {
  var p = paths::new();
  p.open = true;
  paths::close(&mut p);
  print("closed=" + to_string(p.closed.len() as int64) + " open=" + to_string(p.open));
}
`;

// The invariant after every operation the module offers, and the copy that keeps it.
const INVARIANT = `import paths;

fn say(tag: string, p: &paths::Path) {
  print(tag + " consistent=" + to_string(paths::consistent(p))
    + " open=" + to_string(p.open)
    + " xs=" + to_string(p.xs.len() as int64)
    + " start=" + to_string(p.start.len() as int64)
    + " closed=" + to_string(p.closed.len() as int64));
}

fn main() {
  var p = paths::new();
  say("new", &p);
  paths::close(&mut p);            // nothing open: a no-op, not a trap
  say("close-empty", &p);
  paths::move_to(&mut p, 10.0, 10.0);
  say("move_to", &p);
  paths::line_to(&mut p, 20.0, 10.0);
  paths::line_to(&mut p, 20.0, 20.0);
  say("line_to", &p);
  paths::close(&mut p);
  say("close", &p);
  paths::close(&mut p);            // already closed: a no-op again
  say("close-twice", &p);
  paths::move_to(&mut p, 40.0, 40.0);
  paths::quad_to(&mut p, 50.0, 30.0, 60.0, 40.0);
  say("quad", &p);
  var q = paths::copy(&p);
  say("copy", &q);
  print("copy carried open=" + to_string(q.open) + " cx=" + to_string(q.cx) + " cy=" + to_string(q.cy));
  paths::close(&mut q);
  say("copy-closed", &q);
}
`;

function run(name, src, backend) {
  const f = join(dir, `${name}-${backend}.ruu`);
  writeFileSync(f, src);
  const out = join(dir, `${name}-${backend}`);
  const b = spawnSync(process.execPath, [ruu, 'build', f, `--backend=${backend}`, `--module-root=${join(root, 'engine', 'gpu')}`, `--out=${out}`], { encoding: 'utf8', timeout: 240000, cwd: dir });
  assert.equal(b.status, 0, b.stderr);
  const cmd = backend === 'js' ? [process.execPath, [join(out, 'program.mjs')]] : [join(out, 'program'), []];
  const r = spawnSync(cmd[0], cmd[1], { encoding: 'utf8', timeout: 120000, cwd: dir });
  return r;
}

// paths:: is built on gfx, whose only implementation is the native one, so the js backend refuses the
// import at build time. The interpreter and llvm both run it, and the trap was in Ruu code, so those
// two are where it can be seen.
for (const backend of ['interpreter', 'llvm']) {
  test(`a path with open set and nothing closed closes to nothing on ${backend}`, (t) => {
    if (backend === 'llvm' && !zig) return t.skip('RUU_ZIG is not set: no llvm toolchain in this environment');
    const f = join(dir, `trap-${backend}.ruu`);
    writeFileSync(f, TRAP_CASE);
    let r;
    if (backend === 'interpreter') {
      r = spawnSync(process.execPath, [ruu, 'run', f, `--module-root=${join(root, 'engine', 'gpu')}`], { encoding: 'utf8', timeout: 120000, cwd: dir });
    } else {
      r = run('trap', TRAP_CASE, 'llvm');
    }
    assert.equal(r.status, 0, `it trapped: ${r.stderr}`);
    assert.match(r.stdout, /^closed=0 open=false$/m, r.stdout);
  });

  test(`every paths operation keeps the invariant on ${backend}`, (t) => {
    if (backend === 'llvm' && !zig) return t.skip('RUU_ZIG is not set: no llvm toolchain in this environment');
    let r;
    if (backend === 'interpreter') {
      const f = join(dir, `inv-${backend}.ruu`);
      writeFileSync(f, INVARIANT);
      r = spawnSync(process.execPath, [ruu, 'run', f, `--module-root=${join(root, 'engine', 'gpu')}`], { encoding: 'utf8', timeout: 120000, cwd: dir });
    } else {
      r = run('inv', INVARIANT, 'llvm');
    }
    assert.equal(r.status, 0, r.stderr);
    const lines = r.stdout.trim().split('\n');
    for (const line of lines) {
      if (!line.startsWith('copy carried')) assert.match(line, /consistent=true/, `invariant broken after an operation: ${line}`);
    }
    // The copy keeps the current point and the open flag: a hand copy of the four vectors dropped both,
    // and a later line_to on such a copy would start a new subpath instead of continuing.
    assert.match(r.stdout, /^copy carried open=true cx=15360 cy=10240$/m, r.stdout);
  });
}
