// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// Type signatures of the built-in standard library functions. Implementations are in std/.
//
// The tables below are the signatures the checker needs before it has run any of the
// code. The implementations can also arrive at run time: std/registry.js lists modules,
// each module exports register(reg) and calls reg.define(name, arity, fn). Loading that
// is optional on purpose - a checkout without std/ still compiles and runs - so a missing
// or broken module is reported as a problem, never thrown.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { prim, opt } from '../types/types.js';
import * as ty from '../types/types.js';

const sid = prim('secure_id'), proof = prim('proof'), verified = prim('verified');
const bytes = prim('bytes'), secret = prim('secret'), str = prim('string');
const u32 = prim('uint32'), bool = prim('bool'), u64 = prim('uint64');

const CRYPTO = {
  'crypto::utf8': { params: [str], ret: bytes },
  'crypto::from_hex': { params: [str], ret: bytes },
  'crypto::to_hex': { params: [bytes], ret: str },
  'crypto::sha256': { params: [bytes], ret: bytes },
  'crypto::sha512': { params: [bytes], ret: bytes },
  'crypto::sha3_256': { params: [bytes], ret: bytes },
  'crypto::blake2b': { params: [bytes], ret: bytes },
  'crypto::hmac_sha256': { params: [secret, bytes], ret: bytes },
  'crypto::hkdf_sha256': { params: [secret, bytes, bytes, u32], ret: secret },
  'crypto::argon2id': { params: [secret, bytes, u32, u32, u32, u32], ret: secret },
  'crypto::random_bytes': { params: [u32], ret: bytes },
  'crypto::random_secret': { params: [u32], ret: secret },
  'crypto::prove': { params: [secret, str, bytes], ret: proof },
  'crypto::verify_proof': { params: [bytes, str, proof], ret: opt(verified) },
  'crypto::verified_payload': { params: [verified], ret: bytes },
  'crypto::proof_to_bytes': { params: [proof], ret: bytes },
  'crypto::proof_from_bytes': { params: [bytes], ret: opt(proof) },
  'crypto::secure_id': { params: [], ret: sid },
  'crypto::secure_id_parse': { params: [str], ret: opt(sid) },
  'crypto::secret_from_bytes': { params: [bytes], ret: secret },
  'crypto::secret_copy': { params: [secret], ret: secret },
  'crypto::secret_eq': { params: [secret, secret], ret: bool },
  'crypto::secret_len': { params: [secret], ret: u64 },
  'crypto::reveal': { params: [secret], ret: bytes }, // only legal inside `unsafe`
  'crypto::aead_seal': { params: [secret, bytes, bytes, bytes], ret: bytes },
  'crypto::aead_open': { params: [secret, bytes, bytes, bytes], ret: opt(bytes) },
  'crypto::aes_gcm_seal': { params: [secret, bytes, bytes, bytes], ret: bytes },
  'crypto::aes_gcm_open': { params: [secret, bytes, bytes, bytes], ret: opt(bytes) },
  'crypto::ed25519_generate': { params: [], ret: secret },
  'crypto::ed25519_public': { params: [secret], ret: bytes },
  'crypto::ed25519_sign': { params: [secret, bytes], ret: bytes },
  'crypto::ed25519_verify': { params: [bytes, bytes, bytes], ret: bool },
};

// Splits `Vec<string>, int64` into its top-level parts, so a nested signature type can be
// parsed one argument at a time.
export function splitTypeArgs(src) {
  const out = [];
  let depth = 0, start = 0;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === '<' || c === '(' || c === '[') depth++;
    else if (c === '>' || c === ')' || c === ']') depth--;
    else if (c === ',' && depth === 0) { out.push(src.slice(start, i).trim()); start = i + 1; }
  }
  const last = src.slice(start).trim();
  if (last) out.push(last);
  return out;
}

// A signature names its generic instances the way the checker spells them: `Result<int64>`.
// A bare string is not a type the checker can match on, so it is turned into a real
// instantiation here, which registers the instance in the checker's tables with its kind.
// That is what makes `match string::parse_int(s) { Result::Ok(n) => ... }` work.
export function stdTypeFor(checker, t) {
  if (!t || typeof t !== 'object') return t;
  if (t.k === 'ref') return ty.ref(t.mut, stdTypeFor(checker, t.inner));
  if (t.k === 'opt') return ty.opt(stdTypeFor(checker, t.inner));
  if (t.k === 'array') return ty.array(stdTypeFor(checker, t.elem));
  if (t.k === 'named' && typeof t.name === 'string' && t.name.includes('<')) {
    const base = t.name.slice(0, t.name.indexOf('<'));
    const g = checker.genericTypes?.get(base);
    if (g && typeof checker.instantiateType === 'function' && parseStdType) {
      const inner = t.name.slice(t.name.indexOf('<') + 1, -1);
      const args = splitTypeArgs(inner).map((src) => stdTypeFor(checker, parseStdType(src)));
      const inst = checker.instantiateType(g, args, { line: 0, col: 0 });
      if (inst && inst.k === 'named') return inst;
    }
  }
  return t;
}

