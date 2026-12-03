// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// Where a dependency's files come from: a local path, a git repository at an exact
// revision, or a registry over HTTP.
//
// All three are read into the same shape - a manifest plus a map of relative path to bytes
// - so resolution, vendoring and the integrity hash never care which one was used.

import { readFileSync, readdirSync, mkdirSync, writeFileSync, existsSync, statSync, mkdtempSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, dirname, relative, resolve, isAbsolute, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { PackageError } from './errors.js';
import { readManifest, validateManifest } from './manifest.js';
import { cacheRead, cacheWrite, gitKey, registryKey, isOffline } from './cache.js';

// A package tree carries its sources; its own deps/, build/ and .git/ are not part of it,
// and neither is its lock file (only the root project has one that matters).
const SKIP_DIRS = new Set(['deps', 'build', '.git', 'node_modules']);
const SKIP_FILES = new Set(['ruu.lock']);

export function readTree(dir) {
  const files = new Map();
  const walk = (d) => {
    for (const entry of readdirSync(d, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) walk(join(d, entry.name));
        continue;
      }
      if (!entry.isFile() || SKIP_FILES.has(entry.name)) continue;
      const full = join(d, entry.name);
      files.set(relative(dir, full).split(sep).join('/'), readFileSync(full));
    }
  };
  walk(dir);
  return files;
}

export function writeTree(dir, files) {
  for (const [rel, bytes] of files) {
    const full = join(dir, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, bytes);
  }
}

// ctx.locked, when a lock entry is being restored, is { integrity, commit }: the cache entry
// and the fetched bytes must match it, so a lock restore never accepts different content.
export async function fetchSource(spec, { name, projectDir, locked = null }) {
  if (spec.kind === 'path') return fetchPath(spec, projectDir);
  if (spec.kind === 'git') return fetchGit(spec, locked);
  return fetchRegistry(spec, name, locked);
}

function offlineError(what) {
  return new PackageError('E-PKG-0016', `offline: ${what} is not in the package cache`, [
    'RUU_OFFLINE is set, so nothing is fetched; unset it, or run once online to fill the cache',
  ]);
}

function fetchPath(spec, projectDir) {
  // A lock entry records where a local path resolved to at add time; the manifest records
  // what was written, relative to the package that declares it.
  const target = spec.resolved ?? spec.path;
  const dir = isAbsolute(target) ? target : resolve(projectDir, target);
  if (!existsSync(dir) || !statSync(dir).isDirectory()) {
    throw new PackageError('E-PKG-0008', `cannot find a package directory at ${dir}`, [`the path "${spec.path}" is read relative to the package that names it`]);
  }
  const manifest = readManifest(dir);
  return { manifest, files: readTree(dir), origin: dir };
}

const FULL_COMMIT = /^[0-9a-f]{40}$/;

