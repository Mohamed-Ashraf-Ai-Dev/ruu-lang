#!/bin/sh
# compare generated seeds against the model on the interpreter
cd /home/sandbox/ruu || exit 1
mkdir -p /tmp/gen
node -e "
import('./tools/indep/gen.mjs').then(async g=>{
  const fs = await import('node:fs');
  for (let s=1;s<=Number(process.argv[1]);s++){ const p=g.genProgram(s); fs.writeFileSync('/tmp/gen/s'+s+'.ruu', p.source); fs.writeFileSync('/tmp/gen/s'+s+'.exp', p.expected.lines.join('\n')+'\n'); }
});" "$1"
for s in $(seq 1 "$1"); do
  out=$(node bin/ruu.js run /tmp/gen/s$s.ruu 2>&1); code=$?
  exp=$(cat /tmp/gen/s$s.exp)
  if [ "$out" = "$exp" ] && [ "$code" = 0 ]; then echo "s$s OK"; else
    echo "s$s DIFF (exit $code)"
    echo "--- got:"; echo "$out" | head -12
    echo "--- exp:"; echo "$exp" | head -12
  fi
done
