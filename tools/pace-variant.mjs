// pace-variant: write a copy of the app's entry with its frame-loop sleep baked in.
//
// Two APKs from one tree, differing in one line, is what makes an A/B of the sleep meaningful: the
// emulator is the same boot, the same minutes and the same machine for both, and nothing else in the
// program changed. The value is a constant in the source because a device build reads neither the
// environment nor a file (the fs root is resolved on the build machine), so it has to be in the code.
//
// It refuses rather than guessing: a source that does not carry the line exactly once is not the file
// this was written for.
//
// Usage: node tools/pace-variant.mjs <0|1> <outfile>
import { readFileSync, writeFileSync } from 'node:fs';

const [mode, out] = process.argv.slice(2);
if (!mode || !out) { console.error('usage: node tools/pace-variant.mjs <0|1> <outfile>'); process.exit(2); }
if (mode !== '0' && mode !== '1') { console.error(`::error::pace mode '${mode}' is neither 0 nor 1`); process.exit(1); }
const src = 'examples/masrofy/main.ruu';
let text = readFileSync(src, 'utf8');
const from = 'var pace_mode: int64 = 1;';
const n = text.split(from).length - 1;
if (n !== 1) { console.error(`::error::${src} carries ${n} of '${from}', so this variant cannot be baked`); process.exit(1); }
text = text.replace(from, `var pace_mode: int64 = ${mode};`);
writeFileSync(out, text);
console.log(`pace-variant: baked pace mode ${mode} into ${out}`);
