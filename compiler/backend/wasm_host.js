// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// The host side of `extern "js"` for the wasm backend: turns the plain-JS host functions (the
// same objects the js backend reaches through globalThis.ruuHost: ui_*, cv_*, c2d_*, ...)
// into wasm imports, using the extern manifest the compiler writes next to the module
// ([{ name, params, ret }], see Generator.externWrapper in llvm.js for the C-ABI table).
//
// ruuWasmImports is one self-contained function (it must not use anything from this module's
// scope) so the html page and the node harness can embed its source with String(fn).
//
//   bool, int32, uint32, int64, float64  numbers (int64 as BigInt, bool as true/false)
//   string  read from memory (NUL-terminated UTF-8)       bytes  a Uint8Array copy
//   callbacks fn() / fn(string) / fn(float64)  become JS functions that re-enter the module
//     through ruu_cb0 / ruu_cb1 / ruu_cbf; an exception inside one is reported through
//     host.err and does not stop the page
//   results: a string or bytes the host returns is copied into memory from ruu_alloc
export function ruuWasmImports(manifest, host, getExports) {
  const dec = new TextDecoder('utf-8'), enc = new TextEncoder();
  const mem = () => new Uint8Array(getExports().memory.buffer);
  const cstr = (p) => { const m = mem(); let e = p; while (m[e] !== 0) e++; return dec.decode(m.subarray(p, e)); };
  // Strings and bytes the host hands to the program are interned: the same content gets the
  // same block every time, so a host that answers with the same few texts (event names,
  // status words, constant labels, small buffers) costs the program memory once, not once per
  // call. This is safe because the program never changes a string or bytes value in place
  // (an append works on a copy it owns) and never frees one. The table is a recently-used cache
  // (at most 1024 values and 256 KiB; values over 256 bytes are not kept): a stream of
  // different texts pushes old entries out instead of blocking new ones, and a text that is
  // used again before it falls out costs nothing. A value that is not in the cache gets a fresh
  // block, which is the program's own cost for a value it will never free.
  const interned = new Map();
  let internedBytes = 0;
  const intern = (key, size, make) => {
    const hit = interned.get(key);
    if (hit !== undefined) { interned.delete(key); interned.set(key, hit); return hit.p; }
    const p = make();
    if (size <= 256) {
      interned.set(key, { p, size });
      internedBytes += size;
      while (interned.size > 1024 || internedBytes > 262144) {
        const [k, v] = interned.entries().next().value;
        interned.delete(k); internedBytes -= v.size;
      }
    }
    return p;
  };
  const putStr = (s) => {
    const b = enc.encode(s);
    return intern('s' + s, b.length + 1, () => {
      const p = getExports().ruu_alloc(b.length + 1);
      const m = mem(); m.set(b, p); m[p + b.length] = 0; return p;
    });
  };
  const putBytes = (u) => {
    let key = null;
    if (u.length <= 256) { key = 'b'; for (let i = 0; i < u.length; i++) key += String.fromCharCode(u[i]); }
    const make = () => {
      const p = getExports().ruu_alloc(u.length + 9), m = mem();
      new DataView(m.buffer).setBigUint64(p, BigInt(u.length), true);
      m.set(u, p + 8); m[p + 8 + u.length] = 0; return p;
    };
    return key === null ? make() : intern(key, u.length + 9, make);
  };
  const getBytes = (p) => {
    const n = Number(new DataView(getExports().memory.buffer).getBigUint64(p, true));
    return mem().slice(p + 8, p + 8 + n);
  };
  const report = (name, e) => host.err(`error: host callback for '${name}': ${e && e.message ? e.message : e}\n`);
  // A missing host function is a ruu trap, not a JavaScript error, and the module passes the call's
  // own file, line and column through the import for it. It is reported here rather than by
  // ruu_rt_trap because the trap unwinds wasm frames and cannot cross the JavaScript frame this
  // import runs in: the attempt reached the trap, printed nothing and left an uncaught exception
  // behind. So the line is printed in the one format the runtime uses - the module's own format
  // string - and the process exits with the trap's code. Nothing below runs: the program is dead.
  const cstringAt = (p) => {
    const m = new Uint8Array(getExports().memory.buffer);
    let e = p;
    while (e < m.length && m[e] !== 0) e++;
    return dec.decode(m.subarray(p, e));
  };
  const fail = (name, why, where) => {
    if (where && where.file) {
      process.stderr.write(`${cstringAt(where.file)}:${where.line}:${where.col}: runtime error [host] ${why} '${name}' in globalThis.ruuHost\n`);
      process.exit(1);
    }
    throw new Error(`host import '${name}': ${why}`);
  };
  // Collector roots. A callback closure owns the env pointer until JS can no longer call it, so the
  // host keeps only a WeakRef to the closure and roots the env while the closure is alive. Interned
  // values are host-owned pointers, so every one still in the cache is a root.
  const cbReg = new Set();
  const cbFin = typeof FinalizationRegistry === 'function' ? new FinalizationRegistry((ent) => cbReg.delete(ent)) : null;
  const gcStats = { runs: 0, freed: 0, skipped: 0, disabled: 0, last: 0, roots: 0 };
  let gcTimer = 0, gcRunning = false, gcHostTest = 0;
  const rootValues = () => {
    const roots = [];
    if (!(gcHostTest & 8)) for (const it of interned.values()) roots.push(it.p >>> 0);
    if (!(gcHostTest & 4)) for (const ent of cbReg) {
      if (ent.ref.deref() === undefined) cbReg.delete(ent);
      else roots.push(ent.v >>> 0);
    }
    return roots;
  };
  const runGc = () => {
    const ex = getExports();
    if (typeof ex.ruu_gc !== 'function' || gcRunning) return 0;
    gcRunning = true;
    try {
      const roots = rootValues();
      const n = roots.length;
      const p = n ? ex.ruu_alloc(n * 4) : 0;
      if (n) {
        const v = new DataView(ex.memory.buffer);
        for (let i = 0; i < n; i++) v.setUint32(p + i * 4, roots[i], true);
      }
      const r = ex.ruu_gc(p, n);
      gcStats.roots = n;
      if (r >= 0) { gcStats.runs++; gcStats.freed += r; gcStats.last = r; }
      else if (r === -1) gcStats.skipped++;
      else gcStats.disabled++;
      return r;
    } finally {
      gcRunning = false;
    }
  };
  const scheduleGc = () => {
    if (gcTimer) return;
    const ex = getExports();
    if (typeof ex.ruu_gc !== 'function' || typeof ex.ruu_gc_pressure !== 'function' || ex.ruu_gc_pressure() < 65536) return;
    gcTimer = setTimeout(() => {
      gcTimer = 0;
      try { runGc(); } catch (e) { report('gc', e); }
    }, 0);
  };
  globalThis.__ruuGcRun = () => runGc();
  globalThis.__ruuGcStats = gcStats;
  globalThis.__ruuGcTest = (m) => {
    const ex = getExports();
    if (typeof ex.ruu_gc_test !== 'function') return false;
    gcHostTest = m | 0;
    ex.ruu_gc_test(m | 0);
    return true;
  };
  globalThis.__ruuGcRoots = () => typeof getExports().ruu_gc_test === 'function' ? rootValues() : [];
  const out = {};
  for (const ent of manifest) {
    out[ent.name] = (...a) => {
      // The module appends its call site to every import call: file pointer, line, column.
      const where = { file: a[a.length - 3], line: a[a.length - 2], col: a[a.length - 1] };
      const fn = Object.hasOwn(host, ent.name) ? host[ent.name] : undefined;
      // The wrapper traps as soon as this import returns, so the value it returns is never used.
      if (typeof fn !== 'function') { fail(ent.name, 'missing host function', where); return 0; }
      const args = ent.params.map((t, i) => {
        const v = a[i];
        if(t.startsWith('callback:')){
          const cb=(...incoming)=>{let entered=false;const ex=getExports(),sp=ex.__stack_pointer,sp0=sp?sp.value:0,d0=ex.ruu_rt_depth_get?ex.ruu_rt_depth_get():0;try{
            const kinds=t.slice(9)==='unit'?[]:t.slice(9).split(',');
            const valid=(x,k)=>k==='string'?typeof x==='string'&&!x.includes('\0')&&!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(x):k==='bool'?typeof x==='boolean':k==='float64'?typeof x==='number'&&Number.isFinite(x):typeof x==='number'&&Number.isInteger(x)&&x>=-2147483648&&x<=2147483647;
            if(incoming.length!==kinds.length||incoming.some((x,k)=>!valid(x,kinds[k])))throw new Error('invalid callback input');
            const args=incoming.map((x,k)=>kinds[k]==='string'?putStr(x):kinds[k]==='bool'?(x?1:0):x);
            entered=true;
            getExports()['ruu_callback_'+(kinds.join('_')||'unit')](v,...args);
            entered=false;
            scheduleGc();
          }catch(e){
            if(sp)sp.value=sp0;if(ex.ruu_rt_depth_set)ex.ruu_rt_depth_set(d0); // a trap unwinds without restoring the shadow stack: put it back
            if(entered&&typeof getExports().ruu_gc_leave==='function')getExports().ruu_gc_leave();
            report(ent.name,e);
          }};
          const reg={v:v>>>0,ref:new WeakRef(cb)};
          cbReg.add(reg);
          if(cbFin)cbFin.register(cb,reg);
          return cb;
        }
        switch (t) {
          case 'bool': return v !== 0;
          case 'int32': return v | 0;
          case 'uint32': return v >>> 0;
          case 'int64': return BigInt.asIntN(64, BigInt(v));
          case 'float64': return v;
          case 'string': return cstr(v);
          case 'bytes': return getBytes(v);
          case 'callback:unit': return () => { try { getExports().ruu_cb0(v); } catch (e) { report(ent.name, e); } };
          case 'callback:string': return (s) => { try { getExports().ruu_cb1(v, putStr(String(s))); } catch (e) { report(ent.name, e); } };
          case 'callback:float64': return (x) => { try { getExports().ruu_cbf(v, Number(x)); } catch (e) { report(ent.name, e); } };
          default: return fail(ent.name, 'unknown parameter type ' + t);
        }
      });
      const r = fn.apply(host, args);
      let out;
      switch (ent.ret) {
        case 'unit': out = undefined; break;
        case 'bool': out = r ? 1 : 0; break;
        case 'int32': case 'uint32': if (typeof r !== 'number' || !Number.isInteger(r)) fail(ent.name, 'returned a non-integer'); out = r | 0; break;
        case 'int64': out = BigInt.asIntN(64, BigInt(r)); break;
        case 'float64': if (typeof r !== 'number' || !Number.isFinite(r)) fail(ent.name, 'returned a non-finite float64'); out = r; break;
        case 'string': if (typeof r !== 'string') fail(ent.name, 'returned a non-string'); out = putStr(r); break;
        case 'bytes': if (!(r instanceof Uint8Array)) fail(ent.name, 'returned a non-bytes'); out = putBytes(r); break;
        default: fail(ent.name, 'unknown result type ' + ent.ret);
      }
      scheduleGc();
      return out;
    };
  }
  return out;
}
