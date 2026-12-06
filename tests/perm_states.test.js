// The permission contract, checked on the JVM: four words, one decision, and the two cases that a
// device run reaches only by hand.
//
//   granted | denied | denied_permanently | not_declared
//
// perm_state must answer without prompting and perm_request must be the only thing that can prompt;
// both answer through Perms.state, so they cannot disagree. This test is what makes "cannot
// disagree" a fact rather than a comment: it drives the decision directly, including the case that
// must never be reported as an ordinary denial (the user turned the dialog off) and the one that
// must never be reported as a denial at all (the manifest never asked).
//
// It skips, with a reason, when there is no Java compiler here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const perms = join(root, 'compiler/backend/apk/wrapper/dev/ruu/app0/Perms.java');
const harness = join(root, 'tests/bridge/PermsHarness.java');

const has = (cmd) => spawnSync('sh', ['-c', `command -v ${cmd}`], { encoding: 'utf8' }).status === 0;

function compiler() {
  if (has('javac')) return { cmd: 'javac', args: [] };
  const ecj = process.env.RUU_ECJ || '';
  if (ecj && existsSync(ecj) && has('java')) return { cmd: 'java', args: ['-jar', ecj] };
  return null;
}

test('the four permission words, and the decision between them', { timeout: 120000 }, (t) => {
  const cc = compiler();
  if (!cc) return t.skip('no javac and no RUU_ECJ jar here: set one to run the permission harness');

  const out = mkdtempSync(join(tmpdir(), 'ruu-perms-'));
  try {
    const build = spawnSync(cc.cmd, [
      ...cc.args, '-source', '1.8', '-target', '1.8', '-encoding', 'UTF-8', '-nowarn',
      '-d', out, perms, harness,
    ], { encoding: 'utf8' });
    assert.equal(build.status, 0, `compiling Perms.java and its harness failed:\n${build.stdout}${build.stderr}`);

    const run = spawnSync('java', ['-cp', out, 'dev.ruu.app0.PermsHarness'], { encoding: 'utf8' });
    const log = String(run.stdout) + String(run.stderr);
    assert.equal(run.status, 0, `the permission harness failed (status ${run.status}):\n${log.slice(-3000)}`);

    const last = log.trim().split('\n').pop();
    assert.match(last, /^pass=\d+ fail=0$/, `the harness must end with pass=N fail=0, got "${last}"`);

    // Named, because these are the contract, not incidental detail.
    assert.match(log, /PASS {2}not declared, not held {2}-> {2}not_declared/);
    assert.match(log, /PASS {2}not declared, asked before {2}-> {2}not_declared/);
    assert.match(log, /PASS {2}declared, denied, dialog gone, asked before {2}-> {2}denied_permanently/);
    assert.match(log, /PASS {2}declared, denied, dialog gone, never asked {2}-> {2}denied/);
    assert.match(log, /PASS {2}special access not held {2}-> {2}denied_permanently/);
    assert.match(log, /PASS {2}all 32 input combinations answer one of the four words/);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

// The wrapper has to answer the contract's words and no others: a program that branches on the
// four states would silently treat a fifth as "not granted" and retry forever.
test('the wrapper\'s permission answers are one of the four words, and the language refuses the rest', () => {
  const main = join(root, 'compiler/backend/apk/wrapper/dev/ruu/app0/MainActivity.java');
  const java = spawnSync('cat', [main], { encoding: 'utf8' }).stdout;
  assert.ok(java.length > 0, 'MainActivity.java could not be read');

  // permstate answers through Perms.state, and permreq answers with the same call. A literal word
  // written into a reply instead of the shared decision is how the two drift apart.
  assert.match(java, /svc\.equals\("permstate"\)/, 'the permstate service is missing');
  const permstateBlock = java.slice(java.indexOf('svc.equals("permstate")'));
  assert.match(permstateBlock.slice(0, 600), /Perms\.state\(|permStateOf\(/, 'permstate does not answer through the shared decision');

  const channel = spawnSync('cat', [join(root, 'compiler/stdruu/channel.ruu')], { encoding: 'utf8' }).stdout;
  assert.match(channel, /pub fn perm_state\(/, 'channel::perm_state is missing');
  assert.match(channel, /denied_permanently/, 'the language side does not know the fourth word');
  assert.match(channel, /not_declared/, 'the language side does not know not_declared');
});

// The language side, built and run for real: the four words come back as values, and a fifth word
// is refused instead of being handed to a program that would branch on it.
import { writeFileSync as writeFileSync2, mkdtempSync as mkdtemp2, rmSync as rmSync2 } from 'node:fs';
import { llvmInternals as llvm2 } from '../compiler/backend/llvm.js';

const zig2 = llvm2.findZig();
const opts2 = { skip: !zig2 && 'Zig unavailable' };

const PERM_PROGRAM = `import channel;

fn show(name: string, r: Result<string>) {
  match r {
    Ok(w) => { print(name + " " + w); }
    Err(e) => { print(name + " err " + e.code + " " + e.message); }
  }
}

fn main() {
  show("state_camera", channel::perm_state("camera"));
  show("state_contacts", channel::perm_state("contacts"));
  show("request_camera", channel::perm_request("camera"));
  show("request_contacts", channel::perm_request("contacts"));
}
`;

test('the language answers the four words, and refuses a fifth', opts2, () => {
  const d = mkdtemp2(join(tmpdir(), 'ruu-permwords-'));
  try {
    writeFileSync2(join(d, 'p.ruu'), PERM_PROGRAM);
    const replies = {
      'permstate camera': 'ok denied',
      'permstate contacts': 'ok not_declared',
      'permreq camera': 'ok denied_permanently',
      // The word the old three-state model used. It is not in the contract, and a program that
      // treated it as an ordinary denial would retry a dialog that never comes back.
      'permreq contacts': 'ok blocked',
    };
    const mapFile = join(d, 'replies.json');
    writeFileSync2(mapFile, JSON.stringify(replies));
    const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', 'p.ruu',
      '--backend=llvm', '--cap=env', '--fs-open', '--out=out'], { encoding: 'utf8', cwd: d, env: { ...process.env, NODE_NO_WARNINGS: '1' } });
    assert.equal(b.status, 0, b.stderr + b.stdout);
    const p = spawn(process.execPath, [join(root, 'tests/fixtures/chan_reply_map.mjs'), d, mapFile, '20000'], { stdio: 'ignore' });
    try {
      const r = spawnSync(join(d, 'out/program'), [], { encoding: 'utf8', cwd: d, env: { ...process.env, GFX_DIR: d } });
      assert.equal(r.status, 0, r.stderr);
      assert.deepEqual(r.stdout.trim().split('\n'), [
        'state_camera denied',
        'state_contacts not_declared',
        'request_camera denied_permanently',
        'request_contacts err channel::protocol unexpected permission answer: blocked',
      ]);
    } finally { p.kill(); }
  } finally { rmSync2(d, { recursive: true, force: true }); }
});
