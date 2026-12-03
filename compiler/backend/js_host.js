// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// The browser side of the `js` library (compiler/stdruu/js.ruu): a handle table over real
// JavaScript values, so Ruu can reach ANY JS library. Every function here is bound with
// `extern "js" fn js_...;` and uses only the extern ABI types (string, int32, float64, bool).
//
// installJsHost is one self-contained function (the html build inlines String(installJsHost)).
//
// HANDLES. A JS value never crosses; Ruu holds an int32 handle. 0 is invalid, -1 is the
// error result of a call that threw (read it with js_last_error). Fixed, never freed:
// 1 = undefined, 2 = null, 3 = globalThis.
// OWNERSHIP RULE. A handle returned by any js_* function is owned by the Ruu caller until it
// calls js_release(h) or the enclosing scope ends. Scopes: js_mark() / js_reset(mark) free
// every unpinned handle made since the mark; every JS->Ruu callback and every promise
// continuation runs inside its own scope (its args and everything it creates die when it
// returns). js_pin(h) exempts a handle from scope resets (it then lives until js_release).
// Handles are never reused, so a stale handle is a clean error, not another value.
export function installJsHost(host, doc, opts = {}) {
  const g = globalThis;
  const vals = new Map([[1, undefined], [2, null], [3, g]]);
  const pinned = new Set([1, 2, 3]);
  let next = 4;
  const limit = opts.handleLimit ?? 2147483000;   // handles are numbers passed through int32; stop before they overflow
  let log = [];
  let lastErr = '';
  const cur = [];                       // stack of argument lists for running callbacks
  const put = (v) => {
    // Ids are never reused (a stale handle must stay an error, not become another value), so running
    // out is reported as an error (-1 and js_last_error) rather than wrapping around.
    if (next >= limit) { lastErr = 'js: out of handles (too many values created; release or reset scopes)'; return -1; }
    const id = next++; vals.set(id, v); log.push(id); return id;
  };
  const get = (h) => { if (!vals.has(h)) throw new Error(`js: bad or released handle ${h}`); return vals.get(h); };
  const fail = (e) => { lastErr = e && e.name && e.message ? `${e.name}: ${e.message}` : String(e && e.message ? e.message : e); return -1; };
  const tS = (f) => (...a) => { try { return f(...a); } catch (e) { fail(e); return ''; } };
  const tB = (f) => (...a) => { try { return f(...a); } catch (e) { fail(e); return false; } };
  const tF = (f) => (...a) => { try { return f(...a); } catch (e) { fail(e); return 0; } };
  const t = (f) => (...a) => { try { return f(...a); } catch (e) { return fail(e); } };
  const reset = (m) => {
    for (let i = log.length - 1; i >= m; i--) { const id = log[i]; if (!pinned.has(id)) vals.delete(id); }
    log.length = m;
  };
  // Run a Ruu callback `f` (an fn(string) closure, argument unused) for a JS call.
  const enter = (f, args) => {
    const m = log.length;
    cur.push(args.map((a) => put(a)));
    cur[cur.length - 1].ret = undefined;
    const frame = cur[cur.length - 1];
    try { f(''); } catch (e) { host.err(`error: js callback: ${e && e.message ? e.message : e}\n`); }
    finally { cur.pop(); reset(m); }
    return frame.ret;
  };
  const wrap = (f) => function (...args) {
    const frame = { ret: undefined };
    const m = log.length;
    const ids = args.map((a) => put(a));
    ids.ret = undefined; ids.self = put(this);
    cur.push(ids);
    try { f(''); } catch (e) { host.err(`error: js callback: ${e && e.message ? e.message : e}\n`); }
    finally { cur.pop(); reset(m); }
    return ids.ret;
  };
  const settle = (p, ok, err) => {
    Promise.resolve(p).then(
      (v) => enter(ok, [v]),
      (e) => enter(err, [e && e.message !== undefined ? `${e.name}: ${e.message}` : e]));
  };
  const kinds = { u8: Uint8Array, i8: Int8Array, u16: Uint16Array, i16: Int16Array, u32: Uint32Array, i32: Int32Array, f32: Float32Array, f64: Float64Array, u8c: Uint8ClampedArray };
  const hex = (u8) => Array.from(u8, (b) => b.toString(16).padStart(2, '0')).join('');
  Object.assign(host, {
    // values
    js_str: (s) => put(s), js_num: (x) => put(x), js_bool: (b) => put(!!b),
    js_to_str: tS((h) => { const v = get(h); return typeof v === 'symbol' ? v.toString() : String(v); }),
    js_to_num: tF((h) => { const x = Number(get(h)); return Number.isFinite(x) ? x : 0; }),
    js_is_finite: tB((h) => Number.isFinite(Number(get(h)))),
    js_to_bool: tB((h) => !!get(h)),
    js_typeof: tS((h) => { const v = get(h); return v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v; }),
    js_is_nullish: tB((h) => get(h) == null),
    js_same: tB((a, b) => get(a) === get(b)),
    js_instanceof: tB((a, c) => get(a) instanceof get(c)),
    js_json_parse: t((s) => put(JSON.parse(s))),
    js_json: tS((h) => { const s = JSON.stringify(get(h)); return s === undefined ? 'undefined' : s; }),
    // objects and arrays
    js_obj_new: () => put({}), js_arr_new: () => put([]),
    js_arr_push: t((a, v) => { get(a).push(get(v)); return 0; }),
    js_get: t((h, k) => put(get(h)[k])),
    js_set: t((h, k, v) => { get(h)[k] = get(v); return 0; }),
    js_has: tB((h, k) => k in Object(get(h))),
    js_delete: t((h, k) => { delete get(h)[k]; return 0; }),
    js_get_idx: t((h, i) => put(get(h)[i])),
    js_set_idx: t((h, i, v) => { get(h)[i] = get(v); return 0; }),
    js_len: t((h) => { const v = get(h); const n = v == null ? 0 : (v.length ?? v.size ?? 0); return n | 0; }),
    js_keys: t((h) => put(Object.keys(get(h)))),
    // calls
    js_call: t((o, name, args) => { const ob = get(o); const f = ob[name]; if (typeof f !== 'function') throw new TypeError(`${name} is not a function`); return put(f.apply(ob, get(args))); }),
    js_apply: t((f, self, args) => { const fn = get(f); if (typeof fn !== 'function') throw new TypeError('not a function'); return put(fn.apply(get(self), get(args))); }),
    js_new: t((c, args) => put(Reflect.construct(get(c), get(args)))),
    js_eval: t((src) => put((0, eval)(src))),
    js_last_error: () => lastErr,
    // handles and scopes
    js_release: (h) => { if (!pinned.has(h) || h > 3) { vals.delete(h); pinned.delete(h); } return 0; },
    js_pin: (h) => { if (vals.has(h)) pinned.add(h); return h; },
    js_mark: () => log.length,
    js_reset: (m) => { reset(m); return 0; },
    js_live: () => vals.size,
    // callbacks: f runs inside its own scope; its arguments are read with js_cb_*
    js_callback: (f) => put(wrap(f)),
    js_cb_argc: () => (cur.length ? cur[cur.length - 1].length : 0),
    js_cb_arg: t((i) => { const fr = cur[cur.length - 1]; return i < fr.length ? fr[i] : 1; }),
    js_cb_this: () => (cur.length ? cur[cur.length - 1].self ?? 1 : 1),
    js_cb_return: t((h) => { cur[cur.length - 1].ret = get(h); return 0; }),
    // promises and loading: ok/err run as callbacks (value or message is arg 0)
    js_then: t((p, ok, err) => { settle(get(p), ok, err); return 0; }),
    js_import: t((url, ok, err) => { settle(import(/* @vite-ignore */ url), ok, err); return 0; }),
    js_load_script: t((url, ok, err) => {
      settle(new Promise((res, rej) => {
        const s = doc.createElement('script');
        s.src = url; s.async = true;
        s.onload = () => res(true);
        s.onerror = () => rej(new Error(`script did not load: ${url}`));
        doc.head.appendChild(s);
      }), ok, err);
      return 0;
    }),
    js_load_css: t((url, ok, err) => {
      settle(new Promise((res, rej) => {
        const l = doc.createElement('link');
        l.rel = 'stylesheet'; l.href = url;
        l.onload = () => res(true);
        l.onerror = () => rej(new Error(`stylesheet did not load: ${url}`));
        doc.head.appendChild(l);
      }), ok, err);
      return 0;
    }),
    js_fetch_text: t((url, ok, err) => {
      settle(fetch(url).then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status} for ${url}`); return r.text(); }), ok, err);
      return 0;
    }),
    js_timeout: t((ms, f) => put(setTimeout(() => enter(f, []), ms))),
    js_interval: t((ms, f) => put(setInterval(() => enter(f, []), ms))),
    js_clear_timer: t((h) => { const x = get(h); clearTimeout(x); clearInterval(x); return 0; }),
    // bytes and typed arrays (kind: u8 i8 u16 i16 u32 i32 f32 f64 u8c)
    js_ta_new: t((kind, n) => { const K = kinds[kind]; if (!K) throw new TypeError(`unknown typed array kind ${kind}`); return put(new K(n)); }),
    js_ta_set: t((h, i, x) => { get(h)[i] = x; return 0; }),
    js_ta_get: tF((h, i) => Number(get(h)[i])),
    js_bytes_from_hex: t((s) => { const u = new Uint8Array(s.length >> 1); for (let i = 0; i < u.length; i++) u[i] = parseInt(s.substr(i * 2, 2), 16); return put(u); }),
    js_bytes_to_hex: tS((h) => { const v = get(h); return hex(v instanceof ArrayBuffer ? new Uint8Array(v) : new Uint8Array(v.buffer, v.byteOffset, v.byteLength)); }),
    js_ta_from_csv: t((kind, s) => { const K = kinds[kind]; return put(K.from(s.length ? s.split(',').map(Number) : [])); }),
    js_ta_to_csv: tS((h) => Array.from(get(h)).join(',')),
  });
}
