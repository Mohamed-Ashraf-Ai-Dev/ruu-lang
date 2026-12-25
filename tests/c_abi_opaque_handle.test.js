import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { llvmInternals } from '../compiler/backend/llvm.js';
const zigPath = llvmInternals.findZig();
const opts = { skip: !zigPath && 'Zig unavailable' };
const dir = mkdtempSync(join(tmpdir(), 'ruu-opaque-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const run = (cmd, args, o = {}) => spawnSync(cmd, args, { encoding: 'utf8', env: { ...process.env, NODE_NO_WARNINGS: '1' }, ...o });
const ruu = (...args) => run(process.execPath, ['bin/ruu.js', ...args]);
function libFrom(name, source) {
  const c = join(dir, `${name}.c`), o = join(dir, `${name}.o`), a = join(dir, `lib${name}.a`);
  writeFileSync(c, source);
  const cc = run(zigPath, ['cc', '-fno-sanitize=undefined', '-c', c, '-o', o]);
  assert.equal(cc.status, 0, cc.stderr);
  assert.equal(run(zigPath, ['ar', 'rcs', a, o]).status, 0);
  return a;
}
// A program file, built and run. Returns the build result and the run result.
function buildAndRun(name, source, link) {
  const f = join(dir, `${name}.ruu`);
  writeFileSync(f, source);
  const out = join(dir, name);
  const b = ruu('build', f, '--backend=llvm', ...(link ? [`--link=${link}`] : []), `--out=${out}`);
  const r = b.status === 0 ? run(join(out, 'program'), []) : null;
  return { b, r };
}
// A program that must not compile. Returns the diagnostic text.
function refuses(name, source) {
  const f = join(dir, `${name}.ruu`);
  writeFileSync(f, source);
  const b = ruu('build', f, '--backend=llvm', `--out=${join(dir, name)}`);
  assert.notEqual(b.status, 0, `${name}.ruu compiled, and it must not: ${b.stdout}`);
  return b.stderr;
}

// The whole point of the feature, with no C shim: SQLite's own handle types, declared as sqlite3.h
// declares them, and a query answered through them. Six declarations, zero lines of C.
test('extern "C": a foreign handle opens, prepares, steps and closes SQLite with no C shim', opts, () => {
  // The library the program links against is the vendored SQLite amalgamation itself: nothing
  // between Ruu and SQLite but the six declarations below.
  const a = join(dir, 'libsqlite3.a');
  const cc = run(zigPath, ['cc', '-fno-sanitize=undefined', '-O0', '-c', 'compiler/backend/vendor/sqlite/sqlite3.c', '-o', join(dir, 'sqlite3.o')]);
  assert.equal(cc.status, 0, cc.stderr);
  assert.equal(run(zigPath, ['ar', 'rcs', a, join(dir, 'sqlite3.o')]).status, 0);
  const { b, r } = buildAndRun('sqlite_direct', [
    'extern "C" type sqlite3;',
    'extern "C" type sqlite3_stmt;',
    'extern "C" fn sqlite3_open(filename: cstr, db: &mut *sqlite3) -> int32;',
    'extern "C" fn sqlite3_prepare_v2(db: *sqlite3, sql: cstr, n: int32, st: &mut *sqlite3_stmt, tail: *int8) -> int32;',
    'extern "C" fn sqlite3_step(st: *sqlite3_stmt) -> int32;',
    'extern "C" fn sqlite3_column_int64(st: *sqlite3_stmt, i: int32) -> int64;',
    'extern "C" fn sqlite3_finalize(st: *sqlite3_stmt) -> int32;',
    'extern "C" fn sqlite3_close(db: *sqlite3) -> int32;',
    'fn main() {',
    '  unsafe {',
    '    var db: *sqlite3 = none;',
    '    if sqlite3_open(":memory:", &mut db) != 0 { print("open failed"); return; }',
    '    print("open {db != none}");',
    '    var st: *sqlite3_stmt = none;',
    '    if sqlite3_prepare_v2(db, "select 40+2", -1, &mut st, none) != 0 { print("prepare failed"); return; }',
    '    print("prepare {st != none}");',
    '    if sqlite3_step(st) == 100 { print("{sqlite3_column_int64(st, 0)}"); }',
    '    print("finalize {sqlite3_finalize(st)}");',
    '    print("close {sqlite3_close(db)}");',
    '  }',
    '}',
    '',
  ].join('\n'), a);
  assert.equal(b.status, 0, b.stderr);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, ['open true', 'prepare true', '42', 'finalize 0', 'close 0'].join('\n') + '\n');
});

// A handle that comes back as a result, a null handle, and the same handle passed back to C.
test('extern "C": a *T result is one word, and none is its null in both directions', opts, () => {
  const a = libFrom('thing', '#include <stdint.h>\n#include <stdlib.h>\n' +
    'typedef struct Thing { int64_t v; } Thing;\n' +
    'Thing* thing_new(int64_t v) { Thing* t = malloc(sizeof *t); if (!t) return 0; t->v = v; return t; }\n' +
    'Thing* thing_null(void) { return 0; }\n' +
    'int64_t thing_get(const Thing* t) { return t ? t->v : -1; }\n' +
    'void thing_free(Thing* t) { free(t); }\n');
  const { b, r } = buildAndRun('thing', [
    'extern "C" type Thing;',
    'extern "C" fn thing_new(v: int64) -> *Thing;',
    'extern "C" fn thing_null() -> *Thing;',
    'extern "C" fn thing_get(t: *Thing) -> int64;',
    'extern "C" fn thing_free(t: *Thing);',
    'fn main() {',
    '  unsafe {',
    '    let t = thing_new(7);',
    '    print("get {thing_get(t)}");',
    '    print("not null {t != none}");',
    '    print("null is none {thing_null() == none}");',
    '    print("null argument {thing_get(none)}");',
    '    print("address is a number {t as int64 != 0}");',
    '    thing_free(t);',
    '  }',
    '}',
    '',
  ].join('\n'), a);
  assert.equal(b.status, 0, b.stderr);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, ['get 7', 'not null true', 'null is none true', 'null argument -1', 'address is a number true'].join('\n') + '\n');
});

