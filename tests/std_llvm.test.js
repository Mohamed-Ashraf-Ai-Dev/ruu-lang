import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readdirSync, existsSync, readFileSync, mkdirSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { llvmInternals } from '../compiler/backend/llvm.js';
const { findZig } = llvmInternals;

// Every program in tests/fixtures/std_llvm calls std natives that the llvm and wasm
// backends lower. Each is run on the interpreter, built for llvm and for wasm, and the
// stdout, exit status and trap position must match the interpreter byte for byte.
// Skipped, not passed, when zig is missing.
//
// Parity is byte for byte except for one class of difference, written down here because it has now
// come up twice (BUILT_CAP_HINT below and BUILT_ROOT_HINT): a built binary may end a message with a
// parenthetical hint that is only true of something fixed at build time (the capabilities it was
// built with, the filesystem root it was built with), and the interpreter must not say it, because
// there the same sentence is false. Parity compares the message without that parenthetical, one
// named string per fixture and per backend, and a check fails if the built binary stops carrying
// it so the allowance goes with its cause. A third difference of this kind gets its own named
// string next to these two; it never widens either of them.
const zig = (() => { try { return findZig(); } catch { return null; } })();
const root = new URL('./fixtures/std_llvm/', import.meta.url).pathname;
const dir = mkdtempSync(join(tmpdir(), 'std-llvm-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const trap = (s) => (s.match(/:(\d+):(\d+): runtime error (.*)$/m) ?? []).slice(1).join(':');

for (const f of readdirSync(root).filter((x) => x.endsWith('.ruu'))) {
  for (const backend of ['js', 'llvm', 'wasm']) {
    test(`${f} on ${backend} matches the interpreter`, { skip: backend !== 'js' && !zig ? 'zig is not available' : false }, () => {
      // fs_* fixtures write files next to the program (that is the filesystem root), so each
      // run gets its own empty copy of the program, and its directory is masked in the output.
      const isFs = f.startsWith('fs_');
      const work = join(dir, `${f}-${backend}-src`);
      if (isFs) { mkdirSync(work, { recursive: true }); copyFileSync(join(root, f), join(work, f)); }
      const src = isFs ? join(work, f) : join(root, f);
      const mask = (t) => (isFs ? t.split(work).join('<root>') : t);
      // An optional <name>.stdin file next to the program is fed to the interpreter and to every build.
      const sidecar = src.replace(/\.ruu$/, '.stdin');
      const input = existsSync(sidecar) ? readFileSync(sidecar) : '';
      const aWork = isFs ? join(dir, `${f}-${backend}-interp-src`) : null;
      if (isFs) { mkdirSync(aWork, { recursive: true }); copyFileSync(join(root, f), join(aWork, f)); }
      // os:: reads nothing unless the run grants it; the os_ fixtures grant both.
      const caps = f.startsWith('os_') ? ['--cap=args,env'] : [];
      const a = spawnSync(process.execPath, [resolve('bin/ruu.js'), 'run', ...caps, isFs ? join(aWork, f) : src], { encoding: 'utf8', input, ...(isFs ? {cwd:aWork} : {}) });
      if (isFs) a.stdout = a.stdout.split(aWork).join('<root>');
      const out = join(dir, `${f}-${backend}`);
      const b = spawnSync(process.execPath, ['bin/ruu.js', 'build', ...caps, src, `--backend=${backend}`, `--out=${out}`], { encoding: 'utf8' });
      assert.equal(b.status, 0, b.stderr);
      const run = backend === 'js' ? [process.execPath, join(out, 'program.mjs')] : backend === 'llvm' ? [join(out, 'program')] : [process.execPath, join(out, 'program.mjs')];
      const c = spawnSync(run[0], run.slice(1), { encoding: 'utf8', input, ...(isFs ? {cwd:work} : {}) });
      const plain = (t) => t.split('\n').filter((l) => !/Warning|trace-warnings|runtime error|^\s+(at |\^)|^\s*$/.test(l)).join('\n');
      assert.equal(plain(c.stderr), plain(a.stderr));
      // A built binary has its filesystem root baked in at build time, and its escape error says so
      // and says how to change it; the interpreter's root is the directory it was started in, so
      // that sentence would be wrong there. That one parenthesis is the only allowance, only for the
      // fixture that prints the message and only on the two built backends: the native name and the
      // path are still compared byte for byte.
      const BUILT_ROOT_HINT = " (this binary's root, baked in at build time; rebuild with --fs-root=<dir> or --fs-open)";
      const rootAllowance = f === 'fs_natives.ruu' && backend !== 'js';
      const builtOut = rootAllowance ? mask(c.stdout).split(BUILT_ROOT_HINT).join('') : mask(c.stdout);
      assert.equal(builtOut, a.stdout);
      assert.equal(c.status, a.status);
      // The js backend gives the crypto trap no line and column: known gap, see the fixture.
      // A built binary cannot be handed a capability at run time the way `ruu run --cap=` can, so
      // its capability trap says "this binary was built without the capability: rebuild with
      // --cap=env" where the interpreter says "run with --cap=env". That one sentence is the only
      // allowance, and only for this fixture on the two built backends: the line:col prefix, the
      // native name and the (os::denied) tail are still compared byte for byte.
      const BUILT_CAP_HINT = 'this binary was built without the capability: rebuild with --cap=env';
      const INTERP_CAP_HINT = 'run with --cap=env';
      const capAllowance = f === 'cap_denied_trap.ruu' && backend !== 'js';
      const norm = (t) => (capAllowance ? t.split(BUILT_CAP_HINT).join(INTERP_CAP_HINT) : t);
      if (!(backend === 'js' && /^crypto_.*trap\.ruu$/.test(f))) assert.equal(norm(trap(c.stderr)), trap(a.stderr));
      else assert.match(c.stderr, /runtime error \[crypto\] /);
      // Prove the allowance is in use rather than incidental: if the built trap ever stops saying
      // it was built without the capability, this goes red so the allowance gets removed with it.
      // The allowance is in use, not incidental: if the built message stops carrying the hint, this
      // goes red so the allowance is removed with it.
      if (rootAllowance) assert.ok(c.stdout.includes(BUILT_ROOT_HINT), 'the built binary no longer carries the root hint, remove the allowance');
      if (capAllowance) assert.ok(trap(c.stderr).includes(BUILT_CAP_HINT), `the built trap no longer carries the built-binary hint, remove the allowance: ${trap(c.stderr)}`);
    });
  }
}
