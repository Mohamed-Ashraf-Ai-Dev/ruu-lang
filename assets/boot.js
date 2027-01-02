// Starts the program: installs the fixed host, then runs the compiled program.
import { installWebHost } from './web_host.js';
import { installSiteHost } from './site_host.js';
import { installUiHost } from './ui_host.js';
import { installCanvasHost } from './canvas_host.js';
const host = {
  stdin: '', args: [], env: {},
  out: (s) => console.log(String(s).replace(/\n$/, '')),
  err: (s) => console.error(String(s).replace(/\n$/, '')),
  exit: (c) => { document.documentElement.dataset.exit = String(c); },
};
installWebHost(host, document, window);
installSiteHost(host, document, window);
installUiHost(host, document);
installCanvasHost(host, document);
globalThis.ruuHost = host;
await import('./app.mjs');
document.documentElement.dataset.ready = '1';
