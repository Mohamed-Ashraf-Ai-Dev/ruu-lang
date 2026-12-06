p='compiler/stdruu/physics.ruu'
s=open(p).read()
a="""      if sep > 0.0 {
        bias = -sep / dt;
      } else {
        bias = -BETA * sep / dt;
      }"""
b="""      if sep > 0.0 {
        bias = -sep / dt;
      } else {
        bias = 0.0;
      }"""
assert a in s
s=s.replace(a,b)
open(p,'w').write(s)
print('ok')
