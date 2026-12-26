import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';
import { C_ONLY } from '../compiler/backend/js.js';
import { compileFileToIr } from '../compiler/ir/run.js';
import { SIGNATURES } from '../std/signatures.js';

// Differential test: every std function whose parameters are plain values or vectors of
// them is called with 3-4 argument variants (edge cases included) by a generated Ruu
// program, once on the interpreter and once on the js backend. stdout, exit status and the
// trap position must be identical. Functions with opaque or generic parameter types (Map,
// StrSet, JsonValue, bytes, any) and the fs, io, crypto, testing and clock functions are left to
// the hand-written programs named next to SKIP below; tests/std_audit.test.js does not cover
// them, whatever this comment said before.

const LITS = {
  int64: ['7', '-3', '0', '9223372036854775807'], uint32: ['3', '0', '40'], uint64: ['2', '0', '100'],
  float64: ['2.5', '-0.0', '1.0e10'], bool: ['true', 'false'],
  string: ['"héllo wörld"', '""', '"a,b,,c"', '"  x "'],
  decimal: ['12.345d', '-0.5d', '0.0d'],
  '&Vec<int64>': ['&v1', '&v0'], 'Vec<int64>': ['Vec::from([3, 1, 2, 3])', 'Vec::new()'],
  '&Vec<string>': ['&s1', '&s0'], 'Vec<string>': ['Vec::from(["b", "a", "b"])'],
  'Vec<decimal>': ['Vec::from([2.5d, 1.5d])'],
};
// Arguments for the parameters whose role the signature declares (std/signatures.js, `roles`).
// A path is a relative name the harness creates in the scratch directory each run gets, so the
// fs:: functions are swept instead of excluded: a.txt exists and holds "hello\n", sub is a
// directory, missing.txt is not there.
const ROLE_LITS = {
  path: ['"a.txt"', '"missing.txt"', '"sub"'],
  text: ['"x"', '""'],
  bytes: ['binary::from_utf8("ab")'],
};
// What the sweep leaves out, and what covers each one instead, so an exclusion is never a hole
// with a comment next to it:
//   fs::, io::  are swept, not excluded: each run gets its own scratch directory holding a.txt
//       ("hello\n") and a sub directory, the program runs with that as its cwd, and stdin carries
//       two lines for io::read_line and io::read_all. tests/iofs_natives.test.js still covers the
//       parts a generated call cannot reach (symlinks, permissions, a file that disappears).
//   time::now                                    tests/stdlib_io_data.test.js.
//   testing::                                    tests/testing_eq.test.js.
//   crypto::                                     tests/crypto.test.js, crypto_vectors.test.js and
//       sha256_native_vectors.test.js.
//   os::sleep                                    tests/stdruu/os_io.ruu, with real durations. The
//       generator hands every int64 parameter the edge value 9223372036854775807, and a program
//       that sleeps for 292 million years is not a differential test.
//   wasm::                                       the rendering surface, driven by
//       tests/backend-wasm.test.js.
//   net::_                                       internal names (net::_fetch_raw is the transport
//       behind compiler/stdruu/http.ruu), covered by tests/stdruu/http_parse.ruu and the http
//       cases in tests/network.test.js. A generated call would open a socket.
const SKIP = /^(time::now|os::sleep|os::monotonic_ms|crypto::|testing::|wasm::|net::_)/;
// ffi:: needs an `unsafe` block (the checker's E0310 gate, docs/C_ABI.md), so the generated
// program wraps those calls instead of skipping them: the differential still covers them.
const UNSAFE = /^ffi::(open|sym|close|call_i64|call_f64)$/;
const gate = (n, call) => (UNSAFE.test(n) ? `unsafe { ${call} }` : call);
// rand:: draws from one global stream, so an unseeded call has no fixed answer to compare:
// tests/fixtures/std_llvm/rand_seeded.ruu covers it with a seed. The float functions that call
// the host libm can differ in the last bit between the JavaScript engine's libm and the native
// one (docs/STDLIB.md, "float"), so that fixture compares them with scaled digits instead of
// byte for byte here.
const NONDETERMINISTIC = /^rand::/;
// RUU_STD_DIFF_FILTER='^(fs::|io::)' runs a subset, for checking one module's coverage without
// paying for the whole sweep. Unset, everything that the signatures and literals reach is swept.
const FILTER = process.env.RUU_STD_DIFF_FILTER ? new RegExp(process.env.RUU_STD_DIFF_FILTER) : null;
// Nothing in the std surface is answered by the host libm any more: the transcendentals are
// plain Ruu source in fmath, and every float:: function has an exact answer. So every native
// below is compared between the interpreter and the js build with no skip.
// What the signatures and the literals can reach, before any filter: the coverage floor below
// measures this set, not the slice a filter run happens to select.
const paramsOf = (n) => SIGNATURES[n].params.map(String);
// A parameter gets its literals from its role when the signature declares one, and from its type
// otherwise; a parameter with neither has no generated case, and the coverage floor below counts
// only the names every parameter of which has one.
const litFor = (n, p, i) => (SIGNATURES[n].roles && ROLE_LITS[SIGNATURES[n].roles[i]]) || LITS[p];
// Four functions answer with the scratch directory the run is in, or with a path built inside it:
// fs::temp_dir, fs::temp_file, os::cwd, and fs::read_link, whose error text quotes the path it could
// not read. The two sides get different scratch directories on purpose - identical contents,
// different path - so comparing those answers byte for byte compares the directory names and can
// never be equal. They are still swept: each side's own directory is replaced with <root> before the
// comparison, so the answer is compared on shape, and everything else in it still has to match
// exactly - the .ruu-tmp suffix, the temp file's name and index, the error code, the count.
//
// This is deliberately not a skip list, and the control at the bottom of this file is what keeps it
// honest: a difference that is not the directory itself must still fail, or the normalisation would
// have silenced the sweep instead of narrowing it.
const OWN_ROOT = new Set(['fs::temp_dir', 'fs::temp_file', 'fs::read_link', 'os::cwd']);
// An fs:: call that fails says where the filesystem is rooted ("(fs:: is rooted at /tmp/s-js-...)"),
// and the two sides are rooted in different directories on purpose - identical contents, different
// path - so that clause can never be equal and is not a difference in behaviour. It is rewritten for
// every name, not a hand-kept list of the names whose error text happens to quote it: fs::rename,
// fs::read_range and fs::entry_kind were red here for exactly that reason, and a list that has to be
// extended every time a native learns to mention its root is the kind of list that goes stale.
// Nothing else about the message is touched: the code, the operation, the relative path and the
// errno text all still have to match, and the control below fails if this rewrite hides anything
// that is not the directory itself.
const ROOTED = /\(fs:: is rooted at [^)]*\)/g;
const normalize = (name, text, dir) => {
  const t = text.replace(ROOTED, '(fs:: is rooted at <root>)');
  return OWN_ROOT.has(name) ? t.split(dir).join('<root>') : t;
};

