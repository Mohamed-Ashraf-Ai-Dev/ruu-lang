p='compiler/stdruu/physics.ruu'
s=open(p).read()

# --- revolute: motor block before limit block ---
iA = s.index('  // angular limit')
iM = s.index('  // motor\n', iA)
iEnd = s.index('\n}\n\nfn prismatic_axes', iM)
s = s[:iA] + s[iM:iEnd] + '\n' + s[iA:iM] + s[iEnd:]

# --- prismatic: motor block before limit block ---
iL = s.index('  // limit along the axis')
iM2 = s.index('  // motor along the axis', iL)
iEnd2 = s.index('\n}\n\nfn solve_weld_velocity', iM2)
s = s[:iL] + s[iM2:iEnd2] + '\n' + s[iL:iM2] + s[iEnd2:]

open(p,'w').write(s)
print('reordered')
