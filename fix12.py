p='compiler/stdruu/physics.ruu'
s=open(p).read()

old = '''      let ba = w.bodies[jt.a as uint64];
      let bb = w.bodies[jt.b as uint64];
      if ba.sleeping && bb.sleeping {'''
new = '''      let ba = w.bodies[jt.a as uint64];
      let bb = w.bodies[jt.b as uint64];
      // limit and motor impulses are solved from scratch each step
      w.joints[j].lim = 0.0;
      w.joints[j].mot = 0.0;
      if ba.sleeping && bb.sleeping {'''
assert s.count(old) == 1
s = s.replace(old, new)

old2 = '''      let ix = -(k22 * r1 - k12 * r2) / det;
      let iy = -(-k12 * r1 + k11 * r2) / det;
      joint_apply_pos(w, j, ix, iy, pa.0, pa.1, pb.0, pb.1, 0.0);
    }
    return;
  }
  if jt.kind == 3 {'''
new2 = '''      let ix = -(k22 * r1 - k12 * r2) / det;
      let iy = -(-k12 * r1 + k11 * r2) / det;
      joint_apply_pos(w, j, ix, iy, pa.0, pa.1, pb.0, pb.1, 0.0);
    }
    if jt.use_limit {
      let a1 = w.bodies[jt.a as uint64];
      let b1 = w.bodies[jt.b as uint64];
      let kAng = a1.inv_inertia + b1.inv_inertia;
      if kAng > 0.0 {
        let ang = norm_angle(b1.angle - a1.angle - jt.ref_angle);
        var cc = 0.0;
        if ang < jt.lower { cc = ang - jt.lower; }
        if ang > jt.upper { cc = ang - jt.upper; }
        if cc != 0.0 {
          if cc > MAX_CORRECTION { cc = MAX_CORRECTION; }
          if cc < -MAX_CORRECTION { cc = -MAX_CORRECTION; }
          let imp = -cc / kAng;
          w.bodies[jt.a as uint64].angle = norm_angle(a1.angle - imp * a1.inv_inertia);
          w.bodies[jt.b as uint64].angle = norm_angle(b1.angle + imp * b1.inv_inertia);
        }
      }
    }
    return;
  }
  if jt.kind == 3 {'''
assert s.count(old2) == 1
s = s.replace(old2, new2)
open(p,'w').write(s)
print('patched2')
