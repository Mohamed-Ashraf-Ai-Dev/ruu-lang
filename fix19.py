p='tests/game/physics_joints.ruu'
s=open(p).read()
a='''    if glmath::abs(physics::angular_velocity(&w5, arm5)) > spin { spin = glmath::abs(physics::angular_velocity(&w5, arm5)); }
    i += 1;
  }'''
b='''    i += 1;
  }
  spin = glmath::abs(physics::angular_velocity(&w5, arm5));'''
assert s.count(a)==1
s=s.replace(a,b)
s=s.replace('fails += check("hinge limit settles", spin < 0.05, "peak spin " + to_string(spin));','fails += check("hinge limit settles", spin < 0.01, "rest spin " + to_string(spin));')
open(p,'w').write(s)
print('ok')
