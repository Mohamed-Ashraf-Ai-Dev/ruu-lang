p='compiler/stdruu/physics.ruu'
s=open(p).read()
old = """        let da = ba.inv_mass > 0.0 && !ba.sleeping;
        let db = bb.inv_mass > 0.0 && !bb.sleeping;
        if da || db {
          if da && bb.inv_mass > 0.0 && bb.sleeping { wake(w, pb.id); }
          if db && ba.inv_mass > 0.0 && ba.sleeping { wake(w, pa.id); }"""
new = """        let da = ba.inv_mass > 0.0 && !ba.sleeping;
        let db = bb.inv_mass > 0.0 && !bb.sleeping;
        let dyna = ba.inv_mass > 0.0 || bb.inv_mass > 0.0;
        if dyna {
          if da && bb.inv_mass > 0.0 && bb.sleeping { wake(w, pb.id); }
          if db && ba.inv_mass > 0.0 && ba.sleeping { wake(w, pa.id); }"""
assert old in s
s = s.replace(old, new)
open(p,'w').write(s)
print('patched')
