p='compiler/stdruu/physics.ruu'
s=open(p).read()
a='''      print("DBG lim c=" + to_string(c) + " cdot=" + to_string(cdot) + " dImp=" + to_string(dImp) + " applied=" + to_string(applied) + " kAng=" + to_string(kAng));
      joint_apply(w, j, 0.0, 0.0, pa.0, pa.1, pb.0, pb.1, applied);'''
b='''      print("DBG before=" + to_string(w.bodies[jt.b as uint64].w) + " cdot=" + to_string(cdot) + " applied=" + to_string(applied) + " kAng=" + to_string(kAng) + " bm=" + to_string(bb.inv_mass) + " bi=" + to_string(bb.inv_inertia) + " am=" + to_string(ba.inv_mass) + " ai=" + to_string(ba.inv_inertia) + " pairs=" + to_string(w.pairs.len() as int64));
      joint_apply(w, j, 0.0, 0.0, pa.0, pa.1, pb.0, pb.1, applied);
      print("DBG after=" + to_string(w.bodies[jt.b as uint64].w));'''
assert s.count(a)==1
open(p,'w').write(s.replace(a,b))
print('dbg2')
