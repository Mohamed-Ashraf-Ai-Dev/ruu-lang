p='compiler/stdruu/physics.ruu'
s=open(p).read()
a='''    if a < jt.lower { c = a - jt.lower; active = true; }
    if a > jt.upper { c = a - jt.upper; active = true; }'''
b='''    if a <= jt.lower { c = a - jt.lower; active = true; }
    if a >= jt.upper { c = a - jt.upper; active = true; }'''
assert s.count(a)==1
s=s.replace(a,b)
a2='''    if t < jt.lower { c = t - jt.lower; active = true; }
    if t > jt.upper { c = t - jt.upper; active = true; }'''
b2='''    if t <= jt.lower { c = t - jt.lower; active = true; }
    if t >= jt.upper { c = t - jt.upper; active = true; }'''
assert s.count(a2)==1
s=s.replace(a2,b2)
open(p,'w').write(s)
print('patched3')
