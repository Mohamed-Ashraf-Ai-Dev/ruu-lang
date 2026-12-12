// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// zip: gzip, zlib, raw deflate and zip archives, on the vendored miniz (public domain).
//
// The engine is a native C library: it runs on the llvm backend (host and Android targets) and on
// the wasm backend (wasm32-wasi), so on the interpreter and the js backend these names exist so a
// program typechecks and reports a stable error instead of a missing name - the same shape
// std/sqlite.js uses for SQLite.
//
//   mz::gzip(bytes, level) -> Result<bytes>     gzip container, level 0-10 (0 stores, 6 default)
//   mz::gunzip(bytes) -> Result<bytes>          a gzip OR zlib container: the header decides
//   mz::zlib(bytes, level) -> Result<bytes>     zlib container
//   mz::deflate(bytes, level) -> Result<bytes>  raw deflate
//   mz::inflate(bytes) -> Result<bytes>         raw deflate in
//   mz::open(bytes) -> Result<int64>            a zip archive held as bytes
//   mz::count/name/size/find/read/close(h, ...) the archive's directory and entries
//   mz::create() -> Result<int64>               an archive being built
//   mz::add(h, name, bytes) -> Result<int64>
//   mz::finish(h) -> Result<bytes>              the archive's bytes
//   mz::abort(h) -> int64
//
// A program calls zip::gzip and friends (compiler/stdruu/zip.ruu), which default the level and
// turn the codes into Results.
import { BadArg, safe } from './values.js';

const native = () => { throw new BadArg('zip::unsupported_backend', 'zip:: needs the llvm or wasm backend (miniz is a native C library there; the interpreter and the js backend have no miniz)'); };

export function register(reg) {
  reg.define('mz::gzip', 2, safe(native));
  reg.define('mz::gunzip', 1, safe(native));
  reg.define('mz::zlib', 2, safe(native));
  reg.define('mz::deflate', 2, safe(native));
  reg.define('mz::inflate', 1, safe(native));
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
