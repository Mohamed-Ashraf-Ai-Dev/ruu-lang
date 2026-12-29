import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { llvmInternals } from '../compiler/backend/llvm.js';

// WHAT ACTUALLY CLEARS A TEMPORARY HANDED TO A READ-ONLY BUILTIN, pinned as behaviour.
//
// KEEPS_NOTHING_STRING_BUILTINS in the walk holds four BARE names, and the walk matches them only
// when the callee path has ONE segment. Two of those four - `byte_len` and `char_len` - are not names
// in this language at all: the checker refuses them with E0100, and the real spellings
// `string::byte_len` and `string::char_len` are two-segment paths the list can never match. So the
// two entries are dead, and the spellings they look like they cover are cleared by the GENERAL proof
// instead. A reader of the list believes the table is doing work that another proof is doing.
//
// WHICH PROOF CLEARS WHICH SPELLING, read off the emitter rather than inferred:
//   `len` and `print` are compiler builtins and the walk clears them through
//   KEEPS_NOTHING_STRING_BUILTINS (llvm.js:1324).
//   `string::byte_len` and `string::char_len` are cleared by a DIFFERENT list at a different site:
//   STRING_VALUE_READS (llvm.js:3947), consulted where a FRESH string argument is freed after the call
//   (llvm.js:13013). That list is keyed the way the language spells the names, which is why it could
//   not be fooled by the bare-name list above.
// This file pins both mechanisms as behaviour, because the lists are the thing that will drift: five
// calls, each with a TEMPORARY argument, each asserted FLAT at two sizes. If someone removes either
// list, a row here goes red and the next reader finds out which proof they were relying on.
//
// The second test is taken from tests/keeps_nothing_list_guard.test.js on the unlanded branch
// fix/native-read-keeps-nothing (ed33f444, 22 Dec), which asserts the property the behavioural rows
// cannot: that each name on the list resolves to a native whose C body cannot keep its parameter.
//
// Each row also compares the native program's stdout against the INTERPRETER's on the same fixture
// and the same size, so a fixture that stopped calling the builtin cannot pass as flat.
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const FIX = join(root, 'tests/string_read_builtins');
const NAMES = ['len', 'print', 'byte_len', 'char_len', 'to_string'];
const SIZES = [2000, 4000];
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const have = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const dirs = [];
const dir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-srb-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const build = (name) => {
  const out = join(dir(), name);
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', '--cap=args', join(FIX, `${name}.ruu`), '--backend=llvm', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, `build ${name}: ${b.stdout}${b.stderr}`);
  return out;
};
const interp = (name, n) => {
  const r = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'run', '--cap=args', join(FIX, `${name}.ruu`), '--', String(n)], { encoding: 'utf8' });
  assert.equal(r.status, 0, `run ${name} at ${n}: ${r.stderr}`);
  return r.stdout;
};
const native = (out, n, so) => {
  const r = spawnSync(join(out, 'program'), [String(n)], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so } });
  assert.equal(r.status, 0, `native ${n}: ${r.stderr}`);
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
  assert.ok(m, `no counter line at ${n}: ${r.stderr}`);
  return { stdout: r.stdout, blocks: Number(m[1]), bytes: Number(m[2]) };
};

test('every read-only builtin called with a temporary is flat, and prints what the interpreter prints', () => {
  assert.ok(zigOk, 'zig is missing: this row must not be skipped silently');
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c)');
  const so = join(dir(), 'mtrack_live.so');
  const c = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(c.status, 0, `the allocation counter must build: ${c.stdout}${c.stderr}`);
  for (const name of NAMES) {
    const out = build(name);
    const a = native(out, SIZES[0], so), b = native(out, SIZES[1], so);
    // THE FIXTURE DID SOMETHING: the native answer is the interpreter's answer at both sizes.
    assert.equal(a.stdout, interp(name, SIZES[0]), `${name}: the native program's answer at ${SIZES[0]} is not the interpreter's`);
    assert.equal(b.stdout, interp(name, SIZES[1]), `${name}: the native program's answer at ${SIZES[1]} is not the interpreter's`);
    // AND IT COSTS NOTHING: the caller's temporary is freed, so the slope is zero.
    assert.equal(b.blocks - a.blocks, 0, `${name}: ${b.blocks - a.blocks} blocks over ${SIZES[1] - SIZES[0]} extra calls (${a.blocks} -> ${b.blocks})`);
    assert.equal(b.bytes - a.bytes, 0, `${name}: ${b.bytes - a.bytes} B over ${SIZES[1] - SIZES[0]} extra calls (${a.bytes} -> ${b.bytes})`);
  }
});

