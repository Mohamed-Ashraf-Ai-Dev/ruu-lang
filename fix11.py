p='compiler/stdruu/physics.ruu'
s=open(p).read()
a='      let dImp = -(cdot + clamp_bias(-BETA * c / dt, dt)) / kAng;'
b='      let dImp = -(cdot + clamp_bias(BETA * c / dt, dt)) / kAng;'
assert a in s
s=s.replace(a,b)
a2='      let r1 = (vbx - vax) * axx + (vby - vay) * axy + clamp_bias(-BETA * c / dt, dt);'
b2='      let r1 = (vbx - vax) * axx + (vby - vay) * axy + clamp_bias(BETA * c / dt, dt);'
assert a2 in s
s=s.replace(a2,b2)
open(p,'w').write(s)
print('patched')
