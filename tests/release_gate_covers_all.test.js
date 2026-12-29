// The release job's test steps carry `continue-on-error: true` so the run can report every lane at
// once instead of stopping at the first red. The price is that each one's outcome has to be read by
// something, and the thing that reads them - the "Lane gate" - names its six step ids by hand.
// A seventh test step added later with `continue-on-error: true` and no line in that gate would run,
// go red, and leave the job green: the same shape as a lane the verdict job never read.
//
// So this test derives BOTH sets from the workflow instead of comparing two hand-written lists: the
// steps that can fail without failing the job, and the step outcomes the file actually reads. A
// guard with its own hand-written list has exactly the hole it exists to close.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const RELEASE = join(root, '.github/workflows/release.yml');
const CI = join(root, '.github/workflows/ci.yml');

// One step in ci.yml can fail without failing the job and is read by something other than its
// outcome: the emulator run. android-emulator-runner turns every non-zero exit into a failed step,
// which is why it is continue-on-error, and what decides the job is the verdict file
// tools/ci-device-run.sh writes - a run that writes no verdict fails the gate. An entry here is a
// claim about another reader, so the test fails if the step stops existing or stops being
// continue-on-error: an exception that outlives its reason is the same lie as an outlived skip.
const CI_READ_ANOTHER_WAY = new Map([
  ['device', 'its gate reads the verdict file tools/ci-device-run.sh writes, and a run that writes no verdict fails that gate'],
]);

// A step is a line with exactly six spaces and a dash; everything indented under it belongs to it.
function steps(text) {
  const out = [];
  let cur = null;
  for (const line of text.split('\n')) {
    if (/^ {6}- /.test(line)) {
      cur = { head: line.trim(), body: [] };
      out.push(cur);
      continue;
    }
    if (cur) {
      if (/^ {0,5}\S/.test(line)) cur = null; // a dedent ends the step
      else cur.body.push(line);
    }
  }
  return out.map((s) => {
    const body = s.body.join('\n');
    const id = /^ {8}id: *(\S+)/m.exec(body);
    return {
      name: (/^ {6}- name: *(.*)$/.exec(s.head) || [])[1] || s.head,
      id: id ? id[1] : null,
      continues: /^ {8}continue-on-error: *true\b/m.test(body),
    };
  });
}

// Every `steps.<id>.outcome` the file reads.
function readOutcomes(text) {
  const ids = new Set();
  for (const m of text.matchAll(/steps\.([A-Za-z0-9_-]+)\.outcome/g)) ids.add(m[1]);
  return ids;
}

// Returns the problems, so the control below can run the same check on a broken copy.
function problems(text, excused = new Map()) {
  const all = steps(text);
  const declared = new Set(all.filter((s) => s.id).map((s) => s.id));
  const read = readOutcomes(text);
  const found = [];
  for (const s of all) {
    if (!s.continues) continue;
    if (!s.id) {
      found.push(`a step can fail without failing the job and has no id, so nothing can read it: "${s.name}"`);
      continue;
    }
    if (!read.has(s.id) && !excused.has(s.id)) {
      found.push(`"${s.name}" (id: ${s.id}) has continue-on-error: true and no step reads steps.${s.id}.outcome, so its red leaves the job green`);
    }
  }
  for (const id of read) {
    if (!declared.has(id)) found.push(`the file reads steps.${id}.outcome and no step declares id: ${id}, so it reads an empty string`);
  }
  return found;
}

test('every step that can fail without failing the release job has its outcome read', () => {
  const text = readFileSync(RELEASE, 'utf8');
  const found = problems(text);
  assert.deepEqual(found, [], found.join('\n'));
  // A file with no such step would pass this test having checked nothing, so say the count.
  const n = steps(text).filter((s) => s.continues).length;
  assert.ok(n > 0, 'no step in release.yml carries continue-on-error: true, which cannot be true of this file');
});

test('ci.yml: every step that can fail without failing the job has its outcome read, or another reader', () => {
  const text = readFileSync(CI, 'utf8');
  const found = problems(text, CI_READ_ANOTHER_WAY);
  assert.deepEqual(found, [], found.join('\n'));
  const n = steps(text).filter((s) => s.continues).length;
  assert.ok(n > 0, 'no step in ci.yml carries continue-on-error: true, which cannot be true of this file');
  // The exceptions are claims about steps that exist and are still continue-on-error.
  for (const [id, why] of CI_READ_ANOTHER_WAY) {
    const step = steps(text).find((s) => s.id === id);
    assert.ok(step, `${id} is excused from having its outcome read (${why}) and no step declares it`);
    assert.ok(step.continues, `${id} is excused from having its outcome read and is no longer continue-on-error; delete the entry`);
  }
});

test('ci.yml controls: an unread outcome and a new unregistered step both have to be reported', () => {
  const text = readFileSync(CI, 'utf8');
  const withoutRead = text.split('\n').map((l) => (l.includes('steps.conformance.outcome') ? '' : l)).join('\n');
  assert.notEqual(withoutRead, text, 'the control could not remove the conformance read');
  assert.ok(problems(withoutRead, CI_READ_ANOTHER_WAY).some((f) => f.includes('conformance')),
    'removing the read of steps.conformance.outcome was not reported');
  const grown = text.replace(/^( {6}- name: Pack)$/m, '      - name: A new lane nobody registered\n        id: newlane2\n        continue-on-error: true\n        run: echo hi\n$1');
  assert.notEqual(grown, text, 'the control could not add a step to ci.yml');
  assert.ok(problems(grown, CI_READ_ANOTHER_WAY).some((f) => f.includes('newlane2')),
    'a new continue-on-error step in ci.yml was not reported');
});

test('the check itself: removing one outcome read from a copy has to fail it', () => {
  const text = readFileSync(RELEASE, 'utf8');
  const read = [...readOutcomes(text)];
  assert.ok(read.length > 0, 'the file reads no step outcomes at all');
  const victim = read[0];
  const broken = text.split('\n').map((l) => (l.includes(`steps.${victim}.outcome`) ? '' : l)).join('\n');
  assert.notEqual(broken, text, `the control could not find a line reading steps.${victim}.outcome`);
  const found = problems(broken);
  assert.ok(found.length > 0, `with every read of steps.${victim}.outcome removed the check still passed, so it is not checking`);
});

test('the check itself: a seventh continue-on-error step with no reader has to fail it', () => {
  const text = readFileSync(RELEASE, 'utf8');
  const grown = text.replace(/^( {6}- name: Pack)$/m, '      - name: A new lane nobody registered\n        id: newlane\n        continue-on-error: true\n        run: echo hi\n$1');
  assert.notEqual(grown, text, 'the control could not add a step to the copy');
  const found = problems(grown);
  assert.ok(found.some((f) => f.includes('newlane')), `a new continue-on-error step was not caught: ${found.join('; ') || 'nothing was reported'}`);
});
