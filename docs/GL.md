# gl: WebGL from Ruu

Modules (bundled, `import gl;` etc.; all in compiler/stdruu, written in Ruu):

- `gl`      raw WebGL calls (`gl::gl_viewport`, `gl::gl_draw_arrays`, ...), enum constants, and Ruu helpers: `start`, `program`, `program_attribs`, `check`, `vertex_buffer`, `index_buffer`, `attrib`, `texture_rgba`, `texture_url`, `render_target`, `loop_frames`, `seconds`, `pixel_text`.
- `glmath`  sin/cos/tan/atan2 (pure Ruu), `Vec3`, `Mat4` (column-major).
- `gl3d`    meshes (cube, sphere, plane, cylinder, custom), camera, Blinn-Phong with one directional and one point light, textures.
- `gl2d`    batched sprites, sprite sheets, animation, tilemaps, camera zoom, rects, lines, text.

Host: compiler/backend/gl_host.js (inlined into program.html next to the ui host). Numbers cross
the boundary through a staging list (`gl_stage_*`). Shader strings need `{{` and `}}` for braces.
Build: `ruu build prog.ruu --backend=js --target=html --out=out`. Examples: examples/gl/. Tests: `node --test tests/gl.test.js` (needs Chrome).

## On the wasm target

`ruu build prog.ruu --backend=wasm --target=html` runs gl programs too (the page installs the same gl host as the JS backend). tests/gl_wasm.test.js builds each examples/gl program for wasm, runs it in headless Chrome, checks probes, an image diff, input events, and that wasm and js print the same pixels. It needs zig (RUU_ZIG) and Chrome, and skips without them. Checked on Chrome 157 with SwiftShader only.

Frame-time benchmark: `examples/gl/bench_cube3d.ruu` (no rAF; needs real time, so not run under --virtual-time-budget). `gl::texture_url` keeps the filter and wrap set by `texture_style` after the image loads.
