p='compiler/stdruu/physics.ruu'
s=open(p).read()
a='''      let applied = lim - jt.lim;
      w.joints[j as uint64].lim = lim;
      joint_apply(w, j, 0.0, 0.0, pa.0, pa.1, pb.0, pb.1, applied);'''
b='''      let applied = lim - jt.lim;
      w.joints[j as uint64].lim = lim;
      print("DBG lim c=" + to_string(c) + " cdot=" + to_string(cdot) + " dImp=" + to_string(dImp) + " applied=" + to_string(applied) + " kAng=" + to_string(kAng));
      joint_apply(w, j, 0.0, 0.0, pa.0, pa.1, pb.0, pb.1, applied);'''
assert s.count(a)==1
open(p,'w').write(s.replace(a,b))
print('dbg on')
