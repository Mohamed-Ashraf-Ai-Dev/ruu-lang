p='tests/game/physics_joints.ruu'
s=open(p).read()
s=s.replace('''  fails += check("joint removed", physics::remove_joint(&mut w8, cut) && !physics::is_joint_alive(&w8, cut) && physics::joint_count(&w8) == 0, "count " + to_string(physics::joint_count(&w8)));''','''  let cut_ok = physics::remove_joint(&mut w8, cut);
  let cut_alive = physics::is_joint_alive(&w8, cut);
  fails += check("joint removed", cut_ok && !cut_alive && physics::joint_count(&w8) == 0, "count " + to_string(physics::joint_count(&w8)));''')
s=s.replace('''  fails += check("bad limits refused", !physics::set_joint_limits(&mut w9, good, 1.0, 0.0) && !physics::set_joint_limits(&mut w9, good, 0.0, 0.0 / 0.0), "ok");
  fails += check("bad motor refused", !physics::set_joint_motor(&mut w9, good, 1.0, -1.0) && !physics::set_joint_motor(&mut w9, 99, 1.0, 1.0), "ok");''','''  let lim_bad1 = physics::set_joint_limits(&mut w9, good, 1.0, 0.0);
  let lim_bad2 = physics::set_joint_limits(&mut w9, good, 0.0, 0.0 / 0.0);
  fails += check("bad limits refused", !lim_bad1 && !lim_bad2, "ok");
  let mot_bad1 = physics::set_joint_motor(&mut w9, good, 1.0, -1.0);
  let mot_bad2 = physics::set_joint_motor(&mut w9, 99, 1.0, 1.0);
  fails += check("bad motor refused", !mot_bad1 && !mot_bad2, "ok");''')
open(p,'w').write(s)
print('ok')
