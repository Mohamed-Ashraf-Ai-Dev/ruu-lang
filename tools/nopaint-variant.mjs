// nopaint-variant: write a copy of the no-paint control with its frame count baked in.
//
// The same reason as memprobe-variant: a device build has neither an environment nor a readable file, so the
// frame count has to be in the program or two runs asked for 200 and 400 frames are the same run twice. The
// site table is read by differencing two frame counts, so a pair that was really 600 and 600 would report a
// per-frame allocation count of zero and read as "the loop allocates nothing".
//
// It refuses rather than guessing: a source that does not carry the line exactly once is not this probe.
//
// Usage: node tools/nopaint-variant.mjs <frames> <outfile>
import { readFileSync, writeFileSync } from 'node:fs';

const [frames, out] = process.argv.slice(2);
if (!frames || !out) {
  console.error('usage: node tools/nopaint-variant.mjs <frames> <outfile>');
  process.exit(2);
}
if (!/^[0-9]+$/.test(frames)) {
  console.error(`::error::frames '${frames}' is not a whole number`);
  process.exit(1);
}
const src = 'examples/masrofy/nopaint.ruu';
let text = readFileSync(src, 'utf8');
const from = 'var baked_frames: int64 = 600;';
const n = text.split(from).length - 1;
if (n !== 1) {
  console.error(`::error::${src} carries ${n} of the line '${from}', so this variant cannot be baked`);
  process.exit(1);
}
text = text.replace(from, `var baked_frames: int64 = ${frames};`);
writeFileSync(out, text);
console.log(`nopaint-variant: baked ${frames} frames into ${out}`);
