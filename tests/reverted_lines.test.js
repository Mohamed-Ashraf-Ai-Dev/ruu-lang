// The check that would have caught the 26 Dec gfx revert before the gate did.
//
// A branch replaced main's encoded coverage blend with linear light, and every line-set comparison
// between the branch's base and main answered "nothing removed", because the encoded blend was an
// ANCESTOR of the branch's base: the line was in the base all along, and the branch took it away.
// blame answers the question those comparisons cannot: who wrote the line this branch is deleting,
// and what were they doing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { collect, byCommit } from '../tools/reverted-lines.mjs';

const haveGit = spawnSync('git', ['--version'], { encoding: 'utf8' }).status === 0;

function repo() {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-reverted-'));
  const run = (...a) => {
    const r = spawnSync('git', a, { cwd: dir, encoding: 'utf8' });
    assert.equal(r.status, 0, `git ${a.join(' ')}: ${r.stderr}`);
    return r.stdout;
  };
  run('init', '-q');
  run('config', 'user.email', 'test@example.invalid');
  run('config', 'user.name', 'test');
  run('config', 'commit.gpgsign', 'false');
  const commit = (msg) => { run('add', '-A'); run('commit', '-q', '-m', msg); return run('rev-parse', 'HEAD').trim(); };
  return { dir, run, commit, write: (p, s) => { mkdirSync(join(dir, p, '..'), { recursive: true }); writeFileSync(join(dir, p), s); } };
}

test('a line the branch removes is reported with the subject of the commit that added it', { skip: !haveGit && 'no git' }, () => {
  const r = repo();
  try {
    r.write('a.ruu', 'fn f() {\n  return 1;\n}\n');
    const adds = r.commit('gfx: coverage composites in sRGB, not in linear light');
    r.write('b.ruu', 'unrelated\n');
    r.commit('an unrelated change so the base is not the first commit');
    const base = r.run('rev-parse', 'HEAD').trim();

    // the branch removes the line that commit added, and nothing main changed after the base exists
    r.write('a.ruu', 'fn f() {\n  return 2;\n}\n');
    const head = r.commit('the branch replaces the return');

    const rows = collect(r.dir, base, head);
    assert.equal(rows.length, 1, 'one removed line');
    assert.equal(rows[0].file, 'a.ruu');
    assert.equal(rows[0].text, '  return 1;');
    assert.equal(rows[0].sha, adds, 'blamed to the commit that added it');
    assert.match(rows[0].subject, /coverage composites in sRGB/);

    const groups = byCommit(rows);
    assert.equal(groups.length, 1);
    assert.match(groups[0].subject, /not in linear light/, 'the subject is what the report prints');
  } finally {
    rmSync(r.dir, { recursive: true, force: true });
  }
});

test('a branch that only adds reports nothing, and a removal of a line added on the branch itself cannot be one', { skip: !haveGit && 'no git' }, () => {
  const r = repo();
  try {
    r.write('a.ruu', 'keep me\n');
    r.commit('the base');
    const base = r.run('rev-parse', 'HEAD').trim();
    r.write('b.ruu', 'a new file\n');
    const head = r.commit('the branch adds a file');
    assert.deepEqual(collect(r.dir, base, head), [], 'nothing removed, nothing reported');
  } finally {
    rmSync(r.dir, { recursive: true, force: true });
  }
});

test('two commits removed in one branch are reported separately, with their own subjects', { skip: !haveGit && 'no git' }, () => {
  const r = repo();
  try {
    r.write('a.ruu', 'one\ntwo\nthree\n');
    r.commit('the first author writes three lines');
    const base = r.run('rev-parse', 'HEAD').trim();
    r.write('a.ruu', 'one\n');
    const head = r.commit('the branch deletes two of them');
    const rows = collect(r.dir, base, head);
    assert.equal(rows.length, 2);
    assert.deepEqual(rows.map((x) => x.text).sort(), ['three', 'two']);
    for (const row of rows) assert.match(row.subject, /the first author writes three lines/);
    assert.equal(byCommit(rows).length, 1, 'both lines blame to the same commit, so one group');
  } finally {
    rmSync(r.dir, { recursive: true, force: true });
  }
});
