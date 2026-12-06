p='compiler/stdruu/physics.ruu'
s=open(p).read()

# strip debug prints
dbg = '''      print("DBG before=" + to_string(w.bodies[jt.b as uint64].w) + " cdot=" + to_string(cdot) + " applied=" + to_string(applied) + " kAng=" + to_string(kAng) + " bm=" + to_string(bb.inv_mass) + " bi=" + to_string(bb.inv_inertia) + " am=" + to_string(ba.inv_mass) + " ai=" + to_string(ba.inv_inertia) + " pairs=" + to_string(w.pairs.len() as int64));
'''
assert dbg in s
s = s.replace(dbg, '')
dbg2 = '''      print("DBG after=" + to_string(w.bodies[jt.b as uint64].w));
'''
assert dbg2 in s
s = s.replace(dbg2, '')

# revolute limit: fresh angular velocities
a = '''    if active {
      let cdot = bb.w - ba.w;
      let dImp = -(cdot + clamp_bias(BETA * c / dt, dt)) / kAng;'''
b = '''    if active {
      let aw = w.bodies[jt.a as uint64].w;
      let bw = w.bodies[jt.b as uint64].w;
      let cdot = bw - aw;
      let dImp = -(cdot + clamp_bias(BETA * c / dt, dt)) / kAng;'''
assert s.count(a) == 1
s = s.replace(a, b)

# revolute motor: fresh angular velocities
a = '''    let cdot = bb.w - ba.w - jt.motor_speed;'''
b = '''    let aw = w.bodies[jt.a as uint64].w;
    let bw = w.bodies[jt.b as uint64].w;
    let cdot = bw - aw - jt.motor_speed;'''
assert s.count(a) == 1
s = s.replace(a, b)

# prismatic limit: fresh point velocities
a = '''      let r1 = (vbx - vax) * axx + (vby - vay) * axy + clamp_bias(BETA * c / dt, dt);
      let r2 = (bb.w - ba.w);'''
b = '''      let a2 = w.bodies[jt.a as uint64];
      let b2 = w.bodies[jt.b as uint64];
      let vax2 = a2.vx - a2.w * ray;
      let vay2 = a2.vy + a2.w * rax;
      let vbx2 = b2.vx - b2.w * rby;
      let vby2 = b2.vy + b2.w * rbx;
      let r1 = (vbx2 - vax2) * axx + (vby2 - vay2) * axy + clamp_bias(BETA * c / dt, dt);
      let r2 = b2.w - a2.w;'''
assert s.count(a) == 1
s = s.replace(a, b)

# prismatic motor: fresh point velocities
a = '''      let r1 = (vbx - vax) * axx + (vby - vay) * axy - jt.motor_speed;
      let r2 = bb.w - ba.w;'''
b = '''      let a3 = w.bodies[jt.a as uint64];
      let b3 = w.bodies[jt.b as uint64];
      let vax3 = a3.vx - a3.w * ray;
      let vay3 = a3.vy + a3.w * rax;
      let vbx3 = b3.vx - b3.w * rby;
      let vby3 = b3.vy + b3.w * rbx;
      let r1 = (vbx3 - vax3) * axx + (vby3 - vay3) * axy - jt.motor_speed;
      let r2 = b3.w - a3.w;'''
assert s.count(a) == 1
s = s.replace(a, b)

open(p,'w').write(s)
print('patched4')
