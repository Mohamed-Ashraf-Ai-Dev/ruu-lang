// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// The browser side of the `ui` library (compiler/stdruu/ui.ruu): the small fixed host. The
// reactive core (compiler/stdruu/reactive.ruu) and the router and history logic (in ui.ruu, on
// the `web` library's location/history/popstate calls) are Ruu and run the same on the js and
// wasm backends. What stays JS here is only:
//
//   rx_schedule(f)   run f in a microtask (the flush of queued effects)
//   rx_report(msg)   report a reactive-loop error on the host's error stream
//   rx_guard(f)      call f, reporting (not rethrowing) what it raises: one bad effect does not stop the rest
//   dom_base()       the page's base URI (document.baseURI), for the router
//   rt_declare(path) record a route at prerender time (host.$routes, read by `ruu site build`)
//   (the <style> and <meta> helpers, ui::css and ui::meta, are Ruu on the web library)
//
// Everything else (DOM, events, timers, fetch, storage, history) is the `web` library's host
// (web_host.js), which must be installed too. Standard DOM calls only, so the same file runs in
// a page and, on the fake DOM in compiler/site/fake_dom.js, in node for prerendering.
// Self-contained: no imports, nothing from the module scope.
export function installSiteHost(host, doc, win) {

  const declared = (host.$routes = host.$routes || []);
  Object.assign(host, {
    dom_base: () => String(doc.baseURI || (win.location && win.location.href) || '/'),
    rt_declare: (p) => { declared.push(p); },
    // The only scheduler hook the reactive core (reactive.ruu) needs: run `f` in a microtask.
    rx_schedule: (f) => { host.$flushFn = f; queueMicrotask(() => { if (host.$flushFn === f) { host.$flushFn = null; f(); } }); },
    rx_report: (m) => host.err(m),
    rx_guard: (f) => { try { f(); } catch (e) { host.err(`error: ui effect: ${e && e.message ? e.message : e}\n`); } },
  });
  host.$flush = () => { const f = host.$flushFn; host.$flushFn = null; if (f) f(); };
}
