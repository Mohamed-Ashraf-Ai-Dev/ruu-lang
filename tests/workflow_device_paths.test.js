// THE DEVICE STAGES START ON THE DIFFS THAT CAN MOVE THEM, AND ON NOTHING ELSE.
//
// arabic-device.yml and android-startup.yml used to start on every pull request. Measured across the
// 100 open PRs on 21 Dec: arabic device stage ran on 98 of them and startup on 95, and 46 of those
// diffs touched nothing outside docs/, tests/, tools/ or another example. Median durations were 23.8
// and 19.1 minutes, so the waste was about 33 hours of runner time at the current heads alone, plus
// the queue: a docs PR sat ahead of a device run it could not have affected.
//
// This test holds the two properties that make the filter safe:
//   1. the paths list exists and is the one that can move the stage - not empty, not widened to `**`;
//   2. the paths list actually EXCLUDES a docs-only and a tests-only diff, evaluated with the same
//      glob rules GitHub uses, so "it has a paths filter" cannot be satisfied by a filter that matches
//      everything;
//   3. the escape hatch exists: a label workflow that dispatches both stages, so a filter that guesses
//      wrong costs a label rather than a silent skip;
//   4. the push-to-main trigger of startup stays unfiltered, because the post-merge run is what
//      certifies and it runs everything.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const wfDir = join(root, '.github/workflows');
const read = (f) => readFileSync(join(wfDir, f), 'utf8');

// GitHub's `paths` entries are minimatch globs. These are the only two forms the workflows use.
function globToRegExp(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*' && glob[i + 1] === '*') {
      // `**/` matches zero or more directories; a trailing `**` matches everything below.
      if (glob[i + 2] === '/') { re += '(?:.*/)?'; i += 2; } else { re += '.*'; i += 1; }
    } else if (c === '*') {
      re += '[^/]*';
    } else if ('\\^$.|?+()[]{}'.includes(c)) {
      re += '\\' + c;
    } else {
      re += c;
    }
  }
  return new RegExp('^' + re + '$');
}

// The `paths:` list under one trigger of one workflow file, as written. `paths: &name` defines an
// anchor and `paths: *name` refers to it; the referred list is resolved from the same file, so a push
// trigger that says `*device_paths` is checked against the pull_request list rather than trusted.
function pathsFor(text, file, trigger) {
  const lines = text.split('\n');
  const on = lines.findIndex((l) => /^on:/.test(l));
  assert.notEqual(on, -1, `${file}: no on: block`);
  const start = lines.findIndex((l, i) => i > on && new RegExp(`^ {2}${trigger}:`).test(l));
  assert.notEqual(start, -1, `${file}: no ${trigger}: trigger`);
  let i = start + 1;
  let anchor = null;
  let alias = null;
  while (i < lines.length && !/^  [a-z_]+:/.test(lines[i]) && !/^[a-z]/.test(lines[i])) {
    const m = lines[i].match(/^    paths:\s*(?:&([a-z_]+))?\s*$/);
    if (m) {
      anchor = m[1] || null;
      i++;
      const out = [];
      while (i < lines.length && /^      - /.test(lines[i])) {
        out.push(lines[i].replace(/^      - /, '').replace(/^'|'$/g, ''));
        i++;
      }
      return { paths: out, anchor };
    }
    const a = lines[i].match(/^    paths:\s*\*([a-z_]+)\s*$/);
    if (a) { alias = a[1]; break; }
    i++;
  }
  if (alias) {
    const def = pathsFor(text, file, 'pull_request');
    assert.equal(def.anchor, alias, `${file}: paths: *${alias} refers to an anchor that is not defined on pull_request`);
    return { paths: def.paths, anchor: alias, viaAlias: true };
  }
  return { paths: null, anchor: null };
}

const STAGES = [
  { file: 'arabic-device.yml', must: ['compiler/**', 'examples/android-arabic/**'] },
  { file: 'android-startup.yml', must: ['compiler/**', 'examples/android-startup/**'] },
];

