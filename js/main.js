/* =========================================================================
 * TETRA NOVA — main.js
 * Boot, main loop, resize, error trap, URL params, screenshot mode.
 * URL params: ?seed=123  ?demo=tetris|tspin|pc|calm  ?shot=1800(ms)
 *             ?fx=0..3   ?mute=1
 * ========================================================================= */
(function () {
  'use strict';

  const errlog = [];
  function logErr(msg) {
    if (errlog.length >= 20) return;   // don't grow the DOM forever
    errlog.push(String(msg));
    const el = document.getElementById('errlog');
    if (el) { el.textContent = errlog.join('\n'); el.style.display = 'block'; }
    document.title = 'ERR: TETRA NOVA';
  }
  window.onerror = function (msg, src, line, col) {
    logErr(msg + ' @' + (src || '').split('/').pop() + ':' + line + ':' + col);
  };

  function params() {
    const q = new URLSearchParams(location.search);
    return {
      seed: q.has('seed') ? parseInt(q.get('seed'), 10) : null,
      demo: q.get('demo'),
      shot: q.has('shot') ? parseInt(q.get('shot'), 10) : null,
      fx: q.has('fx') ? parseInt(q.get('fx'), 10) : null,
      mute: q.has('mute'),
      show: q.has('show'),
      dbg: q.get('dbg'),
      diag: q.has('diag'),
      fps: q.has('fps'),
      settings: q.has('settings'),
      touch: q.has('touch'),
      keys: q.has('keys'),
      music: q.has('music'),
      help: q.has('help'),
    };
  }

  function boot() {
    const TN = window.TN;
    const cnv = document.getElementById('gl');
    if (!CanvasRenderingContext2D.prototype.roundRect) {
      CanvasRenderingContext2D.prototype.roundRect = function (x, y, w, h, r) {
        r = Math.min(Number(r) || 0, w / 2, h / 2);
        this.moveTo(x + r, y);
        this.arcTo(x + w, y, x + w, y + h, r);
        this.arcTo(x + w, y + h, x, y + h, r);
        this.arcTo(x, y + h, x, y, r);
        this.arcTo(x, y, x + w, y, r);
        this.closePath();
        return this;
      };
    }
    cnv.addEventListener('webglcontextlost', (ev) => {
      ev.preventDefault();
      const ov = document.getElementById('overlay');
      const t = document.getElementById('ovTitle');
      if (ov && t) {
        ov.className = 'show title';
        t.style.display = '';
        t.innerHTML = '<h2 style="color:#f66">GPU がリセットされました</h2>' +
          '<p>ページを再読み込みしてください(⌘R / F5)</p>';
      }
    });
    const p = params();
    try {
      TN.Renderer.init(cnv);
    } catch (e) {
      logErr(e.message);
      const ov = document.getElementById('ovTitle');
      if (ov) ov.innerHTML =
        '<h2 style="color:#f66">WebGL2 を初期化できませんでした</h2>' +
        '<p style="max-width:34em;line-height:1.8">お使いの環境ではグラフィックス機能が利用できません。<br>' +
        'ブラウザの設定で<b>ハードウェアアクセラレーション</b>を有効にするか、<br>' +
        '最新の Chrome / Edge / Firefox でお試しください。</p>' +
        '<p style="opacity:.45;font-size:11px">' + e.message + '</p>';
      return;
    }
    TN.Audio.init();
    if (p.shot == null) TN.Renderer.prewarmGlyphs();
    if (p.fps) { const fw = document.getElementById('fpsWrap'); if (fw) fw.classList.add('show'); }
    if (p.mute) TN.Audio.setMuted(true);
    TN.FX.reset();
    TN.Game.init(p);

    let resizeT = 0;   // debounce: FBO rebuilds are expensive
    window.addEventListener('resize', () => {
      clearTimeout(resizeT);
      resizeT = setTimeout(() => TN.Renderer.resize(), 120);
    });

    if (new URLSearchParams(location.search).has('audiotest')) {
      document.title = TN.Audio.testSchedule();
      return;
    }

    // deterministic screenshot mode: no RAF loop, one frozen frame
    if (p.shot != null) {
      TN.Renderer.debugView = p.dbg || null;
      if (p.show) TN.Game.startDemoShow();
      else if (p.demo && p.demo !== 'calm') TN.Game.startDemo(p.demo);
      else if (p.demo === 'calm') TN.Game.start();
      TN.Game.shotAdvance(p.shot);
      TN.Renderer.render(TN.Game, TN.FX.time);
      if (p.diag) {
        const d = TN.Renderer.diag();
        document.title = JSON.stringify(d);
      } else document.title = 'SHOT-READY';
      window.__shotReady = true;
      // keep presenting the same frozen frame so screenshots always catch it
      const still = () => { TN.Renderer.render(TN.Game, TN.FX.time); requestAnimationFrame(still); };
      requestAnimationFrame(still);
      return;
    }
    if (p.demo) TN.Game.startDemo(p.demo);
    else if (p.show) TN.Game.startDemoShow();

    let prev = performance.now();
    let fpsAcc = 0, fpsN = 0, fpsT = 0;
    function frame(now) {
      requestAnimationFrame(frame);
      let dt = (now - prev) / 1000;
      prev = now;
      if (dt > 0.05) dt = 0.05;
      if (dt < 0) dt = 0;
      try {
        TN.FX.update(TN.Game.mode === 'paused' ? 0 : dt);
        TN.Game.update(dt);
        TN.Particles.update(TN.FX.simDt);
        TN.Audio.update();
        TN.Renderer.render(TN.Game, TN.FX.time);
      } catch (e) {
        logErr(e.stack || e.message);
        throw e;
      }
      // fps meter
      fpsAcc += dt; fpsN++; fpsT += dt;
      if (fpsT > 0.5) {
        const fps = fpsN / fpsAcc;
        const el = document.getElementById('fps');
        if (el) el.textContent = fps.toFixed(0);
        fpsAcc = 0; fpsN = 0; fpsT = 0;
      }
    }
    requestAnimationFrame(frame);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else boot();
})();