function git(args, opts = {}) {
  return execFileSync('git', args, { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', ...opts });
}

function fetchGit(spec, locked) {
  // The commit that is wanted, when it is known without touching the network: a full commit
  // in the manifest, or the one the lock recorded for a tag.
  const known = FULL_COMMIT.test(spec.rev) ? spec.rev : locked?.commit ?? null;
  if (known) {
    const hit = cacheRead(gitKey(spec.git, known), { expectIntegrity: locked?.integrity ?? null });
    if (hit) return { manifest: validateCached(hit, spec), files: hit.files, commit: known, fromCache: true };
  }
  if (isOffline()) throw offlineError(`git ${spec.git} at ${spec.rev}`);

  const tmp = mkdtempSync(join(tmpdir(), 'ruu-git-'));
  try {
    try {
      git(['clone', '--quiet', spec.git, tmp]);
    } catch (e) {
      throw gitFailure(spec, e);
    }
    let commit;
    try {
      const isTag = gitOk(['-C', tmp, 'show-ref', '--verify', '--quiet', `refs/tags/${spec.rev}`]);
      const isBranch = !isTag && !/^[0-9a-f]{4,40}$/.test(spec.rev) && gitOk(['-C', tmp, 'show-ref', '--verify', '--quiet', `refs/remotes/origin/${spec.rev}`]);
      if (isBranch) {
        throw new PackageError('E-PKG-0014', `git source ${spec.git}: '${spec.rev}' is a branch, and a branch moves`, [
          'use a commit or a tag as the rev; the lock pins the exact commit either way',
        ]);
      }
      git(['-C', tmp, 'checkout', '--quiet', spec.rev]);
      commit = git(['-C', tmp, 'rev-parse', 'HEAD']).trim();
    } catch (e) {
      if (e instanceof PackageError) throw e;
      throw gitFailure(spec, e);
    }
    if (locked?.commit && locked.commit !== commit) {
      throw new PackageError('E-PKG-0015', `git source ${spec.git}: '${spec.rev}' now points at ${commit}, but ruu.lock pinned ${locked.commit}`, [
        'a tag was moved in the repository; the lock refuses the new commit',
        'to accept it on purpose, run ruu add again for this package',
      ]);
    }
    const manifest = readManifest(tmp);
    const files = readTree(tmp);
    cacheWrite(gitKey(spec.git, commit), files, { name: manifest.name, version: manifest.version, manifest, source: `git ${spec.git}#${commit}` });
    return { manifest, files, commit };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

function gitOk(args) {
  try { git(args); return true; } catch { return false; }
}

function gitFailure(spec, e) {
  const detail = String(e.stderr ?? e.message ?? e).trim().split('\n')[0];
  return new PackageError('E-PKG-0009', `git source ${spec.git} at ${spec.rev}: ${detail}`, [
    'the rev must be a commit or a tag that exists in that repository',
    'git must be installed and able to reach the URL',
  ]);
}

function validateCached(hit, spec) {
  return validateManifest(hit.meta.manifest, `cache:${spec.git ?? spec.registry}`);
}

// A registry is a plain HTTP tree: <registry>/<name>/<version>.json holds the package's
// manifest plus every file it ships, as text. No archive format, so a vendored package can
// be read and diffed like any other source.
async function fetchRegistry(spec, name, locked) {
  if (!name || name === '?') {
    throw new PackageError('E-PKG-0010', 'a registry dependency needs the package name', ['write it as <name>@<version> with --registry=<url>']);
  }
  const key = registryKey(spec.registry, name, spec.version);
  const hit = cacheRead(key, { expectIntegrity: locked?.integrity ?? null });
  if (hit) return { manifest: validateCached(hit, spec), files: hit.files, fromCache: true };
  if (isOffline()) throw offlineError(`${name}@${spec.version} from ${spec.registry}`);
  const base = spec.registry.replace(/\/+$/, '');
  const url = `${base}/${name}/${spec.version}.json`;
  let res;
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(15000) });
  } catch (e) {
    throw new PackageError('E-PKG-0010', `registry ${spec.registry}: cannot fetch ${url}: ${e.message}`);
  }
  if (!res.ok) {
    throw new PackageError('E-PKG-0010', `registry ${spec.registry}: ${url} returned ${res.status} ${res.statusText}`, [
      'an exact version that the registry does not publish is an error, not a reason to pick another version',
    ]);
  }
  let bundle;
  try {
    bundle = await res.json();
  } catch (e) {
    throw new PackageError('E-PKG-0010', `registry ${spec.registry}: ${url} is not valid JSON: ${e.message}`);
  }
  const manifest = validateManifest(bundle, url);
  const files = new Map();
  const shipped = bundle.files ?? {};
  if (typeof shipped !== 'object' || Array.isArray(shipped)) throw new PackageError('E-PKG-0010', `${url}: "files" must be an object of path to contents`);
  for (const [rel, text] of Object.entries(shipped)) {
    if (!rel || rel.startsWith('/') || rel.split('/').includes('..')) {
      throw new PackageError('E-PKG-0010', `${url}: file path ${JSON.stringify(rel)} escapes the package`);
    }
    files.set(rel, Buffer.from(String(text), 'utf8'));
  }
  if (!files.size) throw new PackageError('E-PKG-0010', `${url}: the package ships no files`);
  cacheWrite(key, files, { name: manifest.name, version: manifest.version, manifest, source: `registry ${spec.registry} ${spec.version}` });
  return { manifest, files };
}
