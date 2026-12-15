// The Android audit compiles the runtime twice on every build. Its verdict is cached under the
// same key function the runtime object uses, so the thing that can go wrong is a stale verdict: a
// build that reports the audit passed when it never ran against the current inputs. This test
// proves the audit runs once, is reused, and re-runs when an include root it reads changes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, readdirSync, readFileSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir, homedir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const bin = join(root, 'bin', 'ruu.js');

test('the Android audit is cached and re-runs when an include root changes', () => {
  const home = mkdtempSync(join(tmpdir(), 'ruu-audit-home-'));
  const work = mkdtempSync(join(tmpdir(), 'ruu-audit-work-'));
  const src = join(work, 'prog.ruu');
  writeFileSync(src, 'fn main() { print("hi"); }\n');
  // The ruu cache follows HOME; zig's own cache must not, or every build here is a cold one.
  const env = { ...process.env, HOME: home, ZIG_GLOBAL_CACHE_DIR: join(homedir(), '.cache', 'zig') };
  const build = (out) => {
    const r = spawnSync(process.execPath, [bin, 'build', src, '--backend=llvm', `--out=${join(work, out)}`], { cwd: root, encoding: 'utf8', env });
    assert.equal(r.status, 0, r.stderr);
  };
  const auditDir = join(home, '.cache', 'ruu', 'rt', 'audit');
  const verdicts = () => (existsSync(auditDir) ? readdirSync(auditDir).filter((f) => f.endsWith('.json')).length : 0);
  build('a');
  const first = verdicts();
  assert.equal(first, 1, 'one verdict is recorded for the first build');
  build('b');
  assert.equal(verdicts(), first, 'a second build with the same inputs reuses the verdict');
  // A new file in an include root the audit reads changes its header digest without touching any
  // header another test might be using. The root is taken from build.sh, which is what names the
  // directories the archive is compiled against: the shared-bionic change moved those headers to
  // ../bionic/include and deleted shim/, and the path written here by hand outlived the directory it
  // named, so this test died with ENOENT on a tree where the audit itself was fine. A root build.sh
  // names and that is not in the tree is a named failure here, not a stack trace out of writeFileSync.
  const vendor = join(root, 'compiler/backend/vendor/bearssl');
  const includeRoots = [...readFileSync(join(vendor, 'build.sh'), 'utf8').matchAll(/-I"\$DIR\/([^"]+)"/g)].map((m) => join(vendor, m[1]));
  const includeRoot = includeRoots.find((d) => existsSync(d));
  assert.ok(includeRoot, `build.sh names ${includeRoots.length} include roots and none exists: ${includeRoots.join(', ')}`);
  const probe = join(includeRoot, 'ruu_audit_probe.h');
  try {
    writeFileSync(probe, '/* probe: this include root changed */\n');
    build('c');
    assert.equal(verdicts(), first + 1, 'a changed include root re-runs the audit');
  } finally {
    rmSync(probe, { force: true });
  }
  build('d');
  assert.equal(verdicts(), first + 1, 'the original verdict is reused once the root is back');
});
