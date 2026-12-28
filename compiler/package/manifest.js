// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// The manifest: ruu.json, one per package, at the root of its tree.
//
// JSON rather than TOML on purpose: the compiler already depends on nothing, and a
// hand-written TOML reader would be a second parser to get wrong. Every field here is
// checked and refused with a message that names the field, instead of being ignored.

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, isAbsolute } from 'node:path';
import { PackageError } from './errors.js';

export const MANIFEST = 'ruu.json';
export const LOCK = 'ruu.lock';
export const DEPS = 'deps';

// A package name is also an import segment, so it has to be a valid identifier.
const NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
// Exact versions only. See exactVersion() for why ranges are refused rather than guessed.
const VERSION_RE = /^\d+\.\d+\.\d+$/;

export function manifestPath(dir) {
  return join(dir, MANIFEST);
}

export function readManifest(dir, { required = true } = {}) {
  const path = manifestPath(dir);
  if (!existsSync(path)) {
    if (!required) return null;
    throw new PackageError('E-PKG-0001', `no ${MANIFEST} in ${dir}`, ['a package is a directory with a ruu.json at its root']);
  }
  let raw;
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'));
  } catch (e) {
    throw new PackageError('E-PKG-0001', `${path}: not valid JSON: ${e.message}`);
  }
  return validateManifest(raw, path);
}

export function validateManifest(raw, where) {
  const bad = (m) => new PackageError('E-PKG-0001', `${where}: ${m}`);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw bad('a manifest must be a JSON object');
  if (typeof raw.name !== 'string' || !NAME_RE.test(raw.name)) {
    throw bad(`"name" must be a package name (letters, digits and _, starting with a letter or _), got ${JSON.stringify(raw.name)}`);
  }
  if (typeof raw.version !== 'string' || !VERSION_RE.test(raw.version)) {
    throw bad(`"version" must be an exact version such as 1.0.0, got ${JSON.stringify(raw.version)}`);
  }
  if (typeof raw.entry !== 'string' || !raw.entry.endsWith('.ruu')) {
    throw bad(`"entry" must be the path of a .ruu file inside the package, got ${JSON.stringify(raw.entry)}`);
  }
  const mods = raw.modules ?? [];
  if (!Array.isArray(mods) || mods.some((m) => typeof m !== 'string' || !m)) {
    throw bad('"modules" must be an array of directory paths, each relative to the project root');
  }
  for (const m of mods) {
    // Relative only: a root is a directory, and an absolute path would make the manifest
    // depend on where the project happens to sit. `..` is allowed on purpose - a shared
    // library directory next to several apps is the case this exists for.
    if (isAbsolute(m)) throw bad(`"modules": ${JSON.stringify(m)} must be relative to the project root, not absolute`);
  }
  const deps = raw.dependencies ?? {};
  if (!deps || typeof deps !== 'object' || Array.isArray(deps)) throw bad('"dependencies" must be an object');
  // `link`: C archives this project links, written by 'ruu add --c' and by hand. Each entry is a
  // path - relative to the project root, or absolute for a system library - and the build appends
  // them to the same list --link feeds, in this order, after the flags. A path here is not
  // searched for: it is what gets linked, so a missing file is a located error rather than a
  // library that silently came from somewhere else.
  const links = raw.link ?? [];
  if (!Array.isArray(links) || links.some((l) => typeof l !== 'string' || !l)) {
    throw bad('"link" must be an array of paths, each a C archive (.a) or object (.o) to link');
  }
  const native = validateNative(raw.native, where);
  const out = { name: raw.name, version: raw.version, entry: raw.entry, modules: mods, link: links, native, nativeRaw: raw.native, dependencies: {} };
  for (const [name, spec] of Object.entries(deps)) {
    if (!NAME_RE.test(name)) throw bad(`dependency name ${JSON.stringify(name)} is not a package name`);
    out.dependencies[name] = validateSpec(spec, name, where);
  }
  return out;
}

