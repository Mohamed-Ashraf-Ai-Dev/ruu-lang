import test from 'node:test';import assert from 'node:assert/strict';
import {createHash}from'node:crypto';
import {llvmInternals as native} from '../compiler/backend/llvm.js';import{mkdtempSync,writeFileSync,rmSync}from'node:fs';import{join}from'node:path';import{tmpdir}from'node:os';import{spawnSync}from'node:child_process';import{llvmInternals}from'../compiler/backend/llvm.js';
const dir=mkdtempSync(join(tmpdir(),'ruu-sha256-'));test.after(()=>rmSync(dir,{recursive:true,force:true}));
// FIPS180-4 examples plus deterministic binary inputs around padding/block boundaries.
const inputs=[Buffer.from(''),Buffer.from('abc'),Buffer.from('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq'),Buffer.alloc(1000000,97),...[1,31,55,56,63,64,65,119,120,127,128,129,1024,4097].map(n=>Buffer.from(Array.from({length:n},(_,i)=>(i*131+17)&255)))];
const expected=inputs.map(b=>createHash('sha256').update(b).digest('hex')).join('\n')+'\n';
const source='fn main(){'+inputs.map(b=>'print(crypto::to_hex(crypto::sha256(crypto::from_hex("'+b.toString('hex')+'"))));').join('\n')+'}';
for(const backend of ['interp','js','llvm','wasm'])test(`SHA256 vectors and padding boundaries on ${backend}`,{skip:['llvm','wasm'].includes(backend)&&!llvmInternals.findZig()&&'Zig unavailable'},()=>{
 const file=join(dir,'main.ruu'),out=join(dir,backend);writeFileSync(file,source);let r;
 if(backend==='interp')r=spawnSync(process.execPath,['bin/ruu.js','run',file],{encoding:'utf8',timeout:30000});
 else{const b=spawnSync(process.execPath,['bin/ruu.js','build',file,`--backend=${backend}`,`--out=${out}`],{encoding:'utf8',timeout:60000});assert.equal(b.status,0,b.stderr);r=backend==='llvm'?spawnSync(join(out,'program'),[],{encoding:'utf8'}):spawnSync(process.execPath,[join(out,'program.mjs')],{encoding:'utf8'});}
 assert.equal(r.status,0,r.stderr);assert.equal(r.stdout,expected);
});

// The same binary exercises CPU dispatch and the supported runtime override.
test('SHA256 default and forced portable paths agree at block boundaries', {skip:!native.findZig()&&'Zig unavailable'},()=>{
 const c=join(dir,'dispatch.c'),bin=join(dir,'dispatch');
 const lengths=[0,1,31,55,56,63,64,65,119,120,127,128,129,1024,4097,1000000];
 const driver=`
 // The runtime declares ruu_fs_root_default as an extern: the build bakes the filesystem root
 // into the program object, so anything that links the runtime supplies it. This driver has no
 // fs:: root of its own, which is the same thing as baking none.
 const char* const ruu_fs_root_default = 0;
 int main(void){
  const int lengths[]={${lengths.join(',')}};
  for(unsigned n=0;n<sizeof(lengths)/sizeof(lengths[0]);n++){
   int len=lengths[n];char* b=crypto_block(len);
   for(int i=0;i<len;i++)b[8+i]=(unsigned char)(i*131+17);
   char* h=ruu_std_crypto_sha256(b);
   for(int i=0;i<32;i++)printf("%02x",(unsigned char)h[8+i]);
   printf("\\n");
  }
  return 0;
 }`;
 writeFileSync(c,native.RUU_RT_C+driver);
 const b=spawnSync(native.findZig(),['cc','-O1',c,'-o',bin],{encoding:'utf8'});assert.equal(b.status,0,b.stderr);
 const want=lengths.map(n=>createHash('sha256').update(Buffer.from(Array.from({length:n},(_,i)=>(i*131+17)&255))).digest('hex')).join('\n')+'\n';
 for(const value of ['0','1']){
  const r=spawnSync(bin,[],{encoding:'utf8',env:{...process.env,RUU_FORCE_PORTABLE_SHA256:value}});
  assert.equal(r.status,0,r.stderr);assert.equal(r.stdout,want,`override=${value}`);
 }
 const portable=join(dir,'portable');
 const forced=spawnSync(native.findZig(),['cc','-O1','-DRUU_FORCE_PORTABLE_SHA256',c,'-o',portable],{encoding:'utf8'});assert.equal(forced.status,0,forced.stderr);
 const r=spawnSync(portable,[],{encoding:'utf8'});assert.equal(r.status,0,r.stderr);assert.equal(r.stdout,want);
});
