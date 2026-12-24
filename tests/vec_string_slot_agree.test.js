// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// THE STORE AND THE DROP MUST AGREE, and this test is the comparison.
//
// A Vec slot is walked at the container's drop only when the container was proved to own what it
// holds. The store therefore copies into a slot exactly when that walk will happen, and nowhere
// else: a copy into a container that never walks is a block nobody frees - the shape that printed
// correct output and then ran out of memory on a real font workload - and a store that does not
// copy into a container that does walk hands the walk a block it does not own.
//
// So the assertion is not "a copy was made". It is: every value that reaches a walked slot is a
// block this function built. A literal is static bytes, and freeing those is an abort.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, basename } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

const root = process.cwd();
const RUU = join(root, 'bin', 'ruu.js');
const dir = mkdtempSync(join(tmpdir(), 'ruu-slotagree-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const FIXTURE_DIRS = ['tests/vec-string-kept', 'tests/vec-string-armed'];

function fixtures() {
  const out = [];
  for (const d of FIXTURE_DIRS) {
    let names;
    try { names = readdirSync(join(root, d)).filter((f) => f.endsWith('.ruu')).sort(); } catch { continue; }
    for (const f of names) out.push({ name: basename(f, '.ruu'), path: join(root, d, f) });
  }
  return out;
}

// The body of ruuf_main alone: a count over the whole file would include the runtime prelude and
// every other function, which is how a grep for a name returns a number about something else.
function mainBody(ir) {
  const m = /define ptr @ruuf_main\(\)[\s\S]*?\n\}/.exec(ir);
  assert.ok(m, 'ruuf_main is not in the module');
  return m[0].split('\n');
}

// WHERE A REGISTER CAME FROM. 'built' means a call in this function produced the pointer - the
// block is this function's own. 'static' means a global literal. Anything else is 'other'.
function origin(lines, reg) {
  let cur = reg;
  for (let hop = 0; hop < 4; hop++) {
    const def = lines.find((l) => l.includes(`${cur} = `));
    if (!def) return 'other';
    if (/=\s*(call|invoke)\b/.test(def) && /@ruu_rt_/.test(def)) return 'built';
    if (/getelementptr/.test(def) && /@\.str/.test(def)) return 'static';
    const ld = /=\s*load ptr, ptr (%\w+)/.exec(def);
    if (ld) {
      const slot = ld[1];
      const st = lines.find((l) => new RegExp(`store ptr (%\\w+), ptr ${slot}$`).test(l.trim()));
      if (!st) return 'other';
      cur = /store ptr (%\w+), ptr/.exec(st)[1];
      continue;
    }
    return 'other';
  }
  return 'other';
}

// Every store into a Vec slot in this function, with the origin of the value it stores.
function slotStores(lines) {
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    if (!/ruu_rt_vec_(push_slot|set|insert_slot)\(/.test(lines[i])) continue;
    for (let j = i + 1; j < Math.min(i + 4, lines.length); j++) {
      // THE VALUE MAY NOT BE A REGISTER AT ALL. A literal is stored inline as
      // `store ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr %slot`, and a pattern
      // that only accepted `%reg` or `@global` skipped exactly the store this test exists to catch -
      // the mutation that removes the copy left a static pointer in a walked slot and the check
      // passed, because it saw no store there at all. Anything that is not a bare register is
      // classified by what it mentions: a global literal is 'static', the rest 'other'.
      const st = /^\s*store \w+ (.+?), ptr (%[\w.]+)$/.exec(lines[j]);
      if (st) {
        const v = st[1].trim();
        const isReg = /^%[\w.]+$/.test(v);
        out.push({
          value: v,
          origin: isReg ? origin(lines, v) : (/@\.str|@[\w.]+/.test(v) ? 'static' : 'other'),
          line: lines[j].trim(),
        });
        break;
      }
    }
  }
  return out;
}

function build(fx) {
  const out = join(dir, fx.name);
  const b = spawnSync(process.execPath, [RUU, 'build', fx.path, '--backend=llvm', '--cap=args', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, `${fx.name}: ${b.stderr}`);
  const ir = readFileSync(join(out, 'program.ll'), 'utf8');
  const lines = mainBody(ir);
  return {
    dup: lines.filter((l) => l.includes('ruu_rt_str_dup')).length,
    // BOTH walks count. The element-fields plan emits ruu_rt_vec_free_elems_fields(ptr, ptr, i64),
    // and a counter that matched only ruu_rt_vec_free_elems( reported 0 for it - so the fixture that
    // reaches the second plan was skipped by the "no walk, nothing to check" guard, which is the same
    // blindness as a comparator that cannot see the store it was written for.
    walk: lines.filter((l) => /ruu_rt_vec_free_elems(_fields)?\(/.test(l)).length,
    stores: slotStores(lines),
  };
}

test('every value reaching a walked Vec slot is a block this function built', (t) => {
  const a = getBackend('llvm').available();
  if (!a.ok) { t.skip(a.reason); return; }
  const fx = fixtures();
  assert.ok(fx.length >= 6, `only ${fx.length} fixtures found - this test would be close to vacuous`);
  const bad = [];
  for (const f of fx) {
    const r = build(f);
    if (!r.walk) continue;
    for (const s of r.stores) {
      if (s.origin !== 'built') bad.push(`${f.name}: a walked slot receives a ${s.origin} value (${s.line})`);
    }
  }
  assert.deepEqual(bad, [], `the drop walks a slot the store did not own:\n${bad.join('\n')}`);
});

test('a copy is made exactly where the walk happens', (t) => {
  const a = getBackend('llvm').available();
  if (!a.ok) { t.skip(a.reason); return; }
  // Two shapes, measured: the armed destination copies the literal and its walk frees the copy;
  // the unarmed destination copies nothing and prints what it printed before. The pair is the
  // comparison - either one alone can be satisfied by a compiler that always copies or never does.
  const armed = build({ name: 'literal_push', path: join(root, 'tests/vec-string-armed/literal_push.ruu') });
  assert.equal(armed.walk, 1, 'the armed fixture walks its slots');
  assert.ok(armed.dup >= 1, 'the armed fixture copies the literal it stores');
  assert.ok(armed.stores.every((s) => s.origin === 'built'), 'and what it stores is a block it built');

  // The second walk plan: the element-FIELDS free, reached by a Vec<Tag> local. The rule is one flag
  // for all three plans, so a fixture per plan is what says the flag is read the same way in each.
  const fields = build({ name: 'elem_field_push', path: join(root, 'tests/vec-string-armed/elem_field_push.ruu') });
  assert.ok(fields.walk >= 1, 'the element-fields fixture walks its elements');
  assert.ok(fields.dup >= 1, 'and its store duplicates the literal string field');
  assert.ok(fields.stores.every((s) => s.origin === 'built'), 'and what it stores is a block it built');

  const unarmed = build({ name: 'unarmed_push', path: join(root, 'tests/vec-string-armed/unarmed_push.ruu') });
  assert.equal(unarmed.walk, 0, 'the unarmed fixture walks nothing');
  assert.equal(unarmed.dup, 0, 'the unarmed fixture copies nothing');
});

test('the fixture pair prints the same thing on both sides of the rule', (t) => {
  const a = getBackend('llvm').available();
  if (!a.ok) { t.skip(a.reason); return; }
  for (const [name, expect] of [['literal_push', 'n=1'], ['elem_field_push', 'n=1'], ['unarmed_push', 'n=1\nm=1']]) {
    const out = join(dir, `run-${name}`);
    const b = spawnSync(process.execPath, [RUU, 'build', join(root, `tests/vec-string-armed/${name}.ruu`), '--backend=llvm', '--cap=args', `--out=${out}`], { encoding: 'utf8' });
    assert.equal(b.status, 0, b.stderr);
    const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8' });
    assert.equal(r.status, 0, `${name} exited ${r.status}: ${r.stderr}`);
    assert.equal(r.stdout.trim(), expect);
  }
});
