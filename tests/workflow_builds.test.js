// The demo APK builds from .github/workflows/android-emulator.yml, run as commands.
//
// These two lines are what actually ships: they build the kit demo and the GPU demo for the
// device. A change to module resolution passed every test in this directory and still broke
// both of them, because the tests build other entry points than the workflow does. So this test
// reads the workflow file, takes the `ruu build android` commands out of it as written, and runs
// them to completion, with the step's variables resolved from the workflow's own input defaults.
// If the workflow gains a third build line it is covered too; if it renames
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
// A build line may be written with the step's own variables in it, the way the app stage is:
// `--package="$APP_PACKAGE"`. Executed as written that tests a command nobody runs, because the
// runner's shell has those variables set from the workflow's inputs. So a line is resolved against
// the workflow's declarations before it is executed: a variable becomes the default of the input it
// is bound to, or a literal from the file's env. A variable that resolves to neither is an error,
// and so is an input with no default: the alternative is `--package=` going through as a word the
// CLI drops, which is a test that passes for the wrong reason.
function indentOf(line) { return (line.match(/^ */) ?? [''])[0].length; }

function unquoteScalar(text) {
  const t = text.trim();
  if (t === '""' || t === "''") return '';
  if (t.startsWith('"') && t.endsWith('"')) return t.slice(1, -1);
  if (t.startsWith("'") && t.endsWith("'")) return t.slice(1, -1);
  return t;
}

// The defaults of `on.workflow_dispatch.inputs`, keyed by input name. null means the input is
// declared with no usable default, which resolution treats as a failure rather than an empty string.
function workflowInputDefaults() {
  const lines = readFileSync(wf, 'utf8').split('\n');
  const defaults = new Map();
  const start = lines.findIndex((l) => /^\s{2}workflow_dispatch:\s*$/.test(l));
  if (start < 0) return defaults;
  let current = null;
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim() === '' || line.trim().startsWith('#')) continue;
    if (indentOf(line) <= 2) break;
    const name = line.match(/^\s{6}([a-z_][\w-]*):\s*$/);
    if (name) { current = name[1]; defaults.set(current, null); continue; }
    const def = line.match(/^\s{8}default:\s*(.*)$/);
    if (def && current) {
      const value = def[1].trim();
      // A block scalar is a description's shape, not a default this file can hand to a command.
      defaults.set(current, /^[|>]/.test(value) ? null : unquoteScalar(value));
    }
  }
  return defaults;
}

// `NAME: ${{ inputs.<input> }}` in a step's env: the shell variable to the input it comes from.
function workflowInputBindings() {
  const bindings = new Map();
  for (const line of readFileSync(wf, 'utf8').split('\n')) {
    const m = line.match(/^\s+([A-Z][A-Z0-9_]*):\s*\$\{\{\s*inputs\.([a-z_][\w-]*)\s*\}\}\s*$/);
    if (m) bindings.set(m[1], m[2]);
  }
  return bindings;
}

// `NAME: literal` anywhere in the file's env blocks, so a line that uses one of those resolves too.
function workflowLiterals() {
  const literals = new Map();
  for (const line of readFileSync(wf, 'utf8').split('\n')) {
    const m = line.match(/^\s+([A-Z][A-Z0-9_]*):\s*([^$\s].*)$/);
    if (m) literals.set(m[1], unquoteScalar(m[2]));
  }
  return literals;
}

const decl = { defaults: workflowInputDefaults(), bindings: workflowInputBindings(), literals: workflowLiterals(), text: readFileSync(wf, 'utf8') };

function resolveWorkflowLine(cmd, d = decl) {
  return cmd.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}|\$([A-Za-z_][A-Za-z0-9_]*)/g, (whole, braced, bare) => {
    const name = braced ?? bare;
    if (d.bindings.has(name)) {
      const input = d.bindings.get(name);
      const value = d.defaults.get(input);
      if (value === null || value === undefined) {
        // AN INPUT WITH NO DEFAULT IS FINE WHEN THE STEP APPLIES THE FALLBACK ITSELF. app_entry and
        // app_package are required on dispatch so that a dispatch cannot omit them and measure the
        // demo, and the push and schedule paths get the same value from a literal through
        // ${NAME:-$NAME_DEFAULT}. That is accepted only when the workflow actually applies it: an
        // input with no default and no fallback still fails here, which is what this check is for.
        const fb = `${name}_DEFAULT`;
        const applied = new RegExp(`\\$\\{${name}:-\\$${fb}\\}`).test(d.text || '');
        if (d.literals.has(fb) && applied) return d.literals.get(fb);
        throw new Error(`${name} is bound to input '${input}', and '${input}' has no default in ${wf}: a build line cannot be run without one`);
      }
      return value;
    }
    if (d.literals.has(name)) return d.literals.get(name);
    throw new Error(`${name} in "${cmd}" is neither an input default nor a literal in ${wf}`);
  });
}

const zig = process.env.RUU_ZIG;
const cmds = workflowBuilds();
const resolved = cmds.map((cmd) => {
  try { return { cmd, line: resolveWorkflowLine(cmd), error: null }; }
  catch (e) { return { cmd, line: cmd, error: e.message }; }
});

