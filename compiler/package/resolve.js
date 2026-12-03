// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// Resolution: turn the manifest's dependency edges into one set of packages, or refuse.
//
// The rule is one version per package name, everywhere in the graph. That is not a policy
// choice: the loader links every module into a single flat namespace, so two versions of
// `util` would both want the names `util::x`. A disagreement is an error that names every
// requirement that took part; nothing is picked for the user and nothing is upgraded.

import { PackageError } from './errors.js';
import { fetchSource } from './sources.js';
import { integrityOf } from './lock.js';

export function describeSource(spec) {
  if (spec.kind === 'path') return `path ${spec.path}`;
  if (spec.kind === 'git') return `git ${spec.git}#${spec.rev}`;
  return `registry ${spec.registry} ${spec.version}`;
}

export function sourceRecord(spec, origin, commit) {
  if (spec.kind === 'path') return { kind: 'path', path: spec.path, resolved: origin ?? spec.resolved ?? null };
  if (spec.kind === 'git') {
    // A full commit is already exact. A tag or short rev is pinned to the commit it named.
    return commit && commit !== spec.rev ? { kind: 'git', git: spec.git, rev: spec.rev, commit } : { kind: 'git', git: spec.git, rev: spec.rev };
  }
  return { kind: 'registry', registry: spec.registry, version: spec.version };
}

export async function resolveGraph(projectDir, manifest, opts = {}) {
  const fetch = opts.fetch ?? fetchSource;
  const nodes = new Map();
  const requirements = new Map(); // name -> every requirement that mentioned it
  const pending = Object.entries(manifest.dependencies).map(([name, spec]) => ({ name, spec, from: null, baseDir: projectDir }));

  while (pending.length) {
    const { name, spec, from, baseDir } = pending.shift();
    // A local path means a directory next to the package that declares it. A package that
    // arrived from git or a registry has no such directory: only its own tree was fetched.
    if (spec.kind === 'path' && !baseDir) {
      throw new PackageError('E-PKG-0013', `package '${from}' depends on the local path ${spec.path}`, [
        'a package fetched from git or a registry cannot depend on a local path; its own tree is all that is vendored',
        'publish it, or point at it with a git source instead',
      ]);
    }
    const got = await fetch(spec, { name, projectDir: baseDir ?? projectDir, locked: opts.locked?.[name] ?? null });
    if (got.manifest.name !== name) {
      throw new PackageError('E-PKG-0002', `dependency '${name}' is the package '${got.manifest.name}' (version ${got.manifest.version})`, [
        `name the dependency '${got.manifest.name}' in ruu.json, or point it at the package you meant`,
        `source: ${describeSource(spec)}`,
      ]);
    }
    const version = got.manifest.version;
    if (spec.version && spec.version !== version) {
      throw new PackageError('E-PKG-0005', `${name}@${version} does not satisfy the exact requirement ${name}@${spec.version}${from ? ` from '${from}'` : ''}`, [
        `source: ${describeSource(spec)}`,
        'an exact requirement is checked against the package\'s own version; nothing is substituted',
      ]);
    }
    if (!got.files.has(got.manifest.entry)) {
      throw new PackageError('E-PKG-0008', `${name}@${version}: its manifest entry '${got.manifest.entry}' is not in the package`);
    }

    const reqs = requirements.get(name) ?? [];
    reqs.push({ from, version, spec });
    requirements.set(name, reqs);

    const prev = nodes.get(name);
    if (prev) {
      if (prev.version !== version) throw conflictError(name, reqs);
      continue;
    }

    const node = {
      name,
      version,
      source: sourceRecord(spec, got.origin, got.commit),
      manifest: got.manifest,
      files: got.files,
      integrity: integrityOf(got.files),
      dependencies: {},
      origin: got.origin ?? null,
    };
    nodes.set(name, node);
    for (const [depName, depSpec] of Object.entries(got.manifest.dependencies)) {
      node.dependencies[depName] = depSpec.version ?? null;
      pending.push({ name: depName, spec: depSpec, from: name, baseDir: node.origin });
    }
  }

  // A dependency's exact version is only known once it has been resolved.
  for (const node of nodes.values()) {
    for (const depName of Object.keys(node.dependencies)) {
      node.dependencies[depName] = nodes.get(depName)?.version ?? null;
    }
  }
  return nodes;
}

function conflictError(name, reqs) {
  const versions = [...new Set(reqs.map((r) => r.version))];
  return new PackageError('E-PKG-0004', `two versions of '${name}' are required: ${versions.join(' and ')}`, [
    ...reqs.map((r) => `${r.from ?? 'this package'} -> ${name}@${r.version} (${describeSource(r.spec)})`),
    'one version per package name: every module is linked into a single flat namespace, so both cannot be loaded',
    'nothing was changed; align the requirements on one exact version',
  ]);
}
