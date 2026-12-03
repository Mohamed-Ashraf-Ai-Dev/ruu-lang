import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { compileFileToIr } from '../compiler/ir/run.js';
import { llvmInternals } from '../compiler/backend/llvm.js';
const dir=mkdtempSync(join(tmpdir(),'ruu-opt-lit-'));
test.after(()=>rmSync(dir,{recursive:true,force:true}));
const file=join(dir,'main.ruu');
writeFileSync(file,`fn main(){
 let a:?int64=5;match a {some(x)=>print(to_string(x)),none=>{}}
 let b:?bool=true;match b {some(x)=>print(to_string(x)),none=>{}}
 let c:?string="text";match c {some(x)=>print(x),none=>{}}
 let d:?int64=none;match d {some(x)=>print(to_string(x)),none=>print("none")}
}`);
test('folded optional literals are boxed before native match tests',()=>{
 const {optimized}=compileFileToIr(file);
 assert.doesNotThrow(()=>new llvmInternals.Generator(optimized.env).program(optimized.program));
});
for(const backend of ['llvm','wasm'])test(`folded optional literals execute on ${backend}`,{skip:!llvmInternals.findZig()&&'Zig unavailable'},()=>{
 const out=join(dir,backend);
 const b=spawnSync(process.execPath,['bin/ruu.js','build',file,`--backend=${backend}`,`--out=${out}`],{encoding:'utf8'});
 assert.equal(b.status,0,b.stderr);
 const r=backend==='llvm'?spawnSync(join(out,'program'),[],{encoding:'utf8'}):spawnSync(process.execPath,[join(out,'program.mjs')],{encoding:'utf8'});
 assert.equal(r.status,0,r.stderr);assert.equal(r.stdout,'5\ntrue\ntext\nnone\n');
});

const regressions = {
  or: {
    source: 'let o:?int64=2;match o {some(1)|some(2)=>print("small"),some(x)=>print(to_string(x)),none=>print("none")}',
    stdout: 'small\n',
  },
  guard: {
    source: 'var calls=0;let o:?int64=5;match o {some(x) if {calls=calls+1;x>3}=>print("big"),some(x)=>print("small"),none=>print("none")}print(to_string(calls));',
    stdout: 'big\n1\n',
  },
  string: {
    source: 'let o:?string="hi";match o {some(s)=>{print(s+"!");}none=>{print("none");}}let e:?string=none;match e {some(s)=>{print(s);}none=>{print("was-none");}}',
    stdout: 'hi!\nwas-none\n',
  },
  bool_float: {
    source: 'let b:?bool=true;match b{some(x)=>print(to_string(x)),none=>{}}let f:?float64=1.5;match f{some(x)=>print(to_string(x)),none=>{}}',
    stdout: 'true\n1.5\n',
  },
};
for (const [name, fixture] of Object.entries(regressions)) {
  for (const backend of ['llvm', 'wasm']) {
    test(`optional ${name} regression executes on ${backend}`, { skip: !llvmInternals.findZig() && 'Zig unavailable' }, () => {
      const input = join(dir, name + '.ruu');
      const out = join(dir, `${name}-${backend}`);
      writeFileSync(input, 'fn main(){' + fixture.source + '}');
      const build = spawnSync(process.execPath, ['bin/ruu.js', 'build', input, `--backend=${backend}`, `--out=${out}`], { encoding: 'utf8' });
      assert.equal(build.status, 0, build.stderr);
      const run = backend === 'llvm' ? spawnSync(join(out, 'program'), [], { encoding: 'utf8' })
        : spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8' });
      assert.equal(run.signal, null, `unexpected signal: ${run.signal}`);
      assert.equal(run.status, 0, run.stderr);
      assert.equal(run.stdout, fixture.stdout);
    });
  }
}
