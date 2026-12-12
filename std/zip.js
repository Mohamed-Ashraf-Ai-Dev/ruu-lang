// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// zip: gzip, zlib, raw deflate and zip archives, on the vendored miniz (public domain).
//
// The five stream functions (gzip, gunzip, zlib, deflate, inflate) work on all four backends: the
// llvm backend (host and Android targets) and the wasm backend (wasm32-wasi) run the vendored
// miniz, and the interpreter and the js backend run node's zlib, which is a different encoder of
// the same format - either reads the other's output, and neither's compressed bytes are compared
// against the other's. The archive functions (open, count, read, archive) are miniz's central-
// directory reader and writer, so those answer Err(zip::unsupported_backend) here.
//
//   mz::gzip(bytes, level) -> Result<bytes>     gzip container, level 0-10 (0 stores, 6 default)
//   mz::gunzip(bytes) -> Result<bytes>          a gzip OR zlib container: the header decides
//   mz::zlib(bytes, level) -> Result<bytes>     zlib container
//   mz::deflate(bytes, level) -> Result<bytes>  raw deflate
//   mz::inflate(bytes) -> Result<bytes>         raw deflate in
//   mz::crc32(bytes) -> int64                   the checksum a gzip trailer carries
//   mz::adler32(bytes) -> int64                 the checksum a zlib header carries
//   mz::open(bytes) -> Result<int64>            a zip archive held as bytes
//   mz::count/name/size/find/read/close(h, ...) the archive's directory and entries
//   mz::create() -> Result<int64>               an archive being built
//   mz::add(h, name, bytes) -> Result<int64>
//   mz::finish(h) -> Result<bytes>              the archive's bytes
//   mz::abort(h) -> int64
//
// A program calls zip::gzip and friends (compiler/stdruu/zip.ruu), which default the level and
// turn the codes into Results.
import { BadArg, safe, ok, err } from './values.js';
import * as zlib from 'node:zlib';

// The five stream functions run here on node's zlib, which is a real deflate implementation: the
// bytes it produces are not byte-identical to miniz's (different encoders, same format - either
// reads the other's output), so no test compares compressed bytes across that line. The archive
// calls below answer Err(zip::unsupported_backend): a zip central directory is miniz's reader and
// there is none here.
const bytesOf = (v, what) => {
  if (!(v instanceof Uint8Array)) throw new BadArg('std::bad_arg', `${what} must be a bytes value`);
  return v;
};
const levelOf = (v) => {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || n > 10) throw new BadArg('zip::bad_arg', 'the level is 0 to 10 (0 stores, 6 is the default, 9 the best)');
  return n > 9 ? 9 : n; // node's zlib stops at 9; miniz has a 10th setting and the native backends use it
};
const codeOf = (e, fallback) => {
  const c = String((e && e.code) || '');
  if (c === 'Z_BUF_ERROR') return 'zip::truncated';
  if (c === 'Z_DATA_ERROR') return 'zip::bad_data';
  return fallback;
};
const wrap = (fn, fallback) => (...args) => {
  try {
    return ok(new Uint8Array(fn(...args)));
  } catch (e) {
    if (e instanceof BadArg) throw e;
    throw new BadArg(codeOf(e, fallback), `${fallback}: ${e && e.message ? e.message : String(e)}`);
  }
};
const native = () => { throw new BadArg('zip::unsupported_backend', 'zip archives need the llvm or wasm backend (miniz reads and writes them there); the interpreter and the js backend have the stream functions only'); };
const gzip = wrap((d, l) => zlib.gzipSync(d, { level: l }), 'zip::gzip');
const zlibWrap = wrap((d, l) => zlib.deflateSync(d, { level: l }), 'zip::zlib');
const deflate = wrap((d, l) => zlib.deflateRawSync(d, { level: l }), 'zip::deflate');
const inflate = wrap((d) => zlib.inflateRawSync(d), 'zip::inflate');
// gzip OR zlib: node will not sniff, so both are tried.
const gunzip = (b) => {
  const d = bytesOf(b, 'data');
  if (d.length === 0) throw new BadArg('zip::bad_data', 'there is no compressed data in an empty value');
  try {
    return ok(new Uint8Array(zlib.gunzipSync(d)));
  } catch (e) {
    if (String((e && e.code) || '') === 'Z_BUF_ERROR') throw new BadArg('zip::truncated', 'the gzip stream ends before its trailer (truncated)');
  }
  try {
    return ok(new Uint8Array(zlib.inflateSync(d)));
  } catch (e) {
    throw new BadArg(codeOf(e, 'zip::bad_data'), `the data is not a valid gzip or zlib stream: ${e && e.message ? e.message : String(e)}`);
  }
};

// crc32 (IEEE 802.3, the polynomial a gzip trailer carries) and adler32 (the one a zlib header
// carries). Both are fixed by their specification, so this table and miniz's C agree bit for bit -
// there is no encoder freedom here, which is what makes them comparable across backends.
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[i] = c >>> 0;
  }
  return t;
})();
export function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
export function adler32(buf) {
  let a = 1, b = 0;
  for (let i = 0; i < buf.length; i++) {
    a = (a + buf[i]) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

export function register(reg) {
  reg.define('mz::gzip', 2, safe((b, l) => gzip(bytesOf(b, 'data'), levelOf(l))));
  reg.define('mz::gunzip', 1, safe((b) => gunzip(b)));
  reg.define('mz::zlib', 2, safe((b, l) => zlibWrap(bytesOf(b, 'data'), levelOf(l))));
  reg.define('mz::deflate', 2, safe((b, l) => deflate(bytesOf(b, 'data'), levelOf(l))));
  reg.define('mz::inflate', 1, safe((b) => inflate(bytesOf(b, 'data'))));
  reg.define('mz::crc32', 1, safe((b) => BigInt(crc32(bytesOf(b, 'data')))));
  reg.define('mz::adler32', 1, safe((b) => BigInt(adler32(bytesOf(b, 'data')))));
  reg.define('mz::open', 1, safe(native));
  reg.define('mz::count', 1, safe(native));
  reg.define('mz::name', 2, safe(native));
  reg.define('mz::size', 2, safe(native));
  reg.define('mz::find', 2, safe(native));
  reg.define('mz::read', 2, safe(native));
  reg.define('mz::close', 1, safe(native));
  reg.define('mz::create', 0, safe(native));
  reg.define('mz::add', 3, safe(native));
  reg.define('mz::finish', 1, safe(native));
  reg.define('mz::abort', 1, safe(native));
}
