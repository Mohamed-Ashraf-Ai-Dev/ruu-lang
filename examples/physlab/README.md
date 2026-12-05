# PhysLab (Ruu)

Five live physics experiments on a CPU canvas (360x640 logical, integer-upscaled to the screen):
projectile motion, pendulum (RK4), spring-mass, orbit (gravity, Verlet) and collisions (physics2d).
Drag the pendulum bob / spring block, tap the stage in COLLISIONS to drop balls, +/- change parameters.

## Build the APK
Unzip this over the repo root, then (needs zig, see docs/BACKENDS.md):

    node bin/ruu.js build android examples/physlab/main.ruu \
      --package=com.moashraf.physlab --name=PhysLab --version-code=1 --out=out

The package is passed on the command line, and `.github/workflows/physlab-apk.yml` passes the same
one; `ruu.json` carries no `package` field. One set there would be held to the resources.arsc name
field's 127 characters (project.js). Or run that workflow on GitHub Actions.

## Checks that were run (host, interpreter)
    node bin/ruu.js test examples/physlab/test_physlab.ruu --module-root=examples/gfx --module-root=examples/physlab
    node bin/ruu.js run examples/physlab/host_render.ruu --module-root=examples/gfx --module-root=examples/physlab --fs-root=out
(the second writes scene0..4.ppm: the five screens, rendered by the same draw code the phone runs)
