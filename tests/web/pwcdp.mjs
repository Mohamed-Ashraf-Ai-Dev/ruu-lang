// Drop-in for cdp.mjs's launch() that drives Firefox (or Chrome/WebKit) through Playwright.
// Enable for any test that imports cdp.mjs: RUU_BROWSER=firefox node tests/site/webshop.e2e.mjs
// Needs the pip playwright venv (RUU_PW_PYTHON, default /tmp/pw/bin/python) and
// PLAYWRIGHT_BROWSERS_PATH. Not for general use: it is a test shim, not a second driver.
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export async function launch() {
  const port = 9800 + Math.floor(Math.random() * 400);
  const py = process.env.RUU_PW_PYTHON ?? '/tmp/pw/bin/python';
  const proc = spawn(py, [join(dirname(fileURLToPath(import.meta.url)), 'pwbridge.py'), String(port), process.env.RUU_BROWSER], { stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((res, rej) => { proc.stdout.on('data', (d) => String(d).includes('ready') && res()); proc.on('exit', () => rej(new Error('bridge exited'))); setTimeout(() => rej(new Error('bridge start timeout')), 30000); });
  process.on('exit', () => { try { proc.kill('SIGKILL'); } catch {} });
  const rpc = async (m, a = {}) => (await (await fetch(`http://127.0.0.1:${port}/${m}`, { method: 'POST', body: JSON.stringify(a) })).json()).v;
  const logs = [];
  const api = {
    logs, listeners: [],
    send: async (method, p) => {
      if (method === 'Emulation.setEmulatedMedia') { const f = p.features.find((x) => x.name === 'prefers-color-scheme'); return rpc('media', { scheme: f.value }); }
      throw new Error('pwcdp: unsupported CDP method ' + method);
    },
    async goto(url) { await rpc('goto', { url }); await sleep(300); await sync(); },
    async eval(expr) {
      const r = await rpc('eval', { expr });
      await sync();
      if (r && typeof r === 'object' && '__error' in r) throw new Error('eval: ' + r.__error);
      return r;
    },
    async waitFor(expr, ms = 8000) {
      const t = Date.now();
      while (Date.now() - t < ms) { try { if (await api.eval(expr)) return true; } catch { /* page not ready */ } await sleep(80); }
      throw new Error('timeout waiting for ' + expr);
    },
    async screenshot(path) { await rpc('shot', { path }); },
    async click(sel) {
      const p = await api.eval(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});if(!e)return null;e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()`);
      if (!p) throw new Error('click: no element ' + sel);
      await rpc('mouse', { x: p[0], y: p[1] });
    },
    async type(text) { await rpc('type', { text }); },
    async key(key, o = {}) { await rpc('key', { key, modifiers: o.modifiers ?? 0 }); },
    close() { rpc('close').catch(() => {}); setTimeout(() => proc.kill('SIGKILL'), 500); },
  };
  async function sync() { const l = await rpc('logs'); logs.length = 0; logs.push(...l); }
  return api;
}
