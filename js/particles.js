/* =========================================================================
 * TETRA NOVA — particles.js
 * CPU-simulated particle pools packed for instanced GPU rendering.
 * Two families:
 *   cubes  — spinning 3D debris (block shatter, confetti, afterimages)
 *   sparks — additive stretched billboards (sparks, beams, embers)
 * All positions are in board space (cell (x,y) center = (x-4.5, y+0.5, 0)).
 * ========================================================================= */
(function () {
  'use strict';
  const MAX_CUBES = 4096;
  const MAX_SPARKS = 8192;

  const cubes = [];
  const sparks = [];
  let nCubes = 0, nSparks = 0;
  let emberAcc = 0, emberCount = 0;

  for (let i = 0; i < MAX_CUBES; i++) {
    cubes.push({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, size: 0, s0: 0, ax: 0, ay: 1, az: 0, ang: 0, av: 0, r: 1, g: 1, b: 1, em: 1, a: 1, a0: 1, age: 0, life: 1, grav: 0, drag: 0, shrink: 0 });
  }
  for (let i = 0; i < MAX_SPARKS; i++) {
    sparks.push({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, len: 1, w0: 0.1, w1: 0.1, r: 1, g: 1, b: 1, a0: 1, age: 0, life: 1, grav: 0, drag: 0, ember: false, fixDirX: 0, fixDirY: 0, fixDirZ: 0, fixed: false });
  }

  // Packed instance data
  const cubeData = new Float32Array(MAX_CUBES * 13);
  const sparkData = new Float32Array(MAX_SPARKS * 12);

  function rnd(a, b) { return a + Math.random() * (b - a); }

  function newCube() {
    if (nCubes >= MAX_CUBES) return null;
    return cubes[nCubes++];
  }
  function newSpark() {
    if (nSparks >= MAX_SPARKS) return null;
    return sparks[nSparks++];
  }

  const P = {};

  P.reset = function () { nCubes = 0; nSparks = 0; emberAcc = 0; emberCount = 0; };

  // Shattered block debris from a cell
  P.shatter = function (px, py, rgb, count, power) {
    for (let i = 0; i < count; i++) {
      const c = newCube(); if (!c) return;
      const a = Math.random() * Math.PI * 2;
      const sp = rnd(3, 10) * power;
      c.x = px + rnd(-0.4, 0.4); c.y = py + rnd(-0.4, 0.4); c.z = rnd(-0.2, 0.4);
      c.vx = Math.cos(a) * sp; c.vy = Math.sin(a) * sp * 0.9 + rnd(1, 5) * power; c.vz = rnd(-2.5, 5) * power;
      c.size = c.s0 = rnd(0.14, 0.42);
      const ax = rnd(-1, 1), ay = rnd(-1, 1), az = rnd(-1, 1);
      const al = Math.hypot(ax, ay, az) || 1;
      c.ax = ax / al; c.ay = ay / al; c.az = az / al;
      c.ang = rnd(0, 6.28); c.av = rnd(-12, 12);
      c.r = rgb[0]; c.g = rgb[1]; c.b = rgb[2];
      c.em = rnd(0.8, 1.8); c.a = c.a0 = 1;
      c.age = 0; c.life = rnd(0.7, 1.6);
      c.grav = -22; c.drag = 0.55; c.shrink = 1;
    }
  };

  // Afterimage of piece cells (hard-drop trail / motion ghost)
  P.afterimage = function (cellPositions, rgb, alpha, life) {
    for (const p of cellPositions) {
      const c = newCube(); if (!c) return;
      c.x = p[0]; c.y = p[1]; c.z = 0;
      c.vx = 0; c.vy = 0; c.vz = 0;
      c.size = c.s0 = 0.92;
      c.ax = 0; c.ay = 1; c.az = 0; c.ang = 0; c.av = 0;
      c.r = rgb[0]; c.g = rgb[1]; c.b = rgb[2];
      c.em = 1.4; c.a = c.a0 = alpha;
      c.age = 0; c.life = life;
      c.grav = 0; c.drag = 0; c.shrink = 0;
    }
  };

  P.confetti = function (count) {
    if (window.TN && window.TN.FX && window.TN.FX.minimal) return;
    const cols = [[0, 0.94, 1], [1, 0.18, 0.33], [1, 0.84, 0], [0, 1, 0.53], [0.78, 0, 1], [1, 0.6, 0]];
    for (let i = 0; i < count; i++) {
      const c = newCube(); if (!c) return;
      const col = cols[(Math.random() * cols.length) | 0];
      c.x = rnd(-8, 8); c.y = rnd(16, 26); c.z = rnd(-1, 3);
      c.vx = rnd(-4, 4); c.vy = rnd(-3, 3); c.vz = rnd(-1, 2);
      c.size = c.s0 = rnd(0.1, 0.24);
      const ax = rnd(-1, 1), ay = rnd(-1, 1), az = rnd(-1, 1);
      const al = Math.hypot(ax, ay, az) || 1;
      c.ax = ax / al; c.ay = ay / al; c.az = az / al;
      c.ang = rnd(0, 6.28); c.av = rnd(-14, 14);
      c.r = col[0]; c.g = col[1]; c.b = col[2];
      c.em = 1.3; c.a = c.a0 = 1;
      c.age = 0; c.life = rnd(1.8, 3.2);
      c.grav = -7; c.drag = 0.8; c.shrink = 0.4;
    }
  };

  // Radial spark burst
  P.burst = function (px, py, rgb, count, speed, opts) {
    opts = opts || {};
    for (let i = 0; i < count; i++) {
      const s = newSpark(); if (!s) return;
      const a = (opts.dir != null)
        ? opts.dir + rnd(-(opts.spread || 0.5), (opts.spread || 0.5))
        : Math.random() * Math.PI * 2;
      const sp = rnd(0.35, 1) * speed;
      s.x = px; s.y = py; s.z = opts.z != null ? opts.z : 0.55;
      s.vx = Math.cos(a) * sp; s.vy = Math.sin(a) * sp; s.vz = rnd(-1, 2);
      s.len = rnd(0.4, 1.3) * (opts.len || 1);
      s.w0 = rnd(0.05, 0.14) * (opts.wid || 1); s.w1 = s.w0 * 0.4;
      s.r = rgb[0]; s.g = rgb[1]; s.b = rgb[2];
      s.a0 = opts.alpha || 1;
      s.age = 0; s.life = rnd(0.25, 0.7) * (opts.life || 1);
      s.grav = opts.grav != null ? opts.grav : -7;
      s.drag = opts.drag != null ? opts.drag : 2.2;
      s.ember = false; s.fixed = false;
    }
  };

  // Expanding circular ring of tangential sparks
  P.ring = function (px, py, rgb, count, r0, speed) {
    for (let i = 0; i < count; i++) {
      const s = newSpark(); if (!s) return;
      const a = (i / count) * Math.PI * 2 + rnd(-0.05, 0.05);
      const ca = Math.cos(a), sa = Math.sin(a);
      s.x = px + ca * r0; s.y = py + sa * r0; s.z = 0.6;
      const sp = speed * rnd(0.85, 1.15);
      s.vx = ca * sp; s.vy = sa * sp; s.vz = 0;
      s.len = rnd(0.5, 0.9); s.w0 = 0.12; s.w1 = 0.03;
      s.r = rgb[0]; s.g = rgb[1]; s.b = rgb[2];
      s.a0 = 1.1;
      s.age = 0; s.life = rnd(0.4, 0.6);
      s.grav = 0; s.drag = 1.6;
      s.ember = false;
      s.fixed = true; s.fixDirX = -sa; s.fixDirY = ca; s.fixDirZ = 0;
    }
  };

  // Full-row horizontal light beam (line clear)
  P.beam = function (py, rgb, scale) {
    const s = newSpark(); if (!s) return;
    s.x = 0; s.y = py; s.z = 0.6;
    s.vx = 0; s.vy = 0; s.vz = 0;
    s.len = 13.5;
    s.w0 = 0.12 * scale; s.w1 = 2.6 * scale;
    s.r = rgb[0] * 1.6 + 0.7; s.g = rgb[1] * 1.6 + 0.7; s.b = rgb[2] * 1.6 + 0.7;
    s.a0 = 1.6;
    s.age = 0; s.life = 0.5;
    s.grav = 0; s.drag = 0;
    s.ember = false;
    s.fixed = true; s.fixDirX = 1; s.fixDirY = 0; s.fixDirZ = 0;
  };

  // Full-screen diagonal light blade
  P.slash = function (px, py, angle, rgb) {
    const s = newSpark(); if (!s) return;
    s.x = px; s.y = py; s.z = 1.3;
    s.vx = 0; s.vy = 0; s.vz = 0;
    s.len = 46;
    s.w0 = 0.06; s.w1 = 1.5;
    s.r = rgb[0] * 1.3 + 0.6; s.g = rgb[1] * 1.3 + 0.6; s.b = rgb[2] * 1.3 + 0.6;
    s.a0 = 1.4;
    s.age = 0; s.life = 0.32;
    s.grav = 0; s.drag = 0;
    s.ember = false;
    s.fixed = true;
    s.fixDirX = Math.cos(angle); s.fixDirY = Math.sin(angle); s.fixDirZ = 0;
  };

  // 連チャン gold payout rain: shimmering gold debris + glints from the sky
  P.goldRain = function (count) {
    if (window.TN && window.TN.FX && window.TN.FX.minimal) return;
    for (let i = 0; i < count; i++) {
      if (Math.random() < 0.5) {
        const c = newCube(); if (!c) return;
        c.x = rnd(-9.5, 9.5); c.y = rnd(20, 32); c.z = rnd(-2, 3.5);
        c.vx = rnd(-1, 1); c.vy = rnd(-2, 0); c.vz = rnd(-0.5, 0.5);
        c.size = c.s0 = rnd(0.09, 0.2);
        const ax = rnd(-1, 1), ay = rnd(-1, 1), az = rnd(-1, 1);
        const al = Math.hypot(ax, ay, az) || 1;
        c.ax = ax / al; c.ay = ay / al; c.az = az / al;
        c.ang = rnd(0, 6.28); c.av = rnd(-16, 16);
        c.r = 1; c.g = rnd(0.78, 0.9); c.b = rnd(0.2, 0.4);
        c.em = 1.5; c.a = c.a0 = 1;
        c.age = 0; c.life = rnd(1.6, 2.8);
        c.grav = -8; c.drag = 0.7; c.shrink = 0.3;
      } else {
        const s = newSpark(); if (!s) return;
        s.x = rnd(-9.5, 9.5); s.y = rnd(18, 30); s.z = rnd(-1, 3);
        s.vx = rnd(-0.5, 0.5); s.vy = rnd(-6, -3); s.vz = 0;
        s.len = rnd(0.25, 0.5); s.w0 = rnd(0.05, 0.1); s.w1 = 0.03;
        s.r = 1; s.g = 0.85; s.b = 0.35;
        s.a0 = rnd(0.5, 0.9);
        s.age = 0; s.life = rnd(1.4, 2.4);
        s.grav = -4; s.drag = 0.4;
        s.ember = false; s.fixed = false;
      }
    }
  };

  // Concert laser beam (short-lived, respawned every frame while sweeping)
  P.laser = function (px, py, angle, rgb) {
    const s = newSpark(); if (!s) return;
    s.x = px; s.y = py; s.z = 0.15;
    s.vx = 0; s.vy = 0; s.vz = 0;
    s.len = 46; s.w0 = 0.34; s.w1 = 0.22;
    s.r = rgb[0]; s.g = rgb[1]; s.b = rgb[2];
    s.a0 = 0.5;
    s.age = 0; s.life = 0.09;
    s.grav = 0; s.drag = 0;
    s.ember = false;
    s.fixed = true;
    s.fixDirX = Math.cos(angle); s.fixDirY = Math.sin(angle); s.fixDirZ = 0;
  };

  // Cinematic foreground bokeh (big soft discs near the camera)
  P.bokeh = function (dt, rate, rgb) {
    bokAcc += dt * rate;
    while (bokAcc >= 1) {
      bokAcc -= 1;
      const s = newSpark(); if (!s) return;
      s.x = rnd(-18, 18); s.y = rnd(-2, 22); s.z = rnd(9, 16);
      s.vx = rnd(-0.25, 0.25); s.vy = rnd(0.05, 0.3); s.vz = 0;
      s.len = rnd(1.0, 2.2); s.w0 = s.len * 0.9; s.w1 = s.len;
      s.r = rgb[0]; s.g = rgb[1]; s.b = rgb[2];
      s.a0 = rnd(0.03, 0.07);
      s.age = 0; s.life = rnd(4, 7);
      s.grav = 0; s.drag = 0.05;
      s.ember = false;
      s.fixed = true; s.fixDirX = 1; s.fixDirY = 0; s.fixDirZ = 0;
    }
  };
  let bokAcc = 0;

  // Giant translucent tetrominoes raining in the background
  const RAIN_SHAPES = 'IJLOSZT';
  P.pieceRain = function (count) {
    if (window.TN && window.TN.FX && window.TN.FX.minimal) return;
    const Core = window.TN.Core;
    if (!Core) return;
    for (let i = 0; i < count; i++) {
      const t = RAIN_SHAPES[(Math.random() * 7) | 0];
      const offs = Core.SHAPES[t];
      const id = Core.ID[t];
      const col = Core.COLORS[id].rgb;
      const gx = rnd(-14, 14), gy = rnd(22, 46), gz = rnd(-14, -5);
      const vy = rnd(-14, -7), vx = rnd(-1, 1);
      const sz = rnd(0.7, 1.3);
      const ax = rnd(-1, 1), ay = rnd(-1, 1), az = rnd(-1, 1);
      const al = Math.hypot(ax, ay, az) || 1;
      const ang0 = rnd(0, 6.28), av = rnd(-1.5, 1.5);
      const life = rnd(3.2, 5);
      for (const o of offs) {
        const c = newCube(); if (!c) return;
        c.x = gx + o[0] * sz; c.y = gy + o[1] * sz; c.z = gz;
        c.vx = vx; c.vy = vy; c.vz = 0;
        c.size = c.s0 = sz * 0.94;
        c.ax = ax / al; c.ay = ay / al; c.az = az / al;
        c.ang = ang0; c.av = av;
        c.r = col[0]; c.g = col[1]; c.b = col[2];
        c.em = 0.9; c.a = c.a0 = 0.42;
        c.age = 0; c.life = life;
        c.grav = 0; c.drag = 0; c.shrink = 0;
      }
    }
  };

  // Vertical pillar of light
  P.pillar = function (px, rgb, scale) {
    const s = newSpark(); if (!s) return;
    s.x = px; s.y = 10; s.z = 0.4;
    s.vx = 0; s.vy = 0; s.vz = 0;
    s.len = 24;
    s.w0 = 0.1 * scale; s.w1 = 1.8 * scale;
    s.r = rgb[0] * 1.4 + 0.6; s.g = rgb[1] * 1.4 + 0.6; s.b = rgb[2] * 1.4 + 0.6;
    s.a0 = 1.2;
    s.age = 0; s.life = 0.55;
    s.grav = 0; s.drag = 0;
    s.ember = false;
    s.fixed = true; s.fixDirX = 0; s.fixDirY = 1; s.fixDirZ = 0;
  };

  // Ambient floating embers, rate = particles/sec
  P.embers = function (dt, rate, rgb) {
    emberAcc += dt * rate;
    while (emberAcc >= 1) {
      emberAcc -= 1;
      if (emberCount > 150) return;
      const s = newSpark(); if (!s) return;
      s.x = rnd(-14, 14); s.y = rnd(-3, 6); s.z = rnd(-2, 4);
      s.vx = rnd(-0.3, 0.3); s.vy = rnd(0.5, 1.6); s.vz = rnd(-0.1, 0.1);
      s.len = rnd(0.08, 0.2); s.w0 = rnd(0.04, 0.09); s.w1 = 0.02;
      s.r = rgb[0]; s.g = rgb[1]; s.b = rgb[2];
      s.a0 = rnd(0.15, 0.45);
      s.age = 0; s.life = rnd(2.5, 5);
      s.grav = 0; s.drag = 0.1;
      s.ember = true; s.fixed = false;
      emberCount++;
    }
  };

  P.update = function (dt) {
    // cubes
    for (let i = 0; i < nCubes;) {
      const c = cubes[i];
      c.age += dt;
      if (c.age >= c.life) {
        nCubes--;
        if (i !== nCubes) { const t = cubes[i]; cubes[i] = cubes[nCubes]; cubes[nCubes] = t; }
        continue;
      }
      c.vy += c.grav * dt;
      const dr = Math.max(0, 1 - c.drag * dt);
      c.vx *= dr; c.vy *= dr; c.vz *= dr;
      c.x += c.vx * dt; c.y += c.vy * dt; c.z += c.vz * dt;
      c.ang += c.av * dt;
      const t = c.age / c.life;
      c.a = c.a0 * (t < 0.55 ? 1 : 1 - (t - 0.55) / 0.45);
      if (c.shrink > 0) c.size = c.s0 * (1 - c.shrink * t * 0.7);
      i++;
    }
    // sparks
    for (let i = 0; i < nSparks;) {
      const s = sparks[i];
      s.age += dt;
      if (s.age >= s.life) {
        if (s.ember) emberCount--;
        nSparks--;
        if (i !== nSparks) { const t = sparks[i]; sparks[i] = sparks[nSparks]; sparks[nSparks] = t; }
        continue;
      }
      s.vy += s.grav * dt;
      const dr = Math.max(0, 1 - s.drag * dt);
      s.vx *= dr; s.vy *= dr; s.vz *= dr;
      s.x += s.vx * dt; s.y += s.vy * dt; s.z += s.vz * dt;
      i++;
    }
  };

  // Pack live particles into instance arrays; returns counts.
  P.pack = function () {
    let o = 0;
    for (let i = 0; i < nCubes; i++) {
      const c = cubes[i];
      cubeData[o] = c.x; cubeData[o + 1] = c.y; cubeData[o + 2] = c.z;
      cubeData[o + 3] = c.size;
      cubeData[o + 4] = c.ax; cubeData[o + 5] = c.ay; cubeData[o + 6] = c.az;
      cubeData[o + 7] = c.ang;
      cubeData[o + 8] = c.r; cubeData[o + 9] = c.g; cubeData[o + 10] = c.b;
      cubeData[o + 11] = c.em; cubeData[o + 12] = c.a;
      o += 13;
    }
    let p = 0;
    for (let i = 0; i < nSparks; i++) {
      const s = sparks[i];
      const t = s.age / s.life;
      let dx, dy, dz;
      if (s.fixed) { dx = s.fixDirX; dy = s.fixDirY; dz = s.fixDirZ; }
      else {
        const vl = Math.hypot(s.vx, s.vy, s.vz);
        if (vl > 0.05) { dx = s.vx / vl; dy = s.vy / vl; dz = s.vz / vl; }
        else { dx = 0; dy = 1; dz = 0; }
      }
      const ease = 1 - Math.pow(1 - Math.min(t * 1.6, 1), 2);
      const wid = s.w0 + (s.w1 - s.w0) * ease;
      const alpha = s.a0 * Math.pow(1 - t, 1.35);
      sparkData[p] = s.x; sparkData[p + 1] = s.y; sparkData[p + 2] = s.z;
      sparkData[p + 3] = dx; sparkData[p + 4] = dy; sparkData[p + 5] = dz;
      sparkData[p + 6] = s.len; sparkData[p + 7] = wid;
      sparkData[p + 8] = s.r; sparkData[p + 9] = s.g; sparkData[p + 10] = s.b;
      sparkData[p + 11] = alpha;
      p += 12;
    }
    return { cubeData, cubeCount: nCubes, sparkData, sparkCount: nSparks };
  };

  P.MAX_CUBES = MAX_CUBES;
  P.MAX_SPARKS = MAX_SPARKS;

  window.TN = window.TN || {};
  window.TN.Particles = P;
})();
