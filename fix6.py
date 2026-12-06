p='compiler/stdruu/physics.ruu'
s=open(p).read()
old = """fn solve_contacts_position(w: &mut World) {
  var i: uint64 = 0;
  while i < w.pairs.len() {
    let p = w.pairs[i];
    let ba = w.bodies[p.a as uint64];
    let bb = w.bodies[p.b as uint64];
    var k: int64 = 0;
    while k < p.n {
      let ax = p.ax[k as uint64];
      let ay = p.ay[k as uint64];
      let bx = p.bx[k as uint64];
      let by = p.by[k as uint64];
      let rax = ax - ba.x;
      let ray = ay - ba.y;
      let rbx = bx - bb.x;
      let rby = by - bb.y;
      let rn_a = rax * p.ny - ray * p.nx;
      let rn_b = rbx * p.ny - rby * p.nx;
      let kn = ba.inv_mass + bb.inv_mass + ba.inv_inertia * rn_a * rn_a + bb.inv_inertia * rn_b * rn_b;
      if kn > 0.0 {
        var c = p.sep[k as uint64] + SLOP;
        if c < 0.0 {
          if c < -MAX_CORRECTION { c = -MAX_CORRECTION; }
          let imp = -c / kn;
          position_impulse(w, p.a, p.b, imp * p.nx, imp * p.ny, ax, ay, bx, by);
        }
      }
      k += 1;
    }
    i += 1;
  }
}"""
new = """fn solve_contacts_position(w: &mut World) {
  var i: uint64 = 0;
  while i < w.pairs.len() {
    let p = w.pairs[i];
    var k: int64 = 0;
    while k < p.n {
      let ba = w.bodies[p.a as uint64];
      let bb = w.bodies[p.b as uint64];
      let ca = glmath::cos(ba.angle);
      let sa = glmath::sin(ba.angle);
      let cb = glmath::cos(bb.angle);
      let sb = glmath::sin(bb.angle);
      let lax = p.la_x[k as uint64];
      let lay = p.la_y[k as uint64];
      let lbx = p.lb_x[k as uint64];
      let lby = p.lb_y[k as uint64];
      let ax = ba.x + ca * lax - sa * lay;
      let ay = ba.y + sa * lax + ca * lay;
      let bx = bb.x + cb * lbx - sb * lby;
      let by = bb.y + sb * lbx + cb * lby;
      let rax = ax - ba.x;
      let ray = ay - ba.y;
      let rbx = bx - bb.x;
      let rby = by - bb.y;
      let sep_now = (bx - ax) * p.nx + (by - ay) * p.ny;
      let rn_a = rax * p.ny - ray * p.nx;
      let rn_b = rbx * p.ny - rby * p.nx;
      let kn = ba.inv_mass + bb.inv_mass + ba.inv_inertia * rn_a * rn_a + bb.inv_inertia * rn_b * rn_b;
      if kn > 0.0 {
        var c = sep_now + SLOP;
        if c < 0.0 {
          if c < -MAX_CORRECTION { c = -MAX_CORRECTION; }
          let imp = -c / kn;
          position_impulse(w, p.a, p.b, imp * p.nx, imp * p.ny, ax, ay, bx, by);
        }
      }
      k += 1;
    }
    i += 1;
  }
}"""
assert old in s
s=s.replace(old,new)
open(p,'w').write(s)
print('ok')
