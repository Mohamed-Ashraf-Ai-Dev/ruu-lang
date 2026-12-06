p='compiler/stdruu/physics.ruu'
s=open(p).read()
a='apply_contact_impulse(w, p.a, p.b, ix, iy, ax, ay, bx, by, -1.0);'
b='apply_contact_impulse(w, p.a, p.b, ix, iy, ax, ay, bx, by, 1.0);'
assert a in s
s=s.replace(a,b)
open(p,'w').write(s)
print('ok')
