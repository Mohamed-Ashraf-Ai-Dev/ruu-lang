// wasm host imports (marshalling) and the canvas library against real pixels in headless Chrome.
// Needs zig (RUU_ZIG) for the wasm builds and google-chrome for the browser checks; each part
// skips when its tool is missing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, copyFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const cli = join(root, 'bin', 'ruu.js');
const have = (cmd, args) => { try { execFileSync(cmd, args, { stdio: 'ignore' }); return true; } catch { return false; } };
const zig = process.env.RUU_ZIG ? have(process.env.RUU_ZIG, ['version']) : have('zig', ['version']);
const chrome = have('google-chrome', ['--version']);
const build = (src, backend, target) => {
  const out = mkdtempSync(join(tmpdir(), 'ruu-cv-'));
  const r = spawnSync(process.execPath, [cli, 'build', join(root, src), `--backend=${backend}`, ...(target ? [`--target=${target}`] : []), `--out=${out}`], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr + r.stdout);
  return out;
};

test('wasm host imports: every extern type crosses both ways', { skip: !zig }, () => {
  const out = build('examples/canvas/marshal.ruu', 'wasm');
  copyFileSync(join(root, 'examples/canvas/marshal_host.mjs'), join(out, 'host.mjs'));
  const r = spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!/FAIL/.test(r.stdout), r.stdout);
  assert.equal((r.stdout.match(/^ok /gm) ?? []).length, 16);
});

for (const backend of ['js', 'wasm']) {
  test(`canvas api_check in headless Chrome (${backend})`, { skip: backend === 'wasm' ? !(zig && chrome) : !chrome, timeout: 120000 }, (t) => {
    const out = build('examples/canvas/api_check.ruu', backend, 'html');
    const r = spawnSync('google-chrome', ['--headless=new', '--no-sandbox', '--disable-gpu', '--virtual-time-budget=8000', '--dump-dom', 'file://' + join(out, 'program.html')], { encoding: 'utf8' });
    const m = /<pre id="out"[^>]*>([\s\S]*?)<\/pre>/.exec(r.stdout);
    const text = (m ? m[1] : '').replace(/<[^>]+>/g, '');
    // Every assertion below fails with the same account of what arrived, because the old message
    // was `text.slice(0, 400)` - the content itself - so a run that produced NO content failed with
    // an empty message. Run 48313896246 went red on the count assertion with `error: ''`, and
    // "a few checks short" and "no output at all" are different defects with different owners: the
    // first means api_check ran and something inside it did not, the second means the page produced
    // nothing and the harness has been reporting on nothing. Both are printed now.
    const okLines = (text.match(/^ok /gm) ?? []).length;
    const notOk = text.split('\n').filter((l) => l.trim() && !/^ok /.test(l)).slice(0, 6);
    const why =
      `${okLines} ok lines; ${text.length} chars of output; ` +
      `chrome exit ${r.status}` +
      (r.stderr ? `; stderr ${JSON.stringify(r.stderr.trim().slice(0, 200))}` : '') +
      `; first lines that are not "ok ...": ${JSON.stringify(notOk)}` +
      `; first 200 chars: ${JSON.stringify(text.slice(0, 200))}`;
    assert.ok(/^done$/m.test(text), why);
    assert.ok(!/FAIL/.test(text), why);
    // The page states how many checks it intends to run; every one of them must have printed ok.
    // This is exact and cannot be flaky, and it catches a group that silently did not run, which
    // `done` and `no FAIL` alone do not: with fonts() commented out the page still prints done and
    // 91 ok lines. A floor of 90 against an actual 93 was three lines of headroom on a number
    // produced by a browser, and it could not tell a skipped check from a run that lost output.
    const intended = Number((/^intended (\d+)$/m.exec(text) ?? [])[1]);
    assert.ok(Number.isInteger(intended), why);
    assert.equal(okLines, intended, why);
    // Both numbers on the passing path too: a gate whose counts are only visible when it fails
    // cannot be audited on the runs that matter.
    t.diagnostic(`canvas api_check (${backend}): ${okLines} ok lines against intended ${intended}`);
  });
}
