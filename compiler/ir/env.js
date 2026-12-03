// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// Rebuilds an env whose signatures point at IR bodies, so the interpreter runs the IR
// rather than the AST. Generic instances live in the env under their instance names
// (`id<int32>`, `Box<int32>`), which is exactly how they are keyed here.

export function bindEnv(env, irProgram) {
  const fnNodes = new Map();
  const methodNodes = new Map();
  const structNodes = new Map();
  for (const it of irProgram.items) {
    if (it.type === 'Fn') {
      if (it.kind === 'method') methodNodes.set(`${it.owner ?? ''}::${it.name}`, it);
      else fnNodes.set(it.name, it);
    } else if (it.type === 'Struct') structNodes.set(it.name, it);
  }
  const fns = new Map();
  for (const [name, sig] of env.fns) {
    const node = fnNodes.get(name);
    fns.set(name, node && sig ? { ...sig, node } : sig);
  }
  const methods = new Map();
  for (const [owner, table] of env.methods) {
    const out = new Map();
    for (const [name, sig] of table) {
      const node = methodNodes.get(`${owner}::${name}`);
      out.set(name, node && sig ? { ...sig, node } : sig);
    }
    methods.set(owner, out);
  }
  const structs = new Map();
  for (const [name, info] of env.structs) {
    const node = structNodes.get(name);
    structs.set(name, node ? { ...info, node } : info);
  }
  return { ...env, fns, methods, structs };
}
