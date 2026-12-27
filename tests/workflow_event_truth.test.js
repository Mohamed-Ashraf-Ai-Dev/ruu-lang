// A CONDITION ON AN EVENT THE FILE DOES NOT DECLARE CAN NEVER BE TRUE, and it reads as a capability.
//
// arabic-device.yml at main 4b372eaa declared three triggers - push, schedule, merge_group - and its
// job's `if:` tested `github.event_name == 'workflow_dispatch'` while two comments in the same file
// said "a push to main, the nightly, a tag and a dispatch still run it". A reader was told there were
// four ways in and there were three, and the fourth branch was dead code. android-startup.yml and
// device-bridge.yml carried the same defect with merge_group, and both of their comments claimed a
// merge_group run they could never get.
//
// That is the same shape as the arm64 lane read as a lane we have: a record that describes something
// other than the thing it is attached to. This scan is cheap, it runs on every push, and it names the
// file and the event.
//
// THE ONE EXEMPTION, and it is a fact about the tree rather than a favour: a workflow that is invoked
// as a reusable workflow receives the CALLER's event name, so a test for an event it does not declare
// is meaningful there. android-emulator.yml is the only such file - it declares workflow_call and
// ci.yml calls it - so the scan skips a file that declares workflow_call or that another workflow
// uses. Everything else is triggered only by its own `on:` block.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = join(root, '.github', 'workflows');
const files = readdirSync(dir).filter((f) => f.endsWith('.yml') || f.endsWith('.yaml'));

function indent(line) {
  return line.length - line.trimStart().length;
}

// The events a file declares in its `on:` block, in either the block or the inline-list form.
export function declaredEvents(text) {
  const lines = text.split('\n');
  const events = new Set();
  for (let i = 0; i < lines.length; i++) {
    const m = /^on:(.*)$/.exec(lines[i]);
    if (!m) continue;
    const inline = m[1].trim();
    if (inline.startsWith('[')) {
      for (const part of inline.replace(/^\[|\]$/g, '').split(',')) {
        const name = part.trim().split(/\s+/)[0];
        if (name) events.add(name);
      }
      return events;
    }
    if (inline && !inline.startsWith('#')) {
      events.add(inline.split(/\s+/)[0]);
      return events;
    }
    for (let j = i + 1; j < lines.length; j++) {
      const l = lines[j];
      if (l.trim() === '' || l.trimStart().startsWith('#')) continue;
      if (indent(l) === 0) break;
      if (indent(l) === 2) {
        const k = /^ {2}([A-Za-z_]+):/.exec(l);
        if (k) events.add(k[1]);
      }
    }
    return events;
  }
  return events;
}

function reusable(text) {
  return /^\s*workflow_call:/m.test(text);
}

// Comments are stripped before the comparison scan: this very file's subject includes a comment that
// quotes the expression it removed, and a scan that reads prose as code would report the fix as the
// defect. Full-line comments only - a comparison inside a `${{ }}` on a real line is code.
const stripComments = (text) => text.split('\n').filter((l) => !l.trimStart().startsWith('#')).join('\n');
const texts = new Map(files.map((f) => [f, readFileSync(join(dir, f), 'utf8')]));
const called = new Set();
for (const text of texts.values()) {
  for (const m of text.matchAll(/uses:\s*\.\/\.github\/workflows\/([\w.-]+\.ya?ml)/g)) called.add(m[1]);
}

test('every workflow that compares github.event_name declares that event', () => {
  const problems = [];
  for (const [file, text] of texts) {
    if (reusable(text) || called.has(file)) continue;
    const declared = declaredEvents(text);
    assert.ok(declared.size > 0, `${file} declares no events at all, so nothing in it can run`);
    for (const m of stripComments(text).matchAll(/github\.event_name\s*[=!]=\s*'([a-z_]+)'/g)) {
      if (!declared.has(m[1])) {
        problems.push(`${file}: tests github.event_name == '${m[1]}' but declares only ${[...declared].sort().join(', ')}`);
      }
    }
  }
  assert.deepEqual(problems, [], `a condition on an event the file does not declare is dead code that reads as a capability:\n  ${problems.join('\n  ')}`);
});

test('the scan reads the shape it claims to: the four files this was written from', () => {
  // Positive controls, so a parser that silently returns nothing cannot make the test above vacuous.
  const arabic = texts.get('arabic-device.yml');
  assert.ok(arabic, 'arabic-device.yml is in the tree');
  const arabicEvents = declaredEvents(arabic);
  assert.ok(arabicEvents.has('workflow_dispatch'), 'arabic-device declares the dispatch its `if:` tests');
  assert.ok(arabicEvents.has('merge_group') && arabicEvents.has('push') && arabicEvents.has('schedule'));

  const ci = texts.get('ci.yml');
  const ciEvents = declaredEvents(ci);
  for (const e of ['push', 'pull_request', 'merge_group', 'workflow_dispatch', 'schedule']) {
    assert.ok(ciEvents.has(e), `ci.yml declares ${e}`);
  }

  // The exemption is a fact, not a preference: android-emulator declares workflow_call and ci.yml
  // calls it, so its callers' event names reach it.
  assert.ok(reusable(texts.get('android-emulator.yml')), 'android-emulator.yml is the reusable workflow');
  assert.ok(called.has('android-emulator.yml'), 'ci.yml calls android-emulator.yml');
});
