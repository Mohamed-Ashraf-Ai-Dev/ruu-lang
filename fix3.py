p='compiler/stdruu/physics.ruu'
s=open(p).read()
a='if man.sep[k as uint64] <= 0.0 { p.touching = true; }'
b='if man.sep[k as uint64] <= 0.01 { p.touching = true; }'
assert a in s
s=s.replace(a,b)
open(p,'w').write(s)
print('ok')