const reachable = Object.keys(SIGNATURES).filter((n) => !SKIP.test(n) && paramsOf(n).every((p, i) => litFor(n, p, i)));
const names = reachable.filter((n) => !FILTER || FILTER.test(n));

// The sweep is one compile per function, which is more than a single CI window on a slow machine.
// RUU_STD_DIFF_SLICE=i/n takes every nth name starting at i, so the same coverage can be split
// across windows; unset, the sweep covers all of them.
const SLICE = process.env.RUU_STD_DIFF_SLICE;
const swept = (() => {
  if (!SLICE) return names;
  const [i, n] = SLICE.split('/').map(Number);
  assert.ok(Number.isInteger(i) && Number.isInteger(n) && n > 0 && i >= 0 && i < n, 'RUU_STD_DIFF_SLICE is i/n');
  return names.filter((_, k) => k % n === i);
})();

// One scratch directory per side, identical contents, so a program that writes a file sees the
// same filesystem on the interpreter and on the js build and the comparison stays honest.
const scratch = (tag) => {
  const d = mkdtempSync(join(dir, `s-${tag}-`));
  writeFileSync(join(d, 'a.txt'), 'hello\n');
  mkdirSync(join(d, 'sub'));
  return d;
};
const ROOT = process.cwd(); // the runs below change cwd, so bin/ruu.js is resolved once, absolutely
const dir = mkdtempSync(join(tmpdir(), 'std-diff-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

test('the generator covers a meaningful share of the std surface', () => {
  assert.ok(reachable.length >= 100, `only ${reachable.length} functions are generated`);
});

// A filter that selects nothing makes every test below pass while comparing nothing, and the floor
// above cannot catch it: that floor measures the unfiltered set on purpose. A green a zero-length run
// could also produce is not a measurement, so a filtered run has to fail here, and a real one has to
// say how many names it compared - the count is what stops this returning as a silent pass.
test('a filter selects at least one name, and says how many', () => {
  if (!FILTER) return;
  assert.ok(names.length > 0, `RUU_STD_DIFF_FILTER=${FILTER.source} selects none of the ${reachable.length} reachable names: this run would compare nothing and pass`);
  console.log(`filter ${FILTER.source}: comparing ${names.length} of ${reachable.length} names`);
});

test('interpreter and js agree on every generated std call', () => {
  const bad = [];
  for (const n of swept) {
    if (NONDETERMINISTIC.test(n)) continue;
    const ps = paramsOf(n);
    const argFor = (p, i, k) => { const l = litFor(n, p, i); return l[k % l.length]; };
    const calls = [...new Set([0, 1, 2, 3].map((k) => gate(n, `${n}(${ps.map((p, i) => argFor(p, i, k)).join(', ')})`)))];
    const src = `fn main() {\n  let v1: Vec<int64> = Vec::from([5, 2, 9, 2]);\n  let v0: Vec<int64> = Vec::new();\n  let s1: Vec<string> = Vec::from(["b", "a", "c"]);\n  let s0: Vec<string> = Vec::new();\n${calls.map((c) => `  print(to_string(${c}));`).join('\n')}\n}\n`;
    // The program lives inside its own scratch directory, because that is what makes the two
    // sides comparable: `ruu run` gives fs:: the program's directory as its root and a built
    // artifact gets the working directory, so putting the program in the directory each side runs
    // in makes both resolve the same relative paths to the same files.
    const aDir = scratch('interp');
    const bDir = scratch('js');
    const f = join(aDir, 'p.ruu');
    writeFileSync(f, src);
    writeFileSync(join(bDir, 'p.ruu'), src);
    // The 60s cap is load-bearing: it is what turns a blocking native into a failed case instead
    // of a wedged run, which is how os::sleep with an edge-value delay showed up. Do not raise it
    // to make a slow case pass; a case that needs longer than this does not belong in the sweep.
    const stdin = 'line1\nline2\n';
    const a = spawnSync(process.execPath, [join(ROOT, 'bin/ruu.js'), 'run', f], { encoding: 'utf8', timeout: 60000, cwd: aDir, input: stdin });
    if (a.status !== 0 && /error\[E/.test(a.stderr)) { bad.push(`${n}: generated program does not check: ${a.stderr.split('\n')[0]}`); continue; }
    const { optimized } = compileFileToIr(f);
    // A namespace the js backend refuses on purpose has no answer to compare with the interpreter's:
    // the refusal IS the answer, and the test below proves it is by name and that the list it comes
    // from is not stale. Every other throw is a failure here, exactly as before - a name that starts
    // refusing without being on that list still reds this sweep.
    let art;
    try { art = getBackend('js').emit(optimized); } catch (e) {
      const m = String((e && e.message) || e);
      if (C_ONLY.some((p) => n.startsWith(p)) && m.includes(`'${n}'`) && /at \d+:\d+/.test(m)) continue;
      throw e;
    }
    const od = mkdtempSync(join(dir, 'o-'));
    for (const x of art.files) writeFileSync(join(od, x.path), x.contents);
    const b = spawnSync(process.execPath, [join(od, art.entry)], { encoding: 'utf8', timeout: 60000, cwd: bDir, input: stdin });
    const trap = (s) => (s.match(/:(\d+):(\d+): runtime error (.*)$/m) ?? []).slice(1).join(':');
    const ao = normalize(n, a.stdout, aDir);
    const bo = normalize(n, b.stdout, bDir);
    if (ao !== bo || a.status !== b.status || trap(a.stderr) !== trap(b.stderr)) bad.push(n);
  }
  assert.deepEqual(bad, []);
});

// llvm and wasm share one lowering (wasm.js calls the llvm Generator). zig is not needed to
// ask that lowering whether it takes a program, so this runs everywhere. A std native the
// backend has no exact implementation of must be refused with a located error naming that
// native, never lowered to something else. A name that does lower must name a C function that is
// actually in the C every native target compiles, so an entry without a body is caught too.


test('llvm and wasm refuse each std native they do not implement, located and by name', async () => {
  const { llvmInternals } = await import('../compiler/backend/llvm.js');
  const { STD_NATIVES, RUU_RT_C } = llvmInternals;
  const wrong = [];
  for (const n of names) {
    const ps = paramsOf(n);
    // A Map or StrSet has no text form on llvm, so the two constructors are probed through their length.
    const call = gate(n, `${n}(${ps.map((p, i) => litFor(n, p, i)[0]).join(', ')})`);
    const shown = n === 'collections::map_new' ? `collections::map_len(${call})` : n === 'collections::set_new' ? `collections::set_len(${call})` : n === 'collections::smap_new' ? `collections::smap_len(${call})` : call;
    // A call that answers unit has nothing to print, so it stands as its own statement.
    const printIt = SIGNATURES[n].ret === '()' ? `${call};\n  print("called");` : `print(to_string(${shown}));`;
    const src = `fn main() {\n  let v1: Vec<int64> = Vec::from([5, 2]);\n  let s1: Vec<string> = Vec::from(["b"]);\n  ${printIt}\n}\n`;
    const f = join(dir, 'q.ruu');
    writeFileSync(f, src);
    const { optimized } = compileFileToIr(f);
    let msg = null;
    try { new llvmInternals.Generator(optimized.env).program(optimized.program); } catch (e) { msg = String(e.message); }
    // core::err makes a Result<never>: with no typed Result around it the backend refuses it at
    // the enum (located, not named), and in a typed Result it is lowered on purpose, with the
    // never payload slot zeroed (tests/fixtures/std_llvm/never_result.ruu runs it under zig).
    if (n === 'core::err' && (!msg || /at \d+:\d+/.test(msg))) continue;
    if (!msg) {
      // It lowers, so the C function it names has to be in the C that llvm, wasm and android all
      // compile. Checking the body instead of a hand-kept list of accepted names is what caught
      // fs::read_range and io::flush: both had a native entry and a C body, and neither was in the
      // list, so the sweep called them unimplemented.
      const c = STD_NATIVES[n] && STD_NATIVES[n].c;
      if (!c) wrong.push(`${n}: lowered without a native`);
      else if (!new RegExp(`\\b${c}\\s*\\(`).test(RUU_RT_C)) wrong.push(`${n}: native ${c} has no C definition`);
      continue;
    }
    else if (!msg.includes(`'${n}'`) || !/at \d+:\d+/.test(msg)) wrong.push(`${n}: refusal is not located and named: ${msg.slice(0, 100)}`);
  }
  assert.deepEqual(wrong, []);
});

// The same walk for the third backend, which had none. js routes a std native through a hand-kept
// prefix chain in compiler/backend/js.js, and a namespace missing from that chain used to fall
// through to "no function is compiled for 'x'": that is the sentence a compiler bug produces, not
// the one a capability boundary should produce, and it is what main said about sdl3::init for a day
// after the module landed. miniz and sdl3 both went missing inside one day, and both were found by
// accident; this walks every name in the registry rather than the ones somebody remembered.
//
// The list lives in the backend (C_ONLY) rather than in a copy here, and both directions are
// asserted: a name in a C_ONLY namespace must refuse with a located error naming it, and a name
// outside it must compile. An entry that stopped being needed fails the first half; a name that
// started throwing without being on the list fails the second. The list is empty today because
// every native lowers on this backend, and the walk is what keeps that sentence true.
test('js compiles every std native it implements, and refuses the rest by name', () => {
  const js = getBackend('js');
  const wrong = [];
  for (const n of names) {
    const ps = paramsOf(n);
    const call = gate(n, `${n}(${ps.map((p, i) => litFor(n, p, i)[0]).join(', ')})`);
    const shown = n === 'collections::map_new' ? `collections::map_len(${call})` : n === 'collections::set_new' ? `collections::set_len(${call})` : n === 'collections::smap_new' ? `collections::smap_len(${call})` : call;
    const printIt = SIGNATURES[n].ret === '()' ? `${call};\n  print("called");` : `print(to_string(${shown}));`;
    const src = `fn main() {\n  let v1: Vec<int64> = Vec::from([5, 2]);\n  let s1: Vec<string> = Vec::from(["b"]);\n  ${printIt}\n}\n`;
    const f = join(dir, 'j.ruu');
    writeFileSync(f, src);
    const { optimized } = compileFileToIr(f);
    let msg = null;
    try { js.emit(optimized); } catch (e) { msg = String((e && e.message) || e); }
    if (C_ONLY.some((p) => n.startsWith(p))) {
      if (!msg) wrong.push(`${n}: declared C-only for this backend, but it compiled - delete its entry from C_ONLY in compiler/backend/js.js or implement it`);
      else if (!msg.includes(`'${n}'`) || !/at \d+:\d+/.test(msg)) wrong.push(`${n}: refusal is not located and named: ${msg.slice(0, 120)}`);
    } else if (msg) {
      wrong.push(`${n}: js refused a native it is not declared to refuse: ${msg.slice(0, 120)}`);
    }
  }
  assert.deepEqual(wrong, []);
});

test('the llvm lowering still accepts a program with no std call (control)', async () => {
  const { llvmInternals } = await import('../compiler/backend/llvm.js');
  const f = join(dir, 'c.ruu');
  writeFileSync(f, 'fn main() {\n  let v: Vec<int64> = Vec::from([5, 2]);\n  print(to_string(len(v)));\n}\n');
  const { optimized } = compileFileToIr(f);
  new llvmInternals.Generator(optimized.env).program(optimized.program);
});

// The control for the normalisation above, in the same file so it cannot be left behind: two answers
// that differ only by their own scratch directory are the same answer, and every other difference
// still fails. Without this, replacing the directory with a token would be a way to make the sweep
// pass by silencing it.
test('the comparison is narrowed by the normalisation, not silenced by it', () => {
  const one = '/tmp/diff-a';
  const two = '/tmp/diff-b';
  // The scratch directory is the one thing that may differ.
  assert.equal(normalize('fs::temp_dir', `Result::Ok(${one}/.ruu-tmp)`, one), normalize('fs::temp_dir', `Result::Ok(${two}/.ruu-tmp)`, two));
  assert.equal(normalize('os::cwd', `Result::Ok(${one})`, one), normalize('os::cwd', `Result::Ok(${two})`, two));
  // Everything else must still match, and each of these is a difference the normaliser must not hide.
  const differs = (name, x, y) => assert.notEqual(normalize(name, x, one), normalize(name, y, two), `${name} must still be compared`);
  differs('fs::temp_dir', `Result::Ok(${one}/.ruu-tmp)`, `Result::Ok(${two}/.ruu-other)`);
  differs('fs::temp_file', `Result::Ok(${one}/.ruu-tmp/x-0.tmp)`, `Result::Ok(${two}/.ruu-tmp/x-1.tmp)`);
  differs('fs::temp_file', `Result::Ok(${one}/.ruu-tmp/x-0.tmp)`, `Result::Ok(${two}/.ruu-tmp/y-0.tmp)`);
  differs('fs::read_link', `Result::Err(StdError { code: fs::io, message: readlink '${one}/a.txt' })`, `Result::Err(StdError { code: fs::not_found, message: readlink '${two}/a.txt' })`);
  differs('fs::temp_cleanup', 'Result::Ok(0)', 'Result::Ok(1)');
  // A name that is not on the list is compared byte for byte, so a path in its answer is a difference.
  differs('fs::read_text', 'Result::Ok(hello)', 'Result::Ok(hellp)');
  // The rooted-at clause is the side's own directory and nothing else. Two sides rooted elsewhere
  // answer the same thing; the same message with a different code, a different relative path or a
  // different errno still differs, which is what stops the rewrite from silencing fs:: failures.
  const rename = (code, op, root) => `Result::Err(StdError { code: ${code}, message: no such file or directory: ${op} (fs:: is rooted at ${root}) })`;
  assert.equal(normalize('fs::rename', rename('fs::not_found', 'missing.txt -> missing.txt', one), one), normalize('fs::rename', rename('fs::not_found', 'missing.txt -> missing.txt', two), two));
  differs('fs::rename', rename('fs::not_found', 'missing.txt -> missing.txt', one), rename('fs::exists', 'missing.txt -> missing.txt', two));
  differs('fs::rename', rename('fs::not_found', 'missing.txt -> missing.txt', one), rename('fs::not_found', 'a.txt -> sub', two));
  differs('fs::read_range', rename('fs::not_found', 'missing.txt', one), rename('fs::not_found', 'missing.txt', two).replace('no such file or directory', 'is a directory'));
});
