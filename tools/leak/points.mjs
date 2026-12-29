#!/usr/bin/env node
// The three-point read, from a livelog.c event log.
//
//   LD_PRELOAD=$PWD/livelog.so ./program 2>events.log
//   node tools/leak/points.mjs events.log --env 56 --buffer 1032
//
// A drop is a fact about the run, so it is read as one: the create point is the live count at the
// closure environment's allocation, the call point is the count just before that environment is
// freed, and the drop point is the count after it is freed. Nothing here is inferred from an
// exit total, and a program that never frees the environment reports `dropped: null` instead of a
// number that would read like a drop.
//
// Two sizes identify the closure: the environment block, which the fixture makes unique by
// capturing enough names, and the captured buffer, which says whether the cells' contents went too.
//
// What this cannot tell you: whether the freed block was the right one, whether it was freed twice
// (dfree.c), or anything about blocks outside the shim's size window. The call point is the state
// just before the environment is freed, which is the call point only if the call itself frees
// nothing of the closure's; if it does, the numbers here show that rather than hide it.
import { readFileSync } from 'node:fs';

const argv = process.argv.slice(2);
const file = argv.find((a) => !a.startsWith('--'));
const opt = (name) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? Number(argv[i + 1]) : undefined;
};
const envSize = opt('env');
const bufSize = opt('buffer');
const asJson = argv.includes('--json');

if (!file || !Number.isInteger(envSize)) {
  console.error('usage: points.mjs <events.log> --env <bytes> [--buffer <bytes>] [--json]');
  process.exit(2);
}

const events = readFileSync(file, 'utf8')
  .split('\n')
  .map((line) => line.match(/^([MCRF]) (\d+) (\d+) (\d+)$/))
  .filter(Boolean)
  .map((m) => ({ kind: m[1], bytes: Number(m[2]), live: Number(m[3]), liveBytes: Number(m[4]) }));

if (events.length === 0) {
  console.error(`${file}: no events. Is the shim built and LD_PRELOADed, and did the program reach exit?`);
  process.exit(1);
}

const allocIdx = events.map((e, i) => (e.kind !== 'F' && e.bytes === envSize ? i : -1)).filter((i) => i >= 0);
const envFreeIdx = events.map((e, i) => (e.kind === 'F' && e.bytes === envSize ? i : -1)).filter((i) => i >= 0);
const at = (i) => (i >= 0 && i < events.length ? { blocks: events[i].live, bytes: events[i].liveBytes } : null);

// The drop point is where the captured buffer is freed: the environment goes first, then the cells,
// then what the cells owned, so the buffer's free is the last of the closure's own frees. A run of
// consecutive frees cannot be used for this - the runtime's own teardown frees follow with no
// allocation between them, and a count taken at the end of that run reports a drop that went
// further than the closure.
const bufFreeIdx = Number.isInteger(bufSize)
  ? events.map((e, i) => (e.kind === 'F' && e.bytes === bufSize ? i : -1)).filter((i) => i >= 0)
  : [];

const out = {
  envBytes: envSize,
  envAllocations: allocIdx.length,
  envFrees: envFreeIdx.length,
  create: at(allocIdx.at(-1) ?? -1),
  call: envFreeIdx.length ? at(envFreeIdx[0] - 1) : null,
  envFreed: envFreeIdx.length ? at(envFreeIdx[0]) : null,
  drop: bufFreeIdx.length ? at(bufFreeIdx.at(-1)) : null,
  end: at(events.length - 1),
  events: events.length,
};
if (Number.isInteger(bufSize)) {
  out.bufferBytes = bufSize;
  out.bufferAllocations = events.filter((e) => e.kind !== 'F' && e.bytes === bufSize).length;
  out.bufferFrees = events.filter((e) => e.kind === 'F' && e.bytes === bufSize).length;
}

if (asJson) {
  console.log(JSON.stringify(out, null, 2));
} else {
  const show = (p) => (p ? `${p.blocks} blocks / ${p.bytes} B` : 'never freed');
  console.log('answer: the "captured buffer N B: X allocated, Y freed" line below; the point lines around it are positions in time, not totals');
console.log(`environment ${envSize} B: ${out.envAllocations} allocated, ${out.envFrees} freed`);
  console.log(`  create point  ${show(out.create)}`);
  console.log(`  call point    ${show(out.call)}`);
  console.log(`  env freed     ${show(out.envFreed)}`);
  console.log(`  drop point    ${show(out.drop)}   (after the captured buffer is freed, which is the closure's last free)`);
  if (Number.isInteger(bufSize)) {
    console.log(`captured buffer ${bufSize} B: ${out.bufferAllocations} allocated, ${out.bufferFrees} freed`);
  }
  console.log(`  end           ${show(out.end)}`);
}
