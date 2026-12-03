import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// docs/REFERENCE.md claims that every program on the page was run and that the text under it is
// what the program printed. This test is what keeps that true, for both kinds of block:
//
//   ```ruu        a program that must succeed; the ```text under it is its stdout, byte for byte
//   ```ruu-fail   a program the compiler or runtime must refuse; the ```text is its stderr,
//                 with the file path removed because that depends on where the file lives
//   ```ruu fragment  an excerpt that cannot stand alone (an import inside a package); skipped
//
// The runnable blocks are also compiled with the js backend and run again: the page cannot be
// true for one way of running a program and false for another. A refusal there must be a
// located E-BACKEND, never a different answer, and the page has to quote that refusal.
const md = readFileSync(join(process.cwd(), 'docs', 'REFERENCE.md'), 'utf8');
const RUU = join(process.cwd(), 'bin', 'ruu.js');
const dir = mkdtempSync(join(tmpdir(), 'ruu-reference-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const block = (kind) => [...md.matchAll(new RegExp('```' + kind + '\\n([\\s\\S]*?)```\\s*\\n```text\\n([\\s\\S]*?)```', 'g'))];
const pairs = block('ruu');
const refusals = block('ruu-fail');
const fragments = [...md.matchAll(/```ruu fragment\n([\s\S]*?)```/g)];

// The diagnostic carries the path of the temporary file; the page shows it without one.
const stripPath = (s) => s.split('\n').map((l) => l.replace(/^(?:.*?\.ruu|program\.ruu):/, '')).join('\n').trimEnd();
const run = (args, opts = {}) => spawnSync(process.execPath, [RUU, ...args], { encoding: 'utf8', cwd: dir, ...opts });

test('the reference has programs to check', () => {
  assert.ok(pairs.length >= 30, `expected at least 30 program/output pairs, found ${pairs.length}`);
  assert.ok(refusals.length >= 15, `expected at least 15 refusals, found ${refusals.length}`);
  assert.ok(fragments.length >= 1, 'expected the package import excerpt');
  // A program that compiles belongs in a ```ruu fence, not in a fragment fence.
  assert.equal(md.match(/```ruu-interp/g), null, 'no interpreter-only fences remain');
});

for (const [i, [, src, expected]] of pairs.entries()) {
  test(`reference block ${i + 1} prints exactly what the page shows`, () => {
    const file = join(dir, `block${i}.ruu`);
    writeFileSync(file, src);
    const r = run(['run', '--cap=args,env', file]);
    assert.equal(r.status, 0, `block ${i + 1} runs: ${r.stderr}`);
    assert.equal(r.stdout.replace(/\n$/, ''), expected.replace(/\n$/, ''), `block ${i + 1} output`);
  });
}

for (const [i, [, src, expected]] of pairs.entries()) {
  test(`reference block ${i + 1} prints the same through the js backend`, () => {
    const file = join(dir, `js${i}.ruu`);
    writeFileSync(file, src);
    const out = join(dir, `jsbuild${i}`);
    const b = run(['build', '--cap=args,env', file, '--backend=js', `--out=${out}`]);
    if (b.status !== 0) {
      assert.match(b.stderr, /E-BACKEND/, `block ${i + 1} refused honestly: ${b.stderr}`);
      // The page must quote the refusal it cannot run, so a reader is not left guessing.
      assert.ok(md.includes(stripPath(b.stderr)), `block ${i + 1} refusal is quoted on the page: ${stripPath(b.stderr)}`);
      return;
    }
    const r = spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8', cwd: dir });
    // A block that runs clean on the interpreter and warns on js is still a wrong answer, so the
    // compiled run has to be silent as well as correct.
    assert.equal(r.stderr.trim(), '', `block ${i + 1} is quiet on js: ${r.stderr}`);
    assert.equal(r.status, 0, `block ${i + 1} exits 0 through js`);
    assert.equal(r.stdout.replace(/\n$/, ''), expected.replace(/\n$/, ''), `block ${i + 1} output through js`);
  });
}

for (const [i, [, src, expected]] of refusals.entries()) {
  test(`refusal ${i + 1} is refused with the diagnostic the page shows`, () => {
    const file = join(dir, `fail${i}.ruu`);
    writeFileSync(file, src);
    const r = run(['run', file]);
    assert.notEqual(r.status, 0, `refusal ${i + 1} must not run`);
    assert.equal(stripPath(r.stderr), expected.replace(/\n$/, ''), `refusal ${i + 1} diagnostic`);
  });
}

// The modules section shows two files and the output of running them; this is that run.
test('the module example in the reference runs as shown', () => {
  const mod = join(dir, 'mod');
  mkdirSync(mod, { recursive: true });
  writeFileSync(join(mod, 'lib.ruu'), 'pub fn double(x: int64) -> int64 { return x * 2; }\npub const LIMIT: int64 = 10;\n');
  writeFileSync(join(mod, 'main.ruu'), 'import lib;\n\nfn main() {\n  print(to_string(lib::double(21)));\n  print(to_string(lib::LIMIT));\n}\n');
  const r = run(['run', join(mod, 'main.ruu')]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, '42\n10\n');
});

// The command-line section quotes what each command prints. These are those commands.
test('the CLI transcripts in the reference match what the commands print', () => {
  const cli = join(dir, 'cli');
  mkdirSync(cli, { recursive: true });
  writeFileSync(join(cli, 'hello.ruu'), `fn greet(name: string) -> string {
  return "hello, " + name;
}

fn test_greet() {
  assert greet("world") == "hello, world", "greeting";
}

fn test_fails() {
  assert greet("world") == "hi", "greeting changed";
}

fn main() {
  print(greet("Ruu"));
}
`);
  const at = (args) => spawnSync(process.execPath, [RUU, ...args], { encoding: 'utf8', cwd: cli });

  const runHello = at(['run', 'hello.ruu']);
  assert.equal(runHello.status, 0);
  assert.equal(runHello.stdout, 'hello, Ruu\n');

  const check = at(['check', 'hello.ruu']);
  assert.equal(check.status, 0);
  assert.equal(check.stdout + check.stderr, '');

  const t = at(['test', 'hello.ruu']);
  assert.equal(t.status, 1);
  assert.equal(t.stdout, 'ok   test_greet\nFAIL test_fails  10:3: [contract] assert failed: greeting changed\n1 passed, 1 failed\n');

  writeFileSync(join(cli, 'shadow.ruu'), 'fn main() {\n  let x = 1;\n  let x = 2;\n  print(to_string(x));\n}\n');
  const shadow = at(['check', 'shadow.ruu']);
  assert.equal(shadow.status, 1);
  assert.match(shadow.stderr, /^\/.*shadow\.ruu:3:3: error\[E0102\]: 'x' is already declared in this scope$/m);

  // A file with no main passes check and is refused by run and build.
  writeFileSync(join(cli, 'helper.ruu'), 'fn helper() -> int32 { return 1; }\n');
  const helperCheck = at(['check', 'helper.ruu']);
  assert.equal(helperCheck.status, 0);
  const helperRun = at(['run', 'helper.ruu']);
  assert.equal(helperRun.status, 1);
  assert.equal(helperRun.stderr, "helper.ruu: error[E-MAIN]: program has no 'main' function\n  a program needs fn main() before it can be run or built\n");
  const helperBuild = at(['build', 'helper.ruu', '--backend=js', '--out=build3']);
  assert.equal(helperBuild.status, 1);
  assert.match(helperBuild.stderr, /error\[E-MAIN\]: program has no 'main' function/);

  const build = at(['build', 'hello.ruu', '--backend=js', '--out=build']);
  assert.equal(build.status, 0, build.stderr);
  assert.equal(build.stdout, 'wrote build/program.mjs\nwrote build/ruu-runtime.mjs\nprogram.mjs imports ./ruu-runtime.mjs from the same directory\nrun it with: node build/program.mjs\n');
  const built = spawnSync(process.execPath, [join(cli, 'build', 'program.mjs')], { encoding: 'utf8', cwd: cli });
  assert.equal(built.stdout, 'hello, Ruu\n');

  const backends = at(['backends']);
  assert.equal(backends.status, 0);
  const ids = backends.stdout.split('\n').filter((l) => /^(interpreted|js|llvm|wasm)\s/.test(l)).map((l) => l.split(/\s+/)[0]);
  assert.deepEqual(ids, ['interpreted', 'js', 'llvm', 'wasm']);

  // Only assert the refusal when this machine really has no zig: with a toolchain the same
  // command compiles instead, and the page says so.
  if (/llvm\s+works\s+unavailable/.test(backends.stdout)) {
    const llvm = at(['build', 'hello.ruu', '--backend=llvm', '--out=build2']);
    assert.equal(llvm.status, 1);
    assert.match(llvm.stderr, /^ruu build: backend 'llvm' is not available here: zig cc not found/m);
  }

  writeFileSync(join(cli, 'audit_me.ruu'), `fn main() {
  let big: int64 = 300;
  let small = big as int8;
  unsafe {
    print(to_string(small));
  }
  assert true;
}
`);
  const audit = at(['audit', 'audit_me.ruu']);
  assert.equal(audit.status, 0);
  assert.match(audit.stderr, /^audit_me\.ruu:3:19: warning\[E-A103\]: casting int64 to int8 narrows/m);
  assert.match(audit.stderr, /^audit_me\.ruu:4:3: info\[E-A100\]: unsafe block/m);
  assert.match(audit.stderr, /^audit_me\.ruu:7:3: warning\[E-A105\]: assert on a constant condition/m);
  assert.equal(audit.stdout, '3 finding(s), 0 error(s)\n');

  const clean = at(['clean']);
  assert.equal(clean.status, 0);
  assert.equal(clean.stdout, 'removed build\n');
});
