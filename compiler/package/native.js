// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// C libraries a project declares in its own ruu.json, built for the target and linked.
//
// This is the same path the vendored libraries already take - a per-target archive in a per-user
// cache, keyed by a hash of what goes into it, built with the same zig cc, refused with a message a
// person can act on - with one difference: the list comes from the project instead of from a
// hard-wired stbLink()/pcre2Link()/minizLink() function in the backend. Nothing new is invented here.
//
// The declaration (docs/NATIVE.md):
//
//   "native": {
//     "xxhash": {
//       "sources": ["xxhash.c"],
//       "include": ["."],
//       "files": {
//         "xxhash.c": { "url": "https://.../xxhash.c", "sha256": "..." },
//         "xxhash.h": { "url": "https://.../xxhash.h", "sha256": "..." }
//       }
//     }
//   }
//
// A file value may also be a plain relative path, which is the vendored case and needs no digest
// because the file is in the tree. A URL ALWAYS needs one: a build that fetches whatever the network
// hands it and calls it a dependency is a supply-chain hole with a nice manifest.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync, rmSync, statSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, dirname, isAbsolute } from 'node:path';
import { execFileSync } from 'node:child_process';
import { readManifest } from './manifest.js';
import { findProjectRoot } from './project.js';
import { BackendEnvironmentRefusal } from '../backend/errors.js';
import { fileURLToPath } from 'node:url';

// The bionic header set the vendored archives are built against (compiler/backend/vendor/bionic/include).
const BIONIC_INCLUDE = fileURLToPath(new URL('../backend/vendor/bionic/include/', import.meta.url));

// The same cache root the vendored archives use, in the same order, so a machine has one place to
// look, to fill, or to clear.
export function nativeCacheDirs() {
  const dirs = [];
  if (process.env.RUU_CACHE_DIR) dirs.push(process.env.RUU_CACHE_DIR);
  else if (process.env.XDG_CACHE_HOME) dirs.push(join(process.env.XDG_CACHE_HOME, 'ruu'));
  else if (homedir()) dirs.push(join(homedir(), '.cache', 'ruu'));
  dirs.push(join(tmpdir(), 'ruu-cache-' + (process.getuid ? process.getuid() : 'u')));
  return dirs;
}

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

// The cache key is a hash of the DECLARATION, not of the files on disk: a URL entry carries its
// digest in the manifest, so the key can be computed without fetching anything, and a changed
// declaration is a different directory rather than a stale archive. A path entry has no digest, so
// its bytes are read and hashed here - a vendored file that changed is a rebuild.
function cacheKey(lib, triple, projectDir) {
  const h = createHash('sha256');
  h.update('triple\0' + triple + '\0');
  // The build RECIPE is part of what the archive is, not just the declaration: an Android archive
  // built freestanding against the bionic headers is a different library from one that somehow
  // found another libc, so a changed recipe has to be a different cache directory rather than a
  // stale hit.
  h.update('recipe\0android-bionic-1\0');
  h.update('sources\0' + lib.sources.join('\0') + '\0');
  h.update('include\0' + lib.include.join('\0') + '\0');
  h.update('defines\0' + lib.defines.join('\0') + '\0');
  for (const name of Object.keys(lib.files).sort()) {
    const f = lib.files[name];
    if (f.kind === 'url') { h.update(`url\0${name}\0${f.url}\0${f.sha256}\0`); continue; }
    const path = join(projectDir, f.path);
    if (!existsSync(path)) throw refuse(lib.name, `the vendored file '${f.path}' is not in this project (${path})`);
    h.update(`path\0${name}\0${f.path}\0`);
    h.update(readFileSync(path));
  }
  return h.digest('hex').slice(0, 12);
}

function refuse(lib, why) {
  return new BackendEnvironmentRefusal('llvm', `C library '${lib}': ${why}`);
}

// Fetching is the one step that needs the network, and the compiler has no dependencies, so the
// download runs in a child node process with its own fetch: synchronous, no curl to find, no
// library to install. It writes to a temporary path and the caller verifies before anything reaches
// the cache.
// A 5xx, a 429 and a dropped connection are the network asking again, not an answer: a build that
// gave up on the first one failed on somebody else's load rather than on anything in this project.
// Three attempts with a growing pause, and a 4xx other than 429 is final - a moved URL or a typo does
// not improve by being asked twice.
const FETCH = `
import { writeFileSync } from 'node:fs';
const [url, out] = process.argv.slice(1);
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
let last = 'the download failed';
for (let attempt = 0; attempt < 3; attempt++) {
  if (attempt) await pause(1000 * attempt);
  try {
    const r = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(30000) });
    if (r.ok) { writeFileSync(out, Buffer.from(await r.arrayBuffer())); process.exit(0); }
    last = 'HTTP ' + r.status + ' ' + r.statusText;
    if (r.status < 500 && r.status !== 429) { console.error(last + ' (not retried: a 4xx is an answer)'); process.exit(3); }
  } catch (e) { last = String((e && e.message) || e); }
}
console.error(last + ' after 3 attempts');
process.exit(3);
`;

function fetchTo(url, out) {
  execFileSync(process.execPath, ['--input-type=module', '-e', FETCH, url, out], { stdio: ['ignore', 'pipe', 'pipe'], timeout: 150000 });
}

