// The owned-return rule, string half. A native whose body BUILDS the block hands it to the caller,
// so the caller may release it at the end of the expression that used it. A native that returns its
// own argument, a literal, or a pointer into a value the caller passed in must NOT be freed: that is
// the corruption direction, and a leak is the safe way to be wrong.
//
// The table is tools/leak/owned_returns.mjs, and it is the only place a native may be declared fresh.
// This file is the other half of that promise: it checks that the table covers the string-returning
// natives of THIS tree exactly, that the gate enables only the entries with a body read behind them,
// and that the emitted IR agrees - a fresh native's result is freed, a refused one's is not.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';
import { STD_TYPES } from '../std/signatures.js';
import { OWNED_STRING_RETURNS } from '../tools/leak/owned_returns.mjs';

const dir = mkdtempSync(join(tmpdir(), 'ruu-ownedret-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const RUU = join(process.cwd(), 'bin', 'ruu.js');

const isString = (t) => !!t && t.k === 'prim' && t.name === 'string';
const stringNatives = Object.entries(STD_TYPES).filter(([, s]) => isString(s.ret)).map(([n]) => n);
// The table is shared with the branch that built it, which also has string::new as a native. This
// tree lowers string::new in the compiler, so that entry is inert here. Naming it - and asserting it
// is the only one - is what makes a real drift between the two trees loud instead of silent.
const INERT_HERE = ['string::new'];

const peakRssKb = (bin) => new Promise((resolve, reject) => {
  const p = spawn(bin, [], { stdio: 'ignore' });
  let peak = 0;
  const tick = setInterval(() => {
    try {
      const m = /VmHWM:\s+(\d+) kB/.exec(readFileSync(`/proc/${p.pid}/status`, 'utf8'));
      if (m) peak = Math.max(peak, Number(m[1]));
    } catch { /* gone */ }
  }, 2);
  p.on('error', (e) => { clearInterval(tick); reject(e); });
  p.on('exit', (code) => { clearInterval(tick); resolve({ code, peak }); });
});

const build = (src, name) => {
  const file = join(dir, `${name}.ruu`);
  writeFileSync(file, src);
  const out = join(dir, name);
  const b = spawnSync(process.execPath, [RUU, 'build', file, '--backend=llvm', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stderr);
  return out;
};
// The register a call to `sym` defines, and whether the IR frees that exact register. Reading the IR
// rather than the run is deliberate: freeing a block somebody else still owns often does not crash,
// because the allocator hands the same bytes back and the program prints the right thing anyway.
const freedAfterCall = (out, sym) => {
  const ll = readFileSync(join(out, 'program.ll'), 'utf8');
  const call = new RegExp(`(%t\\d+) = call ptr @${sym}\\(`);
  const m = call.exec(ll);
  assert.ok(m, `the IR calls ${sym}`);
  return new RegExp(`call void @ruu_rt_free\\(ptr ${m[1]}\\)`).test(ll);
};

const LOOP = (expr, prelude = '') => `fn main() {
  ${prelude}
  var acc: int64 = 0;
  var i: int64 = 0;
  while i < 200000 {
    let t = ${expr};
    acc = acc + (len(t) as int64);
    i += 1;
  }
  print("acc " + to_string(acc));
}`;

test('the table covers this tree and the gate enables only a body read', (t) => {
  const missing = stringNatives.filter((n) => !OWNED_STRING_RETURNS.has(n));
  const extra = [...OWNED_STRING_RETURNS.keys()].filter((n) => !stringNatives.includes(n));
  assert.deepEqual(missing, [], `string-returning natives missing from tools/leak/owned_returns.mjs: ${missing.join(', ')}`);
  assert.deepEqual(extra.sort(), [...INERT_HERE].sort(), 'an entry that is not a string native here, beyond the documented one');
  const enabled = [];
  const refused = [];
  for (const [n, e] of OWNED_STRING_RETURNS) {
    if (!stringNatives.includes(n)) continue;
    assert.ok(e.why, `${n} carries no reason`);
    if (e.kind === 'fresh' && e.verified === 'body-read') enabled.push(n);
    else refused.push(`${n} (${e.kind}, verified: ${e.verified ?? 'none'}) - ${e.why}`);
  }
  // 43 string-returning natives in this tree: 35 fresh by body read, 4 fresh by return expression
  // only, 1 static, 3 borrowed. The table's 44th fresh entry is string::new, inert here. On the
  // branch the table came from string::new is a native too, which is the 36/8 split quoted there.
  assert.equal(enabled.length, 35, `the gate enables ${enabled.length} natives, not 35`);
  // Printed so the refusal list is in the tree's own output and not only in a report.
  console.log(`enabled (fresh, body read): ${enabled.length}`);
  console.log(`refused (${refused.length}):`);
  for (const r of refused) console.log(`  ${r}`);
  assert.equal(refused.length, 8, 'the refused set changed: say why in the table, not here');
});

test('llvm: a fresh native result is freed at the end of the expression', async (t) => {
  const a = getBackend('llvm').available();
  if (!a.ok) { t.skip(a.reason); return; }
  const ctl = build(LOOP('"a" + u', 'let u = "bcbc";'), 'ctl');
  const full = build(LOOP('"a" + string::repeat("bc", 2)'), 'full');
  assert.ok(freedAfterCall(full, 'ruu_std_str_repeat'), 'the repeat result must be freed after the concat');
  const c = await peakRssKb(join(ctl, 'program'));
  const f = await peakRssKb(join(full, 'program'));
  assert.equal(c.code, 0); assert.equal(f.code, 0);
  // 200,000 x 3 B of result blocks is about 7 MB unfreed; the bound is far under that.
  assert.ok(f.peak - c.peak < 1024, `200,000 x a fresh native result retained ${f.peak - c.peak} kB over the control`);
});

test('llvm: a native refused by the table is never freed, and its value survives', (t) => {
  const a = getBackend('llvm').available();
  if (!a.ok) { t.skip(a.reason); return; }
  // time::format_iso is fresh by its return expression and NOT by its body: refused until the body
  // is read. This is the entry a reader is most likely to enable to make a number go down.
  const iso = build(LOOP('"a" + time::format_iso(time::now_millis())'), 'iso');
  assert.equal(freedAfterCall(iso, 'ruu_std_time_format_iso'), false, 'a return-expression-only native must not be freed');
  // core::type_name returns a literal and reflect::variant_name a tag inside the enum value: freeing
  // either corrupts memory the value owns, so the check is the printed value, not just the IR.
  const borrowed = build(`enum E { A, B }
fn main() {
  let e = E::B;
  print("x" + core::type_name(e) + reflect::variant_name(e));
}`, 'borrowed');
  const r = spawnSync(join(borrowed, 'program'), [], { encoding: 'utf8' });
  assert.equal(r.status, 0);
  assert.equal(r.stdout.trim(), 'xenum:EB');
});
