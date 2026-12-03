import test from 'node:test';
import assert from 'node:assert/strict';
import { checkSource } from '../compiler/semantic/checker.js';

const source=body=>'struct H { n: int32 } fn f(p: &H, flag: bool) -> &H { '+body+' }';
const errors=body=>checkSource(source(body)).diagnostics.filter(d=>d.severity==='error');
const escape=body=>assert.ok(errors(body).some(d=>d.code==='E0703'),body+': '+JSON.stringify(errors(body)));
const valid=body=>assert.deepEqual(errors(body),[],body);

test('reference assignment replaces its provenance, including parameter bindings',()=>{
 escape('let h=H { n:2 }; var r=p; r=&h; return r;');
 escape('let h=H { n:2 }; var r=p; r=&h; r');
 valid('let h=H { n:2 }; var r=&h; r=p; return r;');
 valid('let h=H { n:2 }; var r=&h; r=p; r');
});

test('an alias snapshots the reference value before its source is reassigned',()=>{
 escape('let h=H { n:2 }; var r=&h; let alias=r; r=p; return alias;');
 valid('let h=H { n:2 }; var r=p; let alias=r; r=&h; return alias;');
});

test('nested lexical shadowing cannot change the returned binding or its referent',()=>{
 valid('let r=p; { let h=H { n:2 }; let r=&h; } return r;');
 escape('let h=H { n:2 }; let r=&h; { let h=p; } return r;');
 valid('let r=p; if flag { let h=H { n:2 }; let r=&h; } return r;');
});

test('conditional writes retain all possible reference origins',()=>{
 escape('let h=H { n:2 }; var r=p; if flag { r=&h; } return r;');
 escape('let h=H { n:2 }; var r=p; if flag { r=&h; } else { r=p; } return r;');
 escape('let h=H { n:2 }; var r=p; match flag { true => { r=&h; }, false => { r=p; } } return r;');
 valid('let h=H { n:2 }; var r=p; if flag { r=&h; } r=p; return r;');
});

test('block and branch reference values retain origins after lexical scope exits',()=>{
 escape('let r={ let h=H { n:2 }; &h }; return r;');
 escape('let r=if flag { let h=H { n:2 }; &h } else { p }; return r;');
 valid('let r={ let h=H { n:2 }; p }; return r;');
 valid('let r=if flag { p } else { p }; return r;');
});

test('reborrows follow the current reference value rather than its initializer',()=>{
 escape('let h=H { n:2 }; var r=p; r=&h; return &*r;');
 valid('let h=H { n:2 }; var r=&h; r=p; return &*r;');
});