// Each of these is a way a handle could leave the one shape it is allowed to have.
test('extern "C": a handle cannot be stored, converted, formatted, dereferenced or passed to Ruu code', opts, () => {
  assert.match(refuses('field', 'extern "C" type sqlite3;\nstruct Box { db: *sqlite3 }\nfn main() { print("x"); }\n'),
    /E0901.*field 'db' of 'Box' is a raw pointer/);
  assert.match(refuses('cast', 'extern "C" type sqlite3;\nextern "C" type sqlite3_stmt;\nfn main() { unsafe { var a: *sqlite3 = none; let b = a as *sqlite3_stmt; } }\n'),
    /E0207.*cannot convert \*sqlite3 to \*sqlite3_stmt/);
  assert.match(refuses('fromint', 'extern "C" type sqlite3;\nfn main() { unsafe { let a = 5 as *sqlite3; } }\n'),
    /E0207.*cannot convert int32 to \*sqlite3/);
  assert.match(refuses('format', 'extern "C" type sqlite3;\nfn main() { unsafe { var a: *sqlite3 = none; print("{a}"); } }\n'),
    /E0303.*foreign handle \(\*T\) cannot be converted to a string/);
  assert.match(refuses('deref', 'fn main() { unsafe { var a: *int64 = none; let b = *a; } }\n'),
    /E0201.*cannot dereference \*int64/);
  assert.match(refuses('ruuparam', 'extern "C" type sqlite3;\nfn take(db: *sqlite3) -> bool { return db != none; }\nfn main() { print("x"); }\n'),
    /E0901.*parameter 'db' is a raw pointer/);
  assert.match(refuses('unknown', 'fn main() { unsafe { var a: *Widget = none; } }\n'),
    /E0101.*'\*Widget' is not a pointer type/);
});

// A cstr parameter is the C side's own string shape, and a Ruu string is NUL-terminated and
// NUL-free, so what C receives is the bytes the string already holds: no copy, no scan, nothing
// added. Measured on both sides - the length C computes with its own strlen, and the text it
// hands back as a borrowed string.
test('extern "C": a string passed to a cstr parameter arrives intact, and comes back as the same bytes', opts, () => {
  const a = libFrom('cstr_roundtrip',
    '#include <string.h>\n#include <stdint.h>\n' +
    'int64_t clen(const char *s) { return (int64_t)strlen(s); }\n' +
    'const char *cecho(const char *s) { return s; }\n' +
    'int64_t cbyte(const char *s, int64_t i) { return (int64_t)(unsigned char)s[i]; }\n');
  const { b, r } = buildAndRun('cstr_roundtrip', `
extern "C" fn clen(s: cstr) -> int64;
extern "C" fn cecho(s: cstr) -> borrowed string;
extern "C" fn cbyte(s: cstr, i: int64) -> int64;

fn main() -> int32 {
  let s: string = "ruu C ruu";
  unsafe {
    print("{clen(s)}");
    let back: string = cecho(s);
    print(back);
    print("{cbyte(s, 0)}");
  }
  return 0;
}
`, a);
  assert.equal(b.status, 0, b.stderr);
  assert.equal(r.status, 0, r.stderr);
  const lines = r.stdout.trimEnd().split('\n');
  assert.equal(lines[0], '9', 'C strlen must see the nine bytes Ruu passed');
  assert.equal(lines[1], 'ruu C ruu', 'the borrowed string C hands back must be the same text');
  assert.equal(lines[2], '114', 'the first byte must be the one the string holds');
});

// A struct field is a string, not a cstr. The cstr shape exists only at the extern "C" boundary,
// where the one pointer means something because there is a C side to read it. A cstr field would
// hold a pointer into a string's characters with no ownership story, so it would dangle the moment
// that string died - the field says `string`, and the bytes still reach C intact because the
// coercion happens at the call.
test('extern "C": a struct field of type string reaches C through a cstr parameter', opts, () => {
  const a = libFrom('cstr_field',
    '#include <string.h>\n#include <stdint.h>\n' +
    'int64_t clen(const char *s) { return (int64_t)strlen(s); }\n');
  const { b, r } = buildAndRun('cstr_field', `
extern "C" fn clen(s: cstr) -> int64;

struct Named { name: string }

fn main() -> int32 {
  let n: Named = Named { name: "ruu C ruu" };
  unsafe {
    print("{clen(n.name)}");
  }
  return 0;
}
`, a);
  assert.equal(b.status, 0, b.stderr);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, '9\n', 'a cstr struct field must reach C as the nine bytes it holds');
});
