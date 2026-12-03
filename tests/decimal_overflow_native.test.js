import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { llvmInternals } from '../compiler/backend/llvm.js';
const dir=mkdtempSync(join(tmpdir(),'ruu-dec-overflow-'));
test.after(()=>rmSync(dir,{recursive:true,force:true}));
const max='170141183460469231731687303715884105727d';
// Decimals are arbitrary precision on every backend (docs/BACKENDS.md: a value past 128 bits
// keeps its digits in a heap limb array). These expressions are past the 128-bit fast slot;
// llvm and wasm must print exactly what ruu run prints, not trap.
const fixtures={
 multiply:{expr:'99999999999999999999999999999.99d * 99999999999999999999999999999.99d',out:'9999999999999999999999999999998000000000000000000000000000.0001'},
 add:{expr:`${max} + 1d`,out:'170141183460469231731687303715884105728'},
 subtract:{expr:`-${max} - 2d`,out:'-170141183460469231731687303715884105729'},
 divide:{expr:`div_round(${max}, 0.1d, 0, "down")`,out:'1701411834604692317316873037158841057270'},
};
for(const [name,{expr,out:expected}] of Object.entries(fixtures))for(const backend of ['llvm','wasm'])test(`decimal ${name} past 128 bits prints like the interpreter on ${backend}`,{skip:!llvmInternals.findZig()&&'Zig unavailable'},()=>{
 const file=join(dir,`${name}.ruu`),out=join(dir,`${name}-${backend}`);
 writeFileSync(file,`fn main(){\n let result = ${expr};\n print("after operation");\n print(to_string(result));\n}`);
 const b=spawnSync(process.execPath,['bin/ruu.js','build',file,`--backend=${backend}`,`--out=${out}`],{encoding:'utf8'});
 assert.equal(b.status,0,b.stderr);
 const r=backend==='llvm'?spawnSync(join(out,'program'),[],{encoding:'utf8'}):spawnSync(process.execPath,[join(out,'program.mjs')],{encoding:'utf8'});
 assert.equal(r.status,0,r.stderr);
 assert.equal(r.stdout,`after operation\n${expected}\n`);
});

// A product whose unscaled intermediate exceeds 128 bits keeps every digit, like the
// interpreter (conformance/programs/adv2_b03_decimals.ruu line 18).
for(const backend of ['llvm','wasm'])test(`decimal product past 128 bits keeps full precision on ${backend}`,{skip:!llvmInternals.findZig()&&'Zig unavailable'},()=>{
 const file=join(dir,`rescale-${backend}.ruu`),out=join(dir,`rescale-${backend}`);
 writeFileSync(file,'fn main(){\n print(to_string(123456789012345678901234567890.123456789d * 10d));\n}');
 const b=spawnSync(process.execPath,['bin/ruu.js','build',file,`--backend=${backend}`,`--out=${out}`],{encoding:'utf8'});
 assert.equal(b.status,0,b.stderr);
 const r=backend==='llvm'?spawnSync(join(out,'program'),[],{encoding:'utf8'}):spawnSync(process.execPath,[join(out,'program.mjs')],{encoding:'utf8'});
 assert.equal(r.status,0,r.stderr);
 assert.equal(r.stdout,'1234567890123456789012345678901.234567890\n');
});

test('an unused overflowing decimal operation is not deleted by optimization',()=>{
 const file=join(dir,'unused.ruu');
 writeFileSync(file,'fn main(){let unused=99999999999999999999999999999.99d * 99999999999999999999999999999.99d;print("after");}');
 // A decimal operation with side-effect-free operands still survives optimization.
 return import('../compiler/ir/run.js').then(({compileFileToIr})=>{
  const {optimized}=compileFileToIr(file);
  let found=false;
  function visit(n){if(!n||typeof n!=='object')return;if(n.type==='Binary'&&n.op==='*')found=true;for(const [k,v]of Object.entries(n))if(k!=='ty')visit(v);}
  visit(optimized.program);assert.equal(found,true);
 });
});
