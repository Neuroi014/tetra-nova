/* =========================================================================
 * TETRA NOVA — gl.js
 * Minimal WebGL2 toolkit: context, programs, FBOs, cube geometry, mat4.
 * ========================================================================= */
(function () {
  'use strict';
  const GLKit = {};

  GLKit.init = function (canvas) {
    const gl = canvas.getContext('webgl2', {
      antialias: false, alpha: false, depth: true, stencil: false,
      powerPreference: 'high-performance',
      // only the ?shot screenshot harness needs to read the front buffer
      preserveDrawingBuffer: /[?&]shot=/.test(location.search),
    });
    if (!gl) return null;
    const floatExt = gl.getExtension('EXT_color_buffer_float');
    const halfExt = gl.getExtension('EXT_color_buffer_half_float');
    gl.getExtension('OES_texture_float_linear');
    return { gl, caps: { float: !!floatExt, half: !!(floatExt || halfExt) } };
  };

  GLKit.makeProgram = function (gl, vsSrc, fsSrc, name) {
    function sh(type, src) {
      const s = gl.createShader(type);
      gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
        throw new Error('[' + name + '] shader: ' + gl.getShaderInfoLog(s));
      }
      return s;
    }
    const p = gl.createProgram();
    gl.attachShader(p, sh(gl.VERTEX_SHADER, vsSrc));
    gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fsSrc));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      throw new Error('[' + name + '] link: ' + gl.getProgramInfoLog(p));
    }
    p._u = {};
    return p;
  };

  GLKit.U = function (gl, prog, uname) {
    if (!(uname in prog._u)) prog._u[uname] = gl.getUniformLocation(prog, uname);
    return prog._u[uname];
  };

  GLKit.createFBO = function (gl, w, h, opts) {
    opts = opts || {};
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    const internal = opts.float ? gl.RGBA16F : gl.RGBA8;
    const type = opts.float ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE;
    gl.texImage2D(gl.TEXTURE_2D, 0, internal, w, h, 0, gl.RGBA, type, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    let depth = null;
    if (opts.depth) {
      depth = gl.createRenderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, w, h);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
    }
    const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { fb, tex, w, h, ok, depth };
  };

  GLKit.destroyFBO = function (gl, f) {
    if (!f) return;
    if (f.tex) gl.deleteTexture(f.tex);
    if (f.depth) gl.deleteRenderbuffer(f.depth);
    if (f.fb) gl.deleteFramebuffer(f.fb);
  };

  GLKit.texFromCanvas = function (gl, cnv) {
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, cnv);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return tex;
  };

  // Unit cube: 36 verts, per-face normals + uvs (position -0.5..0.5)
  GLKit.buildCube = function () {
    const faces = [
      { n: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0] },
      { n: [0, 0, -1], u: [-1, 0, 0], v: [0, 1, 0] },
      { n: [1, 0, 0], u: [0, 0, -1], v: [0, 1, 0] },
      { n: [-1, 0, 0], u: [0, 0, 1], v: [0, 1, 0] },
      { n: [0, 1, 0], u: [1, 0, 0], v: [0, 0, -1] },
      { n: [0, -1, 0], u: [1, 0, 0], v: [0, 0, 1] },
    ];
    const P = [], N = [], UV = [];
    const corners = [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]];
    for (const f of faces) {
      for (const c of corners) {
        const px = f.n[0] * 0.5 + f.u[0] * c[0] + f.v[0] * c[1];
        const py = f.n[1] * 0.5 + f.u[1] * c[0] + f.v[1] * c[1];
        const pz = f.n[2] * 0.5 + f.u[2] * c[0] + f.v[2] * c[1];
        P.push(px, py, pz);
        N.push(f.n[0], f.n[1], f.n[2]);
        UV.push(c[0] + 0.5, c[1] + 0.5);
      }
    }
    return { pos: new Float32Array(P), nrm: new Float32Array(N), uv: new Float32Array(UV) };
  };

  // ---------------- mat4 (column-major) ----------------
  const M = {};
  M.ident = function () {
    return new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  };
  M.mul = function (a, b) { // a * b
    const o = new Float32Array(16);
    for (let c = 0; c < 4; c++) {
      for (let r = 0; r < 4; r++) {
        o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
      }
    }
    return o;
  };
  M.perspective = function (fovy, aspect, near, far) {
    const f = 1 / Math.tan(fovy / 2), nf = 1 / (near - far);
    const o = new Float32Array(16);
    o[0] = f / aspect; o[5] = f; o[10] = (far + near) * nf; o[11] = -1; o[14] = 2 * far * near * nf;
    return o;
  };
  M.lookAt = function (eye, ctr, up) {
    let zx = eye[0] - ctr[0], zy = eye[1] - ctr[1], zz = eye[2] - ctr[2];
    let l = Math.hypot(zx, zy, zz); zx /= l; zy /= l; zz /= l;
    let xx = up[1] * zz - up[2] * zy, xy = up[2] * zx - up[0] * zz, xz = up[0] * zy - up[1] * zx;
    l = Math.hypot(xx, xy, xz) || 1; xx /= l; xy /= l; xz /= l;
    const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
    return new Float32Array([
      xx, yx, zx, 0,
      xy, yy, zy, 0,
      xz, yz, zz, 0,
      -(xx * eye[0] + xy * eye[1] + xz * eye[2]),
      -(yx * eye[0] + yy * eye[1] + yz * eye[2]),
      -(zx * eye[0] + zy * eye[1] + zz * eye[2]), 1,
    ]);
  };
  M.translate = function (x, y, z) {
    const o = M.ident(); o[12] = x; o[13] = y; o[14] = z; return o;
  };
  M.scale = function (x, y, z) {
    const o = M.ident(); o[0] = x; o[5] = y; o[10] = z; return o;
  };
  M.rotX = function (a) {
    const c = Math.cos(a), s = Math.sin(a); const o = M.ident();
    o[5] = c; o[6] = s; o[9] = -s; o[10] = c; return o;
  };
  M.rotY = function (a) {
    const c = Math.cos(a), s = Math.sin(a); const o = M.ident();
    o[0] = c; o[2] = -s; o[8] = s; o[10] = c; return o;
  };
  M.rotZ = function (a) {
    const c = Math.cos(a), s = Math.sin(a); const o = M.ident();
    o[0] = c; o[1] = s; o[4] = -s; o[5] = c; return o;
  };
  M.mat3 = function (m) { // upper-left 3x3 (rotation part, uniform scale assumed)
    return new Float32Array([m[0], m[1], m[2], m[4], m[5], m[6], m[8], m[9], m[10]]);
  };
  // project world point -> NDC using proj*view (returns [x,y,z] ndc)
  M.project = function (pv, x, y, z) {
    const cx = pv[0] * x + pv[4] * y + pv[8] * z + pv[12];
    const cy = pv[1] * x + pv[5] * y + pv[9] * z + pv[13];
    const cw = pv[3] * x + pv[7] * y + pv[11] * z + pv[15];
    return [cx / cw, cy / cw];
  };
  GLKit.M = M;

  window.TN = window.TN || {};
  window.TN.GL = GLKit;
})();