// `native`: the C libraries this project adds, one entry each. A library names the files it is made
// of (a relative path for a vendored file, or a URL with the sha256 the file must have), the sources
// to compile, and optionally the include directories and preprocessor defines. The build compiles it
// for the target with the same zig cc the rest of the compiler uses and links the archive, so the
// program reaches it through an ordinary `extern "C"` declaration with no C glue written by hand.
//
// Unknown fields are refused here for the same reason they are refused everywhere in this file: a
// misspelled "sorces" that is ignored is a library that silently compiles nothing.
const NATIVE_FIELDS = ['sources', 'include', 'defines', 'files'];
const SHA256_RE = /^[0-9a-f]{64}$/;
const DEFINE_RE = /^[A-Za-z_][A-Za-z0-9_]*(=[^\s]*)?$/;

function relativePath(value, what, bad) {
  if (typeof value !== 'string' || !value) throw bad(`${what} must be a non-empty relative path`);
  if (isAbsolute(value)) throw bad(`${what} ${JSON.stringify(value)} must be relative to the project root, not absolute`);
  if (value.split('/').includes('..')) throw bad(`${what} ${JSON.stringify(value)} must not leave the library's own directory`);
  return value;
}

export function validateNative(raw, where) {
  const bad = (m) => new PackageError('E-PKG-0005', `${where}: "native": ${m}`);
  if (raw === undefined) return {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw bad('expected an object such as {"xxhash": {"sources": ["xxhash.c"], "files": {...}}}');
  const out = {};
  for (const [name, spec] of Object.entries(raw)) {
    if (!NAME_RE.test(name)) throw bad(`library name ${JSON.stringify(name)} must be a name (letters, digits and _, starting with a letter or _), because it names the archive and the cache entry`);
    if (!spec || typeof spec !== 'object' || Array.isArray(spec)) throw bad(`library '${name}': expected an object`);
    const unknown = Object.keys(spec).filter((k) => !NATIVE_FIELDS.includes(k));
    if (unknown.length) throw bad(`library '${name}': unknown field(s) ${unknown.join(', ')}; the fields are ${NATIVE_FIELDS.join(', ')}`);
    const files = spec.files;
    if (!files || typeof files !== 'object' || Array.isArray(files) || !Object.keys(files).length) {
      throw bad(`library '${name}': "files" must be a non-empty object mapping a file name to a relative path or to {"url", "sha256"}`);
    }
    const outFiles = {};
    for (const [file, src] of Object.entries(files)) {
      relativePath(file, `library '${name}': file name`, bad);
      if (typeof src === 'string') { outFiles[file] = { kind: 'path', path: relativePath(src, `library '${name}': files['${file}']`, bad) }; continue; }
      if (!src || typeof src !== 'object' || Array.isArray(src)) throw bad(`library '${name}': files['${file}'] must be a relative path or {"url", "sha256"}`);
      const extra = Object.keys(src).filter((k) => !['url', 'sha256'].includes(k));
      if (extra.length) throw bad(`library '${name}': files['${file}']: unknown field(s) ${extra.join(', ')}`);
      if (typeof src.url !== 'string' || !/^https?:\/\//.test(src.url)) throw bad(`library '${name}': files['${file}']: "url" must be an http(s) URL`);
      if (typeof src.sha256 !== 'string' || !SHA256_RE.test(src.sha256.toLowerCase())) {
        throw bad(`library '${name}': files['${file}']: "sha256" must be the file's 64-character hex digest; without it a URL can change under the build`);
      }
      outFiles[file] = { kind: 'url', url: src.url, sha256: src.sha256.toLowerCase() };
    }
    const sources = spec.sources;
    if (!Array.isArray(sources) || !sources.length) throw bad(`library '${name}': "sources" must list the .c files to compile`);
    const outSources = sources.map((f) => {
      relativePath(f, `library '${name}': sources entry`, bad);
      if (!(f in outFiles)) throw bad(`library '${name}': source '${f}' is not in "files"; every file the build compiles or includes has to be named there, so the build never reads a file it did not check`);
      return f;
    });
    const include = (spec.include ?? ['.']).map((d) => relativePath(d, `library '${name}': include entry`, bad));
    if (!Array.isArray(spec.include ?? [])) throw bad(`library '${name}': "include" must be an array of directories`);
    const defines = spec.defines ?? [];
    if (!Array.isArray(defines) || defines.some((d) => typeof d !== 'string' || !DEFINE_RE.test(d))) {
      throw bad(`library '${name}': "defines" must be an array such as ["XXH_NO_STDLIB", "SIZE=8"]`);
    }
    out[name] = { name, sources: outSources, include, defines, files: outFiles };
  }
  return out;
}

// A dependency is written as one of three sources. Each one names an exact version or an
// exact commit: nothing here picks "the newest thing that fits".
export function validateSpec(spec, name, where) {
  const bad = (m) => new PackageError('E-PKG-0002', `${where}: dependency '${name}': ${m}`);
  if (typeof spec === 'string') return { kind: 'path', path: spec };
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) {
    throw bad('expected an object such as {"path": "../util"}');
  }
  const kinds = ['path', 'git', 'registry'].filter((k) => k in spec);
  if (kinds.length !== 1) {
    throw bad(`expected exactly one of "path", "git" or "registry", got ${kinds.length ? kinds.join(', ') : 'none'}`);
  }
  const unknown = Object.keys(spec).filter((k) => !['path', 'git', 'registry', 'rev', 'version'].includes(k));
  if (unknown.length) throw bad(`unknown field(s) ${unknown.join(', ')}`);

  const kind = kinds[0];
  if (kind === 'path') {
    if (typeof spec.path !== 'string' || !spec.path) throw bad('"path" must be a non-empty string');
    const out = { kind: 'path', path: spec.path };
    if ('version' in spec) out.version = exactVersion(spec.version, name, where);
    return out;
  }
  if (kind === 'git') {
    if (typeof spec.git !== 'string' || !spec.git) throw bad('"git" must be a non-empty URL or path');
    if (typeof spec.rev !== 'string' || !spec.rev) {
      throw bad('"git" needs an exact "rev" (a commit or a tag); a branch name would make the build change under you');
    }
    const out = { kind: 'git', git: spec.git, rev: spec.rev };
    if ('version' in spec) out.version = exactVersion(spec.version, name, where);
    return out;
  }
  if (typeof spec.registry !== 'string' || !spec.registry) throw bad('"registry" must be a non-empty URL');
  return { kind: 'registry', registry: spec.registry, version: exactVersion(spec.version, name, where) };
}

// Ranges are refused with a message that says so, instead of being read as something else.
export function exactVersion(value, name, where) {
  if (typeof value !== 'string') {
    throw new PackageError('E-PKG-0003', `${where}: dependency '${name}': "version" must be a string such as "1.2.3"`);
  }
  if (!VERSION_RE.test(value)) {
    throw new PackageError('E-PKG-0003', `${where}: dependency '${name}': ${JSON.stringify(value)} is not an exact version`, [
      'this package manager resolves exact versions only (1.2.3)',
      'ranges such as ^, ~, >, *, x and "latest" are refused rather than resolved to a nearest match',
    ]);
  }
  return value;
}

export function writeManifest(dir, manifest) {
  const dependencies = {};
  for (const name of Object.keys(manifest.dependencies).sort()) {
    dependencies[name] = specOut(manifest.dependencies[name]);
  }
  const out = { name: manifest.name, version: manifest.version, entry: manifest.entry };
  // `modules` is written only when set, so manifests without it stay byte-identical.
  if (manifest.modules?.length) out.modules = manifest.modules;
  // `native` is written back as the person wrote it (the validated form is derived data), so a
  // `ruu add` never rewrites a URL or a digest the project pinned.
  if (manifest.nativeRaw) out.native = manifest.nativeRaw;
  // Same rule as `native`: written back only when set, so a project that links nothing stays
  // byte-identical after a ruu add.
  if (manifest.link?.length) out.link = manifest.link;
  out.dependencies = dependencies;
  writeFileSync(manifestPath(dir), `${JSON.stringify(out, null, 2)}\n`);
}

function specOut(spec) {
  if (spec.kind === 'path') return spec.version ? { path: spec.path, version: spec.version } : { path: spec.path };
  if (spec.kind === 'git') return spec.version ? { git: spec.git, rev: spec.rev, version: spec.version } : { git: spec.git, rev: spec.rev };
  return { registry: spec.registry, version: spec.version };
}
