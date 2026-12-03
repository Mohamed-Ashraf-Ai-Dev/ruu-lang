import test from 'node:test';
import assert from 'node:assert/strict';
import { checkSource } from '../compiler/semantic/checker.js';
import { compileFileToIr } from '../compiler/ir/run.js';
import { bindEnv } from '../compiler/ir/env.js';
import { Interp } from '../compiler/interpreter/interpreter.js';
import { getBackend } from '../compiler/backend/index.js';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const cli=new URL('../bin/ruu.js',import.meta.url).pathname;
const dir=mkdtempSync(join(tmpdir(),'ruu-err-payload-'));
test.after(()=>rmSync(dir,{recursive:true,force:true}));
let serial=0;
const errors=src=>checkSource(src).diagnostics.filter(d=>d.severity==='error');

test('Result::Err checks payload types in return, field, local and container contexts',()=>{
  const cases=[
    'fn f() -> Result<int64> { return Result::Err(core::err("e", "m")); }',
    'struct Holder { value: Result<int64> } fn main() { let h = Holder { value: Result::Err(core::err("e", "m")) }; }',
    'fn main() { let r: Result<int64> = Result::Err(core::err("e", "m")); }',
    'fn main() { var v: Vec<Result<int64>> = Vec::new(); v.push(Result::Err(core::err("e", "m"))); }',
    'fn main() { let r: Result<int64> = Result::Err(core::ok(3)); }',
    'fn f() -> Result<int64> { return Result::Err(42); }',
  ];
  for (const src of cases) {
    const ds=errors(src);
    assert.ok(ds.some(d=>['E0200','E0231'].includes(d.code)),JSON.stringify(ds));
    assert.ok(ds.every(d=>d.line>0 && d.col>0));
    assert.ok(ds.some(d=>/StdError/.test(d.message)),JSON.stringify(ds));
  }
});

test('every CLI execution path rejects the malformed constructor without an internal error',()=>{
  const file=join(dir,'malformed.ruu');
  writeFileSync(file,'fn f() -> Result<int64> { return Result::Err(core::err("e", "m")); } fn main() { match f() { Ok(v) => print(to_string(v)), Err(e) => print(e.code) } }');
  for (const cmd of ['check','run','test','build']) {
    const r=spawnSync(process.execPath,[cli,cmd,file,...(cmd==='build'?[`--out=${join(dir,'badbuild')}`]:[])],{encoding:'utf8'});
    assert.equal(r.status,1,cmd+':'+r.stderr);
    assert.match(r.stderr,/:\d+:\d+: error\[E02(?:00|31)\]/);
    assert.doesNotMatch(r.stderr,/internal error|this is a bug in ruu|TypeError|Cannot read properties/);
  }
});

test('core::err has a concrete Result type and remains usable at any Result payload type',()=>{
  const file=join(dir,'valid.ruu');
  writeFileSync(file,`fn fail_int() -> Result<int64> { return core::err("e", "m"); }
fn fail_text() -> Result<string> { let error = core::err("text", "detail"); return error; }
fn valid() -> Result<int64> { return Result::Err(StdError { code: "proper", message: "payload" }); }
fn main() { print(core::error_code(fail_int())); print(core::error_code(fail_text())); print(core::error_message(valid())); }`);
  const a=spawnSync(process.execPath,[cli,'run',file],{encoding:'utf8'});
  assert.equal(a.status,0,a.stderr);
  const out=join(dir,'validbuild');
  const build=spawnSync(process.execPath,[cli,'build',file,`--out=${out}`],{encoding:'utf8'});
  assert.equal(build.status,0,build.stderr);
  const b=spawnSync(process.execPath,[join(out,'program.mjs')],{encoding:'utf8'});
  assert.equal(b.status,0,b.stderr); assert.equal(b.stdout,a.stdout); assert.equal(b.stdout,'e\ntext\npayload\n');
});

