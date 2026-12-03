import test from 'node:test';import assert from 'node:assert/strict';import{mkdtempSync,mkdirSync,writeFileSync,rmSync}from'node:fs';import{tmpdir}from'node:os';import{join}from'node:path';import{spawnSync}from'node:child_process';import{runTestsFile}from'../compiler/interpreter/interpreter.js';
const dir=mkdtempSync(join(tmpdir(),'ruu-test-limits-'));test.after(()=>rmSync(dir,{recursive:true,force:true}));
test('infinite test times out and later test reports immediately',()=>{
 const file=join(dir,'loop.ruu');writeFileSync(file,'fn test_loop(){loop{}}fn test_after(){print("after");}');
 const seen=[];const results=runTestsFile(file,{testSteps:1000,onResult:r=>seen.push(r.name)});
 assert.deepEqual(seen,['test_loop','test_after']);assert.equal(results[0].ok,false);assert.match(results[0].message,/\[timeout\]/);assert.equal(results[1].ok,true);
 const r=spawnSync(process.execPath,['bin/ruu.js','test',file,'--test-steps=1000'],{encoding:'utf8',timeout:10000});assert.equal(r.status,1,r.stderr);assert.match(r.stdout,/FAIL test_loop.*\[timeout\][\s\S]*after\nok\s+test_after/);
});
test('dependency tests opt in, same-project imported tests still run',()=>{
 const dep=join(dir,'deps','util');mkdirSync(dep,{recursive:true});
 writeFileSync(join(dep,'lib.ruu'),'pub fn foo(){}fn test_util_bad(){assert false;}');
 writeFileSync(join(dir,'local.ruu'),'pub fn foo(){}fn test_local(){assert true;}');
 const file=join(dir,'app.ruu');writeFileSync(file,'import util;import local;fn test_app(){assert true;}');
 const roots=[{dir:dep,prefix:'util',entry:'lib.ruu'}];
 assert.deepEqual(runTestsFile(file,{roots}).map(r=>r.name).sort(),['local::test_local','test_app']);
 const all=runTestsFile(file,{roots,includeDependencies:true});assert.equal(all.length,3);assert.equal(all.find(r=>r.name==='util::test_util_bad').ok,false);
});
