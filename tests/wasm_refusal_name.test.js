import test from 'node:test';import assert from 'node:assert/strict';import{getBackend}from'../compiler/backend/index.js';import{UnsupportedByBackend}from'../compiler/backend/errors.js';import{llvmInternals}from'../compiler/backend/llvm.js';
test('shared native lowering refusal names wasm throughout its message',{skip:!llvmInternals.findZig()&&'Zig unavailable'},()=>{
 const original=llvmInternals.Generator.prototype.program;
 llvmInternals.Generator.prototype.program=function(){throw new UnsupportedByBackend('llvm',{type:'Call',line:3,col:7},'crypto::aes_gcm_seal is not in the llvm backend yet');};
 try{assert.throws(()=>getBackend('wasm').emit({env:{},program:{items:[]}},{}),e=>e.backend==='wasm'&&e.line===3&&e.col===7&&e.message.includes('wasm backend')&&!e.message.includes('llvm'));}
 finally{llvmInternals.Generator.prototype.program=original;}
});
