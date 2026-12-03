import test from 'node:test';
import assert from 'node:assert/strict';
import {checkSource} from '../compiler/semantic/checker.js';
import {mkdtempSync,writeFileSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {compileFileToIr} from '../compiler/ir/run.js';
import {getBackend} from '../compiler/backend/index.js';
const root=mkdtempSync(join(tmpdir(),'ruu-extern-'));test.after(()=>rmSync(root,{recursive:true,force:true}));
const cli=new URL('../bin/ruu.js',import.meta.url).pathname;let serial=0;
const errors=s=>checkSource(s).diagnostics.filter(d=>d.severity==='error');
function build(src,target){const file=join(root,`p${++serial}.ruu`),out=join(root,`out${serial}`);writeFileSync(file,src);const b=spawnSync(process.execPath,[cli,'build',file,`--out=${out}`,...(target?['--target='+target]:[])],{encoding:'utf8'});assert.equal(b.status,0,b.stderr);return {file,out};}
function run(src,host,after=''){const {file,out}=build(src);writeFileSync(join(out,'host.mjs'),`globalThis.ruuHost={out:s=>process.stdout.write(s),err:s=>process.stderr.write(s),exit:c=>{process.exitCode=c;},${host}};\nawait import('./program.mjs');\n${after}`);return {...spawnSync(process.execPath,[join(out,'host.mjs')],{encoding:'utf8'}),file};}
test('extern scalar ABI checks signatures and converts integers without precision loss',()=>{
 const r=run('extern "js" fn add(a:int32,b:uint32)->int32; extern "js" fn exact(x:int64)->int64; extern "js" fn label(x:bool,s:string,v:float64)->string; fn main(){print(to_string(add(-2,7)));print(to_string(exact(9223372036854775807)));print(label(true,"ok",2.5));}', 'add:(a,b)=>a+b,exact:x=>x,label:(b,s,n)=>b?s+n:"bad"');
 assert.equal(r.status,0,r.stderr);assert.equal(r.stdout,'5\n9223372036854775807\nok2.5\n');
});
test('extern declarations and call sites are type checked',()=>{
 for(const src of ['extern "c" fn f();','extern "js" fn f<T>(x:T);','extern "js" fn f(x:&int32);','extern "js" fn f()->Vec<int32>;','extern "js" fn f(){ }','extern "js" fn main();','extern "js" fn f(cb:fn(int64));'])assert.ok(errors(src).some(d=>d.code==='E0901'),src);
 assert.ok(errors('extern "js" fn f(x:string);fn main(){f(2);}').some(d=>d.code==='E0200'));
});
test('missing hosts, thrown errors, promises and invalid returns become located traps',()=>{
 for(const host of ['', 'f:()=>{throw Error("private");}', 'f:()=>1.5', 'f:()=>Promise.resolve(1)', 'f:()=>2147483648']){
  const r=run('extern "js" fn f()->int32;fn main(){print(to_string(f()));}',host);assert.equal(r.status,1,r.stderr);assert.match(r.stderr,/:1:53: runtime error \[host\]/);assert.doesNotMatch(r.stderr,/TypeError|private|at hostCall/);
 }
});
test('callbacks remain callable after main with shared mutable captures',()=>{
 const r=run('extern "js" fn listen(cb:fn());extern "js" fn input(cb:fn(string));fn main(){var n=0;listen(||{n+=1;print(to_string(n));});input(|s:string|{print(s);});}', 'listen:cb=>{globalThis.click=cb;},input:cb=>{globalThis.input=cb;}', 'click();click();input("hello");');assert.equal(r.status,0,r.stderr);assert.equal(r.stdout,'1\n2\nhello\n');
});
test('callback traps and wrong host inputs are reported after main, with location',()=>{
 const r=run('extern "js" fn listen(cb:fn());fn main(){listen(||{let a=1;let b=0;print(to_string(a/b));});}', 'listen:cb=>{globalThis.click=cb;}', 'click();');assert.equal(r.status,1,r.stderr);assert.match(r.stderr,/:1:\d+: runtime error \[divzero\]/);
 const bad=run('extern "js" fn input(cb:fn(string));fn main(){input(|s:string|{print(s);});}', 'input:cb=>{globalThis.input=cb;}', 'input(4);');assert.equal(bad.status,1);assert.match(bad.stderr,/invalid callback input/);
});
test('interpreter and native emitters refuse externs clearly',()=>{
 const {file}=build('extern "js" fn f();fn main(){f();}');const r=spawnSync(process.execPath,[cli,'run',file],{encoding:'utf8'});assert.equal(r.status,1);assert.match(r.stderr,/runtime error \[extern\].*JS backend/);
 if(getBackend('llvm').available().ok){const {optimized}=compileFileToIr(file);assert.throws(()=>getBackend('llvm').emit(optimized),e=>e.line===1&&/extern JS/.test(e.message));}
});
test('HTML output keeps extern registration and event host alive',()=>{
 const {out}=build('extern "js" fn f(cb:fn());fn main(){f(||{});}','html');const html=readFileSync(join(out,'program.html'),'utf8');assert.ok(html.includes('...globalThis.ruuHost'));assert.ok(!html.includes('delete globalThis.ruuHost'));
});
test('int64 accepts safe Number returns but rejects fractional and unsafe Numbers',()=>{
 const src='extern "js" fn f()->int64;fn main(){print(to_string(f()));}';
 for(const v of ['42','-9007199254740991','9223372036854775807n']){const r=run(src,'f:()=>'+v);assert.equal(r.status,0,r.stderr);assert.equal(r.stdout,v.replace(/n$/,'')+'\n');}
 for(const v of ['1.5','9007199254740992','Infinity']){const r=run(src,'f:()=>'+v);assert.equal(r.status,1);assert.match(r.stderr,/returned an invalid int64/);}
});
test('host strings reject NUL and lone surrogates with the same located error',()=>{
 for(const value of ['"\\0"','"\\ud800"','"\\udfff"']){const r=run('extern "js" fn f()->string;fn main(){print(f());}','f:()=>'+value);assert.equal(r.status,1);assert.match(r.stderr,/returned an invalid string/);}
 const r=run('extern "js" fn f()->string;fn main(){print(f());}','f:()=>"😀"');assert.equal(r.status,0,r.stderr);assert.equal(r.stdout,'😀\n');
});
test('extern values are refused at their use, direct calls still work',()=>{
 const d=errors('extern "js" fn f(x:int32)->int32;fn main(){let g=f;print(to_string(g(1)));}');assert.ok(d.some(x=>x.code==='E0901'&&/called directly/.test(x.message)),JSON.stringify(d));
});
test('check and run give identical bad-extern E0901 diagnostics including callbacks',()=>{
 const file=join(root,'bad-signature.ruu');writeFileSync(file,'extern "js" fn f(x:&int32);fn main(){}');
 const check=spawnSync(process.execPath,[cli,'check',file],{encoding:'utf8'}),run=spawnSync(process.execPath,[cli,'run',file],{encoding:'utf8'});
 assert.equal(check.status,1);assert.equal(run.status,1);assert.equal(check.stderr,run.stderr);assert.match(check.stderr,/callback parameters/);
});
test('host float negative zero follows JS float formatting',()=>{
 const r=run('extern "js" fn f()->float64;fn main(){print(to_string(f()));}','f:()=>-0');assert.equal(r.status,0,r.stderr);assert.equal(r.stdout,'0.0\n');
});
test('host traps name the caller line rather than extern declaration',()=>{
 const r=run('extern "js" fn f()->int32;\nfn main(){\n print(to_string(f()));\n}','f:()=>1.5');assert.equal(r.status,1);assert.match(r.stderr,/:3:18: runtime error \[host\]/);
});
test('negative zero agrees between interpreter and JS without changing the ABI',()=>{
 const {file,out}=build('fn main(){print(to_string(-0.0));}');
 const a=spawnSync(process.execPath,[cli,'run',file],{encoding:'utf8'}),b=spawnSync(process.execPath,[join(out,'program.mjs')],{encoding:'utf8'});
 assert.equal(a.status,0,a.stderr);assert.equal(b.status,0,b.stderr);assert.equal(a.stdout,b.stdout);
});