test('each device stage filters its pull_request trigger, and the filter is the stage\'s own paths', () => {
  for (const s of STAGES) {
    const { paths } = pathsFor(read(s.file), s.file, 'pull_request');
    assert.ok(paths && paths.length > 0, `${s.file}: pull_request has no paths filter`);
    assert.ok(!paths.includes('**'), `${s.file}: a '**' paths entry matches every diff, which is no filter at all`);
    for (const m of s.must) {
      assert.ok(paths.includes(m), `${s.file}: paths is missing ${m}`);
    }
  }
});

test('the filter excludes a docs-only and a tests-only diff, by evaluation rather than by presence', () => {
  const docs = ['docs/CI.md', 'RUU-CURRENT.md', 'README.md'];
  const testsOnly = ['tests/pipefail_graph.test.js', 'tests/bridge/CapabilitiesHarness.java'];
  const tools = ['tools/pf-caller-map.mjs'];
  const otherExample = ['examples/demo/kitweb/main.ruu'];
  const core = ['compiler/backend/llvm.js'];
  const arabic = ['examples/android-arabic/main.ruu'];
  const startup = ['examples/android-startup/main.ruu'];

  for (const s of STAGES) {
    const { paths } = pathsFor(read(s.file), s.file, 'pull_request');
    const res = paths.map(globToRegExp);
    const matches = (p) => res.some((r) => r.test(p));

    for (const p of [...docs, ...testsOnly, ...tools, ...otherExample]) {
      assert.equal(matches(p), false,
        `${s.file}: the paths filter starts the stage for ${p}, which cannot move it`);
    }
    for (const p of core) {
      assert.equal(matches(p), true, `${s.file}: the paths filter skips ${p}, which can move it`);
    }
    assert.equal(matches(arabic[0]), s.file === 'arabic-device.yml',
      `${s.file}: the arabic example is only the arabic stage's subject`);
    assert.equal(matches(startup[0]), s.file === 'android-startup.yml',
      `${s.file}: the startup example is only the startup stage's subject`);
  }
});

test('the escape hatch is a label that dispatches both stages', () => {
  const hatch = read('device-stages-on-label.yml');
  assert.match(hatch, /types: \[labeled\]/, 'the hatch does not trigger on a label');
  assert.match(hatch, /github\.event\.label\.name == 'run-device-stages'/, 'the hatch does not gate on its label');
  for (const s of STAGES) {
    assert.match(hatch, new RegExp(`gh workflow run ${s.file.replace('.', '\\.')}`),
      `the hatch does not dispatch ${s.file}`);
  }
});

test('arabic-device certifies a main push that could have moved it, through the same paths list', () => {
  const text = read('arabic-device.yml');
  const pr = pathsFor(text, 'arabic-device.yml', 'pull_request');
  const push = pathsFor(text, 'arabic-device.yml', 'push');
  assert.ok(push.paths && push.paths.length > 0,
    'arabic-device.yml has no paths filter on its push trigger: a main push that could move the stage would not certify it');
  assert.equal(push.viaAlias, true,
    'the push paths are written out again rather than anchored to the pull_request list, so the two can drift apart');
  assert.deepEqual(push.paths, pr.paths, 'the push and pull_request path lists disagree');
  assert.match(text, /^ {2}push:\n {4}branches: \[main\]/m, 'the push trigger is not restricted to main');
});

test('a push to main still runs startup unfiltered, because that is what certifies', () => {
  const text = read('android-startup.yml');
  const on = text.split('\n');
  const start = on.findIndex((l) => /^on:/.test(l));
  const end = on.findIndex((l, i) => i > start && /^[a-z]/.test(l));
  const block = on.slice(start, end === -1 ? undefined : end).join('\n');
  assert.match(block, /^ {2}push:/m, 'android-startup.yml lost its push trigger');
  const pushBlock = block.split(/^ {2}push:/m)[1]?.split(/^ {2}[a-z_]+:/m)[0] ?? '';
  assert.doesNotMatch(pushBlock, /paths:/, 'the push trigger to main is filtered; the post-merge run must run everything');
});
