import test from 'node:test';
import assert from 'node:assert/strict';
import { stripWarnings } from './strip_warnings.mjs';
import { mkdtempSync, rmSync, readdirSync, existsSync, readFileSync, mkdirSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { llvmInternals } from '../compiler/backend/llvm.js';
const { findZig } = llvmInternals;

// WHAT THIS SWEEP DOES AND DOES NOT PROVE. It walks the directory, so every file here runs without
// being named by any test - 78 of the 81 are in that position - and what it asserts is agreement: the
// build exits 0 and stdout, stderr and status equal the interpreter's, on js, llvm and wasm. It does
// NOT assert a cost or a leak for any of them, and for a fixture whose subject is an allocation that
// is the wrong oracle, because all four backends leaking identically passes. A fixture written to
// guard a number belongs where a counter is asserted (tests/swept_fixture_claims.test.js,
// tools/leak/shapes.mjs, or a test that reads tools/leak/mtrack_live.c); see tests/fixtures/README.md.
//
// Every program in tests/fixtures/std_llvm calls std natives that the llvm and wasm
// backends lower. Each is run on the interpreter, built for llvm and for wasm, and the
// stdout, exit status and trap position must match the interpreter byte for byte.
// Skipped, not passed, when zig is missing.
//
// Parity is byte for byte except for one class of difference, written down here because it keeps
// coming up: a built binary may say something the interpreter must not, because it is only true of
// something fixed at build time. One case is live (BUILT_CAP_HINT below, the capabilities the binary
// was built with). It is one named string per fixture and per backend, and a check fails if the
// built binary stops saying it, so the allowance goes red with its cause rather than outliving it.
//
// A second case is gone, and its allowance with it. Until a8b17119 the built binary's outside-root
// refusal ended with a parenthetical naming the root baked in at build time; the interpreter could
// not say that, so this test masked the parenthetical out. a8b17119 took it out of the built
// message on purpose so every backend says one sentence, and tests/fs_root_message.test.js now pins
// that on all four backends. The mask had nothing left to hide, the guard on it reported exactly
// that, and the allowance is removed rather than widened to cover the new message. A new difference
// of this kind gets its own named string; it never widens an existing one.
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
      // The interpreter prints the checker's warnings and a built artifact cannot, so the warning
      // blocks come out of both sides before this comparison. tests/warnings_stripped.test.js is
      // the control for that drop: a different reason still differs through it.
      const plain = (t) => stripWarnings(t).split('\n').filter((l) => !/Warning|trace-warnings|runtime error|^\s+(at |\^)|^\s*$/.test(l)).join('\n');
      assert.equal(plain(c.stderr), plain(a.stderr));
      // An outside-root refusal reads the same on every backend: a8b17119 took the build-time
      // parenthetical out of the built message so all four say one sentence, and
      // tests/fs_root_message.test.js pins that. There is no allowance here to hide a difference.
      assert.equal(mask(c.stdout), a.stdout);
      assert.equal(c.status, a.status);
      // A built artifact cannot be handed a capability at run time the way `ruu run --cap=` can, so
      // its capability trap says "this binary was built without the capability: rebuild with
      // --cap=env" where the interpreter says "run with --cap=env". The split is run-versus-build,
      // not interpreter-versus-native: js is a built artifact too, so this allowance covers all
      // three built backends and only this fixture. The line:col prefix, the native name and the
      // (os::denied) tail are still compared byte for byte.
      const BUILT_CAP_HINT = 'this binary was built without the capability: rebuild with --cap=env';
      const INTERP_CAP_HINT = 'run with --cap=env';
      const capAllowance = f === 'cap_denied_trap.ruu';
      const norm = (t) => (capAllowance ? t.split(BUILT_CAP_HINT).join(INTERP_CAP_HINT) : t);
      // The js backend used to give a crypto trap no line and column, and this comparison was
      // skipped for those fixtures on that backend. It reports the same position now - checked on
      // all three crypto_*trap fixtures, which print byte-identical `file:line:col: runtime error
      // [crypto] ...` on the interpreter and on js - so the skip is gone and every backend is
      // compared the same way. An allowance that outlives its gap is a test that can only pass.
      assert.equal(norm(trap(c.stderr)), trap(a.stderr));
      // Prove the allowance is in use rather than incidental: if the built trap ever stops saying
      // it was built without the capability, this goes red so the allowance gets removed with it.
      if (capAllowance) assert.ok(trap(c.stderr).includes(BUILT_CAP_HINT), `the built trap no longer carries the built-binary hint, remove the allowance: ${trap(c.stderr)}`);
    });
  }
}
