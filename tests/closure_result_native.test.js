import test from 'node:test';import assert from 'node:assert/strict';import{mkdtempSync,writeFileSync,rmSync}from'node:fs';import{tmpdir}from'node:os';import{join}from'node:path';import{spawnSync}from'node:child_process';import{llvmInternals}from'../compiler/backend/llvm.js';import{loadFile}from'../compiler/interpreter/interpreter.js';
const dir=mkdtempSync(join(tmpdir(),'ruu-closure-result-'));test.after(()=>rmSync(dir,{recursive:true,force:true}));
const source=`fn ap(f:fn(string)->Result<int64>,s:string)->Result<int64>{return f(s);}
fn opt(f:fn(?int64)->?int64,x:?int64)->?int64{return f(x);}
fn main(){
 let parse=|s:string| {let n=string::parse_int(s)?;return core::ok(n+1);};
 match ap(parse,"41"){Ok(n)=>print(to_string(n)),Err(e)=>print(e.code)}
 match ap(parse,"bad"){Ok(n)=>print(to_string(n)),Err(e)=>print("bad input")}
 let next=|x:?int64|->?int64 {let n=x?;return n+1;};
 match opt(next,4){some(n)=>print(to_string(n)),none=>print("none")}
 match opt(next,none){some(n)=>print(to_string(n)),none=>print("none")}
 print("after");
}`;
// An annotation gives Result inference for `?` in the closure, as for a named function.
const typed=source.replace('let parse=|s:string| {','let parse=|s:string|->Result<int64> {');
for(const backend of ['interp','js','llvm','wasm'])test(`Result/optional closures propagate only within closure on ${backend}`,{skip:['llvm','wasm'].includes(backend)&&!llvmInternals.findZig()&&'Zig unavailable'},()=>{
 const file=join(dir,backend+'.ruu'),out=join(dir,backend);writeFileSync(file,typed);
 const loaded=loadFile(file);assert.equal(loaded.ok,true,JSON.stringify(loaded.diagnostics));
 let r;if(backend==='interp')r=spawnSync(process.execPath,['bin/ruu.js','run',file],{encoding:'utf8'});else{const b=spawnSync(process.execPath,['bin/ruu.js','build',file,`--backend=${backend}`,`--out=${out}`],{encoding:'utf8'});assert.equal(b.status,0,b.stderr);r=backend==='llvm'?spawnSync(join(out,'program'),[],{encoding:'utf8'}):spawnSync(process.execPath,[join(out,'program.mjs')],{encoding:'utf8'});}
 assert.equal(r.status,0,r.stderr);assert.equal(r.stdout,'42\nbad input\n5\nnone\nafter\n');
});
test('context-typed parse_int try closure retains its concrete Result type',()=>{
 const file=join(dir,'context.ruu');writeFileSync(file,'fn ap(f:fn(string)->Result<int64>)->Result<int64>{return f("2");}fn main(){let r=ap(|s|{let n=string::parse_int(s)?;return core::ok(n);});}');
 const r=loadFile(file);assert.equal(r.ok,true,JSON.stringify(r.diagnostics));let closure;
 function visit(n){if(!n||typeof n!=='object')return;if(n.type==='Closure')closure=n;for(const[k,v]of Object.entries(n))if(k!=='ty')visit(v);}visit(r.program);
 assert.equal(closure.ty.ret.k,'named');assert.equal(closure.ty.ret.name,'Result<int64>');
});