// Bypass the checker deliberately to simulate stale or malformed IR reaching a runtime.
// Normal source must already have been rejected by the tests above.
function corrupted() {
  const file=join(dir,`corrupt${++serial}.ruu`);
  writeFileSync(file,'fn main() { let r: Result<int64> = Result::Err(StdError { code: "e", message: "m" }); print(core::error_code(r)); }');
  const {optimized}=compileFileToIr(file);
  let found=false;
  function walk(n) {
    if(!n||typeof n!=='object')return;
    if(n.type==='Call' && n.callee?.segments?.join('::')==='Result::Err') {
      n.args=[{type:'IntLit',value:42n,ty:{k:'prim',name:'int64'},line:n.line,col:n.col,file:n.file}];found=true;return;
    }
    for(const [k,v] of Object.entries(n)) if(!['ty','method','target'].includes(k)) { if(Array.isArray(v))v.forEach(walk);else walk(v); }
  }
  walk(optimized.program);assert.ok(found);
  return {unit:optimized,file};
}

test('a malformed Err reaching either runtime traps with a source position',()=>{
  const {unit}=corrupted();
  const interp=new Interp(unit.program,bindEnv(unit.env,unit.program),()=>{});
  let failure;
  try { interp.callByName('main',[]); } catch(e) { failure=e; }
  assert.ok(failure);assert.equal(failure.kind,'type');assert.match(failure.message,/Result::Err payload must be StdError/);assert.ok(failure.line>0 && failure.col>0);
  const artifact=getBackend('js').emit(unit), out=join(dir,'corruptbuild');
  // The artifact is executable without invoking the source checker again.
  return import('node:fs').then(({mkdirSync})=>{
    mkdirSync(out,{recursive:true});
    for(const f of artifact.files)writeFileSync(join(out,f.path),f.contents);
    const r=spawnSync(process.execPath,[join(out,artifact.entry)],{encoding:'utf8'});
    assert.equal(r.status,1,r.stderr);
    assert.match(r.stderr,new RegExp(':'+failure.line+':'+failure.col+': runtime error \\[type\\] Result::Err payload must be StdError'));
    assert.doesNotMatch(r.stderr,/TypeError|internal error|this is a bug in ruu/);
  });
});


test('a shadowed nongeneric Result reports a source error rather than crashing the checker',()=>{
  const ds=errors('enum Result { Nope } fn main() { let z = core::err("e", "m"); }');
  assert.ok(ds.some(d=>d.code==='E0231'));assert.ok(ds.every(d=>d.line>0 && d.col>0));
});

test('malformed field receivers trap consistently, including optional field reads',async()=>{
  const {mkdirSync}=await import('node:fs');
  for(const optional of [false,true]) {
    const file=join(dir,`field${optional}.ruu`);
    writeFileSync(file,`struct S { n: int32 } fn main() { let s: ${optional?'?':''}S = S { n: 3 }; print(to_string(s${optional?'?':''}.n${optional?' ?? 0':''})); }`);
    const {optimized:unit}=compileFileToIr(file);
    function walk(n) {
      if(!n||typeof n!=='object')return;
      if(n.type==='Field'||n.type==='OptionalField') { n.object={type:'IntLit',value:42n,ty:{k:'prim',name:'int32'},line:n.line,col:n.col,file:n.file};return; }
      for(const [k,v] of Object.entries(n)) if(!['ty','method','target'].includes(k)) { if(Array.isArray(v))v.forEach(walk);else walk(v); }
    }
    walk(unit.program);
    let failure;
    try { new Interp(unit.program,bindEnv(unit.env,unit.program),()=>{}).callByName('main',[]); }catch(e){failure=e;}
    assert.equal(failure?.kind,'type');assert.match(failure.message,/cannot read field/);
    const artifact=getBackend('js').emit(unit),out=join(dir,`fieldbuild${optional}`);
    mkdirSync(out,{recursive:true});for(const f of artifact.files)writeFileSync(join(out,f.path),f.contents);
    const r=spawnSync(process.execPath,[join(out,artifact.entry)],{encoding:'utf8'});
    assert.equal(r.status,1);assert.ok(r.stderr.includes(`:${failure.line}:${failure.col}: runtime error ${failure.message}`),r.stderr);
    assert.doesNotMatch(r.stderr,/TypeError|internal error|this is a bug in ruu/);
  }
});
