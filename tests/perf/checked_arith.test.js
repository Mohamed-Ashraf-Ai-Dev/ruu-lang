// The checked-arithmetic change (64-bit +, - and * through llvm.s*/u*.with.overflow.i64, and unary
// minus inline instead of a runtime call) has two claims in its commit body: the hot path of the
// rotate arithmetic drops from 82 instructions per iteration to 33, and the runtime negation leaves
// the loop entirely. Nothing asserted either of them, so a later change could put the call back and
// the only record would be a sentence in a message.
//
// Gate 1 is the shape of the loop, read from the emitted object. It is deterministic: no timing, no
// machine, no flake. Gate 2 is the call that must not execute, counted by relinking the same object
// with -Wl,--wrap (tests/perf/call_count), with a control that proves the counter still counts.
// Gate 3 is the wall clock, printed and not asserted: a time bound on a shared runner is a flake
// generator, and the number is only meaningful beside the machine that produced it.
//
// Proved red both ways, measured: reverting only the widening hunk gives 46 instructions and 4 movabs
// in the hot path and fails gate 1; reverting only the unary-minus hunk gives 60 instructions, 1 call
// and 20,000 ruu_rt_neg calls in a 20,000-iteration run and fails gate 1 on the call count and gate 2
// on the neg count. Each half therefore has a named gate that goes red when it goes away, and the
// failure prints the value, the bound and the instructions it counted.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { ROOT, RUU } from '../_fourway.js';

// The bounds. Measured after the change: 33 instructions, 0 calls, 0 movabs. Measured before: 82,
// 1 and 9. The instruction ceiling has 7 instructions of headroom so a zig upgrade that moves the
// number without touching the emitter is not a red; the call bound has none, because a call in this
// loop is the defect itself and not a cost to be budgeted.
const INSTR_MAX = 40;
const MOVABS_MAX = 2;
const CALLS_MAX = 0;

// The rotate's per-pixel arithmetic in ONE loop, as the graphics lane handed it over: no Vec, no
// allocation, no print inside it, so the loop is the only backward branch and the only thing the
// count can be about.
const FIXTURE = `const N: int64 = 20000;

fn main() {
  let size: int32 = 30;
  let cosfp: int32 = 46341;
  let sinfp: int32 = 46341;
  let side: int32 = 43;
  let hs: int32 = size / 2;
  let hd: int32 = side / 2;
  var acc: uint64 = 0;
  var k: int64 = 0;
  while k < N {
    let ii = (k % 43) as int32;
    let j = ((k / 43) % 43) as int32;
    let ox = (ii - hd) as int64;
    let oy = (j - hd) as int64;
    let fx = ox * (cosfp as int64) + oy * (sinfp as int64) + (hs as int64) * 65536;
    let fy = -ox * (sinfp as int64) + oy * (cosfp as int64) + (hs as int64) * 65536;
    let x0 = (fx >> 16) as int32;
    let y0 = (fy >> 16) as int32;
    var val: uint32 = 0xff000000;
    if x0 < 0 || y0 < 0 || x0 >= size || y0 >= size { val = 0xff000000; }
    else { val = (x0 * 7 + y0 * 3) as uint32; }
    acc = acc + (val as uint64);
    k = k + 1;
  }
  print(to_string(acc as int64));
}
`;

// One negation of int64 min: the cold edge that must still reach ruu_rt_neg, and the proof that the
// counter in gate 2 counts. It traps, so the run is expected to fail.
const NEG_TRAP = `fn main() {
  let a: int64 = -9223372036854775807 - 1;
  let b: int64 = -a;
  print(to_string(b));
}
`;

