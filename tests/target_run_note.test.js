// The build's note about where its artifact runs must be true.
//
// `ruu build --backend=llvm --target=x86_64-linux` printed that the binary "was built here and cannot
// be run on this machine", and that exact static binary ran on this x86_64 host and printed its
// output. The message was wrong in the direction that costs the reader something: it told them not to
// try. A target that is this machine's own platform says so, and only a genuinely foreign one says
// the artifact was cross-built for another platform.
//
// The same command also offered "run it with: node <binary>" for a native executable, because the
// cross path reported every artifact as non-native. Both are covered here, in both directions.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { llvmInternals } from '../compiler/backend/llvm.js';

const { runsOnHost, targetNote, TARGETS } = llvmInternals;
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'ruu-run-note-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const t = (name) => ({ name, ...TARGETS[name] });
const host = (os, arch) => ({ os, arch });

test('a target that is this machine runs here, and the note says so', () => {
  const note = targetNote('program', t('x86_64-linux'), host('linux', 'x86_64'));
  assert.match(note, /runs here/);
  assert.doesNotMatch(note, /cannot|another platform/, 'a binary that runs here must not be called unrunnable');
  assert.match(note, /this machine is x86_64 Linux/);
  // The other same-platform pairs, so the rule is the platform's and not one hard-coded host.
  assert.equal(runsOnHost(t('aarch64-linux'), host('linux', 'aarch64')), 'yes');
  assert.equal(runsOnHost(t('x86_64-macos'), host('macos', 'x86_64')), 'yes');
  assert.equal(runsOnHost(t('aarch64-macos'), host('macos', 'aarch64')), 'yes');
  assert.equal(runsOnHost(t('x86_64-windows'), host('windows', 'x86_64')), 'yes');
});

test('a genuinely foreign target is named as cross-built, not as a runnable binary', () => {
  for (const [name, h] of [
    ['aarch64-linux', host('linux', 'x86_64')],
    ['x86_64-linux', host('linux', 'aarch64')],
    ['x86_64-windows', host('linux', 'x86_64')],
    ['x86_64-macos', host('linux', 'x86_64')],
    ['aarch64-linux-android', host('linux', 'x86_64')],
  ]) {
    assert.equal(runsOnHost(t(name), h), 'no', `${name} on ${h.os}/${h.arch} is another machine`);
    const note = targetNote('program', t(name), h);
    assert.match(note, /cross-built for another platform/, `${name}'s note must say it was cross-built`);
    assert.doesNotMatch(note, /runs here/, `${name}'s note must not claim it runs here`);
  }
});

test('the two cases that need a compat layer say which layer, not a bare no', () => {
  const arm = targetNote('program', t('armv7-linux'), host('linux', 'aarch64'));
  assert.equal(runsOnHost(t('armv7-linux'), host('linux', 'aarch64')), 'compat');
  assert.match(arm, /32-bit compat layer/);
  const rosetta = targetNote('program', t('x86_64-macos'), host('macos', 'aarch64'));
  assert.equal(runsOnHost(t('x86_64-macos'), host('macos', 'aarch64')), 'compat');
  assert.match(rosetta, /Rosetta/);
});

// The behaviour the defect was reported from: build for this machine's platform and run the binary.
const zig = process.env.RUU_ZIG ?? (() => {
  const r = spawnSync('sh', ['-c', 'command -v zig'], { encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : null;
})();
const here = { os: { linux: 'linux', darwin: 'macos', win32: 'windows' }[process.platform], arch: { x64: 'x86_64', arm64: 'aarch64', arm: 'arm' }[process.arch] };
const samePlatform = here.os === 'linux' && here.arch === 'x86_64';
const build = (target, out) => spawnSync(process.execPath, ['bin/ruu.js', 'build', join(dir, 'hello.ruu'), '--backend=llvm', `--target=${target}`, `--out=${join(dir, out)}`],
  { cwd: root, encoding: 'utf8', env: { ...process.env, ...(zig ? { RUU_ZIG: zig } : {}) } });

test('a build for this machine\'s own platform runs, and is offered as runnable', { skip: (zig && samePlatform) ? false : 'needs zig and an x86_64 Linux host' }, () => {
  writeFileSync(join(dir, 'hello.ruu'), 'fn main() { print("hello from a cross target"); }\n');
  const r = build('x86_64-linux', 'same');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /so it runs here: \.\/program/, 'the note must say the binary runs here');
  assert.doesNotMatch(r.stdout, /cannot|another platform/, 'the note must not warn the reader off');
  assert.match(r.stdout, /run it with: .*program/, 'a runnable build must offer the command');
  assert.doesNotMatch(r.stdout, /run it with: node /, 'a native executable is not run with node');
  const ran = spawnSync(join(dir, 'same', 'program'), [], { encoding: 'utf8' });
  assert.equal(ran.status, 0, `the binary must run here: ${ran.stderr}`);
  assert.match(ran.stdout, /hello from a cross target/, 'and it must be the program that was built');
});

test('a build for a foreign target says it was cross-built and offers no run command', { skip: zig ? false : 'needs zig to cross-compile' }, () => {
  writeFileSync(join(dir, 'hello.ruu'), 'fn main() { print("hello from a cross target"); }\n');
  const foreign = here.os === 'linux' && here.arch === 'x86_64' ? 'aarch64-linux' : 'x86_64-linux';
  const r = build(foreign, 'foreign');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /cross-built for another platform/, `the note must say ${foreign} was cross-built`);
  assert.doesNotMatch(r.stdout, /so it runs here/, 'and it must not claim it runs here');
  assert.doesNotMatch(r.stdout, /run it with/, 'a binary this machine cannot run gets no run command');
});
