// An optional type wraps another type, and the type checker has to look inside it. It did not: the
// module export-boundary walk had cases for NamedType, RefType, ArrayType, TupleType and FnType and
// none for OptionalType, so a pub item whose type was `?Hidden` was walked as far as the `?` and
// stopped. That is how a check reports success over a subset - the five stdlib modules that use an
// optional in a public signature were not checked at all, and nothing said so until the walk was
// made to fail loudly on a kind it does not handle.
//
// Two fixtures, and the second is the one that matters: an error INSIDE an optional is now caught and
// named, and a valid optional program still compiles. A fix that made the first pass by refusing
// optionals would fail the second.
//
// The third test is the durable part. The sweep that passed while the standard library was broken
// compiled 29 programs and none of them imported calendar, httpmsg, unicode, binio or web. Checking
// the stdlib programs is cheap and it is what turns this class of bug into a sweep failure instead of
// a CI failure forty minutes later.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ZIG = process.env.RUU_ZIG;
const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;

function check(dir, file) {
  const r = spawnSync(process.execPath, [ruu, 'check', file], { cwd: dir, encoding: 'utf8', env: { ...process.env, RUU_ZIG: ZIG } });
  return { status: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}

function module(dir, name, src) {
  writeFileSync(join(dir, `${name}.ruu`), src);
}

// 1. The inner type of an optional is a real type position: a pub signature may not name a non-pub
// module type through a `?`. Before the case existed, this program compiled and the violation was
// invisible; the diagnostic has to name the inner type, not the optional.
test('an error inside an optional type is caught and named', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-opt-type-'));
  module(dir, 'm', 'struct Hidden { x: int64 }\npub fn peek() -> ?Hidden {\n  return none;\n}\n');
  module(dir, 'main', 'import m;\nfn main() {\n  let r = m::peek();\n  print("{r == none}");\n}\n');
  const r = check(dir, 'main.ruu');
  assert.notEqual(r.status, 0, 'the pub boundary violation is refused');
  assert.match(r.out, /E0404/);
  assert.match(r.out, /m::Hidden/, 'the diagnostic names the type inside the optional');
});

// 2. A valid optional program still compiles: the case must not be a refusal dressed up as a fix.
test('a valid optional program still compiles', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-opt-ok-'));
  module(dir, 'm', 'pub struct Shown { x: int64 }\npub fn peek() -> ?Shown {\n  return none;\n}\npub fn some(x: int64) -> ?int64 {\n  return x;\n}\n');
  module(dir, 'main', 'import m;\nfn main() {\n  let a = m::peek();\n  let b = m::some(7);\n  print("{a == none} {b == none}");\n}\n');
  const r = check(dir, 'main.ruu');
  assert.equal(r.status, 0, r.out);
});

// 3. The standard library programs, all of them, type-checked. These are the ones that import the
// modules the 29-program sweep never touched.
test('every stdlib program type-checks', () => {
  const root = new URL('..', import.meta.url).pathname;
  const dir = join(root, 'tests', 'stdruu');
  const files = readdirSync(dir).filter((f) => f.endsWith('.ruu')).sort();
  assert.ok(files.length > 10, `expected the stdlib programs in ${dir}`);
  const bad = [];
  for (const f of files) {
    const r = spawnSync(process.execPath, [ruu, 'check', join(dir, f)], { cwd: root, encoding: 'utf8', env: { ...process.env, RUU_ZIG: ZIG } });
    if (r.status !== 0) bad.push(`${f}: ${`${r.stdout ?? ''}${r.stderr ?? ''}`.split('\n').slice(0, 2).join(' ')}`);
  }
  assert.deepEqual(bad, [], 'every stdlib program type-checks');
});
