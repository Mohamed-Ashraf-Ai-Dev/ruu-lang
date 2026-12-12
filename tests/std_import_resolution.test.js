// A standard module's own imports resolve among the standard modules, never to a project
// file that happens to share the name.
//
// compiler/stdruu/kittext.ruu says `import kit;` and means the compiler's kit: it takes
// `&mut kit::Box` and calls `kit::fixed`. examples/gfx also has a kit.ruu, a keys helper
// exporting ch/drop_last/code_of/from_key, and a declared module root was searched before
// the bundled modules. So that helper became the kit kittext compiled against, and every
// build of the physlab example said "type 'Box' is not exported by module 'kit'". It was
// red on main for twelve hours with a paths-filtered push workflow as its only witness.
//
// The rule this pins: std code cannot depend on user code. A project module is not a
// candidate for a standard module's import, whatever the search order says.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadModules } from '../compiler/modules/loader.js';

const here = dirname(fileURLToPath(import.meta.url));
const stdruu = join(here, '..', 'compiler', 'stdruu');

function project(files) {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-stdimport-'));
  for (const [name, text] of Object.entries(files)) {
    const full = join(dir, name);
    mkdirSync(join(full, '..'), { recursive: true });
    writeFileSync(full, text);
  }
  return { dir, entry: join(dir, 'main.ruu'), done: () => rmSync(dir, { recursive: true, force: true }) };
}

test('a std module importing a name a project root also defines resolves to the std one', () => {
  const p = project({
    // The decoy: a project module named kit that exports none of what kittext needs.
    'gfx/kit.ruu': 'pub fn ch(code: int32) -> string { return "x"; }',
    'main.ruu': 'import kittext;\nfn main() { }',
  });
  const r = loadModules(p.entry, { moduleRoots: [join(p.dir, 'gfx')] });
  const kit = r.modules.get('kit');
  assert.ok(kit, 'kittext imports kit, so the module table must hold it');
  assert.equal(kit.file, join(stdruu, 'kit.ruu'),
    `kittext must compile against the compiler's kit, not a project's kit.ruu; it read ${kit.file}`);
  assert.ok(kit.exports.includes('Box'),
    "the compiler's kit exports Box; the project's kit.ruu does not, which is the break this pins");
  p.done();
});

test('a project file importing a name it defines itself still gets its own module', () => {
  // The other direction, so the rule is not "bundled wins everywhere": a program's own
  // kit.ruu is still its kit. Only a standard module's import is restricted.
  const p = project({
    'gfx/kit.ruu': 'pub fn ch(code: int32) -> string { return "x"; }\npub fn tag() -> string { return "project"; }',
    'main.ruu': 'import kit;\nfn main() { print(kit::tag()); }',
  });
  const r = loadModules(p.entry, { moduleRoots: [join(p.dir, 'gfx')] });
  const kit = r.modules.get('kit');
  assert.equal(kit.file, join(p.dir, 'gfx', 'kit.ruu'));
  assert.deepEqual([...kit.exports].sort(), ['ch', 'tag']);
  p.done();
});
