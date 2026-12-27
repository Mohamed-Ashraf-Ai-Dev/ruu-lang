// The branch-condition assertion has to run on the program's OWN functions, and this is the count
// that proves it. Before finishDef, its only caller was LLFn.done - which assembles the generated
// helpers - so on a program with no helpers the assertion ran ZERO times and every build was green
// because nothing was checked. A fix that routes the sites through one method is not coverage unless
// something goes red when a later change routes one around it again, so the emitter counts the
// bodies it checked and RUU_ASSERT_SITES=1 prints the count beside the module's define lines.
//
// The number is the tell, not the message: the assertion returns nothing and throws only on a bad
// body, so "it ran" and "it did not run" look identical without a count.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

const dir = mkdtempSync(join(tmpdir(), 'ruu-assertcover-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const RUU = join(process.cwd(), 'bin', 'ruu.js');

// Three declared functions and nothing that generates a helper, so the checked count is exactly the
// number of functions the program declares. A body that stops reaching finishDef drops the count.
const PLAIN = `fn add(a: int64, b: int64) -> int64 { return a + b; }
fn twice(a: int64) -> int64 { return add(a, a); }
fn main() {
  print(to_string(twice(21)));
}
`;
// One declared function plus a struct whose to_string generates a helper, so the count is larger
// than the declared number: the helpers are asserted through the same counter, by LLFn.done.
const WITH_HELPER = `struct P { a: int64, s: string }
fn main() {
  let p = P { a: 1, s: "x" };
  print(to_string(p));
}
`;

const declared = (src) => (src.match(/^fn /gm) ?? []).length;

function build(name, src) {
  const file = join(dir, `${name}.ruu`);
  writeFileSync(file, src);
  const out = join(dir, name);
  const b = spawnSync(process.execPath, [RUU, 'build', file, '--backend=llvm', `--out=${out}`], {
    encoding: 'utf8',
    env: { ...process.env, RUU_ASSERT_SITES: '1' },
  });
  assert.equal(b.status, 0, b.stderr);
  const m = /branch-condition assertions: (\d+) bodies checked, (\d+) define lines/.exec(b.stderr);
  assert.ok(m, `the emitter did not report its assertion count: ${b.stderr}`);
  const defines = (readFileSync(join(out, 'program.ll'), 'utf8').match(/^define /gm) ?? []).length;
  return { checked: Number(m[1]), reported: Number(m[2]), defines };
}

test('llvm: every function body reaches the branch-condition assertion', (t) => {
  const a = getBackend('llvm').available();
  if (!a.ok) { t.skip(a.reason); return; }

  const plain = build('plain', PLAIN);
  // EXACTLY the declared functions: nothing else is a body in this program, so a site that stops
  // routing through finishDef makes this number smaller and the test red.
  assert.equal(plain.checked, declared(PLAIN), `bodies checked ${plain.checked} against ${declared(PLAIN)} declared functions`);
  assert.ok(plain.checked > 0, 'the assertion checked no bodies at all');
  assert.equal(plain.reported, plain.defines, 'the printed define count does not match the module');

  const helper = build('helper', WITH_HELPER);
  // A generated helper is a body too: the count is larger than the declared number, and it is still
  // below the module's define lines, because the entry scaffolding is not a body of ours.
  assert.ok(helper.checked > declared(WITH_HELPER), `helpers are not counted: ${helper.checked} bodies for ${declared(WITH_HELPER)} declared functions`);
  assert.ok(helper.checked < helper.defines, 'the entry scaffolding should not be counted as a checked body');
});
