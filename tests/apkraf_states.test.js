// The state harness, measured. Every interactive element the app owns is drawn in every state it
// has - default, pressed, disabled, active, inactive, each of them in both themes - and the visual
// gate measures every picture. A gate that only sees the states that happened to be captured is
// how white-on-white lived on the primary button until someone looked at it: the dark capture
// never showed a pressed button, so nothing measured one.
//
// The second test is the harness's own red case: the old pressed label is put back into a copy of
// the app, and the same harness has to fail on the picture it draws.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ZIG = process.env.RUU_ZIG;
const root = new URL('..', import.meta.url).pathname;
const skip = !ZIG && 'set RUU_ZIG';

function build(entry, out, roots) {
  const b = spawnSync('node', [join(root, 'bin/ruu.js'), 'build', entry, '--backend=llvm',
    '--module-root=compiler/stdruu', '--module-root=engine/gpu', ...roots, `--out=${out}`],
  { cwd: root, env: { ...process.env, RUU_ZIG: ZIG } });
  assert.equal(b.status, 0, String(b.stdout) + String(b.stderr));
}

// The harness prints one manifest line per picture: state <id> <state> <file> <label>
function render(out) {
  const r = spawnSync(join(out, 'program'), [], { cwd: out });
  assert.equal(r.status, 0, String(r.stdout) + String(r.stderr));
  return String(r.stdout).split('\n').filter((l) => /^state \d+ \S+ \S+\.ppm/.test(l));
}

function gate(file) {
  const r = spawnSync('node', [join(root, 'apps/tools/visual-gate.mjs'), 'label-on-fill', file], { cwd: root });
  return { status: r.status, out: String(r.stdout) + String(r.stderr) };
}

test('every state of every element clears the label floor', { skip }, () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-states-'));
  const out = join(d, 'p');
  build(join(root, 'examples/apkraf/state_render.ruu'), out, ['--module-root=examples/apkraf']);
  const lines = render(out);
  assert.ok(lines.length >= 60, `the harness drew ${lines.length} states, expected 60 or more`);

  const states = new Set(lines.map((l) => l.split(/\s+/)[2]));
  for (const want of ['default', 'pressed', 'disabled', 'dark_default', 'dark_pressed',
    'dark_disabled', 'active', 'inactive', 'sort0', 'sort1', 'sort2',
    'selected', 'unselected', 'dark_selected', 'dark_unselected']) {
    assert.ok(states.has(want), `no ${want} state was rendered`);
  }

  // A MEASUREMENT THAT CANNOT TELL "DRAWN" FROM "NOT DRAWN" MUST NOT BE TRUSTED WITH "READABLE".
  // A content element is written beside an empty picture of the same size; if the two are identical
  // the element was never drawn and a green contrast verdict would describe the page colour.
  const bad = [];
  for (const l of lines) {
    const file = l.split(/\s+/)[3];
    const empty = join(out, file.replace(/\.ppm$/, '.empty.ppm'));
    if (existsSync(empty)) {
      assert.notEqual(readFileSync(join(out, file)).toString('latin1'),
        readFileSync(empty).toString('latin1'),
        `${file} is byte-identical to an empty canvas: the element was not drawn`);
    }
    const g = gate(join(out, file));
    if (g.status !== 0) bad.push(`${file}\n${g.out}`);
  }
  assert.equal(bad.length, 0, bad.join('\n'));
});

test('the harness fails when the old pressed label is put back', { skip }, () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-states-red-'));
  const copy = join(d, 'apkraf');
  cpSync(join(root, 'examples/apkraf'), copy, { recursive: true });
  const app = join(copy, 'app.ruu');
  const src = readFileSync(app, 'utf8');
  const was = 'return kitbutton::style(th.accent, on_accent(a), th.fg, th.bg, th.border, th.muted, 12);';
  assert.ok(src.includes(was), 'the primary style line this red case patches is not in app.ruu');
  writeFileSync(app, src.replace(was,
    'return kitbutton::style(th.accent, on_accent(a), th.fg, 0xFFFFFF, th.border, th.muted, 12);'));

  const out = join(d, 'p');
  build(join(copy, 'state_render.ruu'), out, [`--module-root=${copy}`]);
  const lines = render(out);
  const pressed = lines.find((l) => /^state 40 dark_pressed /.test(l));
  assert.ok(pressed, 'the dark pressed state of the primary button was not rendered');
  const g = gate(join(out, pressed.split(/\s+/)[3]));
  assert.equal(g.status, 1, `the gate passed a white label on #F5F5F5:\n${g.out}`);
  assert.match(g.out, /#ffffff on #f5f5f5\s+1\.09:1/);
});
