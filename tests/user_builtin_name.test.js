// A NAME IS NOT A BUILTIN: A PROGRAM'S OWN `len` OR `print` KEEPS WHAT IT STORES.
//
// stringParamNotKept decides whether a callee keeps its string parameter, and its callers act on that
// answer to FREE - the caller frees the argument at the end of its block. It treated a call to a
// function NAMED print or len as a read that keeps nothing, with `cn` being the callee path's single
// segment and no check that the name resolves to the builtin. So a program with its own
// `fn len(s: string) { kept = s; ... }` had its argument freed under the store.
//
// Measured on 2b194165: llvm printed k=[k=[k=[k] three runs running where the interpreter printed
// k=[a1]; renaming the user function to len2 printed k=[a1] on both. The free decision turned on the
// NAME of a function in the program, which is why the two fixtures here differ only by that name -
// the second is the control that says the fix does not change the renamed case.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const FIX = join(root, 'tests/fixtures/user_builtin_name');
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const dirs = [];
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const run = (name) => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-ubn-'));
  dirs.push(d);
  const src = join(FIX, `${name}.ruu`);
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', src, '--backend=llvm', `--out=${join(d, 'out')}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, `${name}: ${b.stdout}${b.stderr}`);
  const r = spawnSync(join(d, 'out/program'), [], { encoding: 'utf8', env: { ...process.env, MALLOC_CHECK_: '3', MALLOC_PERTURB_: '165' } });
  assert.equal(r.status, 0, `${name}: exited ${r.status}: ${r.stdout}${r.stderr}`);
  return r.stdout.trim();
};

test('a user function named len that stores its argument keeps it', { skip: !zigOk && 'no zig' }, () => {
  assert.equal(run('user_len_keeps'), 'k=[a1]', 'the module var must hold the string the caller built');
});

test('the control: the same program with the function renamed len2', { skip: !zigOk && 'no zig' }, () => {
  assert.equal(run('user_len2_keeps'), 'k=[a1]', 'the renamed case must read the same as it did before the fix');
});
