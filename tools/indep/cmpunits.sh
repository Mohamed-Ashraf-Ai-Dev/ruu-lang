#!/bin/sh
# For each unit generator, generate a few seeds with only that unit, and compare the interpreter
# to the model. This is the generator's own self-check: a DIFF here is either a generator bug or
# a language bug, and both need looking at.
cd /home/sandbox/ruu || exit 1
mkdir -p /tmp/genu
for u in arith u64 bool str dec money vec struct enum opt result closure generic loop array tuple recursion trap; do
  node -e "
import('./tools/indep/gen.mjs').then(async g=>{
  const fs=await import('node:fs');
  const u=process.argv[1];
  for (let s=1;s<=4;s++){ const p=g.genProgram(1000+s,{only:u}); fs.writeFileSync('/tmp/genu/'+u+'-'+s+'.ruu',p.source); fs.writeFileSync('/tmp/genu/'+u+'-'+s+'.exp',JSON.stringify(p.expected)); }
});" "$u"
  for s in 1 2 3 4; do
    f=/tmp/genu/$u-$s.ruu
    out=$(node bin/ruu.js run "$f" 2>&1); code=$?
    node -e "
const fs=require('fs');
const e=JSON.parse(fs.readFileSync('/tmp/genu/$u-$s.exp','utf8'));
const got=process.argv[1].split('\n'); if (got.length && got[got.length-1]==='') got.pop();
const out=process.argv[2];
const lines=out.split('\n'); if (lines.length && lines[lines.length-1]==='') lines.pop();
const okLines = JSON.stringify(lines)===JSON.stringify(e.lines);
const okExit = String(Number(process.argv[3]))===String(e.exit);
if(!okLines||!okExit){ console.log('$u-$s DIFF exit='+process.argv[3]+' expected exit='+e.exit); console.log(' got: '+JSON.stringify(lines).slice(0,300)); console.log(' exp: '+JSON.stringify(e.lines).slice(0,300)); }
" "$out" "$out" "$code"
  done
done
echo done
