// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// collections: helpers over Vec<T>, plus two small ordered collections.
//
// Vec helpers never mutate their argument: they return a new Vec, so a caller
// that wants in-place behaviour can assign the result back. Element order is the
// order of the argument unless the function name says otherwise.
//
// Map uses a persistent AVL tree: updates share untouched branches, and lookup
// and insertion take O(log n). Its public keys/values fields materialize sorted
// vectors when read. StrMap and StrSet still use sorted parallel vectors.
//
//   Map    = { $s: 'Map',    f: { keys: Vec<string>, values: Vec<int64> } }  keys sorted, unique
//   StrSet = { $s: 'StrSet', f: { items: Vec<string> } }                     items sorted, unique

import { BadArg, safe, ok, index, int64, vecItems, isDec, decAlign, deepEqual } from './values.js';

const num = (v, what) => int64(v, 'std::bad_arg', what);

function callFn(f, args) {
  if (f && typeof f === 'object' && typeof f.$fn === 'function') return f.$fn(args);
  if (typeof f === 'function') return f(args);
  throw new BadArg('std::bad_arg', 'expected a function value');
}

function cloneVal(v) {
  if (v?.$s === 'Map' && typeof v.$mapClone === 'function') { const m=v.$mapClone(); if(m)return m; }
  if (v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map(cloneVal);
  if (v.$vec) return { $vec: v.$vec.map(cloneVal) };
  if (v.$s || v.f) { const f = {}; for (const k of Object.keys(v.f ?? {})) f[k] = cloneVal(v.f[k]); return { ...v, f }; }
  if (v.$e) return { ...v, vals: v.vals.map(cloneVal) };
  if (v.$t) return { ...v, $t: v.$t.map(cloneVal) };
  return v;
}

function toVec(items) {
  return { $vec: items };
}

// ------------------------------------------------------------------ sorting

const cmpInt = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const cmpStr = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

function sortInts(items) {
  const out = items.map((v, i) => {
    if (typeof v !== 'bigint') throw new BadArg('std::bad_arg', `element ${i} is not an integer`);
    return v;
  });
  out.sort(cmpInt);
  return out;
}

function sortStrings(items) {
  const out = items.map((v, i) => {
    if (typeof v !== 'string') throw new BadArg('std::bad_arg', `element ${i} is not a string`);
    return v;
  });
  out.sort(cmpStr);
  return out;
}

function sortDecimals(items) {
  const out = items.map((v, i) => {
    if (!isDec(v)) throw new BadArg('std::bad_arg', `element ${i} is not a decimal`);
    return v;
  });
  out.sort((a, b) => {
    const [x, y] = decAlign(a, b);
    return cmpInt(x, y);
  });
  return out;
}

function uniqueSorted(items) {
  const out = [];
  for (const v of items) if (!out.length || !deepEqual(out[out.length - 1], v)) out.push(v);
  return out;
}

// --------------------------------------------------------------- map / set

const isMap = (v) => !!v && typeof v === 'object' && v.$s === 'Map' && v.f && v.f.keys && v.f.values;
const isSet = (v) => !!v && typeof v === 'object' && v.$s === 'StrSet' && v.f && v.f.items;

function mapOf(keys, values) {
  let root=null;for(let i=0;i<keys.length;i++)root=mput(root,keys[i],values[i]);
  return mapTree(root);
}

// Persistent AVL nodes share untouched subtrees. Public fields materialize on access,
// so code that edits Map.keys/values still gets an ordinary independent struct value.
const mapRoots = new WeakMap();
const mh = n => n ? n.h : 0;
const mn = n => n ? n.n : 0;
function mnode(k, v, l = null, r = null) { return { k, v, l, r, h: 1 + Math.max(mh(l), mh(r)), n: 1 + mn(l) + mn(r) }; }
function mbalance(k, v, l, r) {
  if (mh(l) > mh(r) + 1) {
    if (mh(l.l) < mh(l.r)) { const q = l.r; l = mnode(q.k, q.v, mnode(l.k,l.v,l.l,q.l),q.r); }
    return mnode(l.k,l.v,l.l,mnode(k,v,l.r,r));
  }
  if (mh(r) > mh(l) + 1) {
    if (mh(r.r) < mh(r.l)) { const q = r.l; r = mnode(q.k,q.v,q.l,mnode(r.k,r.v,q.r,r.r)); }
    return mnode(r.k,r.v,mnode(k,v,l,r.l),r.r);
  }
  return mnode(k,v,l,r);
}
function mput(n,k,v) {
  if (!n) return mnode(k,v);
  if (k === n.k) return mnode(k,v,n.l,n.r);
  return k < n.k ? mbalance(n.k,n.v,mput(n.l,k,v),n.r) : mbalance(n.k,n.v,n.l,mput(n.r,k,v));
}
function mfind(n,k) { while(n) { if(k===n.k)return n; n=k<n.k?n.l:n.r; } return null; }
function mremove(n,k) {
  if(!n)return null;
  if(k<n.k)return mbalance(n.k,n.v,mremove(n.l,k),n.r);
  if(k>n.k)return mbalance(n.k,n.v,n.l,mremove(n.r,k));
  if(!n.l)return n.r; if(!n.r)return n.l;
  let s=n.r;while(s.l)s=s.l;
  return mbalance(s.k,s.v,n.l,mremove(n.r,s.k));
}
function mentries(n, keys=[], values=[]) {
  if(n){mentries(n.l,keys,values);keys.push(n.k);values.push(n.v);mentries(n.r,keys,values);}
  return [keys,values];
}
// Reuse accessor descriptors rather than allocating closures for every update/copy.
const mapOwners = new WeakMap();
function materializeMap(fields) {
  const m=mapOwners.get(fields), root=mapRoots.get(m);
  const [keys,values]=mentries(root); mapRoots.delete(m);mapOwners.delete(fields);
  Object.defineProperties(fields,{keys:{value:{$vec:keys},writable:true,enumerable:true,configurable:true},values:{value:{$vec:values},writable:true,enumerable:true,configurable:true}});
}
const mapFields = {};
for(const field of ['keys','values'])mapFields[field]={enumerable:true,configurable:true,get(){materializeMap(this);return this[field];},set(v){materializeMap(this);this[field]=v;}};
function cloneMapTree() { return mapRoots.has(this)?mapTree(mapRoots.get(this)):undefined; }
const mapCloneDescriptor={value:cloneMapTree};
function mapTree(root) {
  const fields=Object.defineProperties({},mapFields),m={$s:'Map',f:fields};
  mapRoots.set(m,root);mapOwners.set(fields,m);
  Object.defineProperty(m,'$mapClone',mapCloneDescriptor);
  return m;
}
function mapRoot(m) {
  if(mapRoots.has(m))return mapRoots.get(m);
  const [keys,values]=mapParts(m);let root=null;
  for(let i=0;i<keys.length;i++)root=mput(root,keys[i],values[i]);
  return root;
}
function mapLookup(m,k) {
  if(typeof k!=='string')throw new BadArg('std::bad_arg','Map keys must be strings');
  return mfind(mapRoot(m),k);
}
function mapRemove(m,k) {
  if(typeof k!=='string')throw new BadArg('std::bad_arg','Map keys must be strings');
  return mapTree(mremove(mapRoot(m),k));
}

function mapParts(m) {
  if (mapRoots.has(m)) return mentries(mapRoots.get(m));
  if (!isMap(m)) throw new BadArg('std::bad_arg', 'expected a Map');
  const keys = vecItems(m.f.keys), values = vecItems(m.f.values);
  if (keys.length !== values.length) throw new BadArg('std::corrupt_value', 'Map keys and values disagree in length');
  for (const k of keys) if (typeof k !== 'string') throw new BadArg('std::corrupt_value', 'Map keys must be strings');
  for (const v of values) if (typeof v !== 'bigint') throw new BadArg('std::corrupt_value', 'Map values must be integers');
  return [keys, values];
}

function search(keys, key) {
  let lo = 0, hi = keys.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const c = cmpStr(keys[mid], key);
    if (c === 0) return mid;
    if (c < 0) lo = mid + 1; else hi = mid - 1;
  }
  return -lo - 1; // -(insertion point) - 1
}

