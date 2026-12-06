p='compiler/stdruu/physics.ruu'
s=open(p).read()
s=s.replace('let r = m * num / (3.0 * den);','let r = m * num / (6.0 * den);')
add = '''
// ---- contact introspection (tests and debug overlays) ----

pub fn pair_a(w: &World, i: int64) -> int64 {
  if i < 0 || i >= w.pairs.len() as int64 { return -1; }
  return w.pairs[i as uint64].a;
}

pub fn pair_b(w: &World, i: int64) -> int64 {
  if i < 0 || i >= w.pairs.len() as int64 { return -1; }
  return w.pairs[i as uint64].b;
}

pub fn pair_points(w: &World, i: int64) -> int64 {
  if i < 0 || i >= w.pairs.len() as int64 { return 0; }
  return w.pairs[i as uint64].n;
}

pub fn pair_normal_x(w: &World, i: int64) -> float64 {
  if i < 0 || i >= w.pairs.len() as int64 { return 0.0; }
  return w.pairs[i as uint64].nx;
}

pub fn pair_normal_y(w: &World, i: int64) -> float64 {
  if i < 0 || i >= w.pairs.len() as int64 { return 0.0; }
  return w.pairs[i as uint64].ny;
}

pub fn pair_sep(w: &World, i: int64, k: int64) -> float64 {
  if i < 0 || i >= w.pairs.len() as int64 { return 0.0; }
  if k < 0 || k >= w.pairs[i as uint64].n { return 0.0; }
  return w.pairs[i as uint64].sep[k as uint64];
}

pub fn pair_normal_impulse(w: &World, i: int64, k: int64) -> float64 {
  if i < 0 || i >= w.pairs.len() as int64 { return 0.0; }
  if k < 0 || k >= w.pairs[i as uint64].n { return 0.0; }
  return w.pairs[i as uint64].pn[k as uint64];
}
'''
s = s + add
open(p,'w').write(s)
print('ok')
