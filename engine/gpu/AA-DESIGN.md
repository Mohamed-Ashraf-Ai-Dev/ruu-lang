# Smooth-edge AA for GPU paths — design (not shipped)

Status: fringe AA and the silhouette shadow are in the android gfx module and in
the host proof; the metric below is the one Main set on 2026-12-04. Baseline pain:
GPU triangle edges are point-sampled; the host diff against the CPU analytic-AA
reference was bad at the edges (maxd 122 in the first measurement, 218 after the
silhouette shadow landed, 42 after the grid labels moved to the Plex face).
Device MSAA (msaa=1) smooths on screen but its
default-framebuffer readback is undefined on GLES2 — the Android 16 phone reads
back all zeros, which is why the resolve FBO exists. So MSAA can never be the
proof path; it is display-only decoration.

## Options weighed

1. MSAA everywhere. Rejected as the AA answer: driver-dependent sample counts,
   readback undefined (proven on device), does not compose with FBO effects,
   and the host shim cannot reproduce it, so device output can never be
   pixel-compared against the CPU reference.

2. Fringe AA (NanoVG-style signed-distance fringe). The tessellator emits a
   ~1px wide strip of extra triangles along every true contour edge; each
   fringe vertex carries a signed distance to the edge; the fragment shader
   multiplies alpha by clamp(dist + 0.5, 0, 1). Pure GLES2, deterministic,
   and — decisive for us — the host shim can implement the exact same coverage
   curve, so device vs CPU-reference pixel diffs stay meaningful.

3. Supersample resolve. Render the scene into a 2x FBO, downsample at present
   (4-tap box). Simple, uniform AA over paths+gradients+textures, and it reuses
   the resolve-FBO machinery just landed. Cost: 4x fill on the scene pass and a
   41 MB FBO at 1080x2400. Good eventual "quality mode", heavy as the default.

4. Coverage-mask renderers (Pathfinder-class). Out of scope for now.

## Recommendation: fringe AA behind gpu::set_fringe(1), supersample later

### Vertex/layout change
Batch vertex goes from 4 floats (x, y, u, v) to 5: (x, y, u, v, dist).
dist = signed pixel distance to the nearest contour edge, +0.5 inside, -0.5 at
the expanded outer edge. Interior fan vertices get dist = 1 (fully covered).
New glue entry `ruu_gfx_tris_add_d(...)` (or a flag on the batch: dist pointer
present when fringe is on, keeping the 4-float path for textures/uv quads).

### Fragment shader (solid + gradient fills)
```
varying float vdist;
...
float cover = clamp(vdist + 0.5, 0.0, 1.0);
gl_FragColor = vec4(fill.rgb, fill.a * cover);
```
mediump-safe: dist is in [-1, 1], no pixel-space math. Gradient/texture modes
multiply the same coverage term.

### Tessellator (tess.ruu)
- After ear clipping, walk each contour (outer + holes). For every contour
  edge emit a fringe quad: two vertices ON the edge (dist=+0.5) and two offset
  outward by 1px along the edge normal (dist=-0.5). Hole contours get opposite
  normals (winding sign tells which side is "out").
- Only TRUE contour edges get fringes; internal triangulation edges never do,
  so adjacent fill triangles cannot seam (the NanoVG seam problem comes from
  fringing internal edges; we know which is which at tessellation time).
- Fill fan triangles keep dist=1 at contour vertices... no: contour vertices
  shared between fan and fringe must carry dist=+0.5 for the fringe and the
  fan must not shrink. Simplest correct form: fan emitted as today with
  dist=1 everywhere; the fringe strip overlaps the edge inward by 0.5px and
  outward by 0.5px... (exact offsets tuned on host: start with NanoVG's
  fringeWidth = 1.0, dist in [0,1] mapped to coverage).

### Failure modes to test (host, before any device run)
- Star tips (acute angles): fringe quads of adjacent edges overlap; union of
  coverage must not exceed 1 (clamp in shader handles it; check no dark seams).
- Donut hole: inner contour fringe direction.
- Translucent fills (donut alpha=180): fringe blends against background only,
  never against the shape's own fan (draw fan first, fringe after, same paint).
- Tiny paths (bird): fringe wider than the feature → degenerate; clamp.

### The metric (Main, 2026-12-04)
The gate is **interior parity**: every pixel the CPU reference draws as interior
must match within 2 levels. It is a pass/fail number, and it is 0 bad today.

Edge pixels are reported as a **distribution**, never as one number: how many are
exact, how many are within 2, and the share within 16. The share within 16 is the
headline for edges; a distribution is what tells a reader whether a change moved
the whole edge or a handful of pixels.

`maxd` is a **diagnostic only**. It is the single worst pixel in the band, so one
stray pixel can dominate it; it is recorded to find that pixel, never as a target
to tune. Nothing in this document is allowed to chase maxd down by softening the
reference or widening the band - if maxd is bad, name the pixel.

Report format: FBH, same/le2/le16/worse, maxd (diagnostic), interior n/same/bad.
Stills are inspected at 1:1 on the phone frame (1080x2400) and on the host
surface (360x800); the FRINGE-PASS line belongs to the host proof.

### Later: supersample quality mode
gpu::set_ssaa(2): scene renders into a 2x resolve FBO (machinery exists),
present does a 2x2 box downsample. Uniform AA for paths+gradients+textures,
usable for stills/marketing shots; too heavy as the default frame path on
tile GPUs.