const dir = mkdtempSync(join(tmpdir(), 'ruu-checked-arith-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const sh = (cmd, args, opts = {}) => spawnSync(cmd, args, { encoding: 'utf8', timeout: 180000, cwd: ROOT, ...opts });

function build(name, src) {
  const file = join(dir, `${name}.ruu`);
  writeFileSync(file, src);
  const out = join(dir, name);
  const r = sh(process.execPath, [RUU, 'build', file, '--backend=llvm', `--out=${out}`]);
  assert.equal(r.status, 0, `the fixture builds: ${r.stderr}`);
  return out;
}

// The loop's executed path, from the object. The convention, stated once and used everywhere:
// the hot loop is the back edge whose body holds the most instructions outside call blocks, and at
// every guard branch the counted path falls through unless the fall-through block contains a call
// and the branch target is a block inside the loop without one (that fall-through is a trap path).
// Jump targets that begin the hot continuation are counted; trap blocks are not. This is the
// convention that reproduces the graphics lane's 82 on the same object.
function hotPath(objPath) {
  const dis = sh('objdump', ['-d', '--no-show-raw-insn', objPath]);
  assert.equal(dis.status, 0, 'objdump reads the object');
  const fns = new Map();
  let fn = null;
  for (const line of dis.stdout.split('\n')) {
    const head = /^([0-9a-f]+) <([^>]+)>:/.exec(line);
    if (head) { fn = head[2]; fns.set(fn, []); continue; }
    const ins = /^\s*([0-9a-f]+):\s+(\S.*)$/.exec(line);
    if (!ins || !fn) continue;
    const rest = ins[2].trim();
    fns.get(fn).push({ a: parseInt(ins[1], 16), mn: rest.split(/\s+/)[0], raw: rest });
  }
  const body = fns.get('ruuf_main');
  assert.ok(body && body.length > 0, 'the object has ruuf_main');
  const addrs = body.map((i) => i.a);
  const tgt = (raw) => {
    for (const tok of raw.split(/\s+/).slice(1)) {
      const t = tok.replace(/^\*/, '');
      if (/^[0-9a-f]+$/.test(t)) return parseInt(t, 16);
    }
    return null;
  };
  const starts = new Set([0]);
  body.forEach((i, n) => {
    const br = i.mn.startsWith('j') || ['ret', 'retq', 'ud2', 'hlt'].includes(i.mn);
    if (br && n + 1 < body.length) starts.add(n + 1);
    if (i.mn.startsWith('j')) { const t = tgt(i.raw); if (t !== null && addrs.includes(t)) starts.add(addrs.indexOf(t)); }
  });
  const S = [...starts].sort((x, y) => x - y);
  const blocks = S.map((s, k) => [s, k + 1 < S.length ? S[k + 1] : body.length]);
  const bmap = new Map(blocks.map(([s, e]) => [s, [s, e]]));
  const iat = new Map(blocks.map(([s]) => [addrs[s], s]));
  const succ = (s, e) => {
    const last = body[e - 1];
    const out = [];
    if (last.mn.startsWith('j')) { const t = tgt(last.raw); if (t !== null && iat.has(t)) out.push(iat.get(t)); }
    if (!['jmp', 'ret', 'retq', 'ud2', 'hlt'].includes(last.mn) && e < body.length) out.push(e);
    return out;
  };
  const hasCall = (s) => { const [a, b] = bmap.get(s); return body.slice(a, b).some((i) => /\bcall\b/.test(i.raw)); };
  const edges = blocks.flatMap(([s, e]) => succ(s, e).filter((k) => k <= s && k !== s).map((k) => [s, k]));
  assert.ok(edges.length > 0, 'the fixture has a loop');
  const score = ([, k]) => {
    const end = bmap.get(k)[1];
    return blocks.filter(([p, q]) => p >= k && q <= end).filter(([p]) => !hasCall(p)).reduce((n, [p, q]) => n + (q - p), 0);
  };
  const [tail, head] = edges.sort((x, y) => score(y) - score(x))[0];
  const lo = bmap.get(head)[0];
  const hi = bmap.get(tail)[1];
  const path = [];
  let cur = head;
  for (let guard = 0; guard < 400; guard++) {
    const [s, e] = bmap.get(cur);
    path.push(...body.slice(s, e));
    const last = body[e - 1];
    const next = succ(s, e);
    if (next.length === 0) break;
    if (last.mn === 'jmp') cur = next[0];
    else if (last.mn.startsWith('j') && next.length === 2) {
      const [t, f] = next;
      const inside = bmap.get(t)[0] >= lo && bmap.get(t)[0] < hi;
      cur = inside && hasCall(f) && !hasCall(t) ? t : f;
    } else cur = next[0];
    if (cur === head) break;
  }
  return {
    instructions: path.length,
    movabs: path.filter((i) => i.mn === 'movabs').length,
    calls: path.filter((i) => /\bcall\b/.test(i.raw)).length,
    listing: path.map((i) => `    ${i.a.toString(16)}: ${i.raw}`).join('\n'),
  };
}

// Gate 2's counter: relink the same object with -Wl,--wrap and read the destructor's line.
function counts(objPath, extra = []) {
  const r = sh('bash', [join(ROOT, 'tests/perf/call_count/count.sh'), objPath, '-', ...extra]);
  const m = /COUNTS ([^\n]+)/.exec(r.stderr ?? '');
  if (!m) return null;
  const out = {};
  for (const pair of m[1].trim().split(/\s+/)) {
    const [k, v] = pair.split('=');
    out[k] = Number(v);
  }
  return { counts: out, stdout: r.stdout ?? '', status: r.status };
}

test('the rotate arithmetic keeps its shape: no runtime call, no re-materialised constant', () => {
  const out = build('fixture', FIXTURE);
  const hot = hotPath(join(out, 'program.o'));
  const why = `instructions=${hot.instructions} (bound ${INSTR_MAX}), calls=${hot.calls} (bound ${CALLS_MAX}), movabs=${hot.movabs} (bound ${MOVABS_MAX}). Counted path:\n${hot.listing}`;
  assert.ok(hot.instructions <= INSTR_MAX, `the hot path is at most ${INSTR_MAX} instructions per iteration; ${why}`);
  assert.ok(hot.movabs <= MOVABS_MAX, `the hot path re-materialises at most ${MOVABS_MAX} wide constants; ${why}`);
  assert.equal(hot.calls, CALLS_MAX, `the hot path makes no runtime call; ${why}`);
});

test('the negation leaves the loop, and the counter that says so still counts', () => {
  const out = build('fixture_neg', FIXTURE);
  const got = counts(join(out, 'program.o'));
  assert.ok(got, 'the counter prints its line; a counter that cannot print is not a pass');
  assert.equal(got.counts.neg, 0, `the rotate loop calls ruu_rt_neg zero times; counted ${got.counts.neg}`);
  // The control: a program whose only negation is the int64-min one still reaches the runtime, once.
  const ctl = build('neg_trap', NEG_TRAP);
  const c = counts(join(ctl, 'program.o'));
  assert.ok(c, 'the control counter prints its line');
  assert.equal(c.counts.neg, 1, `the cold edge still calls ruu_rt_neg exactly once; counted ${c.counts.neg}`);
});

test('wall clock, printed and not asserted', () => {
  const out = build('fixture_time', FIXTURE.replace('const N: int64 = 20000;', 'const N: int64 = 2000000;'));
  const bin = join(out, 'program');
  let best = Infinity;
  for (let i = 0; i < 5; i++) {
    const t0 = process.hrtime.bigint();
    const r = sh(bin, []);
    const t1 = process.hrtime.bigint();
    assert.equal(r.status, 0, 'the timing build runs');
    best = Math.min(best, Number(t1 - t0) / 1e6);
  }
  const nsPerIteration = (best * 1e6) / 2000000;
  process.stderr.write(`ruu: checked arithmetic fixture ${best.toFixed(2)} ms for 2,000,000 iterations = ${nsPerIteration.toFixed(2)} ns/iteration (min of 5, not asserted; 2.26 measured at f5672ba4+patch, 13.70 before)\n`);
  assert.ok(Number.isFinite(nsPerIteration), 'the timing produced a number');
});
