// The backend matrix has one legitimate hole: two answers that differ BY DESIGN between targets, and
// they are asserted here rather than listed in a table, because a table keeps saying the old thing
// when a side moves and a test fails. Both sides are asserted in both directions - a change on the odd
// side (wasm answering "wasm32") and a change on the normal side (llvm answering something else) are
// each caught. docs/BACKENDS.md's platform-difference table describes what this file proves; if the two
// disagree, this file wins and the page is corrected.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

const dirs = [];
function tempDir() { const d = mkdtempSync(join(tmpdir(), 'ruu-platform-')); dirs.push(d); return d; }
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

const SRC = `fn main() {
  print(os::platform());
  match os::cwd() { Result::Ok(p) => print("cwd:" + p), Result::Err(e) => print("cwd-err:" + e.code) }
}
`;

// Every backend that can build here, and the answer each must give. `cwd` is null for a target that
// has no filesystem of its own: there the call must refuse with os::no_cwd rather than invent one.
const EXPECT = {
  llvm: { platform: 'linux', cwd: 'answer' },
  wasm: { platform: 'wasm', cwd: null },
};

function build(b) {
  const dir = tempDir();
  const p = join(dir, 'main.ruu');
  writeFileSync(p, SRC);
  const out = join(dir, 'out');
  const r = spawnSync(process.execPath, ['bin/ruu.js', 'build', p, '--backend=' + b, '--out=' + out], { encoding: 'utf8' });
  return { r, out, cwd: dir };
}
function run(b, out, cwd) {
  const cmd = b === 'llvm' ? join(out, 'program') : process.execPath;
  const args = b === 'llvm' ? [] : [join(out, 'program.mjs')];
  return spawnSync(cmd, args, { encoding: 'utf8', cwd });
}

for (const [b, want] of Object.entries(EXPECT)) {
  const avail = getBackend(b).available();
  test(`${b}: os::platform answers '${want.platform}' and os::cwd ${want.cwd ? 'answers' : 'refuses with os::no_cwd'}`, { skip: avail.ok ? false : `backend unavailable: ${avail.reason}` }, () => {
    const { r, out, cwd } = build(b);
    assert.equal(r.status, 0, r.stderr);
    const p = run(b, out, cwd);
    assert.equal(p.status, 0, p.stderr);
    const lines = p.stdout.trim().split('\n');
    assert.equal(lines[0], want.platform, `os::platform on ${b}`);
    if (want.cwd) assert.match(lines[1], /^cwd:\//, `os::cwd on ${b} must answer with a path`);
    else assert.equal(lines[1], 'cwd-err:os::no_cwd', `os::cwd on ${b} must refuse`);
  });
}

// The interpreter is the fourth surface and answers like a host program: it runs on the machine, so it
// has a working directory and a platform name, and neither may become "wasm".
test('interpreter: os::platform is a host name and os::cwd answers', () => {
  const dir = tempDir();
  const p = join(dir, 'main.ruu');
  writeFileSync(p, SRC);
  // bin/ruu.js is named absolutely: this call's cwd is the temp directory, so a relative path would
  // be resolved there and node would not find the CLI (which is how this test first failed).
  const cli = join(process.cwd(), 'bin', 'ruu.js');
  const r = spawnSync(process.execPath, [cli, 'run', p], { encoding: 'utf8', cwd: dir });
  assert.equal(r.status, 0, r.stderr);
  const lines = r.stdout.trim().split('\n');
  assert.notEqual(lines[0], 'wasm', 'the interpreter must not answer as a wasm target');
  assert.match(lines[1], /^cwd:/);
});
