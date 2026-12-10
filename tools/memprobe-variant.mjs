// memprobe-variant: write a copy of the memory probe with its mode, canvas scale and frame count
// baked in.
//
// A device build has neither an environment nor a readable file: the fs root is an absolute path
// resolved at build time on the machine that built the APK, so on the phone every read of dens.txt
// fails and the program falls back to its defaults. A run that asked for 200 frames therefore drew
// 600, and the first device attribution was two 600-frame runs compared as if they were 200 and 400.
// The numbers have to be in the program, which is what this does.
//
// It refuses rather than guessing: a source that does not carry each of the three lines exactly once
// is not the probe this was written for.
//
// Usage: node tools/memprobe-variant.mjs <mode> <scale> <frames> <outfile>
import { readFileSync, writeFileSync } from 'node:fs';

const [mode, scale, frames, out] = process.argv.slice(2);
if (!mode || !scale || !frames || !out) {
  console.error('usage: node tools/memprobe-variant.mjs <mode> <scale> <frames> <outfile>');
  process.exit(2);
}
for (const [name, v] of [['scale', scale], ['frames', frames]]) {
  if (!/^[0-9]+$/.test(v)) { console.error(`::error::${name} '${v}' is not a whole number`); process.exit(1); }
}
const src = 'examples/masrofy/memprobe.ruu';
let text = readFileSync(src, 'utf8');
const subs = [
  ['var mode: string = "0";', `var mode: string = "${mode}";`],
  ['var scale: int64 = 3;', `var scale: int64 = ${scale};`],
  ['var baked_frames: int64 = 0;', `var baked_frames: int64 = ${frames};`],
];
for (const [from, to] of subs) {
  const n = text.split(from).length - 1;
  if (n !== 1) { console.error(`::error::${src} carries ${n} of the line '${from}', so this variant cannot be baked`); process.exit(1); }
  text = text.replace(from, to);
}
writeFileSync(out, text);
console.log(`memprobe-variant: baked mode ${mode}, scale ${scale}, frames ${frames} into ${out}`);
