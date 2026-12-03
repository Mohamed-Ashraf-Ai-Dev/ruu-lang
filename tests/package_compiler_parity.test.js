import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = mkdtempSync(join(tmpdir(), 'ruu-package-parity-'));
const cli = new URL('../bin/ruu.js', import.meta.url).pathname;
test.after(() => rmSync(root, {recursive:true,force:true}));
const manifest = (name, entry, dependencies = {}) => JSON.stringify({name,version:'1.0.0',entry,dependencies});
function write(file, body) { mkdirSync(join(file,'..'), {recursive:true}); writeFileSync(file,body); }
function command(cwd,...args) { return spawnSync(process.execPath,[cli,...args],{cwd,encoding:'utf8'}); }
function compare(name, files, expected, status = 0) {
  const plain=join(root,name,'plain'), packaged=join(root,name,'packaged');
  for (const dir of [plain,packaged]) for (const [path,text] of Object.entries(files)) write(join(dir,path),text);
  write(join(packaged,'ruu.json'),manifest('parity','main.ruu'));
  const products=[];
  for (const dir of [plain,packaged]) {
    const checked=command(dir,'check','main.ruu'); assert.equal(checked.status,0,checked.stderr);
    const interp=command(dir,'run','main.ruu'); assert.equal(interp.status,status,interp.stderr);
    const build=command(dir,'build','main.ruu','--out=build'); assert.equal(build.status,0,build.stderr);
    const js=spawnSync(process.execPath,[join(dir,'build/program.mjs')],{cwd:dir,encoding:'utf8'});
    assert.equal(js.status,interp.status,js.stderr); assert.equal(js.stdout,interp.stdout);
    const normalize=(text)=>text.split(dir).join('<source>');
    assert.equal(normalize(js.stderr),normalize(interp.stderr));
    assert.equal(js.stdout,expected);
    products.push({code:normalize(readFileSync(join(dir,'build/program.mjs'),'utf8')), runtime:readFileSync(join(dir,'build/ruu-runtime.mjs'),'utf8'), stdout:js.stdout, stderr:normalize(js.stderr)});
  }
  assert.deepEqual(products[1],products[0], 'only the source directory differs in the artifacts');
  assert.ok(!existsSync(join(plain,'ruu.lock')));
}

test('adding a manifest does not change a program or its local module semantics',()=>{
  compare('local',{
    'math.ruu':'pub fn twice(x: int32) -> int32 { return x * 2; }',
    'main.ruu':`import math;
fn result() -> Result<int64> { return Result::Ok(9 as int64); }
fn main() { let values: Vec<int32> = Vec::from([2, 3]); var sum = 0; for v in &values { sum += math::twice(v); } print(to_string(sum)); print(to_string(core::is_ok(result()))); }`
  },'10\ntrue\n');
});

test('package membership does not change a trap message or its source position',()=>{
  compare('trap',{'main.ruu':`fn main() {\n  var divisor = 0;\n  print(to_string(7 / divisor));\n}`},'',1);
});

test('a vendored package and the same module beside a plain program produce equivalent code',()=>{
  const base=join(root,'vendored'), plain=join(base,'plain'), app=join(base,'app'), dep=join(base,'dep');
  const lib='pub fn value() -> Result<int64> { return Result::Ok(17 as int64); }';
  const main='import helper; fn main() { match helper::value() { Ok(v) => print(to_string(v)), Err(e) => print(e.code) } print(to_string(core::is_ok(helper::value()))); }';
  write(join(plain,'main.ruu'),main); write(join(plain,'helper.ruu'),lib);
  write(join(dep,'ruu.json'),manifest('helper','lib.ruu')); write(join(dep,'lib.ruu'),lib);
  write(join(app,'ruu.json'),manifest('application','main.ruu')); write(join(app,'main.ruu'),main);
  const added=command(app,'add','../dep'); assert.equal(added.status,0,added.stderr);
  const outputs=[];
  for (const dir of [plain,app]) {
    const interp=command(dir,'run','main.ruu'); assert.equal(interp.status,0,interp.stderr);
    const build=command(dir,'build','main.ruu','--out=build'); assert.equal(build.status,0,build.stderr);
    const js=spawnSync(process.execPath,[join(dir,'build/program.mjs')],{cwd:dir,encoding:'utf8'});
    assert.equal(js.status,0,js.stderr); assert.equal(js.stdout,interp.stdout); assert.equal(js.stdout,'17\ntrue\n');
    // Absolute source paths differ, and the package entry is lib.ruu rather than helper.ruu.
    const code=readFileSync(join(dir,'build/program.mjs'),'utf8').split(dir).join('<source>').replaceAll('deps/helper/lib.ruu','helper.ruu');
    outputs.push(code);
  }
  assert.equal(outputs[1],outputs[0]);
});

test('a dependency does not become the compiled filesystem root',()=>{
  const base=join(root,'fsroot'), plain=join(base,'plain'), app=join(base,'app'), dep=join(base,'dep');
  const lib='pub fn number() -> int32 { return 3; }';
  const main=`import helper; fn main() {
    print(to_string(helper::number()));
    match fs::read_text("input.txt") { Ok(v) => print(v), Err(e) => print(e.code) }
  }`;
  write(join(plain,'main.ruu'),main); write(join(plain,'helper.ruu'),lib); write(join(plain,'input.txt'),'application data');
  write(join(dep,'ruu.json'),manifest('helper','lib.ruu')); write(join(dep,'lib.ruu'),lib);
  write(join(app,'ruu.json'),manifest('filesystemapp','main.ruu')); write(join(app,'main.ruu'),main); write(join(app,'input.txt'),'application data');
  const added=command(app,'add','../dep'); assert.equal(added.status,0,added.stderr);
  for (const dir of [plain,app]) {
    const interpreted=command(dir,'run','main.ruu'); assert.equal(interpreted.status,0,interpreted.stderr);
    const built=command(dir,'build','main.ruu','--out=build'); assert.equal(built.status,0,built.stderr);
    const js=spawnSync(process.execPath,[join(dir,'build/program.mjs')],{cwd:dir,encoding:'utf8'});
    assert.equal(js.status,0,js.stderr);
    assert.equal(js.stdout,interpreted.stdout);
    assert.equal(js.stdout,'3\napplication data\n');
  }
});
