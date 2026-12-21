// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// THE HALF OF THE CLAIM RULE THAT HAS NO RED UNTIL IT IS WRONG: taking over a build that is still
// alive. The takeover path has a test next door - a worker that finds a dead claim must not wait two
// minutes for it - but the control, the worker that finds a LIVE claim and waits, was a probe removed
// before the commit. A proof that lives in a commit message regresses silently the first time somebody
// changes RT_STALE_MS or the heartbeat interval, and this whole subject is a failure nobody could see.
//
// So the control is committed, and the assertion that matters is the NEGATIVE one: at a moment just
// under the threshold, with the claim being touched the way an owner touches its own, the waiting
// build must not have taken over and must not have finished. "It finished" only says the object
// arrived; "it had not taken over" is the property that keeps one slow build from becoming two
// builds racing on one cache key.
//
// BOTH NUMBERS ARE READ OUT OF compiler/backend/llvm.js rather than typed here. A test that hardcodes
// 15000 goes green for the wrong reason the day the constant moves, and the constant is exactly what
// a later change is most likely to touch.
//
// THE COST IS DELIBERATE: the first test has to sit just under RT_STALE_MS (15 s at the time of
// writing) with a real build waiting, because "not yet" cannot be observed any earlier than the
// moment before "yes". Measured on one box: 31.9 s for the first and 19.0 s for the second, 51 s for
// the file, most of it the two warm builds and the 14 s of waiting that is the assertion. A shorter
// version would be a different test.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, existsSync, readdirSync, readFileSync, rmSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { getBackend } from '../compiler/backend/index.js';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const RUU = join(ROOT, 'bin', 'ruu.js');
const llvm = getBackend('llvm');
const toolchain = llvm.available();
const opts = toolchain.ok ? {} : { skip: `llvm backend unavailable: ${toolchain.reason}` };

const LLVM_SRC = readFileSync(join(ROOT, 'compiler/backend/llvm.js'), 'utf8');
function constant(name) {
  const m = new RegExp(`const ${name} = (\\d+);`).exec(LLVM_SRC);
  assert.ok(m, `no \`const ${name} = <number>;\` in compiler/backend/llvm.js, so this test cannot check the claim against the number the code uses`);
  return Number(m[1]);
}
const STALE_MS = constant('RT_STALE_MS');
const BEAT_MS = constant('RT_BEAT_MS');

const SRC = 'fn main() {\n  print("claim heartbeat");\n}\n';

// The object is what readiness means (rtCacheDir waits for ruu_rt.o, not for the directory), so the
// test removes it after warming the key: a directory that holds a finished object is never a wait.
function startBuild(home, out) {
  const started = Date.now();
  let stderr = '';
  const child = spawn(process.execPath, [RUU, 'build', '--backend=llvm', `--out=${out}`, join(home, 'main.ruu')], {
    cwd: ROOT,
    env: { ...process.env, HOME: home },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stderr.on('data', (b) => { stderr += b; });
  child.stdout.on('data', () => {});
  const done = new Promise((resolve) => child.on('close', (code) => resolve({ code, stderr, ms: Date.now() - started })));
  return { child, done, stderr: () => stderr };
}

function build(home, out) { return startBuild(home, out).done; }

// The cache holds one directory per (zig version, argv, runtime source, headers), so a warm build
// leaves exactly one key for this HOME and this program.
function keyDir(home) {
  const rt = join(home, '.cache', 'ruu', 'rt');
  // The cache root also holds `audit` and `headers.json`; a key is a directory named by its hash.
  const keys = existsSync(rt) ? readdirSync(rt).filter((k) => /^[0-9a-f]{16}$/.test(k)) : [];
  assert.equal(keys.length, 1, `expected one runtime cache key in ${rt}, found ${keys.length}: ${keys.join(', ')}`);
  return join(rt, keys[0]);
}

async function warmedHome() {
  const home = mkdtempSync(join(tmpdir(), 'ruu-claim-'));
  writeFileSync(join(home, 'main.ruu'), SRC);
  const first = await build(home, join(home, 'out-warm'));
  assert.equal(first.code, 0, `the warm build failed (${first.code}) so the cache key was never created: ${first.stderr.slice(-600)}`);
  const dir = keyDir(home);
  rmSync(join(dir, 'ruu_rt.o'), { force: true });
  return { home, dir };
}

test('a claim that is still heartbeating is waited for, not taken over', opts, async () => {
  const { home, dir } = await warmedHome();
  const claim = join(dir, `claim.${process.pid}`);
  writeFileSync(claim, '');
  // Touched the way an owner touches its own claim, at the interval the owner uses.
  const beat = setInterval(() => { try { const n = new Date(); utimesSync(claim, n, n); } catch {} }, Math.max(50, Math.floor(BEAT_MS / 2)));

  const waiting = startBuild(home, join(home, 'out-wait'));
  let early;
  try {
    const threshold = Math.max(1000, STALE_MS - Math.max(1000, BEAT_MS));
    early = await Promise.race([
      waiting.done.then((r) => ({ finished: true, r })),
      new Promise((resolve) => setTimeout(() => resolve({ finished: false }), threshold)),
    ]);
    // THE ASSERTION THIS TEST EXISTS FOR.
    assert.equal(early.finished, false,
      `the second build finished after ${threshold} ms while the claim was being touched every ${BEAT_MS} ms: a claim that is still moving has a live owner, so it must be waited for, not taken over (RT_STALE_MS = ${STALE_MS})`);
    assert.doesNotMatch(waiting.stderr(), /took the claim over/,
      `the second build took over a claim that was still heartbeating after ${threshold} ms: taking over a LIVE build is worse than waiting for a dead one, because two workers then compile one key`);
  } finally {
    clearInterval(beat);
  }

  // Release it the way an owner does, so the waiting build can finish and this test is not a 120 s
  // wait for a claim nobody owns any more.
  rmSync(claim, { force: true });
  const r = await waiting.done;
  assert.equal(r.code, 0, `the second build failed (${r.code}) after the claim was released, so it never got its object: ${r.stderr.slice(-800)}`);
  // And the release is a takeover, which must say what it read rather than happening silently.
  assert.match(r.stderr, /took the claim over and compiled its own copy in /,
    'the build that waited had to take the claim over once it was released, and the takeover must be reported');
});

test('a claim that stopped moving is taken over, and the takeover says what it read', opts, async () => {
  const { home, dir } = await warmedHome();
  const claim = join(dir, 'claim.999999');
  writeFileSync(claim, '');
  // Stale by more than the threshold, which is the state a killed build leaves behind.
  const old = new Date(Date.now() - STALE_MS - 5000);
  utimesSync(claim, old, old);

  const r = await build(home, join(home, 'out-stale'));
  assert.equal(r.code, 0, `the build failed (${r.code}) instead of taking the stale claim over: ${r.stderr.slice(-800)}`);
  assert.match(r.stderr, new RegExp(`has no live owner \\(last moved \\d+s ago, claim claim\\.999999\\)`),
    `the takeover line must name the claim it took over and the age it read; got: ${r.stderr.slice(-400)}`);
  assert.match(r.stderr, /took the claim over and compiled its own copy in /,
    'the build that took a stale claim over must say so: a recovery nobody can see is the next version of this bug');
});
