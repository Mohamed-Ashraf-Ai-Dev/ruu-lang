// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// The runtime cache is a directory per (zig version, compiler argv, emitted runtime source, runtime
// headers). Three test processes build at once on the rest lane, so the cache is used by more than
// one worker at a time, and a directory that exists is not a value that says the work is done: the
// object appearing by rename is. This test is the contention that rule exists for.
//
// It would have caught the failure it was written after: lld-link and ld.lld reporting "cannot open
// ~/.cache/ruu/rt/<key>/ruu_rt.o: No such file or directory" for a key another worker was still
// compiling into, and for keys evicted out from under a link.
//
// Two shapes, because they fail differently:
//   - more distinct keys than the cache holds, built at once, so eviction runs while other workers
//     are mid-compile. A directory with no object in it belongs to someone still working (or to
//     someone who died there), and eviction may not take it.
//   - the same key built by four workers at once, so three of them find the directory claimed and
//     no object in it. Readiness has to be the object: they wait for it, bounded, and never hand
//     the linker a path that may never appear.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, existsSync, readdirSync, rmSync, statSync } from 'node:fs';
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

const SRC = 'fn main() {\n  print("cache contention");\n}\n';

function build(home, out, extra) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [RUU, 'build', '--backend=llvm', `--out=${out}`, ...extra, join(home, 'main.ruu')], {
      cwd: ROOT,
      env: { ...process.env, HOME: home },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stderr = '';
    child.stderr.on('data', (b) => { stderr += b; });
    child.stdout.on('data', () => {});
    child.on('close', (code) => resolve({ code, stderr }));
  });
}

// What the cache looked like when something went wrong. A plumbing failure (the child never started,
// the flag was wrong, the program was not written) and a fix failure (a worker linked an object that
// was not there) have to be distinguishable in the log without anyone reasoning about which one it
// probably was, so a failure prints every key's directory, every file in it with its size, and the
// claim files with their age.
function cacheState(home) {
  const rt = join(home, '.cache', 'ruu', 'rt');
  if (!existsSync(rt)) return `  runtime cache: ${rt} does not exist`;
  const out = [`  runtime cache: ${rt}`];
  for (const key of readdirSync(rt).sort()) {
    const dir = join(rt, key);
    let files;
    try { files = readdirSync(dir); } catch { out.push(`    ${key}: unreadable`); continue; }
    const parts = files.sort().map((f) => {
      let size = 0;
      let age = 0;
      try { const st = statSync(join(dir, f)); size = st.size; age = Date.now() - st.mtimeMs; } catch {}
      return f.startsWith('claim.') ? `${f}(${Math.round(age / 1000)}s old)` : `${f}(${size}B)`;
    });
    out.push(`    ${key}: ${parts.join(' ') || '(empty)'}`);
  }
  return out.join('\n');
}

test('the runtime cache survives more concurrent keys than it holds', opts, async () => {
  const home = mkdtempSync(join(tmpdir(), 'ruu-rt-cap-'));
  writeFileSync(join(home, 'main.ruu'), SRC);
  try {
    // Ten distinct keys: the emitted runtime source carries the allow-list, so each host list is
    // its own translation unit and its own cache entry. The cache holds eight.
    const runs = [];
    for (let i = 0; i < 10; i++) runs.push(build(home, join(home, `out${i}`), [`--net-allow=host${i}.example`]));
    const done = await Promise.all(runs);
    const bad = done.map((r, i) => ({ i, ...r })).filter((r) => r.code !== 0);
    assert.deepEqual(bad.map((r) => ({ i: r.i, stderr: r.stderr.slice(0, 400) })), [],
      `a concurrent build failed while another worker was filling the runtime cache\n${cacheState(home)}`);
    for (let i = 0; i < 10; i++) assert.ok(existsSync(join(home, `out${i}`, 'program')), `build ${i} produced no program`);
    // The cache is still a cache: at least one finished entry survives.
    const rt = join(home, '.cache', 'ruu', 'rt');
    const entries = existsSync(rt) ? readdirSync(rt).filter((x) => existsSync(join(rt, x, 'ruu_rt.o'))) : [];
    assert.ok(entries.length >= 1, 'no finished runtime object was kept');
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('four workers on one key never link an object that is not there', opts, async () => {
  const home = mkdtempSync(join(tmpdir(), 'ruu-rt-same-'));
  writeFileSync(join(home, 'main.ruu'), SRC);
  try {
    const runs = [];
    for (let i = 0; i < 4; i++) runs.push(build(home, join(home, `same${i}`), []));
    const done = await Promise.all(runs);
    const bad = done.map((r, i) => ({ i, ...r })).filter((r) => r.code !== 0);
    assert.deepEqual(bad.map((r) => ({ i: r.i, stderr: r.stderr.slice(0, 400) })), [],
      `a worker on a shared cache key failed: readiness is the object, not the directory\n${cacheState(home)}`);
    for (let i = 0; i < 4; i++) assert.ok(existsSync(join(home, `same${i}`, 'program')), `build ${i} produced no program`);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
