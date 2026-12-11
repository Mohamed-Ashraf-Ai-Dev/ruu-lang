// nopaint-variant: write a copy of the no-paint control with its frame count baked in.
//
// The same reason as memprobe-variant: a device build has neither an environment nor a readable file, so the
// frame count has to be in the program or two runs asked for 200 and 400 frames are the same run twice. The
// site table is read by differencing two frame counts, so a pair that was really 600 and 600 would report a
// per-frame allocation count of zero and read as "the loop allocates nothing".
//
// It refuses rather than guessing: a source that does not carry the line exactly once is not this probe.
//
// Usage: node tools/nopaint-variant.mjs <frames> [sleep_ms] <outfile>
import { readFileSync, writeFileSync } from 'node:fs';

const args = process.argv.slice(2);
// The sleep is optional so the site pair's calls keep working unchanged; when it is omitted the probe keeps the
// source's own value and the two-rate test cannot be built by accident with both rates the same.
const [frames, maybeSleep, maybeOut] = args.length >= 3 ? args : [args[0], null, args[1]];
const out = maybeOut;
if (!frames || !out) {
  console.error('usage: node tools/nopaint-variant.mjs <frames> [sleep_ms] <outfile>');
  process.exit(2);
}
for (const [name, v] of [['frames', frames], ['sleep_ms', maybeSleep ?? '0']]) {
  if (!/^[0-9]+$/.test(v)) {
    console.error(`::error::${name} '${v}' is not a whole number`);
    process.exit(1);
  }
}
const src = 'examples/masrofy/nopaint.ruu';
let text = readFileSync(src, 'utf8');
const subs = [
  ['var baked_frames: int64 = 600;', `var baked_frames: int64 = ${frames};`],
  ['var baked_sleep_ms: int64 = 0;', `var baked_sleep_ms: int64 = ${maybeSleep ?? '0'};`],
];
for (const [from, to] of subs) {
  const n = text.split(from).length - 1;
  if (n !== 1) {
    console.error(`::error::${src} carries ${n} of the line '${from}', so this variant cannot be baked`);
    process.exit(1);
  }
  text = text.replace(from, to);
}
writeFileSync(out, text);
console.log(`nopaint-variant: baked ${frames} frames, ${maybeSleep ?? '0'} ms sleep into ${out}`);
