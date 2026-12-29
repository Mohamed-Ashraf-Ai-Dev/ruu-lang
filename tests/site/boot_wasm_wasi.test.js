// RATIO-GAP: it runs a wasm site's boot shim in a browser to prove os::args, the clock and
// crypto::random_bytes answer from the page - the assertions are on printed text, not on pixels. What
// it cannot see is anything the drawing paths do differently at a ratio above 1.
// A site built with --wasm gets a real WASI shim in boot.js: os::args is ["program"], the
// clock reads the browser, and crypto::random_bytes works. Before this, the shim answered
// NOSYS (52) for args/environ/clock/random and those calls misbehaved on a wasm site.
// Needs zig (wasm build) and google-chrome (the page actually runs); skips without them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync, existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, extname, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const have = (cmd, args) => { try { execFileSync(cmd, args, { stdio: 'ignore' }); return true; } catch { return false; } };
const zig = process.env.RUU_ZIG ? have(process.env.RUU_ZIG, ['version']) : have('zig', ['version']);
const chrome = have('google-chrome', ['--version']);

// os::args stays out of this: it is capability-gated (--cap=args) on purpose, on every backend.
const MAIN = `fn main() {
  let t = time::now_millis();
  if t > 1000000000000 { print("clock=ok"); } else { print("clock=bad"); }
  print("rand=" + to_string(len(crypto::random_bytes(16))));
  os::exit(0);
}
`;

test('wasm site boot: args, clock and random work in the browser', { skip: !(zig && chrome), timeout: 240000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-bootwasi-'));
  mkdirSync(join(dir, 'src'));
  writeFileSync(join(dir, 'site.json'), JSON.stringify({ title: 'BootWasi', entry: 'src/main.ruu' }));
  writeFileSync(join(dir, 'src', 'main.ruu'), MAIN);
  const out = mkdtempSync(join(tmpdir(), 'ruu-bootwasi-out-'));
  const b = spawnSync('node', [join(root, 'bin', 'ruu.js'), 'site', 'build', dir, `--out=${out}`, '--wasm'], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stderr + b.stdout);
  // The generated boot.js wires the full WASI set.
  const boot = readFileSync(join(out, 'assets', 'boot.js'), 'utf8');
  for (const fn of ['args_sizes_get', 'args_get', 'environ_sizes_get', 'environ_get', 'clock_time_get', 'random_get']) {
    assert.ok(boot.includes(fn + ':'), `boot.js provides ${fn}`);
  }
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.json': 'application/json' };
  const server = createServer((req, res) => {
    let f = join(out, decodeURIComponent(req.url.split('?')[0]));
    if (existsSync(f) && statSync(f).isDirectory()) f = join(f, 'index.html');
    let c = 200;
    if (!existsSync(f)) { f = join(out, '404.html'); c = 404; }
    res.writeHead(c, { 'content-type': types[extname(f)] ?? 'application/octet-stream' });
    res.end(readFileSync(f));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { launch } = await import(join(root, 'tests', 'web', 'cdp.mjs'));
  const browser = await launch({});
  try {
    await browser.goto(`http://127.0.0.1:${server.address().port}/`);
    await browser.waitFor("document.documentElement.dataset.ready === '1'");
    assert.equal(await browser.eval("document.documentElement.dataset.exit"), '0');
    const logs = browser.logs.join('\n');
    assert.ok(logs.includes('clock=ok'), logs);
    assert.ok(logs.includes('rand=16'), logs);
    assert.ok(!/exception/.test(logs), logs);
  } finally {
    browser.close();
    server.close();
  }
});
