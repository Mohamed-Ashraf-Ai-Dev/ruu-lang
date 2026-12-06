p='tests/game/physics_world.ruu'
s=open(p).read()
s=s.replace('fn min_vertex_y(w: &physics::World, id: int64) -> float64 {\n  var m = 1.0e9;','fn max_vertex_y(w: &physics::World, id: int64) -> float64 {\n  var m = -1.0e9;')
s=s.replace('    if y < m { m = y; }','    if y > m { m = y; }')
s=s.replace('near(min_vertex_y(&w8, poly), 9.5, 0.03), "lowest vertex " + to_string(min_vertex_y(&w8, poly))','near(max_vertex_y(&w8, poly), 9.5, 0.03), "lowest vertex " + to_string(max_vertex_y(&w8, poly))')
open(p,'w').write(s)
print('ok')
