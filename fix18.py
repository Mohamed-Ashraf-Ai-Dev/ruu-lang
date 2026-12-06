p='compiler/stdruu/physics.ruu'
s=open(p).read()

a = '''  // motor
  if kAng > 0.0 && jt.use_motor {'''
b = '''  let kAng = ba.inv_inertia + bb.inv_inertia;
  // motor
  if kAng > 0.0 && jt.use_motor {'''
assert s.count(a) == 1
s = s.replace(a, b)

a = '''  // angular limit
  let kAng = ba.inv_inertia + bb.inv_inertia;
  if kAng > 0.0 && jt.use_limit {'''
b = '''  // angular limit
  if kAng > 0.0 && jt.use_limit {'''
assert s.count(a) == 1
s = s.replace(a, b)

# prismatic position limit: clamp the translation along the axis after the perpendicular solve
a = '''      let i1 = -(k22 * r1 - k12 * r2) / det;
      let i2 = -(-k12 * r1 + k11 * r2) / det;
      joint_apply_pos(w, j, i1 * px, i1 * py, pa.0, pa.1, pb.0, pb.1, i2);
    }
    return;
  }
  if jt.kind == 4 {'''
b = '''      let i1 = -(k22 * r1 - k12 * r2) / det;
      let i2 = -(-k12 * r1 + k11 * r2) / det;
      joint_apply_pos(w, j, i1 * px, i1 * py, pa.0, pa.1, pb.0, pb.1, i2);
    }
    if jt.use_limit {
      let a2 = w.bodies[jt.a as uint64];
      let b2 = w.bodies[jt.b as uint64];
      let pa2 = world_of(&a2, jt.ax, jt.ay);
      let pb2 = world_of(&b2, jt.bx, jt.by);
      let dx2 = pb2.0 - pa2.0;
      let dy2 = pb2.1 - pa2.1;
      let tt = axx * dx2 + axy * dy2;
      var cc = 0.0;
      if tt < jt.lower { cc = tt - jt.lower; }
      if tt > jt.upper { cc = tt - jt.upper; }
      if cc != 0.0 {
        if cc > MAX_CORRECTION { cc = MAX_CORRECTION; }
        if cc < -MAX_CORRECTION { cc = -MAX_CORRECTION; }
        let rax2 = pa2.0 - a2.x;
        let ray2 = pa2.1 - a2.y;
        let rbx2 = pb2.0 - b2.x;
        let rby2 = pb2.1 - b2.y;
        let s1c = cross2(dx2 + rax2, dy2 + ray2, axx, axy);
        let s2c = cross2(rbx2, rby2, axx, axy);
        let u11 = a2.inv_mass + b2.inv_mass + a2.inv_inertia * s1c * s1c + b2.inv_inertia * s2c * s2c;
        let u12 = a2.inv_inertia * s1c + b2.inv_inertia * s2c;
        let u22 = a2.inv_inertia + b2.inv_inertia;
        let udet = u11 * u22 - u12 * u12;
        if udet > 0.0 {
          let j1 = -u22 * cc / udet;
          let j2 = u12 * cc / udet;
          joint_apply_pos(w, j, j1 * axx, j1 * axy, pa2.0, pa2.1, pb2.0, pb2.1, j2);
        }
      }
    }
    return;
  }
  if jt.kind == 4 {'''
assert s.count(a) == 1
s = s.replace(a, b)
open(p,'w').write(s)
print('patched5')
