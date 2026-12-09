// Gate for the sharded sweep: the shard count is declared once, every shard is run, and this
// runner exits 0 only when it saw exactly that many shard results with zero failures.
//
// The failure mode it exists for: a sharded suite where a shard is skipped, mistyped, killed or
// never started still reports the remaining shards as green, and the summary reads pass. A check
// that reports over a subset has to prove the subset is the whole, so a missing shard is red here,
// a shard with no test summary is red, a shard that compared zero programs is red, and the runner
// prints the shard count it expected next to the count it saw.
//
//   node tests/llvm_sweep_shards.mjs              # 6 shards, 3 at a time
//   node tests/llvm_sweep_shards.mjs --shards 4 --concurrency 2
//
// --cmd exists to prove the assertion itself: --cmd 'true' produces no test summary and must be
// red, which is the control this runner is tested with.
//
// Warm the cache before a timed run. On a cold runtime cache the first compile pays a one-off
// runtime rebuild - measured at ~25 s ("runtime cache miss for the same flags because the emitted
// runtime source changed") - which is enough to push a run over a 115 s shell cap for reasons that
// have nothing to do with the code under test. A single warm-up build removes it:
//   RUU_ZIG=... node bin/ruu.js build --backend=llvm --cap=args --out=/tmp/warm examples/fib.ruu
// costs ~7 s and makes the shard figure mean what it says.
import { spawn } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';

const SHARDS = 6;
const CONCURRENCY = 3;
const TEST_FILE = 'tests/llvm_sweep.test.js';

const args = process.argv.slice(2);
const argOf = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const shards = Number(argOf('--shards', String(SHARDS)));
const concurrency = Math.max(1, Number(argOf('--concurrency', String(CONCURRENCY))));
const cmd = argOf('--cmd', '');
if (!Number.isInteger(shards) || shards < 1) {
  console.error(`--shards must be a positive integer, got ${JSON.stringify(argOf('--shards', ''))}`);
  process.exit(2);
}

// The programs the sweep is supposed to cover, counted by the same rule the test uses. The shard
// count alone proves every shard reported; this proves the shards together still saw every program.
const expectedPrograms = () => {
  let n = 0;
  for (const dir of ['examples', 'conformance/programs']) {
    for (const name of readdirSync(dir).filter((f) => f.endsWith('.ruu'))) {
      if (!readFileSync(`${dir}/${name}`, 'utf8').includes('fs::')) n += 1;
    }
  }
  return n;
};

const runShard = (k) => new Promise((resolve) => {
  const env = { ...process.env, RUU_SWEEP_SHARD: `${k}/${shards}` };
  const child = cmd
    ? spawn('/bin/sh', ['-c', cmd], { env, encoding: 'utf8' })
    : spawn(process.execPath, ['--test', TEST_FILE], { env, encoding: 'utf8' });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { out += d; });
  child.on('error', (e) => resolve({ k, status: -1, out: String(e), summary: null }));
  child.on('close', (status) => resolve({ k, status, out, summary: parse(out) }));
});

function parse(out) {
  const num = (re) => { const m = re.exec(out); return m ? Number(m[1]) : null; };
  const cov = /sweep shard (\d+)\/(\d+): compared (\d+), refused (\d+), of (\d+) programs/.exec(out);
  return {
    tests: num(/^# tests (\d+)/m),
    pass: num(/^# pass (\d+)/m),
    fail: num(/^# fail (\d+)/m),
    skipped: num(/^# skipped (\d+)/m),
    compared: cov ? Number(cov[3]) : null,
    refused: cov ? Number(cov[4]) : null,
    selected: cov ? Number(cov[5]) : null,
  };
}

const results = new Array(shards);
let next = 0;
const workers = Array.from({ length: Math.min(concurrency, shards) }, async () => {
  while (true) {
    const k = next++;
    if (k >= shards) return;
    results[k] = await runShard(k);
  }
});
await Promise.all(workers);

const problems = [];
let totalCompared = 0;
for (let k = 0; k < shards; k += 1) {
  const r = results[k];
  if (!r) { problems.push(`shard ${k}/${shards}: no result at all`); continue; }
  const s = r.summary;
  if (!s || s.tests === null || s.pass === null || s.fail === null) {
    problems.push(`shard ${k}/${shards}: no test summary (exit ${r.status})`);
  } else {
    if (s.fail !== 0) problems.push(`shard ${k}/${shards}: ${s.fail} failing test(s)`);
    if (r.status !== 0) problems.push(`shard ${k}/${shards}: exit ${r.status}`);
    if (s.compared === null) problems.push(`shard ${k}/${shards}: no coverage line, so it cannot be shown to have compared anything`);
    else if (s.compared === 0) problems.push(`shard ${k}/${shards}: compared 0 programs`);
    else totalCompared += s.compared;
  }
  const s2 = s ?? {};
  console.log(`  shard ${k}/${shards}: exit ${r.status}, tests ${s2.tests}, pass ${s2.pass}, fail ${s2.fail}, compared ${s2.compared}`);
}

const seen = results.filter((r) => r && r.summary && r.summary.tests !== null).length;
const expected = expectedPrograms();
console.log(`expected ${shards} shard result(s), saw ${seen}; compared ${totalCompared} program(s) in total, expected ${expected}`);
if (seen !== shards) problems.push(`expected ${shards} shard result(s), saw ${seen}`);
if (totalCompared !== expected) problems.push(`the shards compared ${totalCompared} program(s) but the sweep covers ${expected}: a program fell out of the shard split`);

if (problems.length) {
  for (const p of problems) console.error(`RED: ${p}`);
  process.exit(1);
}
console.log(`GREEN: all ${shards} shards reported, zero failures, ${totalCompared} programs compared`);
