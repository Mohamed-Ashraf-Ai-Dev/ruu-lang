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
  // THE NAME UNDER THE ICON IS ITS OWN FIELD. "name" is the package name: it is an import segment
  // and a directory name, so it has to be an identifier. A launcher label is text a person reads,
  // and an Arabic app with an ascii label on the home screen is a mismatch nobody should have to
  // accept. "label" carries that text, in any script, and defaults to "name" when it is absent, so
  // every project written before this field existed keeps the label it had.
  if (raw.label !== undefined && (typeof raw.label !== 'string' || !raw.label)) {
    throw bad(`"label" must be a non-empty string (the text under the icon, in any script), got ${JSON.stringify(raw.label)}`);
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
  const out = { name: raw.name, version: raw.version, entry: raw.entry, modules: mods, dependencies: {}, label: raw.label ?? null };
  for (const [name, spec] of Object.entries(deps)) {
    if (!NAME_RE.test(name)) throw bad(`dependency name ${JSON.stringify(name)} is not a package name`);
    out.dependencies[name] = validateSpec(spec, name, where);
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
  out.dependencies = dependencies;
  writeFileSync(manifestPath(dir), `${JSON.stringify(out, null, 2)}\n`);
}

function specOut(spec) {
  if (spec.kind === 'path') return spec.version ? { path: spec.path, version: spec.version } : { path: spec.path };
  if (spec.kind === 'git') return spec.version ? { git: spec.git, rev: spec.rev, version: spec.version } : { git: spec.git, rev: spec.rev };
  return { registry: spec.registry, version: spec.version };
}