function mapSet(m, key, value) {
  if (typeof key !== 'string') throw new BadArg('std::bad_arg', 'Map keys must be strings');
  return mapTree(mput(mapRoot(m), key, num(value, 'value')));
}

// ---- StrMap: string keys, string values, ordered by key (the Map's twin for text) ----
const isSMap = (v) => !!v && typeof v === 'object' && v.$s === 'StrMap' && v.f && v.f.keys && v.f.values;
const smapOf = (keys, values) => ({ $s: 'StrMap', f: { keys: { $vec: keys }, values: { $vec: values } } });
function smapParts(m) {
  if (!isSMap(m)) throw new BadArg('std::bad_arg', 'expected a StrMap');
  const keys = vecItems(m.f.keys), values = vecItems(m.f.values);
  if (keys.length !== values.length) throw new BadArg('std::corrupt_value', 'StrMap keys and values disagree in length');
  for (const k of keys) if (typeof k !== 'string') throw new BadArg('std::corrupt_value', 'StrMap keys must be strings');
  for (const v of values) if (typeof v !== 'string') throw new BadArg('std::corrupt_value', 'StrMap values must be strings');
  // Lookup is a binary search, so an unsorted or duplicated key list is a corrupt value,
  // never a silent miss. Build a StrMap with smap_new/smap_set, not a struct literal.
  for (let i = 1; i < keys.length; i++) {
    if (cmpStr(keys[i - 1], keys[i]) >= 0) throw new BadArg('std::corrupt_value', 'StrMap keys are not sorted and unique: build a StrMap with collections::smap_set, not a struct literal');
  }
  return [keys, values];
}
function smapSet(m, key, value) {
  const [keys, values] = smapParts(m);
  if (typeof key !== 'string') throw new BadArg('std::bad_arg', 'StrMap keys must be strings');
  if (typeof value !== 'string') throw new BadArg('std::bad_arg', 'StrMap values must be strings');
  const k = keys.slice(), vals = values.slice();
  const at = search(k, key);
  if (at >= 0) { vals[at] = value; return smapOf(k, vals); }
  const i = -at - 1;
  k.splice(i, 0, key);
  vals.splice(i, 0, value);
  return smapOf(k, vals);
}
function smapKey(k) {
  if (typeof k !== 'string') throw new BadArg('std::bad_arg', 'StrMap keys must be strings');
  return k;
}

