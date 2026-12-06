p='compiler/stdruu/physics.ruu'
s=open(p).read()

# 1. add block fields to Pair
s=s.replace("  pub mu: float64, pub e: float64,\n}","  pub mu: float64, pub e: float64,\n  pub k11: float64, pub k12: float64, pub k22: float64,\n  pub m11: float64, pub m12: float64, pub m22: float64,\n}")
s=s.replace("    kn: [0.0, 0.0], kt: [0.0, 0.0], bias: [0.0, 0.0], mu: 0.0, e: 0.0,\n  };","    kn: [0.0, 0.0], kt: [0.0, 0.0], bias: [0.0, 0.0], mu: 0.0, e: 0.0,\n    k11: 0.0, k12: 0.0, k22: 0.0, m11: 0.0, m12: 0.0, m22: 0.0,\n  };")

# 2. compute the block matrix at the end of prepare_contacts
old_prep_tail = """      p.bias[k as uint64] = bias;
      k += 1;
    }
    w.pairs[i] = p;
    i += 1;
  }
}"""
new_prep_tail = """      p.bias[k as uint64] = bias;
      k += 1;
    }
    if p.n == 2 {
      let a1x = p.ax[0];
      let a1y = p.ay[0];
      let b1x = p.bx[0];
      let b1y = p.by[0];
      let a2x = p.ax[1];
      let a2y = p.ay[1];
      let b2x = p.bx[1];
      let b2y = p.by[1];
      let r1ax = a1x - ba.x;
      let r1ay = a1y - ba.y;
      let r1bx = b1x - bb.x;
      let r1by = b1y - bb.y;
      let r2ax = a2x - ba.x;
      let r2ay = a2y - ba.y;
      let r2bx = b2x - bb.x;
      let r2by = b2y - bb.y;
      let rn1a = r1ax * p.ny - r1ay * p.nx;
      let rn1b = r1bx * p.ny - r1by * p.nx;
      let rn2a = r2ax * p.ny - r2ay * p.nx;
      let rn2b = r2bx * p.ny - r2by * p.nx;
      let mm = ba.inv_mass + bb.inv_mass;
      let iA = ba.inv_inertia;
      let iB = bb.inv_inertia;
      p.k11 = mm + iA * rn1a * rn1a + iB * rn1b * rn1b;
      p.k22 = mm + iA * rn2a * rn2a + iB * rn2b * rn2b;
      p.k12 = mm + iA * rn1a * rn2a + iB * rn1b * rn2b;
      let det = p.k11 * p.k22 - p.k12 * p.k12;
      if det != 0.0 {
        p.m11 = p.k22 / det;
        p.m12 = -p.k12 / det;
        p.m22 = p.k11 / det;
      } else {
        p.m11 = 0.0;
        p.m12 = 0.0;
        p.m22 = 0.0;
      }
    }
    w.pairs[i] = p;
    i += 1;
  }
}"""
assert old_prep_tail in s
s=s.replace(old_prep_tail,new_prep_tail,1)

