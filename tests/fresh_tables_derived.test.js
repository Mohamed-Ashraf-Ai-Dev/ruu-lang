// The two tables that let a caller free a native's result - FRESH_RESULT_NATIVES and
// FRESH_BYTES_NATIVES in compiler/backend/llvm.js - are DERIVED from the runtime source, and the
// derivation is the only thing allowed to decide. This test is the drift guard, and it is the reason
// the tables can be trusted: it runs compiler/backend/fresh-result-natives.mjs --check, which exits
// non-zero when a name the runtime proves fresh is missing from a table, when a table claims a name the
// runtime does not prove, or when a table lists a name no native maps to.
//
// Why a separate test when the script already exits non-zero: nothing ran the script. The Result table
// listed 41 of the 90 names the runtime proves, and every one of the other 49 leaked the Result wrapper
// and the payload it owns on every call - in math, json, testing, string, time, sql, net, ffi, img and
// mz. A leak does not fail a test, so the table fell behind the runtime by 49 names with the suite green.
// Removing the table refresh that landed with this file turns this red with those names printed.
//
// The second half is the payload veto: the tables prove the WRAPPER a native builds, and say nothing
// about the word inside it. BORROWED_RESULT_PAYLOAD is the list of natives whose Ok payload points into
// an argument, and it is consulted at both call sites that read FRESH_RESULT_NATIVES.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { readFileSync, writeFileSync, rmSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { BORROWED_RESULT_PAYLOAD, borrowedResultPayload } from '../tools/leak/owned_returns.mjs';
import { STD_TYPES } from '../std/signatures.js';

const root = process.cwd();
const llvmSrc = readFileSync(join(root, 'compiler/backend/llvm.js'), 'utf8');

const tableOf = (name) => {
  const m = new RegExp(`const ${name} = new Set\\(\\[([\\s\\S]*?)\\]\\);`).exec(llvmSrc);
  assert.ok(m, `${name} is in llvm.js`);
  return new Set([...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]));
};

test('both freshness tables match the derivation, in both directions', () => {
  const r = spawnSync(process.execPath, [join(root, 'compiler/backend/fresh-result-natives.mjs'), '--check'], { encoding: 'utf8' });
  assert.equal(r.status, 0, `the tables have drifted from the runtime source:\n${r.stdout}${r.stderr}`);
  // The counts are not pinned: the derivation is the number. What is pinned is that each table is the
  // size the derivation reports, so a table rewritten by hand to something the script agrees with by
  // accident (an empty one, say) still has to be a table the script produced.
  const result = tableOf('FRESH_RESULT_NATIVES');
  const bytes = tableOf('FRESH_BYTES_NATIVES');
  assert.ok(result.size > 41, `the Result table is ${result.size} names: the drift this test guards against was 41 of 90`);
  assert.ok(bytes.size > 8, `the bytes table is ${bytes.size} names: it was 8 before the crypto and testing natives were derived`);
});

