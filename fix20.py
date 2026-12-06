p='tests/game/physics_bench.ruu'
s=open(p).read()
s=s.replace('import physics;\nimport os;\nimport string;\n','import physics;\n')
s=s.replace('if i >= args.len() { return fallback; }','if i >= (args.len() as int64) { return fallback; }')
open(p,'w').write(s)
print('ok')
