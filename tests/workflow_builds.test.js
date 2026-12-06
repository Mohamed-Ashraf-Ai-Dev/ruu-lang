// The demo APK builds from .github/workflows/android-emulator.yml, run as commands.
//
// These two lines are what actually ships: they build the kit demo and the GPU demo for the
// device. A change to module resolution passed every test in this directory and still broke
// both of them, because the tests build other entry points than the workflow does. So this test
// reads the workflow file, takes the `ruu build android` commands out of it as written, and runs
// them to completion. If the workflow gains a third build line it is covered too; if it renames
// an entry point, the command follows it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const wf = join(root, '.github/workflows/android-emulator.yml');

// The commands, as the workflow writes them: a `node bin/ruu.js build android ...` line plus any
// continued lines (backslash at the end), with the shell's line continuations folded away.
function workflowBuilds() {
  const lines = readFileSync(wf, 'utf8').split('\n');
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    if (!/^\s*node bin\/ruu\.js build android\b/.test(lines[i])) continue;
    let cmd = lines[i].trim();
    while (cmd.endsWith('\\') && i + 1 < lines.length) {
      cmd = cmd.slice(0, -1).trim() + ' ' + lines[i + 1].trim();
      i++;
    }
    out.push(cmd.replace(/\s+/g, ' '));
  }
  return out;
}

// The workflow line is shell, so it is split the way the shell splits it, not on spaces. A line
// carrying --name="Ruu Kit" is one argument, `--name=Ruu Kit`; splitting on spaces gives `--name="Ruu`
// and `Kit"`, and the second of those is a positional word. That word used to be dropped in silence,
// which is why this file never noticed; now `ruu build android` refuses a word it would drop, and the
// three lines with a quoted name went red on f8e8d831 - correctly. This is the splitter, and the test
// below holds it to the shell's answer so nobody puts the space split back.
export function splitCommand(cmd) {
  const out = [];
  let cur = '';
  let q = null;
  let have = false;
  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i];
    if (q) {
      if (c === q) { q = null; }
      else if (c === '\\' && q === '"' && i + 1 < cmd.length) { cur += cmd[++i]; have = true; }
      else { cur += c; have = true; }
    } else if (c === '"' || c === "'") { q = c; have = true; }
    else if (c === '\\' && i + 1 < cmd.length) { cur += cmd[++i]; have = true; }
    else if (/\s/.test(c)) { if (have) { out.push(cur); cur = ''; have = false; } }
    else { cur += c; have = true; }
  }
  if (have) out.push(cur);
  return out;
}

test('the workflow line is split the way the shell would, not on spaces', () => {
  const line = 'node bin/ruu.js build android a.ruu --package=dev.p --name="Ruu Kit" --out=out';
  assert.deepEqual(splitCommand(line), [
    'node', 'bin/ruu.js', 'build', 'android', 'a.ruu', '--package=dev.p', '--name=Ruu Kit', '--out=out',
  ]);
  // The control: the split this file used to do leaves the second half of the name as a positional
  // word, and `ruu build android` now refuses exactly that instead of dropping it.
  const naive = line.split(' ');
  assert.ok(naive.includes('Kit"'), 'the naive split is supposed to leave a stray word; if it does not, this control is stale');
  assert.deepEqual(naive.filter((a) => a === 'Kit"'), ['Kit"']);
  // Single quotes and escapes too, since the workflow may grow them.
  assert.deepEqual(splitCommand("a 'b c' d\\ e"), ['a', 'b c', 'd e']);
  assert.deepEqual(splitCommand('--name="RuuImage"'), ['--name=RuuImage']);
  // And on the lines that actually ship: no argument may still carry a quote, and no argument may be
  // a fragment of a name. This is the assertion that goes red if the splitter is ever bypassed.
  for (const c of cmds) {
    const args = splitCommand(c);
    assert.deepEqual(args.filter((a) => /["']/.test(a)), [], `a quote survived the split of: ${c}`);
  }
});

const zig = process.env.RUU_ZIG;
const cmds = workflowBuilds();

// The workflows live in the repository and are owned there; an archive may legitimately not carry
// them, so this file checks what it can rather than failing on a tree that has no .github.
const hasWorkflow = existsSync(wf);

test('the workflow builds at least the kit demo and the GPU demo', { skip: hasWorkflow ? false : 'no .github/workflows in this tree' }, () => {
  assert.ok(cmds.length >= 2, `expected two build commands in ${wf}, found ${cmds.length}: ${cmds.join(' | ')}`);
  assert.ok(cmds.some((c) => c.includes('examples/kit-demo/kitdemo.ruu')), 'the kit demo build must be one of them');
  assert.ok(cmds.some((c) => c.includes('engine/gpu/android/gpu_main.ruu')), 'the GPU demo build must be one of them');
});

for (const cmd of cmds) {
  const entry = (cmd.match(/build android (\S+)/) ?? [])[1] ?? cmd;
  test(`workflow build line to APK: ${entry}`, { skip: !hasWorkflow ? 'no .github/workflows in this tree' : (zig ? false : 'set RUU_ZIG to a zig binary directory'), timeout: 600000 }, () => {
    const out = mkdtempSync(join(tmpdir(), 'ruu-wf-'));
    try {
      // --out goes to a temp dir so the checkout stays clean; everything else is the workflow's
      // own text, including --package, --name, --version-code and --cap.
      // The workflow line carries its own --out; replace it so the checkout stays clean.
      const args = splitCommand(cmd).slice(1).filter((a) => !a.startsWith('--out=')).concat([`--out=${out}`]);
      const r = spawnSync('node', args, {
        cwd: root,
        encoding: 'utf8',
        env: { ...process.env, PATH: `${zig}:${process.env.PATH ?? ''}` },
      });
      const log = `stdout:\n${r.stdout ?? ''}\nstderr:\n${r.stderr ?? ''}`;
      assert.equal(r.status, 0, `build failed for ${entry}\n${log}`);
      const apks = existsSync(out) ? readdirSync(out).filter((f) => f.endsWith('.apk')) : [];
      assert.equal(apks.length, 1, `expected one APK for ${entry}, got ${apks.join(', ') || 'none'}\n${log}`);
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  });
}