test('a borrowed-payload veto names a native the compiler lowers and a table marks', () => {
  const result = tableOf('FRESH_RESULT_NATIVES');
  const lowered = /const STD_NATIVES = \{([\s\S]*?)\n\};/.exec(llvmSrc)?.[1] ?? '';
  assert.ok(BORROWED_RESULT_PAYLOAD.size > 0, 'the veto list is not empty');
  for (const [name, row] of BORROWED_RESULT_PAYLOAD) {
    assert.ok(row.evidence, `${name} carries no evidence`);
    assert.ok(row.why, `${name} carries no reason`);
    assert.ok(STD_TYPES[name], `${name} is not a native in this tree`);
    const sym = new RegExp(`'${name}': \\{ c: '([^']+)'`).exec(lowered)?.[1];
    assert.ok(sym, `${name} has no C symbol in STD_NATIVES, so no free could ever consult the veto`);
    assert.ok(result.has(sym), `${name} is vetoed but ${sym} is not marked fresh: a veto on a name nobody frees proves nothing`);
    assert.equal(borrowedResultPayload(name), true);
  }
  // A VETO LIST IS NOT A PLACE FOR EXCEPTIONS. Every row here says a native the runtime proves builds
  // its wrapper must still not hand its payload to the caller. One or two of those is a fact about the
  // library; a growing list is the table quietly becoming a list of exceptions, which is the failure this
  // whole file exists to stop - a list nobody reads is not a proof. When this fails, the answer is a
  // proof of the payload (in the derivation) or a different native shape, not a bigger list.
  assert.ok(BORROWED_RESULT_PAYLOAD.size <= 5, `the borrowed-payload veto has ${BORROWED_RESULT_PAYLOAD.size} rows: that is a list of exceptions, not a proof - fix the payload question in the derivation instead`);
  // The hook has to be wired at BOTH places that read the table: the match-position test
  // (isFreshResultCall) and the expression mark that a `let` binding takes its ownership from.
  const hooks = llvmSrc.match(/borrowedResultPayload\(/g) ?? [];
  assert.equal(hooks.length, 2, `borrowedResultPayload is consulted ${hooks.length} times, not 2 (isFreshResultCall and the native call mark)`);
});

test('llvm: the vetoed payload is not freed and a proven one is', (t) => {
  // Behavioural half, skipped without a native toolchain. The IR is the evidence: json::as_string hands
  // back a pointer into the JSON value the caller passed, so its result must NOT be freed; a
  // string::parse_int result is a wrapper and a scalar the call built, so it must be.
  const zig = spawnSync('sh', ['-c', 'command -v zig || echo "$RUU_ZIG"'], { encoding: 'utf8' }).stdout.trim();
  if (!zig) { t.skip('no zig: the llvm backend cannot run here'); return; }
  // Built in a temporary directory, not in tests/: the compiler writes program, program.o and
  // program.ll beside --out, and a test that leaves three build artefacts in the tree leaves them for
  // git to find.
  const dirs = [];
  test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
  const build = (src, name) => {
    const dir = mkdtempSync(join(tmpdir(), 'veto-'));
    dirs.push(dir);
    const file = join(dir, `${name}.ruu`);
    writeFileSync(file, src);
    const out = join(dir, 'out');
    // --emit-ir writes <out>/program.ll and prints a summary rather than the IR itself, so the IR is
    // read from the file. Asserting on b.stdout would pass only on the tree this patch was cut under.
    const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', file, '--backend=llvm', '--emit-ir', `--out=${out}`], { encoding: 'utf8' });
    assert.equal(b.status, 0, b.stderr);
    return readFileSync(join(out, 'program.ll'), 'utf8');
  };
  const freed = (ir, sym) => {
    const m = new RegExp(`(%t\\d+) = call ptr @${sym}\\(`).exec(ir);
    assert.ok(m, `the IR calls ${sym}`);
    return new RegExp(`call void @ruu_rt_free\\(ptr ${m[1]}\\)`).test(ir);
  };
  // Written against today's rules rather than the ones the patch was cut under: a string literal's
  // brace needs doubling, a Result-returning main has to say so, and json::get's optional takes ?? and
  // not ?. Without these the fixture does not compile, and a fixture that does not compile proves
  // nothing about the tables.
  const asString = build(`fn main() -> Result<()> {
  let doc = json::parse("{{\\"k\\": \\"v\\"}}")?;
  let s = json::as_string(json::get(doc, "k") ?? json::null())?;
  print(s);
  return core::ok(());
}`, 'asstring');
  assert.equal(freed(asString, 'ruu_std_json_as_string'), false, 'a borrowed payload must not be freed at the call site');
  const parseInt = build(`fn main() -> Result<()> {
  let n = string::parse_int("42")?;
  print(to_string(n));
  return core::ok(());
}`, 'parseint');
  assert.equal(freed(parseInt, 'ruu_std_str_parse_int'), true, 'a Result this call built is the binding\'s to free');
});