function setParts(s) {
  if (!isSet(s)) throw new BadArg('std::bad_arg', 'expected a StrSet');
  const items = vecItems(s.f.items);
  for (const x of items) if (typeof x !== 'string') throw new BadArg('std::corrupt_value', 'StrSet items must be strings');
  // Binary search needs the items sorted and unique; a struct literal can break that.
  for (let i = 1; i < items.length; i++) {
    if (cmpStr(items[i - 1], items[i]) >= 0) throw new BadArg('std::corrupt_value', 'StrSet items are not sorted and unique: build a StrSet with collections::set_add, not a struct literal');
  }
  return items;
}

function setAdd(s, x) {
  const items = setParts(s);
  if (typeof x !== 'string') throw new BadArg('std::bad_arg', 'StrSet items must be strings');
  const at = search(items, x);
  if (at >= 0) return s;
  const out = items.slice();
  out.splice(-at - 1, 0, x);
  return { $s: 'StrSet', f: { items: { $vec: out } } };
}

export function register(reg) {
  // ---- Vec<T> helpers ----
  reg.define('collections::len', 1, safe((v) => BigInt(vecItems(v).length)));
  reg.define('collections::is_empty', 1, safe((v) => vecItems(v).length === 0));
  reg.define('collections::get', 2, safe((v, i) => {
    const items = vecItems(v);
    const at = index(i);
    if (at >= items.length) throw new BadArg('std::out_of_range', `index ${at} is out of range for length ${items.length}`);
    return ok(items[at]);
  }));
  reg.define('collections::slice', 3, safe((v, start, end) => {
    const items = vecItems(v);
    const lo = index(start, 'start');
    const hi = index(end, 'end');
    if (lo > hi) throw new BadArg('std::out_of_range', `start ${lo} is after end ${hi}`);
    if (hi > items.length) throw new BadArg('std::out_of_range', `end ${hi} is past the end of the vector (${items.length})`);
    return ok(toVec(items.slice(lo, hi)));
  }));
  // map and filter take a function value: a closure from the interpreter is { $fn }, a named
  // function is a plain function of an argument array. Elements are cloned in, so a
  // function that returns its argument does not alias the source vector. A trap or error
  // raised inside the function propagates; it is not turned into an Err.
  reg.define('collections::map', 2, (v, f) => toVec(vecItems(v).map((x) => callFn(f, [cloneVal(x)]))));
  reg.define('collections::filter', 2, (v, f) => toVec(vecItems(v).filter((x) => {
    const keep = callFn(f, [cloneVal(x)]);
    if (typeof keep !== 'boolean') throw new BadArg('std::bad_arg', 'filter needs a function that returns bool');
    return keep;
  }).map(cloneVal)));
  reg.define('collections::concat', 2, safe((a, b) => toVec([...vecItems(a), ...vecItems(b)])));
  reg.define('collections::reverse', 1, safe((v) => toVec(vecItems(v).slice().reverse())));
  reg.define('collections::contains_int', 2, safe((v, x) => {
    const want = num(x);
    return vecItems(v).some((e) => e === want);
  }));
  reg.define('collections::contains_string', 2, safe((v, x) => {
    if (typeof x !== 'string') throw new BadArg('std::bad_arg', 'value must be a string');
    return vecItems(v).some((e) => e === x);
  }));
  reg.define('collections::index_of_int', 2, safe((v, x) => {
    const want = num(x);
    const at = vecItems(v).findIndex((e) => e === want);
    return at < 0 ? null : BigInt(at);
  }));
  reg.define('collections::index_of_string', 2, safe((v, x) => {
    if (typeof x !== 'string') throw new BadArg('std::bad_arg', 'value must be a string');
    const at = vecItems(v).findIndex((e) => e === x);
    return at < 0 ? null : BigInt(at);
  }));
  reg.define('collections::sort_int', 1, safe((v) => toVec(sortInts(vecItems(v)))));
  reg.define('collections::sort_string', 1, safe((v) => toVec(sortStrings(vecItems(v)))));
  reg.define('collections::sort_decimal', 1, safe((v) => toVec(sortDecimals(vecItems(v)))));
  reg.define('collections::unique_int', 1, safe((v) => toVec(uniqueSorted(sortInts(vecItems(v))))));
  reg.define('collections::unique_string', 1, safe((v) => toVec(uniqueSorted(sortStrings(vecItems(v))))));
  reg.define('collections::sum_int', 1, safe((v) => {
    let acc = 0n;
    for (const e of vecItems(v)) {
      acc += num(e);
      if (acc < -9223372036854775808n || acc > 9223372036854775807n) {
        throw new BadArg('std::overflow', 'sum overflows int64');
      }
    }
    return ok(acc);
  }));
  reg.define('collections::min_int', 1, safe((v) => {
    const items = vecItems(v);
    if (!items.length) return null;
    return sortInts(items)[0];
  }));
  reg.define('collections::max_int', 1, safe((v) => {
    const items = vecItems(v);
    if (!items.length) return null;
    const s = sortInts(items);
    return s[s.length - 1];
  }));
  reg.define('collections::count_int', 2, safe((v, x) => {
    const want = num(x);
    return BigInt(vecItems(v).filter((e) => e === want).length);
  }));

  // ---- Map: string keys, int64 values, ordered by key ----
  reg.define('collections::map_new', 0, safe(() => mapOf([], [])));
  reg.define('collections::map_len', 1, safe((m) => BigInt(mn(mapRoot(m)))));
  reg.define('collections::map_set', 3, safe((m, k, v) => mapSet(m, k, v)));
  reg.define('collections::map_get', 2, safe((m, k) => {
    return mapLookup(m,k)?.v ?? null;
  }));
  reg.define('collections::map_has', 2, safe((m, k) => {
    return !!mapLookup(m,k);
  }));
  reg.define('collections::map_remove', 2, safe((m, k) => {
    return mapRemove(m,k);
  }));
  reg.define('collections::map_keys', 1, safe((m) => toVec(mapParts(m)[0].slice())));
  reg.define('collections::map_values', 1, safe((m) => toVec(mapParts(m)[1].slice())));
  reg.define('collections::map_pairs', 1, safe((m) => {
    const [keys, values] = mapParts(m);
    return toVec(keys.map((k, i) => ({ $t: [k, values[i]] })));
  }));
  reg.define('collections::map_merge', 2, safe((a, b) => {
    const [ak, av] = mapParts(a);
    const [bk, bv] = mapParts(b);
    let out = mapOf(ak.slice(), av.slice());
    for (let i = 0; i < bk.length; i++) out = mapSet(out, bk[i], bv[i]);
    return out;
  }));

  // ---- StrMap: string keys, string values ----
  reg.define('collections::smap_new', 0, safe(() => smapOf([], [])));
  reg.define('collections::smap_len', 1, safe((m) => BigInt(smapParts(m)[0].length)));
  reg.define('collections::smap_set', 3, safe((m, k, v) => smapSet(m, k, v)));
  reg.define('collections::smap_get', 2, safe((m, k) => {
    const [keys, values] = smapParts(m);
    const at = search(keys, smapKey(k));
    return at >= 0 ? values[at] : null;
  }));
  reg.define('collections::smap_has', 2, safe((m, k) => {
    const [keys] = smapParts(m);
    return search(keys, smapKey(k)) >= 0;
  }));
  reg.define('collections::smap_remove', 2, safe((m, k) => {
    const [keys, values] = smapParts(m);
    const at = search(keys, smapKey(k));
    if (at < 0) return m;
    const ks = keys.slice(), vs = values.slice();
    ks.splice(at, 1); vs.splice(at, 1);
    return smapOf(ks, vs);
  }));
  reg.define('collections::smap_keys', 1, safe((m) => toVec(smapParts(m)[0].slice())));
  reg.define('collections::smap_values', 1, safe((m) => toVec(smapParts(m)[1].slice())));
  reg.define('collections::smap_pairs', 1, safe((m) => {
    const [keys, values] = smapParts(m);
    return toVec(keys.map((k, i) => ({ $t: [k, values[i]] })));
  }));
  reg.define('collections::smap_merge', 2, safe((a, b) => {
    const [ak, av] = smapParts(a);
    const [bk, bv] = smapParts(b);
    let out = smapOf(ak.slice(), av.slice());
    for (let i = 0; i < bk.length; i++) out = smapSet(out, bk[i], bv[i]);
    return out;
  }));

  // ---- StrSet: an ordered set of strings ----
  reg.define('collections::set_new', 0, safe(() => ({ $s: 'StrSet', f: { items: { $vec: [] } } })));
  reg.define('collections::set_len', 1, safe((s) => BigInt(setParts(s).length)));
  reg.define('collections::set_add', 2, safe((s, x) => setAdd(s, x)));
  reg.define('collections::set_has', 2, safe((s, x) => {
    const items = setParts(s);
    if (typeof x !== 'string') throw new BadArg('std::bad_arg', 'StrSet items must be strings');
    return search(items, x) >= 0;
  }));
  reg.define('collections::set_remove', 2, safe((s, x) => {
    const items = setParts(s);
    if (typeof x !== 'string') throw new BadArg('std::bad_arg', 'StrSet items must be strings');
    const at = search(items, x);
    if (at < 0) return s;
    const out = items.slice();
    out.splice(at, 1);
    return { $s: 'StrSet', f: { items: { $vec: out } } };
  }));
  reg.define('collections::set_items', 1, safe((s) => toVec(setParts(s).slice())));
  reg.define('collections::set_union', 2, safe((a, b) => {
    let out = { $s: 'StrSet', f: { items: { $vec: setParts(a).slice() } } };
    for (const x of setParts(b)) out = setAdd(out, x);
    return out;
  }));
  reg.define('collections::set_intersect', 2, safe((a, b) => {
    const bi = setParts(b);
    return { $s: 'StrSet', f: { items: { $vec: setParts(a).filter((x) => search(bi, x) >= 0) } } };
  }));
  reg.define('collections::set_difference', 2, safe((a, b) => {
    const bi = setParts(b);
    return { $s: 'StrSet', f: { items: { $vec: setParts(a).filter((x) => search(bi, x) < 0) } } };
  }));
  reg.define('collections::set_is_subset', 2, safe((a, b) => {
    const bi = setParts(b);
    return setParts(a).every((x) => search(bi, x) >= 0);
  }));
}
