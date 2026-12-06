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

// Split a workflow line the way the shell does for the words this file needs: whitespace separates
// words, and a double or single quoted run is one word with its quotes removed. `--name="Ruu Kit"`
// is one argument, `--name=Ruu Kit` after a naive split on spaces is two, and the CLI refuses the
// second as a word it would drop.
function shellWords(line) {
  const words = [];
  let cur = '';
  let started = false;
  let quote = null;
  for (const ch of line) {
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      started = true;
    } else if (/\s/.test(ch)) {
      if (started) { words.push(cur); cur = ''; started = false; }
    } else {
      cur += ch;
      started = true;
    }
  }
  assert.equal(quote, null, `unterminated quote in workflow line: ${line}`);
  if (started) words.push(cur);
  return words;
}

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
      const args = shellWords(cmd).slice(1).filter((a) => !a.startsWith('--out=')).concat([`--out=${out}`]);
      const r = spawnSync('node', args, {
        cwd: root,
        encoding: 'utf8',
        env: { ...process.env, PATH: `${zig}:${process.env.PATH ?? ''}` },
      });
      const log = `stdout:\n${r.stdout ?? ''}\nstderr:\n${r.stderr ?? ''}`;
      assert.equal(r.status, 0, `build failed for ${entry}\nargv: ${JSON.stringify(args)}\n${log}`);
      const apks = existsSync(out) ? readdirSync(out).filter((f) => f.endsWith('.apk')) : [];
      assert.equal(apks.length, 1, `expected one APK for ${entry}, got ${apks.join(', ') || 'none'}\n${log}`);
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  });
}
