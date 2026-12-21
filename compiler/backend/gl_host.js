// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// The browser side of the `gl` library: the functions a Ruu program reaches with
// `extern "js" fn gl_...;` (they bind to globalThis.ruuHost.<name>). Written as one
// self-contained function so the html build can inline it with String(installGlHost).
//
// Model: WebGL objects live in one table and cross the boundary as int32 handles (0 is
// "none"). One context is current at a time (gl_use). Arrays never cross the boundary, so
// numbers go through a staging list: gl_stage_clear(), gl_stage_push(x) ..., then an upload
// call (gl_buffer_data_f32, gl_u_mat4, gl_tex_image_bytes, ...) reads it. Callbacks are
// fn() only; per-frame state (time, keys, pointer) is polled with gl_time, gl_key, gl_mouse_x.
//
// This file is a replaceable host: when the general JS-interop mechanism lands, the same
// calls can be made from Ruu directly and this file goes away.
export function installGlHost(host, doc) {
  const objs = [null];          // handle -> WebGL object (or {loc} wrapper for uniforms)
  const ctxs = [null];          // ctx id -> { gl, canvas, v2 }
  let cur = null;               // current ctx record
  let log = '';                 // last shader/program log
  let stage = [];
  let readback = new Uint8Array(0);
  const input = { keys: new Set(), pressed: new Set(), mx: 0, my: 0, down: false, pdown: false, wheel: 0, buttons: 0, tx: 0, ty: 0, hooked: new Set() };
  let loopFn = null, loopOn = false, frames = 0, t0 = 0;
  const bad = (m) => { throw new Error('gl: ' + m); };
  const G = () => (cur ? cur.gl : bad('no current context (call gl_create then gl_use)'));
  // THE DEVICE PIXEL RATIO, THE SAME RULE THE CANVAS HOST USES. A canvas has a backing store
  // (canvas.width/height - the pixels the browser rasterizes into) and a CSS box (style.width and
  // style.height - the space it takes on the page). The host keeps the backing store at device
  // resolution and pins the CSS box to the logical size, so a program draws in logical pixels and
  // lands on real device pixels without knowing the ratio.
  //
  // EVERY COORDINATE AN APP PASSES IS LOGICAL and is converted here: viewport, scissor and
  // read_pixels. The two exceptions are named where they live: gl_canvas_w/h report the LOGICAL
  // size (so gl2d/gl3d's `gl_viewport(0, 0, gl_canvas_w(), gl_canvas_h())` fills the screen),
  // and gl_buffer_w/h report the backing store.
  //
  // The conversion applies only to a canvas this host sized, or one the canvas host sized: a
  // canvas that came from somewhere else keeps its own convention rather than being scaled twice.
  const deviceRatio = () => { const d = globalThis.devicePixelRatio; return Number.isFinite(d) && d > 0 ? d : 1; };
  const ratioOf = (c) => c.$glr ?? c.$c2dpr ?? 1;
  const px = (c, n) => Math.round(n * ratioOf(c));
  const sizeCanvas = (c, w, h) => {
    const r = deviceRatio();
    c.$glw = w; c.$glh = h; c.$glr = r;
    c.width = Math.max(1, Math.round(w * r));
    c.height = Math.max(1, Math.round(h * r));
    c.style.width = w + 'px';
    c.style.height = h + 'px';
    c.style.maxWidth = '100%';
    c.style.display = 'block';
    return c;
  };
  const logicalW = (c) => (c.$glw !== undefined ? c.$glw : c.$c2w !== undefined ? c.$c2w : c.width);
  const logicalH = (c) => (c.$glh !== undefined ? c.$glh : c.$c2h !== undefined ? c.$c2h : c.height);
  // A viewport and a scissor are in the units of the framebuffer that is bound. The default
  // framebuffer is the canvas, which is device-sized behind a logical API; a framebuffer object
  // was created by the app at a size it chose, so its pixels are already the app's units.
  let onDefaultFb = true;
  const owner = [null];         // handle -> the ctx record that made it (gl_destroy frees them with it)
  let loopCtx = null;
  const keep = (o) => { if (!o) return 0; objs.push(o); owner.push(cur); return objs.length - 1; };
  const get = (h) => (h === 0 ? null : (objs[h] ?? bad('bad handle ' + h)));
  const guard = (f) => (...a) => {
    try { return f(...a); } catch (e) { host.err(`error: gl handler: ${e && e.message ? e.message : e}\n`); return undefined; }
  };
  const hookListeners = new Map(); // canvas -> [name, fn] pairs, so gl_destroy can take them off
  const hook = (canvas) => {
    if (input.hooked.has(canvas)) return;
    input.hooked.add(canvas);
    const ls = [];
    const on = (name, fn, opt) => { canvas.addEventListener(name, fn, opt); ls.push([name, fn]); };
    hookListeners.set(canvas, ls);
    // Logical pixels, like everything else an app sees. The CSS box is the logical size, so on an
    // unstretched canvas this is the distance from the corner; a box narrowed by maxWidth:100%
    // still reports the logical position under the pointer rather than a buffer pixel.
    const pos = (ev) => {
      const r = canvas.getBoundingClientRect();
      input.mx = (ev.clientX - r.left) * (logicalW(canvas) / r.width);
      input.my = (ev.clientY - r.top) * (logicalH(canvas) / r.height);
    };
    on('pointermove', (ev) => pos(ev));
    on('pointerdown', (ev) => { pos(ev); input.down = true; input.pdown = true; input.buttons = ev.buttons; });
    on('pointerup', (ev) => { pos(ev); input.down = false; input.buttons = ev.buttons; });
    on('pointerleave', () => { input.down = false; });
    on('wheel', (ev) => { input.wheel += ev.deltaY; ev.preventDefault(); }, { passive: false });
    canvas.style.touchAction = 'none';
    canvas.tabIndex = 0;
  };
  let keyListeners = null;
  if (!host.$keys_hooked) {
    host.$keys_hooked = true;
    const kd = (ev) => { if (!input.keys.has(ev.code)) input.pressed.add(ev.code); input.keys.add(ev.code); };
    const ku = (ev) => { input.keys.delete(ev.code); };
    doc.addEventListener('keydown', kd);
    doc.addEventListener('keyup', ku);
    keyListeners = [kd, ku]; // gl_dispose takes them off again (page Restart)
  }
  // Textures made by the host (text, canvas, image) are usually not power-of-two and have no
  // mipmaps: linear filtering and edge clamping keep them complete in WebGL1 as well.
  const plain = (g) => {
    g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR); g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MAG_FILTER, g.LINEAR);
    g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE); g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE);
  };
  const f32 = () => new Float32Array(stage);
  const kindOf = (o) => o;

  const create = (c, aa) => {
      if (!c || !c.getContext) { log = 'not a canvas'; return 0; }
      const attrs = { antialias: !!aa, alpha: false, depth: true, stencil: true, preserveDrawingBuffer: true };
      let gl = c.getContext('webgl2', attrs), v2 = true;
      if (!gl) { gl = c.getContext('webgl', attrs) || c.getContext('experimental-webgl', attrs); v2 = false; }
      if (!gl) { log = 'WebGL is not available in this browser'; return 0; }
      ctxs.push({ gl, canvas: c, v2, vaoExt: v2 ? null : gl.getExtension('OES_vertex_array_object'), instExt: v2 ? null : gl.getExtension('ANGLE_instanced_arrays'), $disposed: false });
      hook(c);
      cur = ctxs[ctxs.length - 1];
      return ctxs.length - 1;
  };

  Object.assign(host, {
    // ---- context ----
    // gl_canvas(w, h) -> element handle of a new canvas (use it with ui_append, or gl_mount).
    gl_canvas: (w, h) => {
      const hd = host.ui_create('canvas'); const c = host.$el(hd);
      sizeCanvas(c, w, h);
      return hd;
    },
    gl_mount: (hd) => { host.ui_append(0, hd); },
    // gl_create(canvas_handle, antialias) -> ctx id, or 0 when WebGL is unavailable
    // (gl_last_log then says why). Prefers WebGL2, falls back to WebGL1.
    gl_create: (canvasH, aa) => create(host.$el(canvasH), aa),
    // The same for a canvas made through the web library (web::create): web's own handle table.
    gl_create_web: (canvasH, aa) => create(host.$web_el(canvasH), aa),
    gl_use: (id) => { cur = ctxs[id] ?? bad('bad context ' + id); },
    gl_version: () => (cur ? (cur.v2 ? 2 : 1) : 0),
    gl_last_log: () => log,
    gl_error: () => G().getError(),
    gl_ext: (name) => !!G().getExtension(name),
    gl_param_int: (p) => { const v = G().getParameter(p); return typeof v === 'number' ? v | 0 : 0; },
    gl_param_string: (p) => String(G().getParameter(p)),
    // Logical, like the coordinates an app passes: gl2d and gl3d fill the screen with
    // gl_viewport(0, 0, gl_canvas_w(), gl_canvas_h()) and that has to keep working.
    gl_canvas_w: () => logicalW(cur.canvas),
    gl_canvas_h: () => logicalH(cur.canvas),
    // The backing store, for framebuffer and texture math that is in device pixels.
    gl_buffer_w: () => G().drawingBufferWidth,
    gl_buffer_h: () => G().drawingBufferHeight,
    gl_resize: (w, h) => {
      const c = sizeCanvas(cur.canvas, w, h);
      // Assigning width or height resizes the drawing buffer, and the viewport is set back to the
      // full buffer here rather than left to whatever the browser does with it.
      cur.gl.viewport(0, 0, c.width, c.height);
    },

    // ---- shaders and programs ----
    gl_shader: (type, src) => {
      const g = G(); const s = g.createShader(type);
      g.shaderSource(s, src); g.compileShader(s);
      if (!g.getShaderParameter(s, g.COMPILE_STATUS)) { log = g.getShaderInfoLog(s) || 'shader compile failed'; g.deleteShader(s); return 0; }
      log = '';
      return keep(s);
    },
    // attribs: attribute names separated by spaces, bound to locations 0, 1, 2... before linking
    // ("" leaves it to the browser).
    gl_program: (vs, fs, attribs) => {
      const g = G(); const p = g.createProgram();
      g.attachShader(p, get(vs)); g.attachShader(p, get(fs));
      attribs.split(/\s+/).filter(Boolean).forEach((n, i) => g.bindAttribLocation(p, i, n));
      g.linkProgram(p);
      if (!g.getProgramParameter(p, g.LINK_STATUS)) { log = g.getProgramInfoLog(p) || 'program link failed'; g.deleteProgram(p); return 0; }
      log = '';
      return keep(p);
    },
    gl_bind_attrib: (p, loc, name) => { G().bindAttribLocation(get(p), loc, name); },
    gl_use_program: (p) => { G().useProgram(get(p)); },
    gl_attrib_loc: (p, name) => G().getAttribLocation(get(p), name),
    gl_uniform_loc: (p, name) => { const l = G().getUniformLocation(get(p), name); return l ? keep(l) : 0; },
    gl_delete_object: (h) => {
      const g = G(), o = get(h); if (!o) return;
      if (o instanceof WebGLProgram) g.deleteProgram(o);
      else if (o instanceof WebGLShader) g.deleteShader(o);
      else if (o instanceof WebGLBuffer) g.deleteBuffer(o);
      else if (o instanceof WebGLTexture) g.deleteTexture(o);
      else if (o instanceof WebGLFramebuffer) g.deleteFramebuffer(o);
      else if (o instanceof WebGLRenderbuffer) g.deleteRenderbuffer(o);
      // A vertex array is deleted through the context that created it: on WebGL1 that is the
      // OES_vertex_array_object extension, whose objects are not WebGLVertexArrayObject instances.
      else if (o.$vao || (cur.v2 && typeof WebGLVertexArrayObject !== 'undefined' && o instanceof WebGLVertexArrayObject)) {
        const c = owner[h] ?? cur;
        if (c.v2) c.gl.deleteVertexArray(o);
        else if (c.vaoExt) c.vaoExt.deleteVertexArrayOES(o);
      }
      objs[h] = null;
      owner[h] = null;
    },

    // ---- uniforms (location handle from gl_uniform_loc; 0 is ignored like WebGL does) ----
    gl_u1f: (l, x) => { G().uniform1f(get(l), x); },
    gl_u2f: (l, x, y) => { G().uniform2f(get(l), x, y); },
    gl_u3f: (l, x, y, z) => { G().uniform3f(get(l), x, y, z); },
    gl_u4f: (l, x, y, z, w) => { G().uniform4f(get(l), x, y, z, w); },
    gl_u1i: (l, x) => { G().uniform1i(get(l), x); },
    gl_u_mat4: (l) => { G().uniformMatrix4fv(get(l), false, f32()); },      // staged 16 floats, column-major
    gl_u_mat3: (l) => { G().uniformMatrix3fv(get(l), false, f32()); },
    gl_u_vec3_array: (l) => { G().uniform3fv(get(l), f32()); },
    gl_u_vec4_array: (l) => { G().uniform4fv(get(l), f32()); },
    gl_u_float_array: (l) => { G().uniform1fv(get(l), f32()); },

    // ---- staging list ----
    gl_stage_clear: () => { stage = []; },
    gl_stage_push: (x) => { stage.push(x); },
    gl_stage_push2: (a, b) => { stage.push(a, b); },
    gl_stage_push3: (a, b, c) => { stage.push(a, b, c); },
    gl_stage_push4: (a, b, c, d) => { stage.push(a, b, c, d); },
    gl_stage_len: () => stage.length,
    // Parses numbers separated by spaces/commas/newlines onto the staging list: static mesh
    // data can be one string literal in Ruu.
    gl_stage_parse: (s) => { for (const t of s.split(/[\s,]+/)) if (t !== '') { const v = Number(t); if (!Number.isFinite(v)) bad('gl_stage_parse: bad number ' + t); stage.push(v); } },

    // ---- buffers ----
    gl_buffer: () => keep(G().createBuffer()),
    gl_bind_buffer: (target, b) => { G().bindBuffer(target, get(b)); },
    gl_buffer_data_f32: (target, usage) => { G().bufferData(target, f32(), usage); },
    gl_buffer_data_u16: (target, usage) => { G().bufferData(target, new Uint16Array(stage), usage); },
    gl_buffer_data_u32: (target, usage) => {
      if (!cur.v2 && !cur.gl.getExtension('OES_element_index_uint')) bad('32-bit indices need WebGL2');
      G().bufferData(target, new Uint32Array(stage), usage);
    },
    gl_buffer_data_u8: (target, usage) => { G().bufferData(target, new Uint8Array(stage), usage); },
    gl_buffer_sub_f32: (target, byteOffset) => { G().bufferSubData(target, byteOffset, f32()); },
    gl_buffer_alloc: (target, bytes, usage) => { G().bufferData(target, bytes, usage); },

    // ---- vertex arrays and attributes ----
    gl_vao: () => {
      const g = G();
      const v = cur.v2 ? g.createVertexArray() : (cur.vaoExt ? cur.vaoExt.createVertexArrayOES() : null);
      if (!v) return 0;
      v.$vao = true;
      return keep(v);
    },
    gl_bind_vao: (h) => {
      const g = G(), o = get(h);
      if (cur.v2) g.bindVertexArray(o); else if (cur.vaoExt) cur.vaoExt.bindVertexArrayOES(o);
    },
    gl_enable_attrib: (loc) => { G().enableVertexAttribArray(loc); },
    gl_disable_attrib: (loc) => { G().disableVertexAttribArray(loc); },
    gl_attrib_ptr: (loc, size, type, normalized, stride, offset) => { G().vertexAttribPointer(loc, size, type, normalized, stride, offset); },
    gl_attrib_divisor: (loc, d) => {
      if (cur.v2) cur.gl.vertexAttribDivisor(loc, d);
      else if (cur.instExt) cur.instExt.vertexAttribDivisorANGLE(loc, d);
      else bad('instancing is not available');
    },

    // ---- state ----
    gl_viewport: (x, y, w, h) => {
      const c = cur.canvas;
      if (onDefaultFb) G().viewport(px(c, x), px(c, y), px(c, w), px(c, h));
      else G().viewport(x, y, w, h);
    },
    gl_scissor: (x, y, w, h) => {
      const c = cur.canvas;
      if (onDefaultFb) G().scissor(px(c, x), px(c, y), px(c, w), px(c, h));
      else G().scissor(x, y, w, h);
    },
    gl_clear_color: (r, g, b, a) => { G().clearColor(r, g, b, a); },
    gl_clear_depth: (d) => { G().clearDepth(d); },
    gl_clear: (mask) => { G().clear(mask); },
    gl_enable: (cap) => { G().enable(cap); },
    gl_disable: (cap) => { G().disable(cap); },
    gl_blend_func: (s, d) => { G().blendFunc(s, d); },
    gl_blend_func_separate: (s, d, sa, da) => { G().blendFuncSeparate(s, d, sa, da); },
    gl_depth_func: (f) => { G().depthFunc(f); },
    gl_depth_mask: (b) => { G().depthMask(b); },
    gl_color_mask: (r, g, b, a) => { G().colorMask(r, g, b, a); },
    gl_cull_face: (m) => { G().cullFace(m); },
    gl_front_face: (m) => { G().frontFace(m); },
    gl_line_width: (w) => { G().lineWidth(w); },
    gl_pixel_store: (p, v) => { G().pixelStorei(p, v); },

    // ---- draw ----
    gl_draw_arrays: (mode, first, count) => { G().drawArrays(mode, first, count); },
    gl_draw_elements: (mode, count, type, offset) => { G().drawElements(mode, count, type, offset); },
    gl_draw_arrays_instanced: (mode, first, count, n) => {
      if (cur.v2) cur.gl.drawArraysInstanced(mode, first, count, n);
      else if (cur.instExt) cur.instExt.drawArraysInstancedANGLE(mode, first, count, n);
      else bad('instancing is not available');
    },
    gl_draw_elements_instanced: (mode, count, type, offset, n) => {
      if (cur.v2) cur.gl.drawElementsInstanced(mode, count, type, offset, n);
      else if (cur.instExt) cur.instExt.drawElementsInstancedANGLE(mode, count, type, offset, n);
      else bad('instancing is not available');
    },

    // ---- textures ----
    gl_texture: () => keep(G().createTexture()),
    // Binds texture h to target on texture unit `unit` (0 binds nothing: the null texture).
    gl_bind_texture: (target, h, unit) => { const g = G(); g.activeTexture(g.TEXTURE0 + unit); g.bindTexture(target, get(h)); },
    gl_tex_params: (target, minf, magf, ws, wt) => {
      const g = G();
      g.texParameteri(target, g.TEXTURE_MIN_FILTER, minf); g.texParameteri(target, g.TEXTURE_MAG_FILTER, magf);
      g.texParameteri(target, g.TEXTURE_WRAP_S, ws); g.texParameteri(target, g.TEXTURE_WRAP_T, wt);
    },
    gl_generate_mipmap: (target) => { G().generateMipmap(target); },
    // RGBA8 image from the staging list (w*h*4 numbers 0..255), row 0 at the bottom unless
    // UNPACK_FLIP_Y_WEBGL was set.
    gl_tex_image_bytes: (target, w, h) => {
      if (stage.length !== w * h * 4) bad(`gl_tex_image_bytes: staged ${stage.length} values, need ${w * h * 4}`);
      const g = G(); g.texImage2D(target, 0, g.RGBA, w, h, 0, g.RGBA, g.UNSIGNED_BYTE, new Uint8Array(stage));
    },
    gl_tex_image_empty: (target, w, h, internal, format, type) => { G().texImage2D(target, 0, internal, w, h, 0, format, type, null); },
    // Loads an image from a url into texture h; calls f when it is ready. The texture is a
    // 1x1 grey pixel until then. gl_tex_w/gl_tex_h give its size once loaded.
    gl_tex_from_url: (h, url, f) => {
      const g = G(), c = cur, tex = get(h);
      g.bindTexture(g.TEXTURE_2D, tex);
      g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, 1, 1, 0, g.RGBA, g.UNSIGNED_BYTE, new Uint8Array([128, 128, 128, 255]));
      plain(g);
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = guard(() => {
        // The page restarted (or this context was destroyed) while the image loaded: the old
        // program is gone, so uploading and calling its callback would resurrect it.
        if (c.$disposed) return;
        const prev = cur; cur = c;
        const gg = c.gl; gg.bindTexture(gg.TEXTURE_2D, tex);
        gg.texImage2D(gg.TEXTURE_2D, 0, gg.RGBA, gg.RGBA, gg.UNSIGNED_BYTE, img);
        // filter and wrap stay as the program set them (texture_url calls texture_style right after creating the texture)
        tex.$w = img.width; tex.$h = img.height; cur = prev;
        f();
      });
      img.onerror = () => host.err(`error: gl: image did not load: ${url}\n`);
      img.src = url;
    },
    // Rasterizes text with the browser's font engine into texture h (RGBA, premultiplied
    // alpha off). Returns the width in pixels; gl_tex_h gives the height.
    gl_tex_from_text: (h, s, px, css, family) => {
      const g = G(), tex = get(h);
      const cv = doc.createElement('canvas'); const x = cv.getContext('2d');
      const font = `${px}px ${family || 'system-ui, sans-serif'}`;
      x.font = font; const w = Math.max(1, Math.ceil(x.measureText(s).width) + 2), hh = Math.ceil(px * 1.4);
      cv.width = w; cv.height = hh; x.font = font; x.textBaseline = 'top'; x.fillStyle = css; x.fillText(s, 1, px * 0.1);
      g.bindTexture(g.TEXTURE_2D, tex);
      g.pixelStorei(g.UNPACK_FLIP_Y_WEBGL, 0);
      g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, g.RGBA, g.UNSIGNED_BYTE, cv);
      plain(g); tex.$w = w; tex.$h = hh;
      return w;
    },
    // Uploads the contents of a 2D canvas (a handle from cv_create) as texture h.
    gl_tex_from_canvas: (h, canvasH) => {
      const g = G(), tex = get(h), c = host.$el(canvasH);
      g.bindTexture(g.TEXTURE_2D, tex);
      g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, g.RGBA, g.UNSIGNED_BYTE, c);
      plain(g); tex.$w = c.width; tex.$h = c.height;
    },
    // Same, but cached by (text, size, colour): returns a texture handle you must not delete.
    // For labels that change every frame (scores, timers). Holds at most 256 entries.
    gl_text_texture: (s, px, css) => {
      const key = `${px}|${css}|${s}`;
      const cache = cur.textCache || (cur.textCache = new Map());
      let h = cache.get(key);
      if (h === undefined) {
        if (cache.size >= 256) { for (const [k, v] of cache) { host.gl_delete_object(v); cache.delete(k); break; } }
        h = host.gl_texture();
        host.gl_tex_from_text(h, s, px, css, '');
        cache.set(key, h);
      }
      return h;
    },
    gl_tex_w: (h) => get(h)?.$w ?? 0,
    gl_tex_h: (h) => get(h)?.$h ?? 0,

    // ---- framebuffers ----
    gl_framebuffer: () => keep(G().createFramebuffer()),
    gl_bind_framebuffer: (h) => { G().bindFramebuffer(G().FRAMEBUFFER, get(h)); onDefaultFb = !h; },
    gl_fb_texture: (attachment, tex) => { const g = G(); g.framebufferTexture2D(g.FRAMEBUFFER, attachment, g.TEXTURE_2D, get(tex), 0); },
    gl_renderbuffer: () => keep(G().createRenderbuffer()),
    gl_rb_storage: (rb, format, w, h) => { const g = G(); g.bindRenderbuffer(g.RENDERBUFFER, get(rb)); g.renderbufferStorage(g.RENDERBUFFER, format, w, h); },
    gl_fb_renderbuffer: (attachment, rb) => { const g = G(); g.framebufferRenderbuffer(g.FRAMEBUFFER, attachment, g.RENDERBUFFER, get(rb)); },
    gl_fb_status: () => { const g = G(); return g.checkFramebufferStatus(g.FRAMEBUFFER); },
    // Reads RGBA8 pixels from the bound framebuffer; read them back with gl_pixel(i).
    // LOGICAL x, y, w, h on the canvas; the data that comes back is the backing store under that
    // rectangle, so a 1x1 logical read is ratio x ratio pixels and gl_pixel indexes them in buffer
    // order. gl.ruu says so where a caller reads it.
    gl_read_pixels: (x, y, w, h) => {
      const g = G(), c = cur.canvas;
      const bx = onDefaultFb ? px(c, x) : x, by = onDefaultFb ? px(c, y) : y;
      const bw = onDefaultFb ? px(c, w) : w, bh = onDefaultFb ? px(c, h) : h;
      readback = new Uint8Array(bw * bh * 4);
      g.readPixels(bx, by, bw, bh, g.RGBA, g.UNSIGNED_BYTE, readback);
    },
    gl_pixel: (i) => readback[i] ?? bad('gl_pixel index out of range'),

    // ---- frame loop, time and input ----
    // gl_loop(f) calls f once per animation frame until gl_stop. Inside f, poll the input.
    gl_loop: (f) => {
      loopFn = guard(() => f()); loopOn = true; loopCtx = cur; t0 = performance.now();
      const tick = () => {
        if (!loopOn) return;
        loopFn(); frames++;
        input.pressed.clear(); input.pdown = false; input.wheel = 0;
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    },
    gl_stop: () => { loopOn = false; },
    // gl_dispose(): the page is restarting. Every context goes quiet: loops stop and async work
    // in flight (texture loads) drops its callback instead of calling the old program. The html
    // pages call this on Restart; a program never needs it.
    gl_dispose: () => {
      loopOn = false; loopCtx = null;
      for (const rec of ctxs) if (rec) rec.$disposed = true;
      // Release the GPU contexts too. A Restart builds a fresh canvas, so the old context is
      // unreachable from the new run and would otherwise sit in Chrome's live-context budget
      // until the browser evicts it: 30 Restarts of one gl page make Chrome log "Too many
      // active WebGL contexts. Oldest context will be lost."
      for (const rec of ctxs) if (rec && !rec.$released) { rec.$released = true; try { const ext = rec.gl.getExtension('WEBGL_lose_context'); if (ext) ext.loseContext(); } catch { /* already lost */ } }
      // Restart also drops this install's input listeners: the canvas hooks of every live
      // context (gl_destroy only covers contexts the program destroyed) and the document key
      // listeners. They would otherwise keep writing into this install's input and stack up on
      // the document with every Restart.
      for (const [canvas, ls] of hookListeners) for (const [name, fn] of ls) canvas.removeEventListener(name, fn);
      hookListeners.clear();
      input.hooked.clear();
      if (keyListeners) {
        doc.removeEventListener('keydown', keyListeners[0]);
        doc.removeEventListener('keyup', keyListeners[1]);
        keyListeners = null;
        host.$keys_hooked = false; // the next install hooks the keys again
      }
    },
    // gl_destroy(ctx): frees a context for good: its objects' handles stop working, its frame loop
    // (if it owns the running one) stops, and the browser is told to drop the WebGL context.
    gl_destroy: (id) => {
      const rec = ctxs[id];
      if (!rec) return;
      for (let i = 1; i < owner.length; i++) if (owner[i] === rec) { objs[i] = null; owner[i] = null; }
      if (loopCtx === rec) { loopOn = false; loopCtx = null; }
      rec.$disposed = true;
      try { const ext = rec.gl.getExtension('WEBGL_lose_context'); if (ext) ext.loseContext(); } catch { /* already lost */ }
      const ls = hookListeners.get(rec.canvas);
      if (ls) { for (const [name, fn] of ls) rec.canvas.removeEventListener(name, fn); hookListeners.delete(rec.canvas); }
      input.hooked.delete(rec.canvas);
      ctxs[id] = null;
      if (cur === rec) cur = null;
    },
    // Diagnostics for tests: live contexts and live object handles.
    $gl_live: () => ({ contexts: ctxs.filter(Boolean).length, objects: objs.filter(Boolean).length }),
    gl_time: () => performance.now() - t0,
    gl_frames: () => frames,
    gl_key: (code) => input.keys.has(code),            // KeyboardEvent.code, e.g. "KeyW", "ArrowLeft", "Space"
    gl_key_pressed: (code) => input.pressed.has(code),  // went down since the last frame
    gl_mouse_x: () => input.mx,
    gl_mouse_y: () => input.my,
    gl_mouse_down: () => input.down,
    gl_mouse_pressed: () => input.pdown,
    gl_wheel: () => input.wheel,
    gl_dpr: () => (globalThis.devicePixelRatio || 1),
  });
}
