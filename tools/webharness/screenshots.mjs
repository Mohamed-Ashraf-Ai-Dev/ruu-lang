// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// Render any Ruu web build to real screenshots, and print what the page reported.
// For eyeballing a page and for attaching evidence to a report.
//
//   node tools/webharness/screenshots.mjs examples/ui/ui_demo.ruu --name ui-demo
//   node tools/webharness/screenshots.mjs examples/gfx/gfx_app.ruu --backend=wasm --name gfx
//   node tools/webharness/screenshots.mjs page.ruu --viewport=390x844 --full --element=#ui
//
// Writes <out>/<name>.png (the viewport or the full page) and <out>/<name>-element.png when
// --element is given, then prints the paths and the page's console/error state as JSON.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { launch, sleep } from './driver.mjs';
import { encode } from './png.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../..');
const argv = process.argv.slice(2);
const opt = (n, d = null) => {
  const eq = argv.find((a) => a.startsWith(n + '='));
  if (eq) return eq.slice(n.length + 1);
  const i = argv.indexOf(n);
  return i >= 0 ? argv[i + 1] ?? d : d;
};
const file = argv.find((a) => !a.startsWith('--') && a.endsWith('.ruu'));
if (!file) {
  console.error('usage: screenshots.mjs <file.ruu> [--backend=js|wasm] [--target=html] [--out=dir] [--name=name] [--viewport=390x844] [--full] [--element=selector] [--wait=jsExpression]');
  process.exit(2);
}
const backend = opt('--backend', 'js');
const target = opt('--target', 'html');
const name = opt('--name', file.split('/').pop().replace(/\.ruu$/, ''));
const out = resolve(opt('--out', join(repo, 'tools/webharness/artifacts/shots')));
const [vw, vh] = opt('--viewport', '390x844').split('x').map(Number);
const full = argv.includes('--full');
const element = opt('--element');
const waitFor = opt('--wait');

mkdirSync(out, { recursive: true });
const buildDir = join(out, `.build-${name}-${backend}`);
mkdirSync(buildDir, { recursive: true });
const b = spawnSync(process.execPath, [join(repo, 'bin', 'ruu.js'), 'build', file, `--backend=${backend}`, `--target=${target}`, `--out=${buildDir}`], { cwd: repo, encoding: 'utf8' });
if (b.status !== 0) {
  console.error((b.stderr || b.stdout).trim());
  process.exit(1);
}

const browser = await launch({ width: vw, height: vh });
const page = await browser.page();
try {
  await page.goto(pathToFileURL(join(buildDir, 'program.html')).href, { waitMs: 30000 });
  if (waitFor) await page.waitFor(waitFor, { timeout: 15000 });
  else await sleep(1200);
  const paths = [];
  const view = await page.screenshot({ fullPage: full });
  const viewPath = join(out, `${name}.png`);
  writeFileSync(viewPath, encode(view));
  paths.push(viewPath);
  if (element) {
    const el = await page.screenshot({ selector: element });
    const elPath = join(out, `${name}-element.png`);
    writeFileSync(elPath, encode(el));
    paths.push(elPath);
  }
  console.log(JSON.stringify({ paths, size: { width: view.width, height: view.height }, health: page.health() }, null, 2));
} finally {
  await page.close();
  await browser.close();
}
