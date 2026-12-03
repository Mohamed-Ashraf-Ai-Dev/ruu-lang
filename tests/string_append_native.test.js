import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { llvmInternals } from '../compiler/backend/llvm.js';
const dir = mkdtempSync(join(tmpdir(), 'ruu-string-append-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const source = `fn echo(s:string)->string{return s;}
fn main(){
 var s=""; var i=0; while i<100000{s=s+"x";i+=1;} print(to_string(len(s)));
 let snapshot=s; s=s+"y"; print(to_string(len(snapshot))); print(to_string(len(s)));
 var a="a"; let b=echo(a); a=a+"b"; print(b); print(a);
 a=a+a; print(a); a="z"; a=a+"!"; print(a);
 var c="0"; let captured=||->string{return c;}; c=c+"1"; print(captured());
 var plus="";var k=0;while k<60000{plus+="x";k+=1;}print(to_string(len(plus)));
 var m=collections::map_new();let mapSnapshot=core::clone(&m);
 var key="";var j=0;while j<65536{key+="x";j+=1;}print(to_string(len(key)));
 var borrowed="a";{let reference=&borrowed;print(*reference);}borrowed+="b";print(borrowed);
 var u="é"; u=u+"界"; print(u); print(to_string(len(u)));
}`;
for (const backend of ['interp', 'js', 'llvm', 'wasm']) test(`local string append preserves snapshots on ${backend}`, { skip: ['llvm','wasm'].includes(backend) && !llvmInternals.findZig() && 'Zig unavailable' }, () => {
 const file=join(dir,backend+'.ruu'),out=join(dir,backend); writeFileSync(file,source);
 let r;
 if(backend==='interp')r=spawnSync(process.execPath,['bin/ruu.js','run',file],{encoding:'utf8',timeout:20000});
 else {const b=spawnSync(process.execPath,['bin/ruu.js','build',file,`--backend=${backend}`,`--out=${out}`],{encoding:'utf8'});assert.equal(b.status,0,b.stderr);r=backend==='llvm'?spawnSync(join(out,'program'),[],{encoding:'utf8',timeout:20000}):spawnSync(process.execPath,[join(out,'program.mjs')],{encoding:'utf8',timeout:20000});}
 assert.equal(r.status,0,r.stderr);assert.equal(r.stdout,'100000\n100000\n100001\na\nab\nabab\nz!\n01\n60000\n65536\na\nab\né界\n2\n');
});
