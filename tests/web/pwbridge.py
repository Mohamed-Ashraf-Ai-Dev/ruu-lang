# Playwright side of tests/web/pwcdp.mjs: one browser page driven over a tiny JSON HTTP API.
# usage: pwbridge.py <port> <firefox|chrome|webkit>   (env PLAYWRIGHT_BROWSERS_PATH as installed)
import sys, json, base64
from http.server import BaseHTTPRequestHandler, HTTPServer
from playwright.sync_api import sync_playwright
port, which = int(sys.argv[1]), sys.argv[2]
pw = sync_playwright().start()
if which == 'firefox': br = pw.firefox.launch()
elif which == 'webkit': br = pw.webkit.launch()
else: br = pw.chromium.launch(executable_path='/usr/bin/google-chrome')
ctx = br.new_context(viewport={'width': 780, 'height': 437})
page = ctx.new_page()
logs = []
page.on('console', lambda m: None if m.text.startswith('Failed to load resource') else logs.append(f'{m.type}: {m.text}'))
page.on('pageerror', lambda e: logs.append(f'exception: {e}'))
def key_of(key, modifiers):
    parts = []
    if modifiers & 8: parts.append('Shift')
    if modifiers & 2: parts.append('Control')
    if modifiers & 1: parts.append('Alt')
    return '+'.join(parts + [key])
def call(m, a):
    if m == 'goto': page.goto(a['url'], wait_until='load'); return None
    if m == 'eval':
        try: return page.evaluate('async (e) => await (0, eval)(e)', a['expr'])
        except Exception as e: return {'__error': str(e)[:400]}
    if m == 'mouse': page.mouse.click(a['x'], a['y']); return None
    if m == 'type': page.keyboard.insert_text(a['text']); return None
    if m == 'key': page.keyboard.press(key_of(a['key'], a.get('modifiers', 0))); return None
    if m == 'media': page.emulate_media(color_scheme=a['scheme']); return None
    if m == 'shot': page.screenshot(path=a['path']); return None
    if m == 'logs': return list(logs)
    if m == 'close': return 'bye'
class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_POST(self):
        a = json.loads(self.rfile.read(int(self.headers['content-length'])) or b'{}')
        r = call(self.path[1:], a)
        out = json.dumps({'v': r}).encode()
        self.send_response(200); self.send_header('content-length', str(len(out))); self.end_headers(); self.wfile.write(out)
        if self.path == '/close':
            br.close(); pw.stop(); import os; os._exit(0)
print('ready', flush=True)
HTTPServer(('127.0.0.1', port), H).serve_forever()