// The signatures of the modules in std/, merged over the crypto table. std/ is optional,
// so a checkout without it still has the crypto natives and nothing else. A file that is
// there but cannot be loaded is reported, not swallowed: silently dropping it would strip
// every non-crypto signature from the checker and turn the cause into a pile of unknown
// function errors.
export async function loadStdSignatures(url = new URL('../../std/signatures.js', import.meta.url)) {
  const path = fileURLToPath(url);
  if (!existsSync(path)) return { types: {}, parseType: null, problem: null };
  let mod;
  try {
    mod = await import(url.href);
  } catch (e) {
    return { types: {}, parseType: null, problem: `std/signatures.js is present but could not be loaded: ${e?.message ?? e}` };
  }
  if (!mod.STD_TYPES || typeof mod.STD_TYPES !== 'object') {
    return { types: {}, parseType: null, problem: 'std/signatures.js is present but does not export a STD_TYPES object' };
  }
  return { types: mod.STD_TYPES, parseType: typeof mod.parseType === 'function' ? mod.parseType : null, problem: null };
}

const signatures = await loadStdSignatures();
const extra = signatures.types;
const parseStdType = signatures.parseType;

// Set when std/signatures.js is present but broken; the checker reports it once, with the
// prelude's own problem, the first time it checks a program.
export const SIGNATURES_PROBLEM = signatures.problem;
export const stdParseType = (src) => parseStdType(src);
export const STD = { ...CRYPTO, ...(extra ?? {}) };

// ---- the dynamic side ----

// A registry is the object handed to std modules. `define` is deliberately strict: a
// module that gets the shape wrong hears about it at load time instead of producing a
// native that fails later, deep inside a program.
export function createRegistry() {
  const fns = new Map();
  return {
    fns,
    define(name, arity, fn) {
      if (typeof name !== 'string' || name.length === 0) throw new Error('registry.define: name must be a non-empty string');
      if (!Number.isInteger(arity) || arity < 0) throw new Error(`registry.define('${name}'): arity must be a non-negative integer`);
      if (typeof fn !== 'function') throw new Error(`registry.define('${name}'): the implementation must be a function`);
      fns.set(name, { arity, fn });
    },
  };
}

// Loads std/registry.js and every module it lists. `root` is the std/ directory; tests
// pass their own. Returns the registry and a list of things that went wrong, which the
// caller may print but must not treat as fatal.
export async function loadStdRegistry(root = new URL('../../std/', import.meta.url)) {
  const registry = createRegistry();
  const problems = [];
  let mod;
  try {
    mod = await import(new URL('registry.js', root).href);
  } catch (e) {
    if (e && e.code === 'ERR_MODULE_NOT_FOUND') {
      return { registry, problems: ['std/registry.js is not present; no extra modules loaded'] };
    }
    return { registry, problems: [`std/registry.js could not be loaded: ${e.message}`] };
  }
  const list = mod.default ?? mod.modules;
  if (!Array.isArray(list)) {
    return { registry, problems: ['std/registry.js does not export an array of module specifiers'] };
  }
  for (const spec of list) {
    if (typeof spec !== 'string') { problems.push(`std/registry.js lists a ${typeof spec} instead of a module specifier`); continue; }
    try {
      const m = await import(new URL(spec, root).href);
      if (typeof m.register !== 'function') { problems.push(`std/${spec} does not export register(reg)`); continue; }
      m.register(registry);
    } catch (e) {
      problems.push(`std/${spec} failed to register: ${e.message}`);
    }
  }
  return { registry, problems };
}

// The registry loaded once per process, for code that wants natives without awaiting.
let cached = null;

export function stdRegistry() {
  if (!cached) cached = loadStdRegistry();
  return cached;
}

export function nativeFor(name) {
  const entry = cached?.registry?.fns?.get(name);
  return entry ? entry.fn : null;
}
