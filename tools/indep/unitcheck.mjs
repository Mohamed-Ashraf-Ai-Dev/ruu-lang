#!/usr/bin/env node
// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
//
// Validate every generator unit type on its own: the checker must accept it, the interpreter must
// match the model, and js must match the interpreter.
//
// A CHECK MUST BE ABLE TO NAME THE THING IT CHECKED. Output equality is not identity: the old
// validator asked "did the program behave as the model says" and never asked "was this the
// program I asked for", so it certified a fallback program as the unit that had been dropped.
// Two checks close two different holes here, and neither alone means the program was what it
// should be. The marker proves the program came from the named unit's generation path - it
// catches a fallback and an index substitution, but a unit could still emit an empty body under
// its own name and carry the marker. The model comparison catches that, but it cannot tell whose
// program it compared. The marker and the value check together are the claim; either alone is a
// number about something else.
//
// A DROPPED unit must fail here. genProgram drops a unit whose generator throws and falls back to
// a default unit, so a validator that only compares output validates the fallback and reports the
// dropped unit as fine - which is exactly what happened once: leakstr was reported "ok" while
// throwing `decls is not defined`, and the program that passed was arith.
//
// usage: node tools/indep/unitcheck.mjs [--js]
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { genProgram, UNIT_NAMES } from './gen.mjs';
import { runInterp, build, check, vsModel, vsRef } from './run.mjs';

const root0 = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const withJs = process.argv.includes('--js');
const root = mkdtempSync(join(tmpdir(), 'unitcheck-'));
let bad = 0;
for (const name of UNIT_NAMES) {
  const p = genProgram(900, { only: name });
  if ((p.drops ?? []).length) {
    console.log(`${name}: DROPPED ${p.drops[0].error}`);
    bad++;
    continue;
  }
  // Identity, not just behaviour: the program must be the named unit's program. Output equality
  // alone certified a fallback once. The marker is the generated function name, which carries the
  // unit type and its index, so a program from another unit cannot pass this.
  const marker = `fn unit_0_${name}(`;
  if (!p.source.includes(marker)) {
    console.log(`${name}: NO MARKER - the program is not this unit's program (looked for ${marker})`);
    bad++;
    continue;
  }
  const f = join(root, `${name}.ruu`);
  writeFileSync(f, p.source);
  const ck = check(f, 30000);
  if (ck.status !== 0) { console.log(`${name}: CHECK FAILED ${ck.stderr.split('\n')[0]}`); bad++; continue; }
  const ref = runInterp(f, root, 30000);
  const d = vsModel(ref, p.expected);
  if (d) { console.log(`${name}: INTERP ${d.cls} ${d.detail}`); bad++; continue; }
  if (!withJs) { console.log(`${name}: ok`); continue; }
  const b = build(f, 'js', root, 60000);
  if (!b.ok) { console.log(`${name}: JS BUILD FAILED ${b.build.stderr.split('\n')[0]}`); bad++; continue; }
  const r = vsRef(ref, b.run);
  if (r) { console.log(`${name}: JS ${r}`); bad++; continue; }
  console.log(`${name}: ok (js too)`);
}
rmSync(root, { recursive: true, force: true });
console.log(`bad: ${bad} of ${UNIT_NAMES.length} unit types`);
process.exit(bad ? 1 : 0);
