// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
//
// THE ARM-END FREE MUST NOT FREE A STATIC BLOCK. A payload binding can hold a literal, and the free
// the arm emits for an owned binding has to ask whether the block is a heap block at all. With
// ownership alone as the gate (6fe361f3) this fixture exits 134 on llvm with no output, and
// patterns_nested.ruu exits 134 on llvm / 70 on wasm beside it.
//
// The assertion is the program's own four lines, compared to the interpreter AND to the literals:
// the interpreter is the source of truth the compiler under test cannot mutate, and the literals are
// there so a wrong interpreter cannot make both sides agree.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'tests/fixtures/match_arm/static_payload.ruu');
const EXPECTED = 'B x\nA 4\nQ\ndone static-payload\n';
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const dirs = [];
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

for (const backend of ['llvm', 'wasm']) {
  test(`a match-arm binding of a static literal is not freed, on ${backend}`, { skip: !zigOk && 'no zig' }, () => {
    const d = mkdtempSync(join(tmpdir(), 'ruu-armstatic-'));
    dirs.push(d);
    const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', src, `--backend=${backend}`, `--out=${join(d, 'out')}`], { encoding: 'utf8' });
    assert.equal(b.status, 0, `the fixture must build: ${b.stdout}${b.stderr}`);
    const run = backend === 'llvm' ? [join(d, 'out/program')] : [process.execPath, join(d, 'out/program.mjs')];
    const r = spawnSync(run[0], run.slice(1), { encoding: 'utf8', env: { ...process.env, MALLOC_CHECK_: '3', MALLOC_PERTURB_: '165' } });
    assert.equal(r.status, 0, `the program must exit 0, not free a static block: ${r.stdout}${r.stderr}`);
    assert.equal(r.stdout, EXPECTED, 'the program prints its four lines');
    const interp = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'run', src], { encoding: 'utf8' });
    assert.equal(r.stdout, interp.stdout, 'and they are the interpreter\'s own bytes');
  });
}
