import test from 'node:test';import assert from 'node:assert/strict';import{fit,intOp}from'../compiler/backend/runtime.js';
for(const width of [8,16,32,64,128])for(const signed of [true,false])test(`cached bounds preserve ${signed?'int':'uint'}${width} checks`,()=>{
 const name=(signed?'int':'uint')+width,bits=BigInt(width),lo=signed?-(1n<<(bits-1n)):0n,hi=(1n<<(signed?bits-1n:bits))-1n;
 for(let repeat=0;repeat<3;repeat++){
 assert.equal(fit(lo,name),lo);assert.equal(fit(hi,name),hi);
 assert.throws(()=>fit(lo-1n,name),/integer overflow/);assert.throws(()=>intOp('+',hi,1n,name),/integer overflow/);
 }
});