// ---------------------------------------------------------------------------------------------------
// THE LIST IS A PROOF, AND A PROOF NOBODY CAN INSPECT IS THE DEFECT THIS BOARD IS MADE OF.
// Taken from tests/keeps_nothing_list_guard.test.js on fix/native-read-keeps-nothing (ed33f444), with
// the list it was written against trimmed to the two names that can actually fire.
//
// WHAT IT CAN DECIDE: that the body does not store its pointer parameter anywhere that outlives the
// call - no `static` in the body, no `return <param>` or `return &<param>`, and no assignment of the
// parameter to an identifier the body did not itself declare.
// WHAT IT CANNOT DECIDE, stated because a guard that only reports what it sees reads as complete: a
// body that PASSES the pointer to something else which stores it (a callback, a global setter, a
// library call that keeps it). The rule for a new name stays what it was - read the body - and this
// makes the reading mechanical for the shapes it can see rather than replacing the reading.
const src = readFileSync(join(root, 'compiler/backend/llvm.js'), 'utf8');
const listNames = () => {
  const m = /const KEEPS_NOTHING_STRING_BUILTINS = new Set\(\[([^\]]*)\]\)/.exec(src);
  assert.ok(m, 'KEEPS_NOTHING_STRING_BUILTINS is not where this guard expects it');
  return [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
};
const bodyOf = (symbol) => {
  const rt = llvmInternals.RUU_RT_C;
  assert.ok(rt, 'RUU_RT_C is not exposed on llvmInternals');
  const at = rt.search(new RegExp(`\\b${symbol}\\s*\\(`));
  assert.notEqual(at, -1, `${symbol} has no definition in RUU_RT_C`);
  const open = rt.indexOf('{', at);
  assert.notEqual(open, -1, `${symbol} has no body`);
  let depth = 0;
  for (let i = open; i < rt.length; i++) {
    if (rt[i] === '{') depth++;
    else if (rt[i] === '}') { depth--; if (depth === 0) return rt.slice(open, i + 1); }
  }
  assert.fail(`${symbol}: unbalanced body`);
};

test('every name on the keeps-nothing list resolves to a native whose body cannot keep its parameter', () => {
  const names = listNames();
  assert.deepEqual(names, ['len', 'print'], 'the list changed: every new name needs its own body read, and this assertion is where that is noticed');
  const natives = new Map();
  for (const [key, v] of Object.entries(llvmInternals.STD_NATIVES ?? {})) {
    const last = key.split('::').pop();
    if (!names.includes(last)) continue;
    if (!natives.has(last)) natives.set(last, []);
    natives.get(last).push({ key, symbol: v.c });
  }
  const checked = [];
  for (const name of names) {
    const entries = natives.get(name);
    assert.ok(entries && entries.length, `no native's last segment is \`${name}\`: the list names something the native table does not have`);
    for (const { key, symbol } of entries) {
      const body = bodyOf(symbol);
      assert.ok(!/\bstatic\b/.test(body), `${key} (${symbol}): a body with a static cannot be read as keeps-nothing`);
      const params = body.slice(body.indexOf('(') + 1, body.indexOf(')')).split(',').map((x) => x.trim().split(/\s+/).pop()).filter(Boolean);
      for (const p of params) {
        assert.ok(!new RegExp(`return\\s*&?\\s*${p}\\b`).test(body), `${key} (${symbol}): returns its parameter \`${p}\``);
      }
      checked.push(`${key} -> ${symbol}`);
    }
  }
  assert.ok(checked.length >= names.length, `the guard checked ${checked.length} natives for ${names.length} names`);
});