// The workflows live in the repository and are owned there; an archive may legitimately not carry
// them, so this file checks what it can rather than failing on a tree that has no .github.
const hasWorkflow = existsSync(wf);
const skipWorkflow = hasWorkflow ? false : 'no .github/workflows in this tree';

test('the workflow builds at least the kit demo and the GPU demo', { skip: skipWorkflow }, () => {
  assert.ok(cmds.length >= 2, `expected two build commands in ${wf}, found ${cmds.length}: ${cmds.join(' | ')}`);
  assert.ok(cmds.some((c) => c.includes('examples/kit-demo/kitdemo.ruu')), 'the kit demo build must be one of them');
  assert.ok(cmds.some((c) => c.includes('engine/gpu/android/gpu_main.ruu')), 'the GPU demo build must be one of them');
});

test("every build line resolves its variables from the workflow's declared input defaults", { skip: skipWorkflow }, () => {
  const broken = resolved.filter((l) => l.error).map((l) => l.error);
  assert.deepEqual(broken, [], `a build line cannot be run as the workflow declares it:\n${broken.join('\n')}`);
  // And the check has to be able to fail, or a line whose input has no default would go through
  // with an empty word and the build below would be a build of something else.
  const noDefault = {
    defaults: new Map(decl.defaults).set('app_entry', null),
    bindings: decl.bindings,
    literals: decl.literals,
  };
  assert.throws(
    () => resolveWorkflowLine('node bin/ruu.js build android "$APP_ENTRY" --out=out', noDefault),
    /'app_entry' has no default/,
    'an input declared with no default must fail resolution, not resolve to an empty string',
  );
  assert.throws(
    () => resolveWorkflowLine('node bin/ruu.js build android "$NOT_DECLARED_ANYWHERE" --out=out'),
    /neither an input default nor a literal/,
    'a variable the workflow never declares must fail resolution',
  );
});

for (const r of resolved) {
  const entry = (r.line.match(/build android (\S+)/) ?? [])[1] ?? r.line;
  const written = (r.cmd.match(/build android (\S+)/) ?? [])[1] ?? r.cmd;
  // A line written with a variable says so in its name, so two lines that build the same entry are
  // still two cases and the reader can see which one the workflow parameterised.
  const label = written === entry ? entry : `${written} (resolved to ${entry})`;
  test(`workflow build line to APK: ${label}`, { skip: !hasWorkflow ? 'no .github/workflows in this tree' : (zig ? false : 'set RUU_ZIG to a zig binary directory'), timeout: 600000 }, () => {
    assert.equal(r.error, null, `cannot run this build line: ${r.error}`);
    const out = mkdtempSync(join(tmpdir(), 'ruu-wf-'));
    try {
      // --out goes to a temp dir so the checkout stays clean; everything else is the workflow's
      // own text, with its variables resolved, including --package, --name, --version-code and --cap.
      const args = shellWords(r.line).slice(1).filter((a) => !a.startsWith('--out=')).concat([`--out=${out}`]);
      const r2 = spawnSync('node', args, {
        cwd: root,
        encoding: 'utf8',
        env: { ...process.env, PATH: `${zig}:${process.env.PATH ?? ''}` },
      });
      const log = `stdout:\n${r2.stdout ?? ''}\nstderr:\n${r2.stderr ?? ''}`;
      assert.equal(r2.status, 0, `build failed for ${entry}\nargv: ${JSON.stringify(args)}\n${log}`);
      const apks = existsSync(out) ? readdirSync(out).filter((f) => f.endsWith('.apk')) : [];
      assert.equal(apks.length, 1, `expected one APK for ${entry}, got ${apks.join(', ') || 'none'}\n${log}`);
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  });
}

// A DISPATCH THAT OMITS THE APP INPUTS MUST NOT BE ABLE TO RUN. android-emulator.yml defaulted
// app_entry to the kit demo, so a dispatch that forgot it built and launched a different app and
// reported SUCCESS - run 50784933474 was dispatched for the keyboard probe and measured the font
// probe that way. The inputs are required now, and this asserts the two properties that make the
// omission a failure rather than a default: no default, and required.
test('the app inputs are required on dispatch and carry no default', { skip: skipWorkflow }, () => {
  const text = readFileSync(wf, 'utf8');
  const block = (name) => {
    const at = text.indexOf(`\n      ${name}:`);
    assert.ok(at >= 0, `${name} must be a declared input of ${wf}`);
    const rest = text.slice(at + 1);
    const next = rest.slice(1).search(/\n {6}[a-z_]+:/);
    return next < 0 ? rest : rest.slice(0, next + 1);
  };
  for (const name of ['app_entry', 'app_package']) {
    const b = block(name);
    assert.match(b, /^\s+required: true$/m, `${name} must be required, or a dispatch can omit it and measure the default app`);
    assert.doesNotMatch(b, /^\s+default:/m, `${name} must not have a default: with one, omitting it silently measures that default`);
  }
  // And the run says which app it measured, before it launches anything.
  assert.match(text, /echo "measuring app_entry=\$APP_ENTRY package=\$APP_PACKAGE/, 'the build step must print the entry and package it is about to measure');
});
