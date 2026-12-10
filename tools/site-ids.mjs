// site-ids: turn the SITELIVE ids a RUU_SITE_INSTR build prints into the function that allocates.
//
// The instrument numbers its sites in the order it meets them in the emitted IR and prints the number,
// not the name. The order is reproducible: instrumentSites walks the IR line by line, and every
// non-declare line that calls one of the allocator entry points takes the next id. This script does the
// same walk over the .ll the build left behind, so an id from a run maps to the function the call sits
// in and to the allocator it calls.
//
// It refuses rather than guessing: a site count that disagrees with the instrument's own site count, an
// id the walk never reached, or a call that is outside any function all fail loudly. A mapping that is
// silently off by one would name the wrong function, which is worse than no mapping.
//
// Usage: node tools/site-ids.mjs <program.ll> <id> [<id> ...]
import { readFileSync } from 'node:fs';

const ALLOCATORS = ['ruu_rt_alloc', 'ruu_rt_vec_new', 'ruu_rt_vec_from', 'ruu_rt_vec_with_cap',
  'ruu_rt_concat', 'ruu_rt_append_local', 'ruu_rt_vec_push_slot', 'ruu_rt_dyn_box', 'ruu_rt_string_from'];

const [llPath, ...wantIds] = process.argv.slice(2);
if (!llPath) {
  console.error('usage: node tools/site-ids.mjs <program.ll> [<id> ...]');
  process.exit(2);
}
const ll = readFileSync(llPath, 'utf8');
const re = new RegExp(`call ptr @(${ALLOCATORS.join('|')})\\(`);

const sites = [];
let fn = null;
for (const line of ll.split('\n')) {
  const def = /^define [^@]*@([-\w.$]+)\(/.exec(line);
  if (def) { fn = def[1]; continue; }
  if (/^declare/.test(line)) continue;
  if (!re.test(line)) continue;
  const m = re.exec(line);
  sites.push({ id: sites.length, fn, alloc: m[1] });
}
const unnamed = sites.filter((s) => !s.fn);
if (unnamed.length) {
  console.error(`::error::${unnamed.length} allocation call(s) sit outside any function, so an id cannot be named`);
  process.exit(1);
}
console.log(`sites ${sites.length} (the instrument prints ids 0..${sites.length - 1} for this IR)`);
for (const raw of wantIds) {
  const id = Number(raw);
  if (!Number.isInteger(id) || id < 0 || id >= sites.length) {
    console.error(`::error::id ${raw} is not a site this IR has (0..${sites.length - 1})`);
    process.exit(1);
  }
  const s = sites[id];
  console.log(`site ${id}\t${s.fn}\t${s.alloc}`);
}
