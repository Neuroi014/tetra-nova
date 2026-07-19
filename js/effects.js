/* =========================================================================
 * TETRA NOVA — effects.js
 * The "juice director": translates game events into choreographed chaos.
 * Owns screen shake, hitstop/slow-mo, zoom punch, flashes, chromatic
 * aberration, shockwaves, lightning, text popups, board tilt, danger state.
 * Renderer reads this state every frame; game drives sim time through it.
 * ========================================================================= */
(function () {
  'use strict';
  const FX = {};
  const Pt = () => window.TN.Particles;
  const Core = () => window.TN.Core;

  const bx = x => x - 4.5;
  const by = y => y + 0.5;
  const rnd = (a, b) => a + Math.random() * (b - a);

  const WORDS = ['', 'SINGLE', 'DOUBLE', 'TRIPLE', 'TETRIS'];

  FX.reset = function () {
    FX.ts = 1;                      // current time scale
    FX.simNow = 0; FX.simDt = 0;
    FX.hitT = 0; FX.hitScale = 1;
    FX.shakeAmp = 0; FX.shakeOff = { x: 0, y: 0, rot: 0 };
    FX.punch = 0; FX.punchV = 0;
    FX.flash = { r: 1, g: 1, b: 1, a: 0 }; FX.flashDecay = 9;
    FX.ca = 0;
    FX.waves = [];
    FX.lightnings = [];
    FX.popups = [];
    FX.fade = 0; FX.fadeTarget = 0;
    FX.sat = 1; FX.satTarget = 1;
    FX.dangerT = 0; FX.dangerTarget = 0;
    FX.warp = 0;
    FX.launch = 0; FX._launchT = 0; FX._launchDur = 0;
    FX.comboGlow = 0; FX.comboLevel = 0;
    FX.tilt = { x: 0, y: 0, vx: 0, vy: 0 };
    FX.lean = 0;
    FX.queue = [];
    FX.time = 0;
    FX.fxScale = 1;
    FX.glitch = 0;
    FX.bursts = [];
    FX.squash = 0; FX.squashV = 0;
    FX.orbit = 0; FX.orbitV = 0;
    FX.fever = 0; FX.feverTarget = 0;
    FX.alarm = 0; FX.alarmTarget = 0;
  };
  FX.reset();

  FX.setIntensity = function (i) {
    const lvl = Math.max(0, Math.min(3, i));
    FX.fxScale = [0.12, 0.5, 0.75, 1][lvl];
    FX.minimal = lvl === 0;   // MINIMAL: whole effect categories off, not just quieter
    if (typeof document !== 'undefined') document.body.classList.toggle('fxmin', FX.minimal);
  };
  FX.clearSchedules = function () { FX.queue.length = 0; };
  FX.shakeScale = 1;      // user setting: camera shake amount
  FX.photoSafe = false;   // user setting: cap flashes/glitch strobing

  // ---- primitives ----
  FX.hitstop = function (dur, scale) {
    if (FX.minimal) return;
    if (dur * 1 > FX.hitT * FX.hitScale) { FX.hitT = dur; FX.hitScale = scale == null ? 0.08 : scale; }
  };
  FX.shake = function (a) { FX.shakeAmp = Math.min(2.4, FX.shakeAmp + a * FX.fxScale * FX.shakeScale); };
  FX.zoom = function (a) { FX.punch = Math.min(1.8, FX.punch + a * FX.fxScale); };
  FX.doFlash = function (r, g, b, a, decay) {
    if (FX.photoSafe) a *= 0.35;
    if (a * FX.fxScale > FX.flash.a) {
      FX.flash.r = r; FX.flash.g = g; FX.flash.b = b; FX.flash.a = a * FX.fxScale;
      FX.flashDecay = decay || 9;
    }
  };
  FX.kickCA = function (a) { FX.ca = Math.min(0.05, FX.ca + a * 0.02 * FX.fxScale); };
  FX.wave = function (wx, wy, strength) {
    if (FX.waves.length >= 8) FX.waves.shift();
    FX.waves.push({ x: wx, y: wy, age: 0, life: 1.15, strength: strength * FX.fxScale, speed: 0.62 });
  };
  FX.bolt = function (x1, y1, x2, y2, rgb, life) {
    FX.lightnings.push({ x1, y1, x2, y2, rgb, age: 0, life: life || 0.22, pts: null, width: rnd(0.09, 0.16) });
  };
  FX.popup = function (text, o) {
    o = o || {};
    FX.popups.push({
      text, x: o.x != null ? o.x : 0, y: o.y != null ? o.y : 12, z: o.z != null ? o.z : 2.4,
      size: o.size || 1.6, style: o.style || 'white', age: 0, life: o.life || 1.0,
      rot: o.rot || 0, vy: o.vy != null ? o.vy : 1.6, delay: o.delay || 0,
      stagger: o.stagger != null ? o.stagger : 0.034,   // per-character slam-in
      spin: o.spin || 0,
      maxAlpha: o.maxAlpha != null ? o.maxAlpha : 1,
      seed: Math.random() * 100,
      countTo: o.countTo || 0,                          // casino-style roll-up number
    });
  };
  FX.schedule = function (delay, fn) { FX.queue.push({ t: FX.time + delay, fn }); };
  FX.tiltKick = function (ax, ay) { FX.tilt.vx += ax; FX.tilt.vy += ay; };
  // roller-coaster launch: whole-frame radial acceleration during the READY 溜め
  FX.launchOn = function (dur) { FX._launchDur = dur; FX._launchT = 0; };
  FX.launchOff = function () { FX._launchDur = 0; FX.launch = 0; };
  FX.doGlitch = function (a) {
    const s = FX.photoSafe ? 0.3 : 1;
    FX.glitch = Math.min(1, Math.max(FX.glitch, a * FX.fxScale * s));
  };
  FX.squashKick = function (a) {
    if (FX.minimal) return; FX.squashV += a * FX.fxScale; };
  FX.orbitKick = function (a) {
    if (FX.minimal) return;
    FX.orbitV += (Math.random() < 0.5 ? -1 : 1) * a * FX.fxScale;
  };
  // crossing diagonal light blades
  FX.slash = function (rgb, count) {
    if (FX.minimal) return;
    const P = Pt();
    for (let i = 0; i < (count || 2); i++) {
      FX.schedule(i * 0.07, () => {
        const a = (Math.random() < 0.5 ? 1 : -1) * rnd(0.45, 0.75);
        P.slash(rnd(-2, 2), rnd(7, 14), a, rgb);
      });
    }
  };
  FX.doBurst = function (x, y, strength) {
    if (FX.bursts.length >= 4) FX.bursts.shift();
    FX.bursts.push({ x, y, age: 0, life: 0.55, strength: strength * FX.fxScale, seed: Math.random() * 40 });
  };
  // firework: rising streak, then a spherical color burst + ring
  FX.firework = function (x, y, rgb) {
    if (FX.minimal) return;
    const P = Pt();
    const apex = y + rnd(4, 7);
    P.burst(x, y - 2, rgb, 7, 4, { dir: Math.PI / 2, spread: 0.06, life: 1.1, grav: 2, drag: 0.1, len: 1.6 });
    FX.schedule(0.42, () => {
      P.burst(x + rnd(-1, 1), apex, rgb, Math.round(44 * FX.fxScale), 12, { life: 1.5, grav: -9, drag: 1.4 });
      P.burst(x, apex, [1, 1, 1], Math.round(10 * FX.fxScale), 6, { life: 0.7, drag: 1 });
      P.ring(x, apex, rgb, Math.round(30 * FX.fxScale), 0.4, 10);
      FX.doFlash(rgb[0], rgb[1], rgb[2], 0.08, 12);
    });
  };
  // kanji seal stamp behind the main popup
  FX.seal = function (glyph, rgb, size, life) {
    if (FX.minimal) return;
    FX.popups.push({
      text: glyph, x: 0, y: 11.5, z: 1.1, size: size || 6.5,
      style: 'seal', age: 0, life: life || 0.85, rot: rnd(-0.15, 0.15),
      vy: 0, delay: 0, stagger: 0, spin: rnd(0.5, 0.9), maxAlpha: 0.4,
      seed: Math.random() * 100, sealRGB: rgb,
    });
  };

  // random point on board frame edge
  function edgePt() {
    const side = (Math.random() * 4) | 0;
    if (side === 0) return [rnd(-6, 6), 21.5];
    if (side === 1) return [rnd(-6, 6), -1];
    if (side === 2) return [-6.2, rnd(0, 21)];
    return [6.2, rnd(0, 21)];
  }

  function boltStorm(cx, cy, n, rgb) {
    for (let i = 0; i < n; i++) {
      const e = edgePt();
      FX.schedule(i * 0.03, () => FX.bolt(e[0], e[1], cx + rnd(-1.5, 1.5), cy + rnd(-1.5, 1.5), rgb, rnd(0.16, 0.3)));
    }
  }

  // ---- the choreography ----
  FX.onEvent = function (e) {
    const P = Pt(), C = Core();
    const F = FX.fxScale;
    switch (e.kind) {
      case 'move': {
        FX.tiltKick(e.dir * 0.35, 0);
        break;
      }
      case 'rotate': {
        P.burst(bx(e.cx), by(e.cy), [0.8, 0.9, 1], Math.round(4 * F), 5, { life: 0.6, alpha: 0.7 });
        FX.tiltKick(0, 0.25);
        break;
      }
      case 'harddrop': {
        const rgb = C.COLORS[e.colorId].rgb;
        P.afterimage(e.startCells.map(c => [bx(c[0]), by(c[1])]), rgb, 0.32, 0.16);
        let cxSum = 0, cySum = 0;
        for (const c of e.cells) { cxSum += c[0]; cySum += c[1]; }
        const cx = bx(cxSum / 4), cy = by(cySum / 4);
        for (const c of e.bottomCells) {
          P.burst(bx(c[0]), by(c[1]) - 0.4, rgb, Math.round(7 * F), 8, { life: 0.7 });
          P.burst(bx(c[0]), by(c[1]) - 0.4, [1, 1, 1], Math.round(3 * F), 5, { life: 0.5, alpha: 0.6 });
        }
        FX.shake(0.16 + Math.min(0.4, e.dist * 0.02));
        FX.kickCA(0.12);
        FX.squashKick(0.45 + Math.min(0.8, e.dist * 0.045));
        if (e.dist > 7) FX.wave(cx, cy, 0.28);
        // NOTE: no radial rays / glitch on plain placement — they flickered on
        // every drop and broke focus; those are reserved for line clears+
        FX.tiltKick(0, -0.7 - e.dist * 0.02);
        break;
      }
      case 'hold': {
        const rgb = C.COLORS[e.colorId].rgb;
        P.afterimage(e.cells.map(c => [bx(c[0]), by(c[1])]), rgb, 0.3, 0.14);
        FX.kickCA(0.1);
        break;
      }
      case 'spawn': {
        const rgb = C.COLORS[e.colorId].rgb;
        for (const c of e.cells) P.burst(bx(c[0]), by(c[1]), rgb, 2, 3, { life: 0.5, alpha: 0.5 });
        break;
      }
      case 'lock': {
        FX.onLock(e.ev);
        break;
      }
      case 'danger': {
        FX.dangerTarget = e.on ? 1 : 0;
        break;
      }
      case 'gameover': {
        FX.hitstop(1.9, 0.14);
        FX.shake(1.3);
        FX.doFlash(1, 0.12, 0.15, 0.32, 5);
        FX.satTarget = 0.28;
        FX.fadeTarget = 0.32;
        FX.kickCA(0.8);
        FX.doGlitch(1.0);
        FX.seal('終', [1, 0.2, 0.25], 8, 1.6);
        FX.squashKick(1.4);
        FX.orbitKick(1.8);
        const cells = e.cells;
        for (const c of cells) {
          const rgb = C.COLORS[c.id].rgb;
          FX.schedule(0.1 + c.y * 0.05 + rnd(0, 0.03), () => {
            P.burst(bx(c.x), by(c.y), rgb, 2, 6, { life: 0.8 });
            P.shatter(bx(c.x), by(c.y), rgb, Math.round(5 * F), 0.75);
          });
        }
        FX.schedule(0.4, () => FX.popup('GAME OVER', { y: 12, size: 2.1, style: 'red', life: 2.4, vy: 0.2 }));
        break;
      }
    }
  };

  FX.onLock = function (ev) {
    const P = Pt(), C = Core();
    const F = FX.fxScale * (1 + FX.fever * 0.45);  // fever mode amplifies everything
    const n = ev.lines;
    const tspin = ev.tspin;

    if (n === 0 && tspin === 'none') {
      for (const c of ev.cells) {
        P.burst(bx(c[0]), by(c[1]), C.COLORS[C.ID[ev.piece]].rgb, Math.round(2 * F), 3.5, { life: 0.45, alpha: 0.6 });
      }
      FX.shake(0.09);
      FX.comboLevel = 0;
      return;
    }

    // T-Spin with no lines still celebrates a little
    if (n === 0 && tspin !== 'none') {
      let tx = 0, ty = 0;
      for (const c of ev.cells) { tx += c[0]; ty += c[1]; }
      tx = bx(tx / 4); ty = by(ty / 4);
      const purple = [0.85, 0.25, 1];
      FX.popup((tspin === 'mini' ? 'MINI T-SPIN' : 'T-SPIN'), { y: ty + 3, size: 1.1, style: 'purple', life: 1.4 });
      FX.seal('回', purple, 4.5, 0.7);
      boltStorm(tx, ty, 3, purple);
      P.burst(tx, ty, purple, Math.round(26 * F), 9, { life: 0.9 });
      P.ring(tx, ty, purple, Math.round(24 * F), 0.4, 9);
      FX.doFlash(0.7, 0.2, 1, 0.16);
      FX.shake(0.5); FX.kickCA(0.3);
      FX.doGlitch(0.35);
      FX.hitstop(0.09, 0.1);
      FX.comboLevel = 0;
      return;
    }

    // ---- line clears ----
    const isTetris = n === 4;
    const isTS = tspin !== 'none';
    const accent = isTS ? [0.85, 0.22, 1] : (isTetris ? [0.15, 0.95, 1] : [0.95, 0.97, 1]);

    // average clear position
    let cyAvg = 0;
    for (const r of ev.rows) cyAvg += r.y;
    cyAvg = by(cyAvg / n);
    let cxT = 0, cyT = 0;
    for (const c of ev.cells) { cxT += c[0]; cyT += c[1]; }
    cxT = bx(cxT / 4); cyT = by(cyT / 4);
    const waveCx = isTS ? cxT : 0;
    const waveCy = isTS ? cyT : cyAvg;

    // per-cell explosions + row beams
    const shards = [0, 6, 8, 10, 14][n] + (isTS ? 4 : 0);
    const power = 0.85 + n * 0.14 + (isTS || isTetris ? 0.3 : 0);
    let d = 0;
    for (const r of ev.rows) {
      const ry = r.y;
      FX.schedule(d, () => {
        P.beam(by(ry), accent, 0.8 + n * 0.22);
        for (let x = 0; x < 10; x++) {
          const rgb = C.COLORS[r.colors[x]].rgb;
          P.shatter(bx(x), by(ry), rgb, Math.round(shards * F), power);
          P.burst(bx(x), by(ry), rgb, Math.round(4 * F), 10, { life: 0.8 });
        }
      });
      d += 0.045;
    }

    // waves
    const wn = [0, 1, 1, 2, 3][n] + (isTS ? 1 : 0);
    const ws = [0, 0.35, 0.55, 0.68, 0.9][n] + (isTS ? 0.25 : 0);
    for (let i = 0; i < wn; i++) FX.schedule(i * 0.09, () => FX.wave(waveCx, waveCy, ws - i * 0.12));

    // shake / hitstop / zoom / flash / CA — visual only, gameplay never stops
    FX.shake([0, 0.45, 0.7, 1.05, 1.55][n] + (isTS ? 0.45 : 0));
    const stop = [0, 0, 0.055, 0.085, 0.14][n] + (isTS ? 0.06 : 0);
    if (stop > 0) FX.hitstop(stop, isTetris || tspin === 'full' ? 0.1 : 0.16);
    if (isTetris) FX.hitstop(0.4, 0.18);
    if (isTS && n >= 2) FX.hitstop(n >= 3 ? 0.5 : 0.42, 0.15);
    FX.zoom([0, 0.08, 0.18, 0.32, 0.62][n] + (isTS ? 0.3 : 0));
    FX.squashKick([0, 0.3, 0.5, 0.75, 1.15][n] + (isTS ? 0.3 : 0));
    if (isTS) FX.doFlash(0.72, 0.18, 1, 0.16 + n * 0.07);
    else if (isTetris) FX.doFlash(0.75, 0.95, 1, 0.4);
    else FX.doFlash(1, 1, 1, [0, 0.08, 0.15, 0.22, 0.4][n]);
    FX.kickCA([0, 0.1, 0.22, 0.34, 0.6][n] + (isTS ? 0.25 : 0));

    // radial impact rays + digital glitch + spark rings + slashes + camera swing
    if (isTS) {
      FX.doBurst(waveCx, waveCy, 0.5 + n * 0.15);
      FX.doGlitch(0.4 + n * 0.15);
      P.ring(waveCx, waveCy, accent, Math.round((22 + n * 8) * F), 0.4, 9 + n * 2);
      FX.slash(accent, 1 + n);
      FX.orbitKick(0.5 + n * 0.25);
    } else if (isTetris) {
      FX.doBurst(0, cyAvg, 0.75);
      FX.doGlitch(0.42);
      P.ring(0, cyAvg, accent, Math.round(40 * F), 0.5, 13);
      FX.slash(accent, 3);
      FX.orbitKick(1.0);
    } else if (n >= 2) {
      FX.doBurst(0, cyAvg, 0.16 + n * 0.1);
      FX.doGlitch(0.1 + n * 0.06);
      P.ring(0, cyAvg, accent, Math.round(14 * F), 0.4, 7 + n);
      if (n === 3) FX.slash(accent, 1);
    }

    // kanji seals
    if (isTS) FX.seal('回', [0.85, 0.25, 1], 4.5 + n, 0.8);
    else if (isTetris) FX.seal('轟', [0.2, 0.9, 1], 6.5, 0.9);

    // lightning
    if (isTS) boltStorm(cxT, cyT, 4 + n * 2, [0.8, 0.3, 1]);
    else if (isTetris) boltStorm(0, cyAvg, 7, [0.4, 0.9, 1]);
    else if (n === 3) boltStorm(0, cyAvg, 3, [0.7, 0.85, 1]);

    // pillars of light + celebratory fireworks
    if (isTetris || (isTS && n >= 2)) {
      P.pillar(-5.85, accent, 1);
      P.pillar(5.85, accent, 1);
      FX.firework(rnd(-7.5, -5), 6, accent);
      FX.firework(rnd(5, 7.5), 6, accent);
    }

    // ---- popups ----
    let mainText = null, mainSize = 0, mainStyle = 'white';
    if (isTS) {
      const mini = tspin === 'mini';
      mainText = (mini ? 'MINI T-SPIN' : 'T-SPIN') + (n > 0 ? ' ' + WORDS[n] : '');
      mainSize = mini ? 1.3 : (n >= 3 ? 2.5 : 2.0);
      mainStyle = 'purple';
    } else if (n >= 2) {
      mainText = WORDS[n];
      mainSize = [0, 0, 1.5, 1.9, 2.7][n];
      mainStyle = isTetris ? 'cyan' : 'white';
    }
    if (mainText) FX.popup(mainText, { y: 12.5, size: mainSize, style: mainStyle, life: 1.9, rot: rnd(-0.04, 0.04) });
    // casino roll-up counter — bigger events roll longer
    FX.popup('+0', {
      y: 9.6, size: 0.72 + Math.min(0.5, ev.points / 3000), style: 'gold',
      life: 1.5 + Math.min(0.7, ev.points / 4000), vy: 1.2, delay: 0.12, countTo: ev.points,
    });

    if (ev.b2bBonus) {
      FX.doGlitch(0.2);
      FX.popup('BACK-TO-BACK ×' + ev.b2b, { y: 15.4, size: 0.85, style: 'gold', life: 1.6, delay: 0.1 });
      P.burst(-5.5, 0.5, [1, 0.85, 0.25], Math.round(22 * F), 11, { dir: Math.PI / 2, spread: 0.4, life: 1.2, grav: -12 });
      P.burst(5.5, 0.5, [1, 0.85, 0.25], Math.round(22 * F), 11, { dir: Math.PI / 2, spread: 0.4, life: 1.2, grav: -12 });
    }

    // ---- 連チャン: consecutive difficult clears escalate into madness ----
    const chain = (ev.b2bBonus && (isTetris || isTS)) ? ev.b2b : 0;
    if (chain >= 2) {
      const c = Math.min(chain, 5);
      FX.popup(chain + '連チャン!!', { y: 17.8, size: 1.15 + c * 0.22, style: 'gold', life: 2.1, delay: 0.18 });
      FX.seal(chain >= 4 ? '神' : '連', [1, 0.85, 0.3], 6 + c, 1.15);
      P.goldRain(Math.round((70 + c * 55) * F));
      FX.doFlash(1, 0.85, 0.35, 0.18 + c * 0.08, 4);
      FX.hitstop(0.22 + c * 0.07, 0.16);
      FX.zoom(0.3 + c * 0.14);
      FX.shake(0.4 + c * 0.2);
      FX.doGlitch(0.3 + c * 0.12);
      FX.orbitKick(0.6 + c * 0.3);
      FX.squashKick(0.5 + c * 0.2);
      FX.doBurst(0, 12, 0.4 + c * 0.15);
      for (let i = 0; i < c; i++) {
        FX.schedule(0.3 + i * 0.16, () => {
          FX.firework(rnd(-9, 9), rnd(5, 12), [1, 0.85, 0.3]);
          FX.wave(0, 10, 0.5);
        });
      }
      if (chain >= 3) FX.slash([1, 0.9, 0.4], c);
      if (chain >= 4) {
        FX.schedule(0.5, () => {
          FX.doFlash(1, 0.95, 0.7, 0.55, 3);
          P.confetti(Math.round(500 * F));
          boltStorm(0, 10, 8, [1, 0.9, 0.5]);
          P.pillar(0, [1, 0.9, 0.5], 1.5);
        });
      }
    }

    if (ev.combo >= 1) {
      FX.comboLevel = ev.combo;
      const cs = 0.7 + Math.min(ev.combo * 0.13, 1.1);
      FX.popup(ev.combo + ' COMBO', {
        x: 8.6, y: 13.5, size: cs, style: ev.combo >= 5 ? 'red' : 'gold',
        life: 1.4, rot: -0.12, delay: 0.08,
      });
      P.burst(8.6, 12.5, ev.combo >= 5 ? [1, 0.4, 0.2] : [1, 0.85, 0.3], Math.round((8 + ev.combo * 3) * F), 8, { life: 0.8 });
      if (ev.combo >= 3) FX.doGlitch(0.15 + Math.min(0.35, ev.combo * 0.04));
    } else if (ev.lines === 0) {
      FX.comboLevel = 0;
    }

    // ---- perfect clear: total overkill ----
    if (ev.pc) {
      FX.schedule(0.22, () => {
        FX.popup('PERFECT CLEAR', { y: 13.5, size: 2.3, style: 'rainbow', life: 1.9, vy: 0.6 });
        FX.seal('極', [1, 0.9, 0.4], 8, 1.4);
        FX.doFlash(1, 1, 1, 0.75, 3.2);
        FX.hitstop(0.55, 0.14);
        FX.zoom(0.9);
        FX.shake(1.6);
        FX.doGlitch(0.8);
        FX.doBurst(0, 10, 1.1);
        FX.squashKick(1.3);
        FX.orbitKick(1.5);
        FX.slash([1, 1, 1], 4);
        P.pieceRain(Math.round(26 * F));
        P.confetti(Math.round(900 * F));
        P.pillar(0, [1, 1, 1], 1.6);
        P.ring(0, 10, [1, 1, 1], Math.round(48 * F), 0.5, 15);
        for (let i = 0; i < 5; i++) FX.schedule(i * 0.11, () => FX.wave(0, 10, 1.0 - i * 0.1));
        boltStorm(0, 10, 10, [0.9, 0.9, 1]);
        const cols = [[0, 0.94, 1], [1, 0.84, 0], [0.85, 0.25, 1], [0, 1, 0.53], [1, 0.18, 0.33], [1, 1, 1]];
        for (let i = 0; i < 6; i++) {
          FX.schedule(0.15 + i * 0.14, () => FX.firework(rnd(-9, 9), rnd(4, 9), cols[i]));
        }
      });
    }

    // ---- level up ----
    if (ev.levelUp) {
      FX.schedule(0.5, () => {
        FX.warp = 1;
        FX.popup('LEVEL ' + ev.level, { y: 16.2, size: 1.5, style: 'cyan', life: 1.3, vy: 0.8 });
        FX.seal('昇', [0.3, 0.9, 1], 5.5, 1.0);
        FX.doFlash(0.4, 0.8, 1, 0.28, 5);
        FX.doGlitch(0.3);
        FX.wave(0, 10, 0.7);
        P.pillar(-5.85, [0.3, 0.9, 1], 0.9);
        P.pillar(5.85, [0.3, 0.9, 1], 0.9);
        FX.firework(-7, 7, [0.3, 0.9, 1]);
        FX.firework(7, 7, [0.3, 0.9, 1]);
      });
    }
  };

  // ---- lightning jag generation ----
  function genBolt(b) {
    let pts = [[b.x1, b.y1], [b.x2, b.y2]];
    const dx = b.x2 - b.x1, dy = b.y2 - b.y1;
    const len = Math.hypot(dx, dy) || 1;
    const px = -dy / len, py = dx / len;
    let amp = len * 0.16;
    for (let it = 0; it < 4; it++) {
      const np = [pts[0]];
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1], c = pts[i];
        const mx = (a[0] + c[0]) / 2 + px * rnd(-amp, amp);
        const my = (a[1] + c[1]) / 2 + py * rnd(-amp, amp);
        np.push([mx, my], c);
      }
      pts = np;
      amp *= 0.5;
    }
    b.pts = pts;
  }

  // ---- per-frame update (dtReal = wall-clock delta) ----
  FX.update = function (dt) {
    FX.time += dt;

    // time scale (hitstop / slow-mo)
    if (FX.hitT > 0) {
      FX.hitT -= dt;
      FX.ts += (FX.hitScale - FX.ts) * Math.min(1, dt * 30);
    } else {
      FX.ts += (1 - FX.ts) * Math.min(1, dt * 5.5);
    }
    FX.simDt = dt * FX.ts;
    FX.simNow += FX.simDt;

    // timeline (real time — choreography never stalls gameplay pacing)
    if (FX.queue.length) {
      const ready = [];
      for (let i = FX.queue.length - 1; i >= 0; i--) {
        if (FX.queue[i].t <= FX.time) { ready.push(FX.queue[i].fn); FX.queue.splice(i, 1); }
      }
      for (let i = ready.length - 1; i >= 0; i--) ready[i]();
    }

    // shake
    FX.shakeAmp *= Math.exp(-dt * 5.2);
    const t = FX.time;
    const a = FX.shakeAmp;
    FX.shakeOff.x = (Math.sin(t * 127.1) + Math.sin(t * 271.7) * 0.6) * a * 0.14;
    FX.shakeOff.y = (Math.sin(t * 143.5 + 1.7) + Math.sin(t * 331.3) * 0.6) * a * 0.14;
    FX.shakeOff.rot = Math.sin(t * 97.3 + 0.5) * a * 0.011;

    // zoom punch spring
    const kp = 62, kd = 8.5;
    FX.punchV += (-FX.punch * kp - FX.punchV * kd) * dt;
    FX.punch += FX.punchV * dt;

    // decays
    FX.flash.a *= Math.exp(-dt * FX.flashDecay);
    FX.ca *= Math.exp(-dt * 4.6);
    FX.warp *= Math.exp(-dt * 1.9);
    if (FX._launchDur > 0) {
      FX._launchT += dt;
      // ease-in: the acceleration piles on toward the release
      FX.launch = Math.min(1, Math.pow(FX._launchT / FX._launchDur, 2.1));
    } else {
      FX.launch = 0;
    }
    FX.glitch *= Math.exp(-dt * 6.5);

    // squash & stretch spring
    const sk = 130, sd = 11;
    FX.squashV += (-FX.squash * sk - FX.squashV * sd) * dt;
    FX.squash += FX.squashV * dt;

    for (let i = FX.waves.length - 1; i >= 0; i--) {
      const w = FX.waves[i];
      w.age += dt;
      if (w.age > w.life) FX.waves.splice(i, 1);
    }
    for (let i = FX.bursts.length - 1; i >= 0; i--) {
      const b = FX.bursts[i];
      b.age += dt;
      if (b.age > b.life) FX.bursts.splice(i, 1);
    }
    for (let i = FX.lightnings.length - 1; i >= 0; i--) {
      const b = FX.lightnings[i];
      b.age += dt;
      if (b.age > b.life) { FX.lightnings.splice(i, 1); continue; }
      genBolt(b);
    }
    for (let i = FX.popups.length - 1; i >= 0; i--) {
      const p = FX.popups[i];
      if (p.delay > 0) { p.delay -= dt; continue; }
      p.age += dt;
      if (p.age > p.life) FX.popups.splice(i, 1);
    }

    FX.dangerT += (FX.dangerTarget - FX.dangerT) * Math.min(1, dt * 2.2);
    FX.fade += (FX.fadeTarget - FX.fade) * Math.min(1, dt * 1.6);
    FX.sat += (FX.satTarget - FX.sat) * Math.min(1, dt * 1.8);
    FX.comboGlow += (Math.min(FX.comboLevel * 0.13, 0.85) - FX.comboGlow) * Math.min(1, dt * 3);
    FX.fever += (FX.feverTarget - FX.fever) * Math.min(1, dt * 2.5);
    FX.alarm += (FX.alarmTarget - FX.alarm) * Math.min(1, dt * 3);

    // camera orbit swing spring (slow, sweeping)
    const ok2 = 16, od2 = 4.5;
    FX.orbitV += (-FX.orbit * ok2 - FX.orbitV * od2) * dt;
    FX.orbit += FX.orbitV * dt;

    // board tilt spring (lean target from input + impulses)
    const tk = 26, td = 6.5;
    FX.tilt.vx += (-(FX.tilt.x - FX.lean * 0.5) * tk - FX.tilt.vx * td) * dt;
    FX.tilt.vy += (-FX.tilt.y * tk - FX.tilt.vy * td) * dt;
    FX.tilt.x += FX.tilt.vx * dt;
    FX.tilt.y += FX.tilt.vy * dt;
  };

  window.TN = window.TN || {};
  window.TN.FX = FX;
})();
