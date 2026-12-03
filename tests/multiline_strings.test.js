import test from 'node:test';
import assert from 'node:assert/strict';
import {lex} from '../compiler/lexer/lexer.js';
import {checkSource} from '../compiler/semantic/checker.js';
import {getBackend} from '../compiler/backend/index.js';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
const dir=mkdtempSync(join(tmpdir(),'ruu-multiline-'));test.after(()=>rmSync(dir,{recursive:true,force:true}));
const cli=new URL('../bin/ruu.js',import.meta.url).pathname;
const src='fn main() { let n=7; print("first\n  second {n}\nlast"); print("a\\n\\\"b\n{{literal}}"); }';
const expected='first\n  second 7\nlast\na\n"b\n{literal}\n';
function run(backend){const file=join(dir,'main.ruu'),out=join(dir,backend);writeFileSync(file,src);if(backend==='interpreted')return spawnSync(process.execPath,[cli,'run',file],{encoding:'utf8'});const build=spawnSync(process.execPath,[cli,'build',file,`--backend=${backend}`,`--out=${out}`],{encoding:'utf8'});assert.equal(build.status,0,build.stderr);return backend==='llvm'?spawnSync(join(out,'program'),[],{encoding:'utf8'}):spawnSync(process.execPath,[join(out,'program.mjs')],{encoding:'utf8'});}
test('literal newlines, indentation, CRLF and following token locations are preserved',()=>{
 const ts=lex('"a\n  b" next');assert.equal(ts[0].value,'a\n  b');assert.deepEqual([ts[1].line,ts[1].col],[2,6]);
 assert.equal(lex('"a\r\nb"')[0].value,'a\r\nb');
});
test('multiline strings and interpolation run identically on interpreter and JS',()=>{for(const backend of ['interpreted','js']){const r=run(backend);assert.equal(r.status,0,r.stderr);assert.equal(r.stdout,expected);}});
test('multiline interpolation respects comments and nested string delimiters',()=>{
 assert.deepEqual(checkSource('fn main(){print("value {1 + // } ignored\n 2}\nend");}').diagnostics.filter(d=>d.severity==='error'),[]);
 assert.deepEqual(checkSource('fn main(){print("value {1 + /* } nested /* { */ */ 2}\nend");}').diagnostics.filter(d=>d.severity==='error'),[]);
 assert.deepEqual(checkSource('fn main(){print("outer {len("a\nb")}\nend");}').diagnostics.filter(d=>d.severity==='error'),[]);
});
test('unterminated multiline strings and holes remain located errors',()=>{
 assert.throws(()=>lex('\n "first\nsecond'),e=>e.line===2&&e.col===2&&/unterminated string/.test(e.message));
 assert.throws(()=>lex('\n "first\n {1+2'),e=>e.line===2&&e.col===2&&/unterminated interpolation/.test(e.message));
 const d=checkSource('fn main(){print("first\n{missing}\nend");}').diagnostics.find(d=>d.code==='E0100');assert.equal(d.line,2);assert.equal(d.col,2);
});
test('multiline strings execute on LLVM and WASM',t=>{if(!getBackend('llvm').available().ok)return t.skip('Zig unavailable');for(const backend of ['llvm','wasm']){const r=run(backend);assert.equal(r.status,0,r.stderr);assert.equal(r.stdout,expected);}});