# 3. replace solve_contacts_velocity with a block-solver version
start = s.index("fn solve_contacts_velocity(w: &mut World) {")
end = s.index("fn solve_contacts_position(w: &mut World) {")
newfn = '''fn contact_vel(w: &World, p: Pair, k: int64, nx: float64, ny: float64) -> float64 {
  let ba = w.bodies[p.a as uint64];
  let bb = w.bodies[p.b as uint64];
  let ax = p.ax[k as uint64];
  let ay = p.ay[k as uint64];
  let bx = p.bx[k as uint64];
  let by = p.by[k as uint64];
  let rax = ax - ba.x;
  let ray = ay - ba.y;
  let rbx = bx - bb.x;
  let rby = by - bb.y;
  let vax = ba.vx - ba.w * ray;
  let vay = ba.vy + ba.w * rax;
  let vbx = bb.vx - bb.w * rby;
  let vby = bb.vy + bb.w * rbx;
  return (vbx - vax) * nx + (vby - vay) * ny;
}

fn solve_contacts_velocity(w: &mut World) {
  var i: uint64 = 0;
  while i < w.pairs.len() {
    var p = w.pairs[i];
    let tx = -p.ny;
    let ty = p.nx;
    if p.n == 2 {
      // Two points solved together: the 2x2 LCP that makes stacks converge.
      let vn1 = contact_vel(w, p, 0, p.nx, p.ny);
      let vn2 = contact_vel(w, p, 1, p.nx, p.ny);
      var b1 = vn1 - p.bias[0];
      var b2 = vn2 - p.bias[1];
      let a1 = p.pn[0];
      let a2 = p.pn[1];
      b1 = b1 - (p.k11 * a1 + p.k12 * a2);
      b2 = b2 - (p.k12 * a1 + p.k22 * a2);
      var x1 = -(p.m11 * b1 + p.m12 * b2);
      var x2 = -(p.m12 * b1 + p.m22 * b2);
      if x1 < 0.0 || x2 < 0.0 {
        if x1 < 0.0 && x2 < 0.0 {
          x1 = 0.0;
          x2 = 0.0;
        } else if x1 < 0.0 {
          x1 = 0.0;
          if p.k22 > 0.0 { x2 = -b2 / p.k22; } else { x2 = 0.0; }
          if x2 < 0.0 { x2 = 0.0; }
        } else {
          x2 = 0.0;
          if p.k11 > 0.0 { x1 = -b1 / p.k11; } else { x1 = 0.0; }
          if x1 < 0.0 { x1 = 0.0; }
        }
      }
      let d1 = x1 - a1;
      let d2 = x2 - a2;
      p.pn[0] = x1;
      p.pn[1] = x2;
      if d1 != 0.0 {
        apply_contact_impulse(w, p.a, p.b, d1 * p.nx, d1 * p.ny, p.ax[0], p.ay[0], p.bx[0], p.by[0], 1.0);
      }
      if d2 != 0.0 {
        apply_contact_impulse(w, p.a, p.b, d2 * p.nx, d2 * p.ny, p.ax[1], p.ay[1], p.bx[1], p.by[1], 1.0);
      }
    } else {
      var k: int64 = 0;
      while k < p.n {
        let vn = contact_vel(w, p, k, p.nx, p.ny);
        let dPn = p.kn[k as uint64] * (p.bias[k as uint64] - vn);
        var pn = p.pn[k as uint64] + dPn;
        if pn < 0.0 { pn = 0.0; }
        let applied = pn - p.pn[k as uint64];
        p.pn[k as uint64] = pn;
        if applied != 0.0 {
          apply_contact_impulse(w, p.a, p.b, applied * p.nx, applied * p.ny, p.ax[k as uint64], p.ay[k as uint64], p.bx[k as uint64], p.by[k as uint64], 1.0);
        }
        k += 1;
      }
    }
    // friction, per point, using the normal impulse the block just settled on
    var q: int64 = 0;
    while q < p.n {
      let ba2 = w.bodies[p.a as uint64];
      let bb2 = w.bodies[p.b as uint64];
      let ax = p.ax[q as uint64];
      let ay = p.ay[q as uint64];
      let bx = p.bx[q as uint64];
      let by = p.by[q as uint64];
      let rax = ax - ba2.x;
      let ray = ay - ba2.y;
      let rbx = bx - bb2.x;
      let rby = by - bb2.y;
      let vax = ba2.vx - ba2.w * ray;
      let vay = ba2.vy + ba2.w * rax;
      let vbx = bb2.vx - bb2.w * rby;
      let vby = bb2.vy + bb2.w * rbx;
      let vt = (vbx - vax) * tx + (vby - vay) * ty;
      let dPt = p.kt[q as uint64] * (-vt);
      let maxPt = p.mu * p.pn[q as uint64];
      var pt = p.pt[q as uint64] + dPt;
      if pt > maxPt { pt = maxPt; }
      if pt < -maxPt { pt = -maxPt; }
      let applied_t = pt - p.pt[q as uint64];
      p.pt[q as uint64] = pt;
      if applied_t != 0.0 {
        apply_contact_impulse(w, p.a, p.b, applied_t * tx, applied_t * ty, ax, ay, bx, by, 1.0);
      }
      q += 1;
    }
    w.pairs[i] = p;
    i += 1;
  }
}

'''
s = s[:start] + newfn + s[end:]
open(p,'w').write(s)
print('ok')
