// THE SITE INSTRUMENT'S TABLE MUST NOT LOSE AN ENTRY BEHIND A DELETED SLOT.
//
// The table is open-addressed with linear probing. drop() used to clear a deleted slot to NULL, and
// both the lookup and the insert stop at the first empty slot - so every entry that probed past a
// cleared slot became unreachable: its own free was never counted and its site's live count stayed
// high for the rest of the run. Which holes a run leaves depends on the addresses it was handed,
// which is why the survivor count moved with ASLR: five fixed-frame runs with ASLR off were 5 of 5
// byte-identical, with ASLR on 2 of 5 differed, and across the two differing dumps 0 sites differed
// in total and 54 in live. A measurement tool that silently loses entries is the same defect class
// as a comment naming a generator that does not exist.
//
// The C is extracted from compiler/backend/llvm.js itself - the instrument text the compiler writes
// into ruu_sites.c - so this reads the real table, not a copy of it.
//
// Two cases in one process, and the control is what makes this a test:
//   tombstone (the fix)   p1 deleted, p2 sits behind it in the same chain   -> p2 is found and dropped
//   control (the old way) p1's slot cleared to NULL instead of a tombstone  -> p2 is NOT found
// If clearing the slot still found p2 there would be no bug to fix.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'ruu-site-probe-'));
const src = readFileSync(join(root, 'compiler/backend/llvm.js'), 'utf8');
const at = src.indexOf('const SITES_RT_C = String.raw`');
assert.ok(at > 0, 'SITES_RT_C is not where this test expects it; the instrument text moved');
const from = at + 'const SITES_RT_C = String.raw`'.length;
const instrument = src.slice(from, src.indexOf('`;', from));

const HARNESS = `
int main(void) {
  // One chain: the bucket is (p >> 4) & (RUUS_CAP - 1), so adding RUUS_CAP << 4 leaves the hash alone
  // and the second pointer probes exactly one slot further.
  void *p1 = (void *)(unsigned long)0x100000;
  void *p2 = (void *)((unsigned long)p1 + ((unsigned long)RUUS_CAP << 4));
  unsigned h1 = ((unsigned long)p1 >> 4) & (RUUS_CAP - 1);
  unsigned h2 = ((unsigned long)p2 >> 4) & (RUUS_CAP - 1);
  if (h1 != h2) { printf("CHAIN NOT BUILT %u %u\\n", h1, h2); return 2; }

  // 1. tombstone: delete p1, then delete p2, which sits behind it in the chain.
  ruu_site_note(p1, 7);
  ruu_site_note(p2, 9);
  ruu_site_drop(p1);
  ruu_site_drop(p2);
  if (ruus_tab[h1].p != RUUS_TOMB) { printf("NO TOMBSTONE AT %u\\n", h1); return 2; }
  printf("tombstone p2still=%d\\n", ruus_tab[h1 + 1].p == p2);

  // 2. control: the same chain, with the deleted slot cleared to NULL the way drop() used to do it.
  ruus_tab[h1].p = 0;
  ruus_tab[h1 + 1].p = 0;
  ruu_site_note(p1, 7);
  ruu_site_note(p2, 9);
  ruus_tab[h1].p = 0;
  ruu_site_drop(p2);
  printf("control p2still=%d\\n", ruus_tab[h1 + 1].p == p2);
  return 0;
}
`;

test('a lookup still finds an entry behind a deleted slot, and the NULL control does not', () => {
  const c = join(dir, 'probe.c');
  writeFileSync(c, `${instrument}\n${HARNESS}`);
  const exe = join(dir, 'probe');
  const cc = spawnSync('cc', ['-O1', '-Wl,--wrap=free', '-Wl,--wrap=realloc', '-o', exe, c], { encoding: 'utf8' });
  assert.equal(cc.status, 0, `the instrument did not compile: ${(cc.stderr || '').trim().split('\n').slice(-2).join(' | ')}`);
  const r = spawnSync(exe, [], { encoding: 'utf8' });
  const out = `${r.stdout}${r.stderr}`;
  assert.equal(r.status, 0, `the harness failed: ${out.trim().split('\n').slice(-3).join(' | ')}`);
  const tomb = /tombstone p2still=(\d+)/.exec(out);
  const ctrl = /control p2still=(\d+)/.exec(out);
  assert.ok(tomb && ctrl, `the harness printed no verdict: ${out.trim().slice(-200)}`);
  assert.equal(Number(tomb[1]), 0, 'a block behind a deleted slot was never dropped: the tombstone did not keep the chain');
  assert.equal(Number(ctrl[1]), 1, 'the control found the entry behind a NULL slot - it must not, or this test proves nothing');
});