// One file of a library, in the cache directory: fetched and verified, or copied from the project.
// A digest that does not match is a refusal that prints both, and the temporary download is removed
// so the cache never holds the wrong bytes - not now, and not to satisfy a later build.
function materialise(lib, name, dir, projectDir) {
  const f = lib.files[name];
  const dest = join(dir, name);
  if (f.kind === 'path') {
    const from = join(projectDir, f.path);
    if (!existsSync(from)) throw refuse(lib.name, `the vendored file '${f.path}' is not in this project (${from})`);
    const bytes = readFileSync(from);
    if (!existsSync(dest) || sha256(readFileSync(dest)) !== sha256(bytes)) {
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, bytes);
    }
    return dest;
  }
  if (existsSync(dest) && sha256(readFileSync(dest)) === f.sha256) return dest;
  const tmp = `${dest}.${process.pid}.fetch`;
  try {
    fetchTo(f.url, tmp);
  } catch (e) {
    const why = (e.stderr ? String(e.stderr) : '') || e.message || 'the download failed';
    rmSync(tmp, { force: true });
    throw refuse(lib.name, `'${name}' is not cached for this project and target and could not be fetched from ${f.url}: ${why.trim()}. The build does not fall back to another cache entry: a different hash is a different library. Re-run with the network, or vendor the file as a relative path`);
  }
  const got = sha256(readFileSync(tmp));
  if (got !== f.sha256) {
    rmSync(tmp, { force: true });
    throw refuse(lib.name, `'${name}' from ${f.url} does not match the sha256 the manifest pins: expected ${f.sha256}, got ${got}. The file was not written to the cache`);
  }
  renameSync(tmp, dest);
  return dest;
}

// The archive for one library, built if the cache does not already hold it. Returns its path.
function buildLibrary(lib, triple, suffix, projectDir, zig) {
  const key = cacheKey(lib, triple, projectDir);
  const name = `lib${lib.name}-${suffix}.a`;
  const places = nativeCacheDirs().map((d) => join(d, 'native', `${lib.name}-${key}`));
  for (const dir of places) {
    const f = join(dir, name);
    if (existsSync(f)) return f;
  }
  if (!zig) {
    throw refuse(lib.name, `building it for ${triple === 'native' ? 'this machine' : triple} needs the zig cc toolchain, and no zig was found (set RUU_ZIG, put zig on the PATH, or see docs/BACKENDS.md for the download)`);
  }
  let lastErr = null;
  for (const dir of places) {
    try {
      mkdirSync(dir, { recursive: true });
    } catch (e) { lastErr = e; continue; }
    // Every file the declaration names, before anything is compiled: a missing header must not turn
    // into a C error about a missing header.
    for (const fname of Object.keys(lib.files)) materialise(lib, fname, dir, projectDir);
    const objs = [];
    for (const src of lib.sources) {
      const obj = join(dir, src.replace(/[\\/]/g, '_') + '.o');
      const args = ['cc'];
      if (triple !== 'native') args.push('-target', triple);
      // ZIG SHIPS NO BIONIC HEADERS, so an Android target has no <stdlib.h> of its own and a library
      // that includes one fails with "fatal error: 'stdlib.h' file not found" - which is what the
      // android example gate found. The tree already carries the answer the vendored archives use:
      // one hand-written set of bionic declarations at compiler/backend/vendor/bionic/include, read
      // freestanding, with the device's real libc.so resolving the symbols at load. Same flags as
      // compiler/backend/vendor/stb/build.sh, so a project library and a vendored one are built the
      // same way for the same target.
      if (/-android$/.test(triple)) args.push('-ffreestanding', '-isystem', BIONIC_INCLUDE);
      args.push('-O2', '-fPIC', '-c', join(dir, src), '-o', obj);
      for (const inc of lib.include) args.push('-I' + join(dir, inc));
      for (const d of lib.defines) args.push('-D' + d);
      try {
        execFileSync(zig, args, { stdio: ['ignore', 'pipe', 'pipe'] });
      } catch (e) {
        const out = `${String(e.stdout ?? '')}${String(e.stderr ?? '')}`.trim().split('\n').slice(0, 6).join('\n');
        throw refuse(lib.name, `zig cc could not compile '${src}' for ${triple === 'native' ? 'this machine' : triple}:\n${out}`);
      }
      objs.push(obj);
    }
    const archive = join(dir, name);
    try {
      execFileSync(zig, ['ar', 'rcs', archive, ...objs], { stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) {
      const out = `${String(e.stdout ?? '')}${String(e.stderr ?? '')}`.trim();
      throw refuse(lib.name, `the archive could not be written at ${archive}: ${out}`);
    }
    return archive;
  }
  throw refuse(lib.name, `no writable cache directory for the archive (tried ${places.join(', ')})${lastErr ? `: ${lastErr.message}` : ''}`);
}

// The archives for every library the project declares, in declaration order. A project with no
// manifest, or a manifest with no "native", links nothing extra - the common case costs one read.
export function nativeArchives(startDir, { triple, suffix }, { zig, log } = {}) {
  if (!startDir) return [];
  // The project is the nearest directory with a ruu.json above the entry file - the same rule
  // `ruu add` and module resolution use, so a declaration lives where a person expects it.
  const projectDir = findProjectRoot(startDir) ?? startDir;
  const manifest = readManifest(projectDir, { required: false });
  const declared = manifest?.native ?? {};
  const names = Object.keys(declared);
  if (!names.length) return [];
  const out = [];
  for (const name of names) {
    const lib = declared[name];
    const archive = buildLibrary(lib, triple, suffix, projectDir, zig);
    log?.(`native: ${name} for ${triple === 'native' ? 'this machine' : triple} -> ${archive}`);
    out.push(archive);
  }
  return out;
}
