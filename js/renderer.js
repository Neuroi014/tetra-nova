/* =========================================================================
 * TETRA NOVA — renderer.js
 * WebGL2 pipeline: nebula bg (half-res) → HDR scene (glass board, beveled
 * neon cubes, reflections, debris, sparks, lightning, text sprites)
 * → dual-scale bloom → composite (shockwaves, chromatic aberration,
 * exposure, vignette, flash, grain).
 * ========================================================================= */
(function () {
  'use strict';
  const R = {};
  let gl, caps, canvas;
  const GLK = () => window.TN.GL;
  const M = () => window.TN.GL.M;

  const BLIT_FS = `#version 300 es
  precision highp float; in vec2 vUV; out vec4 o;
  uniform sampler2D uTex;
  void main(){ o = vec4(texture(uTex, vUV).rgb, 1.); }`;

  const THEMES = [
    { hue: 0.62, accent: [0.25, 0.65, 1.0] },
    { hue: 0.75, accent: [0.75, 0.4, 1.0] },
    { hue: 0.48, accent: [0.1, 0.95, 0.85] },
    { hue: 0.07, accent: [1.0, 0.6, 0.2] },
    { hue: 0.33, accent: [0.3, 1.0, 0.5] },
    { hue: 0.88, accent: [1.0, 0.35, 0.75] },
    { hue: 0.55, accent: [0.2, 0.8, 1.0] },
    { hue: 0.98, accent: [1.0, 0.3, 0.3] },
  ];
  R.theme = THEMES[0];

  const prog = {};
  let emptyVAO, cubeVAO, pcubeVAO, sparkVAO, stripVAO;
  let cubeInstBuf, pcubeInstBuf, sparkInstBuf, stripBuf;
  const MAX_CELLS = 1400;
  const cubeInst = new Float32Array(MAX_CELLS * 11);
  let stripVerts = new Float32Array(4096 * 5);
  let fbScene, fbBg, fbBright, fbBlurA, fbBlurB, fbBlurC, fbBlurD;
  let W = 0, Hh = 0, dpr = 1;

  // ------------------------------------------------ init
  R.init = function (cnv) {
    canvas = cnv;
    const c = GLK().init(cnv);
    if (!c) throw new Error('WebGL2 not available');
    gl = c.gl; caps = c.caps;
    const S = window.TN.Shaders;
    const mk = (vs, fs, name) => GLK().makeProgram(gl, vs, fs, name);
    prog.bg = mk(S.QUAD_VS, S.BG_FS, 'bg');
    prog.blit = mk(S.QUAD_VS, BLIT_FS, 'blit');
    prog.glass = mk(S.PANEL_VS, S.GLASS_FS, 'glass');
    prog.cube = mk(S.CUBE_VS, S.CUBE_FS, 'cube');
    prog.pcube = mk(S.PCUBE_VS, S.CUBE_FS, 'pcube');
    prog.spark = mk(S.SPARK_VS, S.SPARK_FS, 'spark');
    prog.strip = mk(S.STRIP_VS, S.STRIP_FS, 'strip');
    prog.sprite = mk(S.SPRITE_VS, S.SPRITE_FS, 'sprite');
    prog.bright = mk(S.QUAD_VS, S.BRIGHT_FS, 'bright');
    prog.blur = mk(S.QUAD_VS, S.BLUR_FS, 'blur');
    prog.comp = mk(S.QUAD_VS, S.COMP_FS, 'comp');

    emptyVAO = gl.createVertexArray();

    // cube geometry
    const geo = GLK().buildCube();
    const vboPos = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vboPos); gl.bufferData(gl.ARRAY_BUFFER, geo.pos, gl.STATIC_DRAW);
    const vboNrm = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vboNrm); gl.bufferData(gl.ARRAY_BUFFER, geo.nrm, gl.STATIC_DRAW);
    const vboUV = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vboUV); gl.bufferData(gl.ARRAY_BUFFER, geo.uv, gl.STATIC_DRAW);

    function vertexAttribs() {
      gl.bindBuffer(gl.ARRAY_BUFFER, vboPos);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, vboNrm);
      gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, vboUV);
      gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 0, 0);
    }

    // board cubes VAO (instances re-pointed per segment)
    cubeVAO = gl.createVertexArray();
    gl.bindVertexArray(cubeVAO);
    vertexAttribs();
    cubeInstBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, cubeInstBuf);
    gl.bufferData(gl.ARRAY_BUFFER, cubeInst.byteLength, gl.DYNAMIC_DRAW);
    for (const loc of [3, 4, 5, 6]) { gl.enableVertexAttribArray(loc); gl.vertexAttribDivisor(loc, 1); }
    pointCubeInst(0);

    // particle cubes VAO
    pcubeVAO = gl.createVertexArray();
    gl.bindVertexArray(pcubeVAO);
    vertexAttribs();
    pcubeInstBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, pcubeInstBuf);
    gl.bufferData(gl.ARRAY_BUFFER, window.TN.Particles.MAX_CUBES * 13 * 4, gl.DYNAMIC_DRAW);
    const PS = 13 * 4;
    const pdefs = [[3, 3, 0], [4, 1, 3], [5, 3, 4], [6, 1, 7], [7, 3, 8], [8, 2, 11]];
    for (const [loc, size, off] of pdefs) {
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, PS, off * 4);
      gl.vertexAttribDivisor(loc, 1);
    }

    // sparks VAO
    sparkVAO = gl.createVertexArray();
    gl.bindVertexArray(sparkVAO);
    sparkInstBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, sparkInstBuf);
    gl.bufferData(gl.ARRAY_BUFFER, window.TN.Particles.MAX_SPARKS * 12 * 4, gl.DYNAMIC_DRAW);
    const SS = 12 * 4;
    const sdefs = [[0, 3, 0], [1, 3, 3], [2, 2, 6], [3, 3, 8], [4, 1, 11]];
    for (const [loc, size, off] of sdefs) {
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, SS, off * 4);
      gl.vertexAttribDivisor(loc, 1);
    }

    // lightning strip VAO
    stripVAO = gl.createVertexArray();
    gl.bindVertexArray(stripVAO);
    stripBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, stripBuf);
    gl.bufferData(gl.ARRAY_BUFFER, stripVerts.byteLength, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 20, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 1, gl.FLOAT, false, 20, 12);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 1, gl.FLOAT, false, 20, 16);

    gl.bindVertexArray(null);
    R.resize();
  };

  function pointCubeInst(baseFloat) {
    gl.bindBuffer(gl.ARRAY_BUFFER, cubeInstBuf);
    const S = 11 * 4;
    const defs = [[3, 3, 0], [4, 3, 3], [5, 3, 6], [6, 2, 9]];
    for (const [loc, size, off] of defs) {
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, S, (baseFloat + off) * 4);
    }
  }

  // pre-rasterize the glyphs the big celebrations use, a few per idle tick,
  // so the first TETRIS!/GO!! doesn't pay Canvas2D+upload cost mid-impact
  R.prewarmGlyphs = function () {
    const jobs = [];
    const add = (text, style) => { for (const ch of text) jobs.push([ch, style]); };
    add('TETRISDOUBLEPL!+0123456789×', 'white');
    add('GO!TETRIS', 'rainbow');
    add('JACKPOT!FEVERB2', 'gold');
    add('SURVIVED!', 'cyan');
    add('轟回極昇終連神当段冠始', 'seal');
    const step = () => {
      let n = 0;
      while (jobs.length && n < 4) { const [c, s] = jobs.pop(); getGlyph(c, s, 0); n++; }
      if (jobs.length) setTimeout(step, 32);
    };
    setTimeout(step, 400);   // start after boot settles
  };

  R.resize = function () {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    // total-pixel budget: the HDR pipeline is heavy — scale hiDPI down before
    // a 5K screen asks for a 15-megapixel RGBA16F chain
    const cw = Math.max(2, canvas.clientWidth), ch = Math.max(2, canvas.clientHeight);
    const BUDGET = 4.6e6;
    if (cw * ch * dpr * dpr > BUDGET) dpr = Math.max(1, Math.sqrt(BUDGET / (cw * ch)));
    const nw = Math.max(2, Math.floor(cw * dpr));
    const nh = Math.max(2, Math.floor(ch * dpr));
    if (nw === W && nh === Hh && fbScene) return;   // nothing changed
    W = nw; Hh = nh;
    canvas.width = W; canvas.height = Hh;
    for (const f of [fbScene, fbBg, fbBright, fbBlurA, fbBlurB, fbBlurC, fbBlurD]) {
      GLK().destroyFBO(gl, f);
    }
    const mk = (w, h, f, depth) => GLK().createFBO(gl, w, h, { float: f && caps.half, depth });
    fbScene = mk(W, Hh, true, true);
    fbBg = mk(W >> 1, Hh >> 1, true, false);
    fbBright = mk(W >> 1, Hh >> 1, true, false);
    fbBlurA = mk(W >> 1, Hh >> 1, true, false);
    fbBlurB = mk(W >> 1, Hh >> 1, true, false);
    fbBlurC = mk(W >> 2, Hh >> 2, true, false);
    fbBlurD = mk(W >> 2, Hh >> 2, true, false);
  };

  // ------------------------------------------------ glyph sprites
  // Each character is cached as its own texture so words can slam in
  // letter-by-letter. Double outline + vertical gradient + gloss.
  const glyphCache = new Map();
  const advCache = new Map();
  const PX = 132;
  const FONT_LATIN = `italic 900 ${PX}px 'Arial Black','Hiragino Sans','Arial',sans-serif`;
  const FONT_SEAL = `900 ${PX}px 'Hiragino Sans','Hiragino Kaku Gothic ProN','Arial Black',sans-serif`;
  const measCnv = document.createElement('canvas');
  const measCtx = measCnv.getContext('2d');

  const STYLES = {
    white: { stops: ['#ffffff', '#e6f3ff', '#6fb0ff'], deep: '#2c55b8', glow: '#5599ff' },
    gold: { stops: ['#fffdf0', '#ffd75e', '#ff8d0c'], deep: '#a34d00', glow: '#ffb42a' },
    purple: { stops: ['#ffffff', '#eb9dff', '#9b12ff'], deep: '#5c0a99', glow: '#c44dff' },
    cyan: { stops: ['#ffffff', '#aefcff', '#0cc2ff'], deep: '#0779b0', glow: '#2ee4ff' },
    red: { stops: ['#fff6f2', '#ff9d8a', '#ff1e30'], deep: '#8f0a18', glow: '#ff4433' },
    rainbow: { rainbow: true },
    seal: { seal: true },
  };

  function star4(x2, px2, py2, r) {
    x2.beginPath();
    x2.moveTo(px2, py2 - r);
    x2.quadraticCurveTo(px2, py2, px2 + r, py2);
    x2.quadraticCurveTo(px2, py2, px2, py2 + r);
    x2.quadraticCurveTo(px2, py2, px2 - r, py2);
    x2.quadraticCurveTo(px2, py2, px2, py2 - r);
    x2.fill();
  }

  function glyphAdv(ch, styleName) {
    const key = (styleName === 'seal' ? 's|' : 'l|') + ch;
    if (advCache.has(key)) return advCache.get(key);
    measCtx.font = styleName === 'seal' ? FONT_SEAL : FONT_LATIN;
    const a = Math.max(measCtx.measureText(ch).width, PX * 0.24) / PX;
    advCache.set(key, a);
    return a;
  }

  function getGlyph(ch, styleName, hue) {
    const hq = Math.round((hue || 0) / 24) * 24;
    const st = STYLES[styleName] || STYLES.white;
    const key = styleName + '|' + (st.rainbow || st.seal ? hq + '|' : '') + ch;
    if (glyphCache.has(key)) return glyphCache.get(key);

    const font = st.seal ? FONT_SEAL : FONT_LATIN;
    const cnv = document.createElement('canvas');
    const x = cnv.getContext('2d');
    x.font = font;
    const tw = Math.max(x.measureText(ch).width, PX * 0.24);
    cnv.width = Math.ceil(tw + PX * 1.1);
    cnv.height = Math.ceil(PX * 1.75);
    x.font = font;
    x.textAlign = 'center'; x.textBaseline = 'middle';
    const cx = cnv.width / 2, cy = cnv.height / 2;

    const glowCol = st.rainbow || st.seal ? `hsl(${hq},100%,62%)` : st.glow;

    if (st.seal) {
      // stamp look: heavy glow + thick colored stroke + translucent core
      x.shadowColor = glowCol; x.shadowBlur = PX * 0.3;
      x.strokeStyle = glowCol; x.lineWidth = PX * 0.06; x.lineJoin = 'round';
      x.strokeText(ch, cx, cy); x.strokeText(ch, cx, cy);
      x.shadowBlur = 0;
      x.fillStyle = `hsla(${hq},100%,70%,0.5)`;
      x.fillText(ch, cx, cy);
    } else {
      // halo on the base canvas (single pass — keeps bloom in check)
      x.shadowColor = glowCol; x.shadowBlur = PX * 0.26;
      x.fillStyle = glowCol;
      x.fillText(ch, cx, cy);
      x.shadowBlur = 0;
      // letter body built on its OWN layer so decorations clip to the letter,
      // never to the halo
      const body = document.createElement('canvas');
      body.width = cnv.width; body.height = cnv.height;
      const b = body.getContext('2d');
      b.font = font; b.textAlign = 'center'; b.textBaseline = 'middle';
      b.lineJoin = 'round';
      // colored aura rim
      b.globalAlpha = 0.3;
      b.lineWidth = PX * 0.21;
      b.strokeStyle = glowCol;
      b.strokeText(ch, cx, cy);
      b.globalAlpha = 1;
      // dark outer + bright inner outlines
      b.lineWidth = PX * 0.17;
      b.strokeStyle = 'rgba(3,4,18,0.96)';
      b.strokeText(ch, cx, cy);
      b.lineWidth = PX * 0.058;
      b.strokeStyle = 'rgba(255,255,255,0.92)';
      b.strokeText(ch, cx, cy);
      // metallic bevel fill — hard horizon at 52% (arcade-logo metal)
      const grad = b.createLinearGradient(0, cy - PX * 0.55, 0, cy + PX * 0.55);
      if (st.rainbow) {
        grad.addColorStop(0, '#ffffff');
        grad.addColorStop(0.36, `hsl(${hq},100%,74%)`);
        grad.addColorStop(0.52, `hsl(${hq},100%,60%)`);
        grad.addColorStop(0.53, `hsl(${hq},95%,32%)`);
        grad.addColorStop(1, `hsl(${hq},100%,62%)`);
      } else {
        grad.addColorStop(0, st.stops[0]);
        grad.addColorStop(0.4, st.stops[1]);
        grad.addColorStop(0.52, st.stops[1]);
        grad.addColorStop(0.53, st.deep);
        grad.addColorStop(1, st.stops[2]);
      }
      b.fillStyle = grad;
      b.fillText(ch, cx, cy);
      // decorations clipped to the letter layer only
      b.globalCompositeOperation = 'source-atop';
      const gloss = b.createLinearGradient(0, cy - PX * 0.52, 0, cy + PX * 0.05);
      gloss.addColorStop(0, 'rgba(255,255,255,0.38)');
      gloss.addColorStop(1, 'rgba(255,255,255,0)');
      b.fillStyle = gloss;
      b.fillRect(0, 0, body.width, cy + PX * 0.05);
      b.save();
      b.translate(cx, cy); b.rotate(-0.5);
      const stripe = b.createLinearGradient(-PX * 0.22, 0, PX * 0.26, 0);
      stripe.addColorStop(0, 'rgba(255,255,255,0)');
      stripe.addColorStop(0.5, 'rgba(255,255,255,0.45)');
      stripe.addColorStop(1, 'rgba(255,255,255,0)');
      b.fillStyle = stripe;
      b.fillRect(-PX * 0.3, -PX, PX * 0.6, PX * 2);
      b.restore();
      b.fillStyle = 'rgba(255,255,255,0.95)';
      for (let i = 0; i < 3; i++) {
        star4(b,
          cx + (Math.random() - 0.5) * tw * 0.8,
          cy + (Math.random() - 0.62) * PX * 0.6,
          PX * (0.045 + Math.random() * 0.05));
      }
      b.globalCompositeOperation = 'source-over';
      x.drawImage(body, 0, 0);
    }

    const entry = { tex: GLK().texFromCanvas(gl, cnv), aspect: cnv.width / cnv.height };
    if (glyphCache.size > 160) {
      const first = glyphCache.keys().next().value;
      gl.deleteTexture(glyphCache.get(first).tex);
      glyphCache.delete(first);
    }
    glyphCache.set(key, entry);
    return entry;
  }

  function rgb2hue(rgb) {
    const r = rgb[0], g = rgb[1], b = rgb[2];
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    if (mx === mn) return 0;
    let h;
    if (mx === r) h = (g - b) / (mx - mn) % 6;
    else if (mx === g) h = (b - r) / (mx - mn) + 2;
    else h = (r - g) / (mx - mn) + 4;
    return ((h * 60) + 360) % 360;
  }

  // ------------------------------------------------ helpers
  const bx = x => x - 4.5;
  const by = y => y + 0.5;
  function xfm(m, x, y, z) {
    return [
      m[0] * x + m[4] * y + m[8] * z + m[12],
      m[1] * x + m[5] * y + m[9] * z + m[13],
      m[2] * x + m[6] * y + m[10] * z + m[14],
    ];
  }
  function U(p, n) { return GLK().U(gl, p, n); }
  function drawFsQuad() { gl.bindVertexArray(emptyVAO); gl.drawArrays(gl.TRIANGLES, 0, 3); }

  // ------------------------------------------------ main render
  R.render = function (game, time) {
    if (!gl) return;
    const FX = window.TN.FX;
    const Pt = window.TN.Particles;
    const Core = window.TN.Core;
    const Audio = window.TN.Audio;
    const s = game.s;

    R.theme = THEMES[(Math.max(1, s ? s.level : 1) - 1) % THEMES.length];
    const energy = Math.min(1.2, Audio.energyVal + FX.comboGlow * 0.4);
    const danger = FX.dangerT;

    // ---- camera ----
    const punchZ = FX.punch * 3.1;
    const shk = FX.shakeOff;
    // portrait phones: pull back until the board fits the narrow frustum
    const zoomOut = Math.max(1, 0.60 / Math.max(0.2, W / Hh));
    const eye = [shk.x, 10.7 + shk.y, 31.8 * zoomOut - punchZ];
    const ctr = [shk.x * 0.35, 10.0 + shk.y * 0.35, 0];
    let view = M().lookAt(eye, ctr, [0, 1, 0]);
    view = M().mul(M().rotZ(shk.rot), view);
    const projM = M().perspective(42 * Math.PI / 180, W / Hh, 0.1, 120);

    const idle = Math.sin(time * 0.4) * 0.012;
    let model = M().mul(M().translate(0, 10, 0),
      M().mul(M().rotY(FX.tilt.x * 0.055 + idle + FX.orbit * 0.1), M().rotX(-FX.tilt.y * 0.045 + 0.015)));
    model = M().mul(model, M().translate(0, -10, 0));
    // squash & stretch about the board floor (y=0)
    const sq = Math.max(-0.6, Math.min(0.6, FX.squash));
    if (Math.abs(sq) > 0.001) {
      model = M().mul(model, M().scale(1 + sq * 0.028, 1 - sq * 0.05, 1));
    }
    const nrm3 = M().mat3(model);

    // ---- pass 1: background (half res) ----
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbBg.fb);
    gl.viewport(0, 0, fbBg.w, fbBg.h);
    gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND);
    gl.useProgram(prog.bg);
    gl.uniform2f(U(prog.bg, 'uRes'), fbBg.w, fbBg.h);
    gl.uniform1f(U(prog.bg, 'uTime'), time);
    gl.uniform1f(U(prog.bg, 'uHue'), R.theme.hue + time * 0.004 + FX.fever * time * 0.22);
    gl.uniform1f(U(prog.bg, 'uEnergy'), energy);
    gl.uniform1f(U(prog.bg, 'uDanger'), danger);
    gl.uniform1f(U(prog.bg, 'uWarp'), FX.warp);
    drawFsQuad();

    // ---- pass 2: scene (HDR) ----
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbScene.fb);
    gl.viewport(0, 0, W, Hh);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    // bg blit
    gl.useProgram(prog.blit);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, fbBg.tex);
    gl.uniform1i(U(prog.blit, 'uTex'), 0);
    drawFsQuad();

    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

    // glass backboard
    const glassModel = M().mul(model, M().translate(0, 10, -0.56));
    gl.useProgram(prog.glass);
    gl.uniformMatrix4fv(U(prog.glass, 'uProj'), false, projM);
    gl.uniformMatrix4fv(U(prog.glass, 'uView'), false, view);
    gl.uniformMatrix4fv(U(prog.glass, 'uModel'), false, glassModel);
    gl.uniform2f(U(prog.glass, 'uHalf'), 5.5, 10.5);
    gl.uniform1i(U(prog.glass, 'uBg'), 0);
    gl.bindTexture(gl.TEXTURE_2D, fbBg.tex);
    gl.uniform2f(U(prog.glass, 'uRes'), W, Hh);
    gl.uniform1f(U(prog.glass, 'uTime'), time);
    gl.uniform3fv(U(prog.glass, 'uAccent'), R.theme.accent);
    gl.uniform1f(U(prog.glass, 'uEnergy'), energy);
    gl.uniform1f(U(prog.glass, 'uDanger'), danger);
    gl.bindVertexArray(emptyVAO);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    // ---- build cube instances: [solid+pillars][ghost][reflection] ----
    let o = 0, solidCount = 0, ghostCount = 0, reflCount = 0;
    const reflectSrc = [];
    function pushCube(x, y, z, sx, sy, sz, r, g, b, em, a, refl) {
      if (o + 11 > cubeInst.length) return;
      cubeInst[o] = x; cubeInst[o + 1] = y; cubeInst[o + 2] = z;
      cubeInst[o + 3] = sx; cubeInst[o + 4] = sy; cubeInst[o + 5] = sz;
      cubeInst[o + 6] = r; cubeInst[o + 7] = g; cubeInst[o + 8] = b;
      cubeInst[o + 9] = em; cubeInst[o + 10] = a;
      o += 11;
      if (refl) reflectSrc.push([x, y, z, sx, sy, sz, r, g, b, em]);
    }

    const acc = R.theme.accent;
    // shockwaves physically ripple the stack
    const liveWaves = [];
    for (const w of FX.waves) {
      if (w.age < 0.7) {
        liveWaves.push({
          x: w.x, y: w.y, rad: w.age * 13.5,
          amp: 0.26 * w.strength * Math.max(0, 1 - w.age / w.life),
        });
      }
    }
    if (s) {
      // locked cells
      for (let y = 0; y < 26; y++) {
        for (let x = 0; x < 10; x++) {
          const id = s.board[y * 10 + x];
          if (!id) continue;
          const c = Core.COLORS[id].rgb;
          const hidden = y >= 20;
          let px = bx(x), py = by(y);
          for (const w of liveWaves) {
            const dx = px - w.x, dy = py - w.y;
            const dist = Math.hypot(dx, dy);
            if (dist < 0.01) continue;
            const dr = dist - w.rad;
            const band = Math.exp(-dr * dr * 0.5);
            if (band < 0.02) continue;
            const k = (band * w.amp) / dist;
            px += dx * k; py += dy * k;
          }
          pushCube(px, py, 0, 0.92, 0.92, 0.92, c[0], c[1], c[2],
            0.5 + danger * 0.3, hidden ? 0.35 : 1, !hidden);
          solidCount++;
        }
      }
      // active piece (golden minos burn bright gold with a shimmer)
      if (s.active && !s.over) {
        const a = s.active;
        const gold = !!a.gold;
        const c = gold ? [1, 0.82, 0.22] : Core.COLORS[Core.ID[a.t]].rgb;
        let em = 1.0 + game.lockRatio * 1.5;
        if (gold) em += 0.9 + 0.35 * Math.sin(time * 9);
        for (const cell of Core.cellsOf(a.t, a.rot, a.x, a.y)) {
          pushCube(bx(cell[0]), by(cell[1]), 0, 0.94, 0.94, 0.94, c[0], c[1], c[2], em, 1, true);
          solidCount++;
        }
      }
    }
    // frame pillars + base
    const pe = 0.45 + energy * 1.9 + FX.comboGlow * 0.8;
    // walls sit flush with the stack: cell faces reach ±4.96, wall inner face ±5.02
    pushCube(-5.27, 10, 0, 0.5, 21.0, 1.05, acc[0], acc[1], acc[2], pe, 1, false); solidCount++;
    pushCube(5.27, 10, 0, 0.5, 21.0, 1.05, acc[0], acc[1], acc[2], pe, 1, false); solidCount++;
    pushCube(0, -0.27, 0, 11.05, 0.5, 1.05, acc[0], acc[1], acc[2], pe * 0.8, 1, false); solidCount++;

    // pachinko reach spotlight: the winning column glows with lamp-color grammar
    const reach = game.reach;
    if (reach && s && !s.over) {
      const pulse = 0.5 + 0.5 * Math.sin(time * 6.2);
      let rc;
      if (reach.tier >= 3) rc = [1, 0.82, 0.28];
      else if (reach.tier >= 2) rc = [1, 0.24, 0.3];
      else rc = [0.28, 0.66, 1];
      if (reach.kind === 'tetris') {
        pushCube(bx(reach.col), 10, -0.22, 0.99, 20.8, 0.28, rc[0], rc[1], rc[2],
          1.3 + pulse * 0.9, 0.1 + pulse * 0.08, false);
        ghostCount++;
      } else {
        pushCube(0, 10, -0.28, 10.3, 20.8, 0.18, rc[0], rc[1], rc[2],
          0.9 + pulse * 0.7, 0.05 + pulse * 0.04, false);
        ghostCount++;
      }
    }

    // ghost piece
    if (s && s.active && !s.over && game.showGhost !== false) {
      const d = Core.ghostDist(s);
      if (d > 0) {
        const a = s.active;
        const c = Core.COLORS[Core.ID[a.t]].rgb;
        for (const cell of Core.cellsOf(a.t, a.rot, a.x, a.y - d)) {
          pushCube(bx(cell[0]), by(cell[1]), 0, 0.88, 0.88, 0.88, c[0], c[1], c[2], 1.9, 0.17, false);
          ghostCount++;
        }
      }
    }
    // reflections (mirror below y=0)
    for (const rc of reflectSrc) {
      const ry = -rc[1] - 0.45;
      const fade = Math.max(0, 1 - rc[1] / 11);
      if (fade <= 0.01) continue;
      pushCube(rc[0], ry, rc[2], rc[3], rc[4], rc[5], rc[6], rc[7], rc[8], rc[9] * (0.35 + energy * 0.55), 0.13 * fade, false);
      reflCount++;
    }

    gl.bindBuffer(gl.ARRAY_BUFFER, cubeInstBuf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, cubeInst.subarray(0, o));

    gl.useProgram(prog.cube);
    gl.uniformMatrix4fv(U(prog.cube, 'uProj'), false, projM);
    gl.uniformMatrix4fv(U(prog.cube, 'uView'), false, view);
    gl.uniformMatrix4fv(U(prog.cube, 'uModel'), false, model);
    gl.uniformMatrix3fv(U(prog.cube, 'uNrm'), false, nrm3);
    gl.uniform3f(U(prog.cube, 'uCam'), eye[0], eye[1], eye[2]);
    gl.uniform1f(U(prog.cube, 'uTime'), time);
    // punchy kick envelope for the mino beat pulse
    gl.uniform1f(U(prog.cube, 'uBeat'), Math.pow(Math.min(1, energy), 2.2) * FX.fxScale);
    gl.bindVertexArray(cubeVAO);
    // solid
    pointCubeInst(0);
    gl.depthMask(true);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 36, solidCount);
    // ghost + reflections (no depth write)
    gl.depthMask(false);
    if (ghostCount) {
      pointCubeInst(solidCount * 11);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 36, ghostCount);
    }
    if (reflCount) {
      pointCubeInst((solidCount + ghostCount) * 11);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 36, reflCount);
    }
    gl.depthMask(true);

    // ---- particles ----
    const packed = Pt.pack();
    if (packed.cubeCount > 0) {
      gl.useProgram(prog.pcube);
      gl.uniformMatrix4fv(U(prog.pcube, 'uProj'), false, projM);
      gl.uniformMatrix4fv(U(prog.pcube, 'uView'), false, view);
      gl.uniformMatrix4fv(U(prog.pcube, 'uModel'), false, model);
      gl.uniformMatrix3fv(U(prog.pcube, 'uNrm'), false, nrm3);
      gl.uniform3f(U(prog.pcube, 'uCam'), eye[0], eye[1], eye[2]);
      gl.uniform1f(U(prog.pcube, 'uTime'), time);
      gl.bindBuffer(gl.ARRAY_BUFFER, pcubeInstBuf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, packed.cubeData.subarray(0, packed.cubeCount * 13));
      gl.bindVertexArray(pcubeVAO);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 36, packed.cubeCount);
    }

    // additive pass
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.depthMask(false);
    if (packed.sparkCount > 0) {
      gl.useProgram(prog.spark);
      gl.uniformMatrix4fv(U(prog.spark, 'uProj'), false, projM);
      gl.uniformMatrix4fv(U(prog.spark, 'uView'), false, view);
      gl.uniformMatrix4fv(U(prog.spark, 'uModel'), false, model);
      gl.uniform3f(U(prog.spark, 'uCam'), eye[0], eye[1], eye[2]);
      gl.bindBuffer(gl.ARRAY_BUFFER, sparkInstBuf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, packed.sparkData.subarray(0, packed.sparkCount * 12));
      gl.bindVertexArray(sparkVAO);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, packed.sparkCount);
    }

    // lightning
    if (FX.lightnings.length) {
      gl.disable(gl.DEPTH_TEST);
      gl.useProgram(prog.strip);
      gl.uniformMatrix4fv(U(prog.strip, 'uProj'), false, projM);
      gl.uniformMatrix4fv(U(prog.strip, 'uView'), false, view);
      gl.uniformMatrix4fv(U(prog.strip, 'uModel'), false, model);
      gl.bindVertexArray(stripVAO);
      for (const b of FX.lightnings) {
        if (!b.pts) continue;
        const flick = (1 - b.age / b.life) * (0.65 + 0.35 * Math.sin(b.age * 95));
        let v = 0;
        const wjit = b.width * (0.7 + 0.6 * Math.random());
        for (let i = 0; i < b.pts.length - 1; i++) {
          const p0 = b.pts[i], p1 = b.pts[i + 1];
          let dx = p1[0] - p0[0], dy = p1[1] - p0[1];
          const l = Math.hypot(dx, dy) || 1;
          const px = (-dy / l) * wjit, py = (dx / l) * wjit;
          if (v + 30 > stripVerts.length) break;
          // tri 1
          stripVerts[v++] = p0[0] + px; stripVerts[v++] = p0[1] + py; stripVerts[v++] = 0.85; stripVerts[v++] = 1; stripVerts[v++] = flick;
          stripVerts[v++] = p0[0] - px; stripVerts[v++] = p0[1] - py; stripVerts[v++] = 0.85; stripVerts[v++] = -1; stripVerts[v++] = flick;
          stripVerts[v++] = p1[0] + px; stripVerts[v++] = p1[1] + py; stripVerts[v++] = 0.85; stripVerts[v++] = 1; stripVerts[v++] = flick;
          // tri 2
          stripVerts[v++] = p1[0] + px; stripVerts[v++] = p1[1] + py; stripVerts[v++] = 0.85; stripVerts[v++] = 1; stripVerts[v++] = flick;
          stripVerts[v++] = p0[0] - px; stripVerts[v++] = p0[1] - py; stripVerts[v++] = 0.85; stripVerts[v++] = -1; stripVerts[v++] = flick;
          stripVerts[v++] = p1[0] - px; stripVerts[v++] = p1[1] - py; stripVerts[v++] = 0.85; stripVerts[v++] = -1; stripVerts[v++] = flick;
        }
        gl.bindBuffer(gl.ARRAY_BUFFER, stripBuf);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, stripVerts.subarray(0, v));
        gl.uniform3fv(U(prog.strip, 'uColor'), b.rgb);
        gl.drawArrays(gl.TRIANGLES, 0, v / 5);
      }
      gl.enable(gl.DEPTH_TEST);
    }

    // popups — letter-by-letter slam-in typography (premultiplied alpha)
    if (FX.popups.length) {
      gl.disable(gl.DEPTH_TEST);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.useProgram(prog.sprite);
      gl.uniformMatrix4fv(U(prog.sprite, 'uProj'), false, projM);
      gl.uniformMatrix4fv(U(prog.sprite, 'uView'), false, view);
      gl.uniform1i(U(prog.sprite, 'uTex'), 0);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindVertexArray(emptyVAO);
      const sorted = FX.popups.slice().sort((a, b) => a.z - b.z);
      for (const p of sorted) {
        if (p.delay > 0) continue;
        const isSeal = p.style === 'seal';
        const sealHue = isSeal && p.sealRGB ? rgb2hue(p.sealRGB) : 0;
        // casino roll-up: text is a live counter
        if (p.countTo) {
          const rt = Math.min(1, p.age / 0.55);
          const val = Math.round(p.countTo * (1 - Math.pow(1 - rt, 3)));
          const txt = '+' + val.toLocaleString('en-US');
          if (txt !== p.text) { p.text = txt; p._chars = null; p._adv = null; p._size = null; }
        }
        const chars = p._chars || (p._chars = p.text.split(''));
        if (!p._adv) {
          p._adv = chars.map(ch =>
            (p.countTo && ch >= '0' && ch <= '9') ? glyphAdv('0', p.style) : glyphAdv(ch, p.style));
        }
        const globalT = p.age / p.life;
        const aOut = globalT > 0.72 ? 1 - (globalT - 0.72) / 0.28 : 1;
        const baseY = p.y + p.vy * p.age * 0.8;
        // auto-fit: shrink so the whole word fits inside the board width
        if (!p._size) {
          let raw = 0;
          for (let i = 0; i < chars.length; i++) raw += p._adv[i] * p.size * 0.94;
          p._size = raw > 12.4 ? p.size * (12.4 / raw) : p.size;
        }
        const sz = p._size;
        let total = 0;
        for (let i = 0; i < chars.length; i++) total += p._adv[i] * sz * 0.94;
        let cxx = p.x - total / 2;
        for (let i = 0; i < chars.length; i++) {
          const w = p._adv[i] * sz * 0.94;
          const ch = chars[i];
          if (ch === ' ') { cxx += w; continue; }
          const la = p.age - i * p.stagger;
          if (la <= 0) { cxx += w; continue; }
          const u = Math.min(1, la / 0.13);
          const k = 2.7;
          const back = 1 + (1 + k) * Math.pow(u - 1, 3) + k * Math.pow(u - 1, 2);
          const scale = Math.max(0.001, back * (1 + 0.06 * globalT));
          const hue = p.style === 'rainbow' ? (i / Math.max(1, chars.length - 1)) * 300 : sealHue;
          const entry = getGlyph(ch, p.style, hue);
          const drop = (1 - u) * (1 - u) * 1.9;                       // slams down from above
          const jitter = isSeal ? 0 : Math.sin(i * 13.7 + p.seed) * 0.055 * (1.5 - u);
          const rot = p.rot + p.spin * p.age + jitter;
          const alpha = Math.min(1, la / 0.045) * aOut * p.maxAlpha;
          const wp = xfm(model, cxx + w / 2, baseY + drop, p.z);
          gl.uniform3f(U(prog.sprite, 'uPosW'), wp[0], wp[1], wp[2]);
          const h = sz * scale;
          gl.uniform2f(U(prog.sprite, 'uSize'), h * entry.aspect * 1.6, h * 1.6);
          gl.uniform1f(U(prog.sprite, 'uRot'), rot);
          gl.uniform1f(U(prog.sprite, 'uAlpha'), alpha);
          gl.uniform1f(U(prog.sprite, 'uGlow'), Math.max(0, 0.9 * (1 - la * 1.5)));
          gl.bindTexture(gl.TEXTURE_2D, entry.tex);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
          cxx += w;
        }
      }
      gl.enable(gl.DEPTH_TEST);
    }

    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);

    // ---- pass 3: bloom ----
    gl.useProgram(prog.bright);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbBright.fb);
    gl.viewport(0, 0, fbBright.w, fbBright.h);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, fbScene.tex);
    gl.uniform1i(U(prog.bright, 'uTex'), 0);
    gl.uniform1f(U(prog.bright, 'uTh'), caps.half ? 0.62 : 0.5);
    gl.uniform1f(U(prog.bright, 'uKnee'), 0.45);
    drawFsQuad();

    gl.useProgram(prog.blur);
    gl.uniform1i(U(prog.blur, 'uTex'), 0);
    const blurPass = (src, dst, dx, dy) => {
      gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fb);
      gl.viewport(0, 0, dst.w, dst.h);
      gl.bindTexture(gl.TEXTURE_2D, src.tex);
      gl.uniform2f(U(prog.blur, 'uDir'), dx / src.w, dy / src.h);
      drawFsQuad();
    };
    blurPass(fbBright, fbBlurA, 1.3, 0);
    blurPass(fbBlurA, fbBlurB, 0, 1.3);
    blurPass(fbBlurB, fbBlurC, 1.6, 0);
    blurPass(fbBlurC, fbBlurD, 0, 1.6);

    // ---- pass 4: composite ----
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, W, Hh);
    gl.useProgram(prog.comp);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, fbScene.tex);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, fbBlurB.tex);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, fbBlurD.tex);
    gl.uniform1i(U(prog.comp, 'uScene'), 0);
    gl.uniform1i(U(prog.comp, 'uBloom1'), 1);
    gl.uniform1i(U(prog.comp, 'uBloom2'), 2);
    gl.uniform2f(U(prog.comp, 'uRes'), W, Hh);
    gl.uniform1f(U(prog.comp, 'uTime'), time);
    gl.uniform1f(U(prog.comp, 'uCA'), 0.0022 + FX.ca);
    gl.uniform1f(U(prog.comp, 'uVig'), 0.3 - energy * 0.07);   // screen "opens" on the beat
    gl.uniform1f(U(prog.comp, 'uGrain'), 0.028);
    gl.uniform1f(U(prog.comp, 'uFade'), FX.fade);
    gl.uniform1f(U(prog.comp, 'uSat'), FX.sat);
    gl.uniform1f(U(prog.comp, 'uExposure'), 1.35 + energy * 0.12);
    gl.uniform1f(U(prog.comp, 'uDanger'), danger);
    gl.uniform4f(U(prog.comp, 'uFlash'), FX.flash.r, FX.flash.g, FX.flash.b, FX.flash.a);
    // shockwaves → screen uv
    const pv = M().mul(projM, view);
    const wdata = new Float32Array(32);
    let nw = 0;
    for (const w of FX.waves) {
      if (nw >= 8) break;
      const wp = xfm(model, w.x, w.y, 0.5);
      const ndc = M().project(pv, wp[0], wp[1], wp[2]);
      wdata[nw * 4] = ndc[0] * 0.5 + 0.5;
      wdata[nw * 4 + 1] = ndc[1] * 0.5 + 0.5;
      wdata[nw * 4 + 2] = w.age * w.speed;
      wdata[nw * 4 + 3] = w.strength * Math.max(0, 1 - w.age / w.life);
      nw++;
    }
    gl.uniform4fv(U(prog.comp, 'uWaves'), wdata);
    gl.uniform1i(U(prog.comp, 'uNW'), nw);
    // radial impact bursts → screen uv
    const bdata = new Float32Array(16);
    let nb = 0;
    for (const b of FX.bursts) {
      if (nb >= 4) break;
      const wp = xfm(model, b.x, b.y, 0.5);
      const ndc = M().project(pv, wp[0], wp[1], wp[2]);
      const t = b.age / b.life;
      bdata[nb * 4] = ndc[0] * 0.5 + 0.5;
      bdata[nb * 4 + 1] = ndc[1] * 0.5 + 0.5;
      bdata[nb * 4 + 2] = b.seed + b.age * 2;
      bdata[nb * 4 + 3] = b.strength * Math.pow(1 - t, 1.8);
      nb++;
    }
    gl.uniform4fv(U(prog.comp, 'uBursts'), bdata);
    gl.uniform1i(U(prog.comp, 'uNB'), nb);
    gl.uniform1f(U(prog.comp, 'uGlitch'), FX.glitch);
    gl.uniform1f(U(prog.comp, 'uLaunch'), FX.launch * FX.fxScale);
    // ambient glitch sources are SUMMED, so fever+danger+alarm+combo can pile
    // up — hard-cap below the noise-block threshold (0.16) so sustained states
    // never smear the playfield; only short event bursts may exceed it
    gl.uniform1f(U(prog.comp, 'uGlitchBase'),
      Math.min(0.13,
        (FX.dangerT * 0.06 + FX.fever * energy * 0.1 + FX.alarm * danger * 0.05 + FX.comboGlow * 0.08) * FX.fxScale));
    gl.uniform1f(U(prog.comp, 'uEdgeG'),
      (FX.fever * energy * 0.95 + FX.comboGlow * energy * 0.35) * FX.fxScale);
    gl.uniform1f(U(prog.comp, 'uFever'), FX.fever);
    gl.uniform1f(U(prog.comp, 'uAlarm'), FX.alarm * danger);
    drawFsQuad();

    // debug: blit an intermediate buffer straight to screen
    if (R.debugView) {
      const map = { bg: fbBg, scene: fbScene, bright: fbBright, blurB: fbBlurB, blurD: fbBlurD };
      const f = map[R.debugView];
      if (f) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, W, Hh);
        gl.useProgram(prog.blit);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, f.tex);
        gl.uniform1i(U(prog.blit, 'uTex'), 0);
        drawFsQuad();
      }
    }
  };

  R.diag = function () {
    const fbos = { scene: fbScene, bg: fbBg, bright: fbBright, blurA: fbBlurA, blurB: fbBlurB, blurC: fbBlurC, blurD: fbBlurD };
    const out = { caps, err: gl.getError(), size: [W, Hh] };
    for (const k in fbos) out[k] = fbos[k] ? fbos[k].ok : 'nil';
    // sample center pixel of scene fbo
    try {
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbScene.fb);
      const px = new Float32Array(4);
      gl.readPixels(W >> 1, Hh >> 1, 1, 1, gl.RGBA, gl.FLOAT, px);
      out.scenePx = Array.from(px).map(v => +v.toFixed(3));
      out.readErr = gl.getError();
    } catch (e) { out.scenePx = 'ex:' + e.message; }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return out;
  };

  window.TN = window.TN || {};
  window.TN.Renderer = R;
})();
