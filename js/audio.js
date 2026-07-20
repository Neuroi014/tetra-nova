/* =========================================================================
 * TETRA NOVA — audio.js
 * 100% synthesized WebAudio. BGM: a drift-phonk production of Korobeiniki
 * (public-domain melody) — 16th-note step sequencer, verse/chorus song
 * structure, dual saturation buses, convolution reverb (generated IR),
 * tempo-synced delay, sidechain pump. Game events cue musical responses
 * ON the grid (ōendan fills, chance themes). Beat energy drives visuals.
 * ========================================================================= */
(function () {
  'use strict';
  const A = {};
  let ctx = null;
  let master, comp, sfxBus, musicBus, musicFilter, duck, delaySend;
  let crunch, crunchKick, verbSend, musicOut;
  let noiseBuf = null;
  A.muted = false;
  A.energyVal = 0;
  A.voiceOn = true;
  let userVol = { m: 1, b: 1, s: 1 };
  const BGM_TRIM = 0.72;   // BGM rides under the SFX, not over them

  // every scheduled one-shot is tracked so a screen transition can stop the
  // lot DEAD — bus-gain cuts alone let already-scheduled tails play on
  const liveNodes = [];
  function track(node, until) {
    liveNodes.push({ n: node, u: until });
    if (liveNodes.length > 400) liveNodes.splice(0, 160);
  }
  function killAllScheduled() {
    if (!ctx) return;
    const now = ctx.currentTime;
    for (const e of liveNodes) {
      if (e.u > now) { try { e.n.stop(now); } catch (err) { } }
    }
    liveNodes.length = 0;
    if ('speechSynthesis' in window) { try { speechSynthesis.cancel(); } catch (e) { } }
  }
  let musicVol = null, sfxVol = null, delayFb = null, delayWet = null;

  // ---------- bootstrap ----------
  // The context is created SUSPENDED at boot so the 808 samples decode before
  // the first gesture — the title melody's first note is the real cowbell,
  // not the synth fallback. resume() (first gesture) only unsuspends.
  A.init = function () { try { buildCtx(); } catch (e) { } };

  A.resume = function () {
    if (!ctx) { try { buildCtx(); } catch (e) { } }
    if (ctx && ctx.state !== 'running') ctx.resume();  // incl. Safari 'interrupted'
  };
  A.running = function () { return !!(ctx && ctx.state === 'running'); };
  // resume, then invoke cb once the context is actually running (some
  // browsers only grant audio on tap RELEASE, and resume() is async) —
  // gives up quietly after 2s so a denied gesture can be retried later
  A.resumeThen = function (cb) {
    A.resume();
    if (A.running()) { cb(); return; }
    const iv = setInterval(() => {
      if (A.running()) { clearInterval(iv); cb(); }
    }, 50);
    setTimeout(() => clearInterval(iv), 2000);
  };

  function buildCtx() {
    if (ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    master = ctx.createGain(); master.gain.value = A.muted ? 0 : 0.85 * userVol.m;
    comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14; comp.knee.value = 22; comp.ratio.value = 8;
    comp.attack.value = 0.004; comp.release.value = 0.18;
    master.connect(comp); comp.connect(ctx.destination);

    // SFX chain: hotter bus -> warm saturation (perceived loudness + texture)
    sfxBus = ctx.createGain(); sfxBus.gain.value = 1.15;
    const sfxShape = ctx.createWaveShaper();
    const scurve = new Float32Array(257);
    for (let i = 0; i < 257; i++) { const x = i / 128 - 1; scurve[i] = Math.tanh(1.7 * x); }
    sfxShape.curve = scurve; sfxShape.oversample = '2x';
    sfxVol = ctx.createGain(); sfxVol.gain.value = userVol.s;
    sfxBus.connect(sfxShape); sfxShape.connect(sfxVol); sfxVol.connect(master);

    // musicOut is the single gate every music path passes through —
    // pause attenuation lives here so nothing can bypass it
    musicOut = ctx.createGain(); musicOut.gain.value = 1;
    musicVol = ctx.createGain(); musicVol.gain.value = userVol.b * BGM_TRIM;
    musicOut.connect(musicVol); musicVol.connect(master);

    duck = ctx.createGain(); duck.gain.value = 1;
    musicFilter = ctx.createBiquadFilter();
    musicFilter.type = 'lowpass'; musicFilter.frequency.value = 16000; musicFilter.Q.value = 0.6;
    musicBus = ctx.createGain(); musicBus.gain.value = 0.84;
    // non-kick music → filter → glue saturation → sidechain duck → musicOut.
    // The kick itself BYPASSES the duck (proper sidechain: the mix pumps
    // around the kick instead of the kick crushing its own transient).
    const glue = ctx.createWaveShaper();
    const gcurve = new Float32Array(257);
    for (let i = 0; i < 257; i++) { const x = i / 128 - 1; gcurve[i] = Math.tanh(1.35 * x); }
    glue.curve = gcurve; glue.oversample = '2x';
    musicBus.connect(musicFilter); musicFilter.connect(glue); glue.connect(duck); duck.connect(musicOut);

    // tempo-synced dotted-8th delay (fixed-time echo made the lead feel off-grid)
    delaySend = ctx.createDelay(1.2);
    delaySend.delayTime.value = (60 / 128) * 0.75;
    delayFb = ctx.createGain(); delayFb.gain.value = 0.22;
    delayWet = ctx.createGain(); delayWet.gain.value = 0.24;
    const fb = delayFb, wet = delayWet;
    delaySend.connect(fb); fb.connect(delaySend);
    delaySend.connect(wet); wet.connect(musicFilter);

    // two separate saturation stages so the kick transient never fights the 808s
    function makeCrunch(k, g, target) {
      const sh = ctx.createWaveShaper();
      const cv = new Float32Array(257);
      for (let i = 0; i < 257; i++) { const x = i / 128 - 1; cv[i] = Math.tanh(k * x); }
      sh.curve = cv; sh.oversample = '2x';
      const inp = ctx.createGain(); inp.gain.value = g;
      inp.connect(sh); sh.connect(target);
      return inp;
    }
    // kick goes straight to musicOut: full punch, unducked, unmuffled
    crunchKick = makeCrunch(2.2, 0.9, musicOut);
    // 808 bass & cowbell take the ducked path — they pump around the kick
    crunch = makeCrunch(3.4, 0.95, musicFilter);

    // convolution reverb with a generated impulse response (space = "produced" sound)
    const verb = ctx.createConvolver();
    const irLen = Math.floor(ctx.sampleRate * 1.4);
    const ir = ctx.createBuffer(2, irLen, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d2 = ir.getChannelData(ch);
      for (let i = 0; i < irLen; i++) {
        d2[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / irLen, 2.4);
      }
    }
    verb.buffer = ir;
    verbSend = ctx.createGain(); verbSend.gain.value = 1;
    const verbWet = ctx.createGain(); verbWet.gain.value = 0.32;
    verbSend.connect(verb); verb.connect(verbWet); verbWet.connect(musicFilter);

    noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;

    loadSamples();
  };

  // ---------- real 808 one-shot samples (js/samples.js data URIs) ----------
  const SMP = { buffers: {}, meta: (typeof window !== 'undefined' && window.TN_SAMPLES && window.TN_SAMPLES.meta) || {} };

  function loadSamples() {
    const src = typeof window !== 'undefined' && window.TN_SAMPLES;
    if (!src || !src.files) return;
    for (const k of Object.keys(src.files)) {
      try {
        const b = atob(src.files[k].split(',')[1]);
        const arr = new Uint8Array(b.length);
        for (let i = 0; i < b.length; i++) arr[i] = b.charCodeAt(i);
        ctx.decodeAudioData(arr.buffer).then(buf => {
          // trim mp3 encoder priming: find the true onset in the decoded audio
          const ch = buf.getChannelData(0);
          let peak = 0;
          for (let i = 0; i < ch.length; i++) { const a = Math.abs(ch[i]); if (a > peak) peak = a; }
          const th = peak * 0.02;
          let off = 0;
          while (off < ch.length && Math.abs(ch[off]) < th) off++;
          SMP.buffers[k] = { buf, off: off / buf.sampleRate };
        }).catch(() => { });
      } catch (e) { /* sample stays absent; synth fallback covers it */ }
    }
  }

  // sample-playback sibling of tone(); returns false if not (yet) decoded
  function smp(name, o) {
    const s = SMP.buffers[name];
    if (!s || !ctx) return false;
    o = o || {};
    const t = o.t != null ? o.t : ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = s.buf;
    const rate = o.rate || 1;
    src.playbackRate.setValueAtTime(rate, t);
    if (o.rate1) src.playbackRate.exponentialRampToValueAtTime(o.rate1, t + (o.slide || 0.3));
    const g = ctx.createGain();
    const vol = o.vol != null ? o.vol : 0.8;
    g.gain.setValueAtTime(vol, t);
    let stopAt;
    if (o.dur) {
      g.gain.setValueAtTime(vol, t + o.dur * 0.72);
      g.gain.exponentialRampToValueAtTime(0.0001, t + o.dur);
      stopAt = t + o.dur + 0.05;
    } else {
      stopAt = t + s.buf.duration / Math.min(rate, o.rate1 || rate) + 0.05;
    }
    src.connect(g);
    let fin = g;
    if (o.pan != null && ctx.createStereoPanner) {
      const pn = ctx.createStereoPanner();
      pn.pan.value = Math.max(-1, Math.min(1, o.pan));
      g.connect(pn); fin = pn;
    }
    fin.connect(o.dest || musicBus);
    if (o.delay) g.connect(delaySend);
    if (o.verb && verbSend) {
      const vs = ctx.createGain(); vs.gain.value = o.verb;
      g.connect(vs); vs.connect(verbSend);
    }
    src.start(t, s.off);
    src.stop(stopAt);
    track(src, stopAt);
    return true;
  }
  const rateFor = (midi, rootMeta, fallbackRoot) =>
    Math.pow(2, (midi - (SMP.meta[rootMeta] != null ? SMP.meta[rootMeta] : fallbackRoot)) / 12);

  A.setHidden = function (h) {
    if (!ctx || !master) return;
    if (h) {
      master.gain.setTargetAtTime(0, ctx.currentTime, 0.05);
      if ('speechSynthesis' in window) { try { speechSynthesis.cancel(); } catch (e) { } }
    } else {
      master.gain.setTargetAtTime(A.muted ? 0 : 0.85 * userVol.m, ctx.currentTime, 0.08);
    }
  };
  A.setVolumes = function (v) {
    if (v.m != null) userVol.m = v.m;
    if (v.b != null) userVol.b = v.b;
    if (v.s != null) userVol.s = v.s;
    if (!ctx) return;
    if (master && !A.muted) master.gain.setTargetAtTime(0.85 * userVol.m, ctx.currentTime, 0.03);
    if (musicVol) musicVol.gain.setTargetAtTime(userVol.b * BGM_TRIM, ctx.currentTime, 0.03);
    if (sfxVol) sfxVol.gain.setTargetAtTime(userVol.s, ctx.currentTime, 0.03);
  };
  A.setMuted = function (m) {
    A.muted = !!m;
    if (ctx && master) master.gain.setTargetAtTime(A.muted ? 0 : 0.85 * userVol.m, ctx.currentTime, 0.03);
    if (A.muted && 'speechSynthesis' in window) { try { speechSynthesis.cancel(); } catch (e) { } }
    return A.muted;
  };
  A.toggleMute = function () { return A.setMuted(!A.muted); };

  const mf = m => 440 * Math.pow(2, (m - 69) / 12);

  // ---------- synth helpers ----------
  function tone(o) {
    if (!ctx) return;
    const t = o.t != null ? o.t : ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = o.type || 'sine';
    osc.frequency.setValueAtTime(Math.max(20, o.f0), t);
    if (o.f1) osc.frequency.exponentialRampToValueAtTime(Math.max(20, o.f1), t + (o.slide || o.dur));
    if (o.detune) osc.detune.value = o.detune;
    const g = ctx.createGain();
    const vol = o.vol || 0.2, atk = o.a || 0.004;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + atk);
    g.gain.exponentialRampToValueAtTime(0.0001, t + o.dur);
    osc.connect(g);
    let out = g;
    if (o.lp) {
      const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = o.lp;
      g.connect(f); out = f;
    }
    let fin = out;
    if (o.pan != null && ctx.createStereoPanner) {
      const pn = ctx.createStereoPanner();
      pn.pan.value = Math.max(-1, Math.min(1, o.pan));
      out.connect(pn); fin = pn;
    }
    fin.connect(o.dest || sfxBus);
    if (o.delay) out.connect(delaySend);
    if (o.verb && verbSend) {
      const vs = ctx.createGain(); vs.gain.value = o.verb;
      out.connect(vs); vs.connect(verbSend);
    }
    osc.start(t); osc.stop(t + o.dur + 0.05);
    track(osc, t + o.dur + 0.05);
  }

  function noiseHit(o) {
    if (!ctx) return;
    const t = o.t != null ? o.t : ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf; src.loop = true;
    src.playbackRate.value = o.rate || 1;
    const f = ctx.createBiquadFilter();
    f.type = o.type || 'bandpass';
    f.frequency.setValueAtTime(o.f0 || 1000, t);
    if (o.f1) f.frequency.exponentialRampToValueAtTime(o.f1, t + o.dur);
    f.Q.value = o.q || 1;
    const g = ctx.createGain();
    const vol = o.vol || 0.2, atk = o.a || 0.003;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + atk);
    g.gain.exponentialRampToValueAtTime(0.0001, t + o.dur);
    src.connect(f); f.connect(g);
    let fin = g;
    if (o.pan != null && ctx.createStereoPanner) {
      const pn = ctx.createStereoPanner();
      pn.pan.value = Math.max(-1, Math.min(1, o.pan));
      g.connect(pn); fin = pn;
    }
    fin.connect(o.dest || sfxBus);
    if (o.verb && verbSend) {
      const vs = ctx.createGain(); vs.gain.value = o.verb;
      g.connect(vs); vs.connect(verbSend);
    }
    src.start(t); src.stop(t + o.dur + 0.05);
    track(src, t + o.dur + 0.05);
  }

  function chordStab(midis, t, dur, vol, type, dest) {
    for (const m of midis) {
      tone({ type: type || 'sawtooth', f0: mf(m), dur, vol: vol / midis.length, t, detune: -7, dest, lp: 3200 });
      tone({ type: type || 'sawtooth', f0: mf(m), dur, vol: vol / midis.length, t, detune: 7, dest, lp: 3200 });
    }
  }

  // harmonic "fairy dust" (root + fifth + octave partials) — reward feel
  // without loudness or harshness
  function sparkle(dt, vol, f, pan) {
    if (!ctx) return;
    const t = ctx.currentTime + (dt || 0);
    tone({ type: 'sine', f0: f, dur: 0.09, vol, t, pan });
    tone({ type: 'sine', f0: f * 1.5, dur: 0.07, vol: vol * 0.6, t: t + 0.016, pan });
    tone({ type: 'sine', f0: f * 2.0, dur: 0.06, vol: vol * 0.35, t: t + 0.032, pan });
    bell({ f0: f * 1.0, ratio: 3.53, index: 1.6, strike: 0.015, dur: 0.06, vol: vol * 0.45, t, pan });
  }
  // FM bell — the dopamine timbre: a bright metallic strike whose modulation
  // index decays in a few ms ("ching") leaving a clean harmonic ring.
  // ratio 2.0 = coin chime, 2.76 = fire bell, 3.5+ = glassy celesta.
  function bell(o) {
    if (!ctx) return;
    const t = o.t != null ? o.t : ctx.currentTime;
    const f0 = Math.max(40, o.f0);
    const car = ctx.createOscillator(); car.type = 'sine';
    car.frequency.setValueAtTime(f0, t);
    const mod = ctx.createOscillator(); mod.type = 'sine';
    mod.frequency.setValueAtTime(f0 * (o.ratio || 2.0), t);
    const mg = ctx.createGain();
    mg.gain.setValueAtTime(f0 * (o.index != null ? o.index : 2.6), t);
    mg.gain.exponentialRampToValueAtTime(f0 * 0.04, t + (o.strike || 0.045));
    mod.connect(mg); mg.connect(car.frequency);
    const g = ctx.createGain();
    const vol = o.vol || 0.14;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + (o.a || 0.003));
    g.gain.exponentialRampToValueAtTime(0.0001, t + o.dur);
    car.connect(g);
    let fin = g;
    if (o.pan != null && ctx.createStereoPanner) {
      const pn = ctx.createStereoPanner();
      pn.pan.value = Math.max(-1, Math.min(1, o.pan));
      g.connect(pn); fin = pn;
    }
    fin.connect(o.dest || sfxBus);
    if (o.delay) g.connect(delaySend);
    if (o.verb && verbSend) {
      const vs = ctx.createGain(); vs.gain.value = o.verb;
      g.connect(vs); vs.connect(verbSend);
    }
    car.start(t); car.stop(t + o.dur + 0.05);
    mod.start(t); mod.stop(t + o.dur + 0.05);
    track(car, t + o.dur + 0.05);
    track(mod, t + o.dur + 0.05);
  }

  // momentarily dip the music so a payoff SFX reads clearly
  // (perceived loudness without absolute loudness)
  let sfxPaused = false;
  let goVoiceT = 0;   // READY→GO の「GO!!」ボイス予約 — ポーズ/停止で必ず破棄する
  function duckMusicFor(dur, depth) {
    if (!ctx || !musicOut || sfxPaused) return;
    const now = ctx.currentTime;
    musicOut.gain.cancelScheduledValues(now);
    musicOut.gain.setTargetAtTime(depth, now, 0.02);
    musicOut.gain.setTargetAtTime(1, now + dur, 0.18);
  }

  // big-hit throttle: two full celebration stacks inside ~0.6s overload the
  // master compressor into a perceived dropout — the second hit plays lean
  let lastBigHit = -10;
  function bigHitScale() {
    if (!ctx) return 1;
    const now = ctx.currentTime;
    const s = now - lastBigHit < 0.6 ? 0.5 : 1;
    lastBigHit = now;
    return s;
  }

  // ---------- dopamine kit ----------
  // cascading slot-machine coin payout
  function coinShower(n, t0) {
    if (!ctx) return;
    const base = t0 != null ? t0 : ctx.currentTime;
    n = Math.min(n, 18);
    const LADDER = [88, 91, 93, 95, 98];   // E-penta top register
    for (let i = 0; i < n; i++) {
      const t = base + i * 0.052 + Math.random() * 0.007;
      // each coin lands a step higher — the payout literally escalates
      const m = LADDER[i % LADDER.length] + ((i / LADDER.length) | 0) * 5;
      const f = mf(Math.min(m, 105)) * (1 + (Math.random() - 0.5) * 0.006);
      const pan = Math.random() * 1.4 - 0.7;
      bell({ f0: f, ratio: 2.002 + Math.random() * 0.012, index: 3.2, strike: 0.032,
             dur: 0.17, vol: 0.15, t, pan, delay: true, verb: 0.12 });
      // the physical "clink" of metal on metal, riding on top of the chime
      noiseHit({ type: 'highpass', f0: 6800, dur: 0.016, vol: 0.026, t, pan });
    }
  }
  // EDM braam: detuned saw cluster + sub drop
  function braam(power) {
    if (!ctx) return;
    const t = ctx.currentTime;
    for (const m of [40, 52, 59, 64]) {
      tone({ type: 'sawtooth', f0: mf(m), dur: 0.55, vol: 0.13 * power, t, detune: -14, lp: 1100 });
      tone({ type: 'sawtooth', f0: mf(m), dur: 0.55, vol: 0.13 * power, t, detune: 14, lp: 1100 });
    }
    tone({ type: 'sine', f0: 68, f1: 26, dur: 0.7, vol: 0.55 * power, t });
    noiseHit({ type: 'lowpass', f0: 500, dur: 0.4, vol: 0.3 * power, t });
  }
  function crash(vol, at) {
    if (!smp('crash', { t: at, vol: (vol || 0.26) * 2.4, verb: 0.2 })) {
      noiseHit({ type: 'highpass', f0: 4600, f1: 2800, dur: 0.75, vol: vol || 0.26, a: 0.002, t: at });
    }
  }
  function fanfare(t0, shift) {
    if (!ctx) return;
    const base = t0 != null ? t0 : ctx.currentTime;
    const sh = shift || 0;
    const seq = [64, 68, 71, 76];
    for (let i = 0; i < seq.length; i++) {
      const t = base + i * 0.07;
      tone({ type: 'square', f0: mf(seq[i] + sh), dur: 0.24, vol: 0.14, t, lp: 4200, delay: true });
      tone({ type: 'sawtooth', f0: mf(seq[i] + sh - 12), dur: 0.24, vol: 0.1, t, lp: 2400 });
    }
    tone({ type: 'square', f0: mf(76 + sh), dur: 0.5, vol: 0.15, t: base + 0.28, lp: 4200, delay: true });
    bell({ f0: mf(88 + sh), ratio: 2.0, index: 3, strike: 0.04, dur: 0.6, vol: 0.11,
           t: base + 0.28, delay: true, verb: 0.2 });
  }
  function klaxon() {
    tone({ type: 'sawtooth', f0: 640, dur: 0.2, vol: 0.16, lp: 2400 });
    tone({ type: 'sawtooth', f0: 455, dur: 0.2, vol: 0.16, t: ctx.currentTime + 0.22, lp: 2200 });
  }
  // pachinko 大当たり bell: rapid metallic hammering
  function jackpotBell(n) {
    if (!ctx) return;
    const base = ctx.currentTime;
    for (let i = 0; i < n; i++) {
      const t = base + i * 0.115;
      const f0 = i % 2 ? 1244 : 1175;         // alternating hammer wobble
      const last = i === n - 1;
      const dur = last ? 0.55 : 0.15;         // final strike rings out
      bell({ f0, ratio: 2.76, index: 4.2, strike: 0.028, dur, vol: 0.16, t,
             verb: last ? 0.25 : 0.1, delay: last });
      bell({ f0: f0 * 2.02, ratio: 3.01, index: 1.8, strike: 0.02, dur: dur * 0.6, vol: 0.06, t });
      noiseHit({ type: 'highpass', f0: 5200, dur: 0.018, vol: 0.05, t });
    }
  }
  // long coin payout stream
  function payout(dur) {
    if (!ctx) return;
    const base = ctx.currentTime;
    const batches = Math.ceil((dur || 2.2) / 0.34);
    for (let k = 0; k < batches; k++) coinShower(6, base + k * 0.34);
  }
  // synthesized crowd roar (formant-ish noise swell)
  function crowdRoar(vol) {
    if (!ctx) return;
    const v = vol || 1;
    noiseHit({ type: 'bandpass', f0: 360, q: 0.6, dur: 2.4, vol: 0.13 * v, a: 0.28 });
    noiseHit({ type: 'bandpass', f0: 680, q: 0.7, dur: 2.2, vol: 0.1 * v, a: 0.22 });
    noiseHit({ type: 'bandpass', f0: 1050, q: 0.8, dur: 1.9, vol: 0.06 * v, a: 0.18 });
  }

  // ---------- announcer (speech synthesis, zero assets) ----------
  let voice = null, voiceTried = false;
  function pickVoice() {
    if (!('speechSynthesis' in window)) return;
    const vs = speechSynthesis.getVoices();
    if (!vs.length) return;
    voice = vs.find(v => v.lang === 'en-US' && /samantha|google/i.test(v.name))
      || vs.find(v => v.lang === 'en-US') || vs.find(v => v.lang.startsWith('en')) || vs[0];
    voiceTried = true;
  }
  A.announce = function (text, o) {
    if (!A.voiceOn) return;
    if (!ctx || A.muted || sfxPaused || !('speechSynthesis' in window)) return;
    o = o || {};
    try {
      if (!voiceTried) pickVoice();
      if (speechSynthesis.speaking) {
        if (!o.force) return;       // don't stutter unless it's a headline event
        speechSynthesis.cancel();
      }
      const u = new SpeechSynthesisUtterance(text);
      if (voice) u.voice = voice;
      u.rate = o.rate || 1.25;
      u.pitch = o.pitch || 1.15;
      u.volume = 0.95;
      speechSynthesis.speak(u);
    } catch (e) { /* announcer is best-effort */ }
  };
  if ('speechSynthesis' in window) {
    try { speechSynthesis.onvoiceschanged = pickVoice; } catch (e) { }
  }

  // ---------- SFX ----------
  const PENTA = [64, 67, 69, 71, 74, 76, 79, 81, 83, 86, 88, 91];
  // 連チャン sting: an ascending run that climbs further each consecutive win
  function chainSting(n) {
    if (!ctx) return;
    const base = ctx.currentTime + 0.12;
    const cnt = Math.min(3 + n, 9);
    for (let i = 0; i < cnt; i++) {
      const last = i === cnt - 1;
      const m = PENTA[Math.min(i + Math.max(0, n - 2), PENTA.length - 1)] + 12;
      tone({ type: 'square', f0: mf(m), dur: last ? 0.5 : 0.09, vol: 0.15 + i * 0.02, t: base + i * 0.07, lp: 5200, delay: last });
      if (last) sparkle(0.12 + i * 0.07 + 0.05, 0.14, mf(m) * 2);
    }
  }
  A.sfx = {
    move(pan) {
      if (!smp('rim', { rate: 2.0 + Math.random() * 0.12, vol: 0.34, pan, dest: sfxBus })) {
        tone({ type: 'square', f0: 240, dur: 0.03, vol: 0.13, pan });
      }
      sparkle(0, 0.035, 2600 + Math.random() * 300, pan);
    },
    rotate(pan) {
      // micro grace-note in key: "pi-piin"
      tone({ type: 'square', f0: mf(76), dur: 0.04, vol: 0.12, lp: 5200, pan });
      tone({ type: 'square', f0: mf(83), dur: 0.09, vol: 0.14, t: ctx.currentTime + 0.035, lp: 5200, pan, delay: true });
      sparkle(0.04, 0.06, 3300, pan);
    },
    rotateFail() { tone({ type: 'sawtooth', f0: 120, f1: 85, dur: 0.09, vol: 0.17 }); },
    goldenSpawn() {
      // キラーン: an unmistakable "rare drop" gliss
      const t = ctx.currentTime;
      const seq = [88, 93, 100];
      for (let i = 0; i < 3; i++) {
        bell({ f0: mf(seq[i]), ratio: 2.002, index: 3, strike: 0.02, dur: 0.22,
               vol: 0.12, t: t + i * 0.06, pan: -0.2 + i * 0.2, delay: true, verb: 0.25 });
      }
      sparkle(0.16, 0.12, 3600);
      noiseHit({ type: 'highpass', f0: 7500, dur: 0.25, vol: 0.05, t, a: 0.03 });
    },
    goldenClear() {
      duckMusicFor(0.7, 0.5);
      jackpotBell(2);
      coinShower(14, ctx.currentTime + 0.06);
      bell({ f0: 1568, ratio: 2.0, index: 3.5, strike: 0.05, dur: 0.8, vol: 0.14,
             t: ctx.currentTime, delay: true, verb: 0.3 });
    },
    rushStart() {
      duckMusicFor(0.9, 0.45);
      fanfare(ctx.currentTime + 0.03, 4);
      jackpotBell(3);
      crowdRoar(0.8);
      coinShower(10, ctx.currentTime + 0.15);
    },
    rushEnd() {
      const t = ctx.currentTime;
      bell({ f0: mf(83), ratio: 2.0, index: 2.2, strike: 0.04, dur: 0.3, vol: 0.1, t });
      bell({ f0: mf(76), ratio: 2.0, index: 2.2, strike: 0.04, dur: 0.4, vol: 0.09, t: t + 0.14, delay: true });
    },
    hold() {
      const t = ctx.currentTime;
      noiseHit({ type: 'bandpass', f0: 2600, f1: 650, q: 1.6, dur: 0.1, vol: 0.15, t });  // tuck-away whoosh
      bell({ f0: mf(76), ratio: 2.002, index: 2.8, strike: 0.025, dur: 0.13, vol: 0.13, t, pan: -0.35 });
      bell({ f0: mf(83), ratio: 2.002, index: 2.8, strike: 0.025, dur: 0.17, vol: 0.12, t: t + 0.055, pan: -0.15, delay: true });
      sparkle(0.09, 0.07, mf(95), -0.2);
    },
    // soft-drop: consonant pitch ladder that climbs while you hold ↓
    soft(n) {
      const idx = Math.min(PENTA.length - 1, (n | 0) % 8);
      tone({ type: 'square', f0: mf(PENTA[idx]), dur: 0.035, vol: 0.1, lp: 4200 });
    },
    drop(power, pan) {
      const p = Math.min(1.4, 0.6 + power * 0.04);
      if (!smp('kick2', { vol: 0.85 * p, rate: 0.96, pan, dest: sfxBus })) {
        tone({ type: 'sine', f0: 150, f1: 38, dur: 0.2, vol: 0.7 * p, pan });
      }
      noiseHit({ type: 'lowpass', f0: 900, dur: 0.12, vol: 0.45 * p, pan });
      noiseHit({ type: 'highpass', f0: 4000, dur: 0.03, vol: 0.2, pan });
      smp('rim', { rate: 1.5, vol: 0.3 * p, pan, dest: sfxBus });
      sparkle(0.03, 0.1 * p, 2100, pan);
    },
    lock(pan) {
      if (!smp('tom', { rate: 2.3, vol: 0.5, pan, dest: sfxBus })) {
        noiseHit({ type: 'bandpass', f0: 1400, q: 1.5, dur: 0.045, vol: 0.24, pan });
        tone({ type: 'square', f0: 190, dur: 0.035, vol: 0.12, pan });
      }
      sparkle(0.02, 0.05, 1900, pan);
    },
    clear(n) {
      const t = ctx ? ctx.currentTime : 0;
      noiseHit({ type: 'bandpass', f0: 700, f1: 5200, q: 1.2, dur: 0.3 + n * 0.08, vol: 0.42 + n * 0.11 });
      tone({ type: 'sine', f0: 120, f1: 45, dur: 0.25, vol: 0.55 });
      for (let i = 0; i < n + 1; i++) {
        tone({ type: 'triangle', f0: mf(PENTA[i + 1]), dur: 0.22, vol: 0.22, t: t + i * 0.045, delay: true, pan: -0.3 + i * 0.2 });
        sparkle(i * 0.045 + 0.02, 0.07, mf(PENTA[i + 1]) * 2, -0.3 + i * 0.2);
      }
      coinShower(2 + n * 2, t + 0.08);
      A.cue('fill');
      if (n >= 2) duckMusicFor(0.35, 0.72);
      if (n >= 3) { crash(0.22); A.announce('TRIPLE'); }
    },
    tetris(chain) {
      const t = ctx.currentTime;
      const ch = Math.min(chain || 0, 6);
      const bh = bigHitScale();
      // hard music dip right at impact — the silence-gap makes the hit land 3x heavier
      duckMusicFor(0.9 + ch * 0.1, 0.3);
      // THE BOMB: pitched-down real 808 sub + kick layer through the kick crunch
      smp('sub', { t, vol: 1.0 * bh, rate: 0.75, dest: crunchKick });
      smp('kick', { t, vol: 1.0 * bh, rate: 0.9, dest: crunchKick });
      if (bh >= 1) braam(1.5 + ch * 0.18);
      // explosion splash + long rumble tail
      noiseHit({ type: 'lowpass', f0: 3000, f1: 300, dur: 1.1, vol: 0.5, verb: 0.4 });
      tone({ type: 'sine', f0: 44, f1: 30, dur: 1.2, vol: 0.5, t: t + 0.05 });
      crash(0.34 + ch * 0.04);
      // laser zap sweep
      tone({ type: 'sawtooth', f0: 2900, f1: 180, dur: 0.3, vol: 0.22, lp: 5200, slide: 0.28 });
      // glass-shard rain — matches the block-shatter visual
      for (let i = 0; i < 14; i++) {
        tone({
          type: 'sine', f0: 2800 + Math.random() * 5200,
          dur: 0.06 + Math.random() * 0.08, vol: 0.07,
          t: t + 0.04 + Math.random() * 0.24,
          pan: Math.random() * 1.6 - 0.8, delay: Math.random() < 0.3,
        });
      }
      // single air-horn blast under the fanfare
      tone({ type: 'sawtooth', f0: 316, f1: 300, dur: 0.35, vol: 0.2, t: t + 0.12, lp: 3400 });
      tone({ type: 'sawtooth', f0: 632, f1: 600, dur: 0.35, vol: 0.1, t: t + 0.12, lp: 4200 });
      // brass stack + fanfare, rising a whole tone per chain
      chordStab([52, 64, 71, 76, 80].map(m => m + ch * 2), t + 0.06, 0.6, 0.62 + ch * 0.06);
      fanfare(t + 0.16, ch * 2);
      coinShower(14 + ch * 3, t + 0.2);
      crowdRoar(1.0 + ch * 0.25);
      if (ch >= 2) { jackpotBell(2 + ch); payout(0.8 + ch * 0.4); chainSting(ch); }
      A.cue('hype');
      A.announce(
        ch >= 4 ? 'GODLIKE!!' : ch === 3 ? 'TRIPLE TETRIS!!' : ch === 2 ? 'DOUBLE TETRIS!' : 'TETRIS!',
        { force: true, rate: 1.15 + ch * 0.04, pitch: 1.25 + ch * 0.04 });
    },
    tspin(n, chain) {
      const t = ctx.currentTime;
      const ch = Math.min(chain || 0, 6);
      if (n >= 2) duckMusicFor(0.6 + ch * 0.08, 0.6);
      tone({ type: 'sawtooth', f0: 200, f1: 900, dur: 0.13, vol: 0.3, lp: 2600 });
      braam(0.9 + n * 0.2 + ch * 0.12);
      if (ch >= 2) { jackpotBell(1 + ch); chainSting(ch); crowdRoar(0.5 + ch * 0.2); }
      chordStab([59, 66, 71, 75], t + 0.1, 0.4 + n * 0.12, 0.42 + n * 0.1);
      noiseHit({ type: 'highpass', f0: 2500, dur: 0.28, vol: 0.2, t: t + 0.1 });
      coinShower(5 + n * 4, t + 0.16);
      A.cue(n >= 2 ? 'hype' : 'fill');
      if (n >= 2) { crash(0.24); crowdRoar(0.7); }
      const names = ['T SPIN!', 'T SPIN SINGLE!', 'T SPIN DOUBLE!', 'T SPIN TRIPLE!'];
      A.announce(names[n] || 'T SPIN!', { force: n >= 2, rate: 1.3, pitch: 1.2 });
    },
    pc() {
      const t = ctx.currentTime;
      duckMusicFor(1.0, 0.5);
      braam(1.55);
      crash(0.34);
      chordStab([64, 68, 71, 76, 78], t + 0.05, 1.1, 0.55);
      fanfare(t + 0.15);
      fanfare(t + 0.55);
      coinShower(18, t + 0.2);
      crowdRoar(1.3);
      A.cue('hype');
      for (let i = 0; i < 10; i++) {
        tone({ type: 'sine', f0: mf(76) * (1 + i * 0.5), dur: 1.1 - i * 0.07, vol: 0.08, t: t + 0.06 + i * 0.05, delay: true });
      }
      A.announce('PERFECT CLEAR!!', { force: true, rate: 1.1, pitch: 1.3 });
    },
    b2b(n) {
      const t = ctx.currentTime;
      tone({ type: 'triangle', f0: mf(83), dur: 0.3, vol: 0.26, t, delay: true });
      tone({ type: 'triangle', f0: mf(88), dur: 0.4, vol: 0.23, t: t + 0.07, delay: true });
      sparkle(0.1, 0.1, mf(95));
      coinShower(4, t + 0.05);
      if (n >= 2) airHorn();
      if (n >= 3) A.announce('BACK TO BACK ' + n + '!', { rate: 1.35 });
    },
    combo(n) {
      const t = ctx.currentTime;
      const idx = Math.min(n, PENTA.length - 1);
      tone({ type: 'square', f0: mf(PENTA[idx]), dur: 0.16, vol: 0.28, lp: 4000, delay: true });
      tone({ type: 'sine', f0: mf(PENTA[idx] + 12), dur: 0.2, vol: 0.15, t: t + 0.04, delay: true });
      sparkle(0.05, 0.08 + n * 0.012, mf(PENTA[idx]) * 2);
      coinShower(Math.min(n, 6), t + 0.03);
      if (n >= 5 && n % 2 === 1) A.announce(n + ' COMBO!', { rate: 1.4, pitch: 1.25 });
    },
    levelup(lv) {
      const t = ctx.currentTime;
      duckMusicFor(0.5, 0.65);
      tone({ type: 'sawtooth', f0: 160, f1: 1400, dur: 0.55, vol: 0.28, lp: 3000 });
      noiseHit({ type: 'bandpass', f0: 800, f1: 6000, q: 1.4, dur: 0.55, vol: 0.2 });
      crash(0.24);
      fanfare(t + 0.45);
      coinShower(8, t + 0.5);
      A.announce('LEVEL ' + (lv || '') + '!', { rate: 1.3 });
    },
    fever(on) {
      if (!on) return;
      duckMusicFor(0.6, 0.6);
      A.cue('hype');
      const t = ctx.currentTime;
      crash(0.36);
      fanfare(t);
      coinShower(14, t + 0.1);
      A.announce('FEVER TIME!!', { force: true, rate: 1.2, pitch: 1.35 });
    },
    gameover() {
      const t = ctx.currentTime;
      // 1) hard cut: the world dies in ~80ms — sudden silence is the gut punch
      if (musicOut) {
        musicOut.gain.cancelScheduledValues(t);
        musicOut.gain.setTargetAtTime(0.0001, t, 0.03);
        musicOut.gain.setTargetAtTime(1, t + 1.6, 0.3);   // recovered before the continue loop
      }
      // 2) バキュン: one massive dry death-shot
      smp('kick', { t, vol: 1.1, rate: 0.8, dest: crunchKick });
      smp('sub', { t, vol: 1.0, rate: 0.7, dest: crunchKick });
      noiseHit({ type: 'lowpass', f0: 2400, f1: 200, dur: 0.7, vol: 0.55, t, verb: 0.5 });
      // 3) tape-stop: the machine powers down
      tone({ type: 'sawtooth', f0: 340, f1: 40, dur: 1.5, vol: 0.34, t: t + 0.06, lp: 1600, slide: 1.3, detune: -10 });
      tone({ type: 'sawtooth', f0: 340, f1: 40, dur: 1.5, vol: 0.28, t: t + 0.06, lp: 1600, slide: 1.3, detune: 10 });
      tone({ type: 'sine', f0: 66, f1: 24, dur: 2.0, vol: 0.55, t: t + 0.05 });
      // 4) the dying clock: ticks spacing out until they stop
      const gaps = [0.12, 0.16, 0.22, 0.3, 0.42, 0.6];
      let tt = t + 0.15;
      for (const gp of gaps) {
        if (!smp('rim', { t: tt, vol: 0.4, rate: Math.max(0.6, 1 - (tt - t) * 0.28) })) {
          tone({ type: 'square', f0: 900, dur: 0.03, vol: 0.15, t: tt });
        }
        tt += gp;
      }
      // 5) shards raining DOWN — the run breaking apart
      for (let i = 0; i < 12; i++) {
        tone({
          type: 'sine', f0: 3600 - i * 200 + Math.random() * 400, f1: 500,
          dur: 0.2, vol: 0.06, t: t + 0.1 + Math.random() * 0.8,
          slide: 0.18, pan: Math.random() * 1.6 - 0.8,
        });
      }
      // 6) the mocking tag: a soft two-note 残念♪ on the cowbell — the sting
      //    that makes you press ENTER again
      cowbell(t + 1.5, 71, 0.3);
      cowbell(t + 1.78, 67, 0.55);
      A.announce('GAME OVER', { force: true, rate: 0.85, pitch: 0.7 });
    },
    scoreTick(p) {
      // pitch climbs as the count settles — a casino ratchet toward payoff
      bell({ f0: 1900 + (1 - p) * 1500, ratio: 3.5, index: 1.8, strike: 0.01,
             dur: 0.05, vol: 0.06, pan: 0.25 });
    },
    // reach enter/upgrade sting — tension, not release
    reach(tier) {
      const t = ctx.currentTime;
      tone({ type: 'sawtooth', f0: 220, f1: 660 + tier * 160, dur: 0.3, vol: 0.16, lp: 2800 });
      noiseHit({ type: 'bandpass', f0: 900, f1: 3600, q: 1.6, dur: 0.32, vol: 0.12 });
      if (tier >= 2) {
        tone({ type: 'square', f0: mf(88), dur: 0.16, vol: 0.13, t: t + 0.18, delay: true });
        tone({ type: 'square', f0: mf(91), dur: 0.22, vol: 0.13, t: t + 0.3, delay: true });
      }
      if (tier >= 3) {
        jackpotBell(2);
        A.announce('REACH!', { force: true, rate: 1.3, pitch: 1.3 });
      }
    },
    reachBreak() {
      tone({ type: 'sawtooth', f0: 320, f1: 170, dur: 0.28, vol: 0.1, lp: 1400 });
    },
    jackpot() {
      duckMusicFor(1.2, 0.5);
      A.cue('hype');
      airHorn();
      jackpotBell(9);
      payout(2.6);
      crowdRoar(1.2);
      A.announce('JACKPOT!!', { force: true, rate: 1.05, pitch: 1.3 });
    },
    bonus() {
      jackpotBell(3);
      coinShower(10);
    },
    roar(v) { crowdRoar(v); },
    recover() {
      const t = ctx.currentTime;
      duckMusicFor(0.5, 0.7);
      const seq = [64, 68, 71, 76, 80];   // rising E-major arp
      for (let i = 0; i < seq.length; i++) {
        tone({ type: 'triangle', f0: mf(seq[i] + 12), dur: 0.22, vol: 0.18, t: t + i * 0.06, delay: true, pan: -0.4 + i * 0.2 });
      }
      sparkle(0.3, 0.14, mf(92));
      coinShower(6, t + 0.15);
      crowdRoar(0.45);
      A.cue('fill');
      A.announce('NICE RECOVERY!', { rate: 1.3 });
    },
    // round start, fight-game style: READY slam → accelerating drumroll +
    // twin risers → total detonation on GO (music beat 1 lands there too)
    gameStart(introSec) {
      const t = ctx.currentTime;
      const intro = introSec || 0.92;
      const g0 = t + intro;
      // THE GASP: every riser cuts dead 0.16s before GO — the vacuum right
      // before the drop is what makes the detonation land (EDM/pachinko 101)
      const choke = g0 - 0.16;
      // READY: brass slam + taiko + crowd
      chordStab([40, 52, 59, 64], t, 0.5, 0.62);
      taiko(t, true); taiko(t + 0.13, false);
      crowdRoar(0.55);
      A.announce('READY...', { force: true, rate: 1.1, pitch: 1.1 });
      // pachinko reel spin-up: an accelerating kick pulse, each hit tighter
      let kt = t + 0.1, kgap = 0.3 * (intro / 1.65), ki = 0;
      while (kt < choke - 0.03) {
        if (!smp('kick', { t: kt, vol: 0.4 + ki * 0.05, rate: 1 + ki * 0.03, dest: crunchKick })) {
          tone({ type: 'sine', f0: 150 + ki * 14, f1: 48, dur: 0.09, vol: 0.38 + ki * 0.04, t: kt });
        }
        kt += kgap; kgap = Math.max(0.085, kgap * 0.82); ki++;
      }
      // accelerating snare roll — cut dead at the gap
      let rt = t + 0.15, gap = 0.11 * (intro / 0.92);
      while (rt < choke) {
        phSnare(rt, 0.32 + ((rt - t) / intro) * 0.55);
        rt += gap; gap = Math.max(0.032, gap * 0.87);
      }
      // Shepard-style stacked risers: three octaves climbing together with the
      // filter opening — the "endless rise" that begs for release
      const rdur = choke - t;
      noiseHit({ type: 'bandpass', f0: 250, f1: 7500, q: 1.2, dur: rdur, vol: 0.32, t });
      for (let o = 0; o < 3; o++) {
        const f = 90 * (1 << o);
        tone({ type: 'sawtooth', f0: f, f1: f * 6, dur: rdur, vol: 0.13 - o * 0.035, t, lp: 900 + o * 1200, slide: rdur, detune: o % 2 ? 9 : -9 });
      }
      // FM bell ladder: dopamine pings accelerating up the pentatonic, L→R
      let bt = t + 0.12, bgap = 0.13 * (intro / 1.65), bi = 0;
      while (bt < choke - 0.02) {
        const m = PENTA[Math.min(bi, PENTA.length - 1)];
        bell({ f0: mf(m), ratio: 2.002, index: 2.6, strike: 0.025, dur: 0.12,
               vol: 0.09 + bi * 0.012, t: bt, pan: -0.7 + Math.min(1.4, bi * 0.13), delay: bi > 4 });
        bt += bgap; bgap = Math.max(0.05, bgap * 0.86); bi++;
      }
      // heart-in-throat sub swell rising into the silence
      tone({ type: 'sine', f0: 40, f1: 58, dur: rdur, vol: 0.2, t, slide: rdur });
      // GO: total detonation
      smp('kick', { t: g0, vol: 1.15, dest: crunchKick });
      smp('sub', { t: g0, vol: 1.0, rate: 0.85, dest: crunchKick });
      for (const m of [40, 52, 59, 64]) {
        tone({ type: 'sawtooth', f0: mf(m), dur: 0.6, vol: 0.15, t: g0, detune: -14, lp: 1200 });
        tone({ type: 'sawtooth', f0: mf(m), dur: 0.6, vol: 0.15, t: g0, detune: 14, lp: 1200 });
      }
      crash(0.36, g0);
      fanfare(g0 + 0.05, 2);
      for (let i = 0; i < 3; i++) {
        bell({ f0: i % 2 ? 1244 : 1175, ratio: 2.76, index: 4, strike: 0.028, dur: 0.15, vol: 0.15, t: g0 + i * 0.11 });
      }
      bell({ f0: 1568, ratio: 2.0, index: 3.5, strike: 0.05, dur: 0.7, vol: 0.13, t: g0, delay: true, verb: 0.25 });
      tone({ type: 'sawtooth', f0: 316, f1: 300, dur: 0.4, vol: 0.22, t: g0, lp: 3400 });
      tone({ type: 'sawtooth', f0: 632, f1: 600, dur: 0.4, vol: 0.11, t: g0, lp: 4200 });
      coinShower(12, g0 + 0.08);
      crowdRoar(1.15);
      sparkle(0.94, 0.2, 2400);
      clearTimeout(goVoiceT);
      goVoiceT = setTimeout(() => A.announce('GO!!', { force: true, rate: 1.3, pitch: 1.35 }),
        Math.max(0, intro * 1000 - 120));
    },
    record() {
      duckMusicFor(1.0, 0.5);
      fanfare(ctx.currentTime + 0.05, 4);
      jackpotBell(6);
      payout(1.6);
      crowdRoar(1.1);
      A.announce('NEW RECORD!!', { force: true, rate: 1.1, pitch: 1.3 });
    },
    promote(big, name) {
      chainSting(big ? 4 : 2);
      jackpotBell(big ? 5 : 2);
      if (big) { crash(0.3); A.announce(name || 'RANK UP!', { force: true, rate: 1.2, pitch: 1.2 }); }
    },
    ach() {
      const t = ctx.currentTime;
      tone({ type: 'triangle', f0: mf(88), dur: 0.14, vol: 0.2, t, delay: true });
      tone({ type: 'triangle', f0: mf(93), dur: 0.3, vol: 0.2, t: t + 0.09, delay: true });
      sparkle(0.14, 0.12, mf(100));
      coinShower(4, t + 0.1);
    },
    ui() { tone({ type: 'square', f0: 520, dur: 0.05, vol: 0.16 }); sparkle(0.02, 0.05, 2080); },
    heartbeat() {
      tone({ type: 'sine', f0: 62, f1: 40, dur: 0.11, vol: 0.4 });
      tone({ type: 'sine', f0: 55, f1: 36, dur: 0.1, vol: 0.3, t: ctx.currentTime + 0.16 });
    },
  };
  // guard: every sfx becomes a no-op until audio exists
  for (const k of Object.keys(A.sfx)) {
    const fn = A.sfx[k];
    A.sfx[k] = function () { if (ctx) fn.apply(null, arguments); };
  }

  // ---------- music: Korobeiniki, synthwave ----------
  // melody: [midi|null, length-in-8ths] — 8 bars
  const MELODY = [
    [76, 2], [71, 1], [72, 1], [74, 2], [72, 1], [71, 1],
    [69, 2], [69, 1], [72, 1], [76, 2], [74, 1], [72, 1],
    [71, 3], [72, 1], [74, 2], [76, 2],
    [72, 2], [69, 2], [69, 4],
    [null, 1], [74, 2], [77, 1], [81, 2], [79, 1], [77, 1],
    [76, 3], [72, 1], [76, 2], [74, 1], [72, 1],
    [71, 2], [71, 1], [72, 1], [74, 2], [76, 2],
    [72, 2], [69, 2], [69, 4],
  ];
  // per-bar harmony: [bass root midi, minor?]
  const BARS = [
    [40, true], [45, true], [47, false], [45, true],
    [38, true], [36, false], [47, false], [45, true],
  ];
  // expand melody into 64 slots of 8ths
  const LEAD = new Array(64).fill(null);
  {
    let pos = 0;
    for (const [m, len] of MELODY) {
      if (m != null) LEAD[pos] = { m, len };
      pos += len;
    }
  }

  const music = {
    playing: false, step: 0, nextT: 0, bpm: 128, tier: 1, level: 1, danger: 0,
    fever: false, alarm: false, transpose: 0, reachTier: 0, genre: 'phonk4', hypeBars: 0, hyperBars: 0,
    over: false,
  };
  const drops = [];
  A.setFever = function (on) { music.fever = on; };
  // sound test: skip the in-game creep-in so a genre starts fully formed
  A.warmGenre = function () {
    music.genre = music.danger > 0.5 ? 'hyper' : (music.fever ? 'funk' : 'phonk4');
    music.hyperBars = 4;
  };
  // ALARM siren v3: a continuous police "yelp" — short rise-snap wail cycles
  // (~3 per second) from an LFO-driven voice. It starts the INSTANT the red
  // beacon visual turns on (not quantized), and runs through the crunch bus
  // so it stays distorted and pumps with the kick.
  let alarmVoice = null;
  A.setAlarm = function (on) {
    music.alarm = on;
    if (!ctx) return;
    if (on && !alarmVoice) {
      const now = ctx.currentTime;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.exponentialRampToValueAtTime(0.19, now + 0.55);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass'; lp.frequency.value = 3400; lp.Q.value = 0.7;
      g.connect(lp); lp.connect(crunch);
      const lfo = ctx.createOscillator();
      lfo.type = 'sawtooth'; lfo.frequency.value = 2.9;   // yelp repeat rate
      const dep = ctx.createGain(); dep.gain.value = 255;  // sweep depth (Hz)
      lfo.connect(dep);
      const oscs = [];
      for (const det of [-9, 9]) {
        const o = ctx.createOscillator();
        o.type = 'sawtooth';
        o.frequency.value = 660;                           // sweep center (Hz)
        o.detune.value = det;
        dep.connect(o.frequency);
        o.connect(g);
        o.start(now);
        oscs.push(o);
      }
      lfo.start(now);
      alarmVoice = { oscs, lfo, g };
    } else if (!on && alarmVoice) {
      const now = ctx.currentTime;
      const v = alarmVoice;
      alarmVoice = null;
      v.g.gain.cancelScheduledValues(now);
      v.g.gain.setTargetAtTime(0.0001, now, 0.09);
      for (const o of v.oscs) o.stop(now + 0.5);
      v.lfo.stop(now + 0.5);
    }
  };
  A.setReach = function (tier) { music.reachTier = tier; };
  A.genre = function () { return music.genre; };
  // game polls this to fire visuals exactly on the musical drop
  A.pollDrop = function () {
    if (!ctx) return false;
    const now = ctx.currentTime;
    while (drops.length && drops[0] <= now) {
      const t = drops.shift();
      if (now - t < 0.25) return true;   // fresh: fire the visual on the downbeat
      // stale (accumulated while paused): discard silently
    }
    return false;
  };
  function syncDelay() {
    if (!ctx) return;
    delaySend.delayTime.setTargetAtTime((60 / music.bpm) * 0.75, ctx.currentTime, 0.08);
  }
  const kicks = []; // scheduled kick times (audio clock)

  function hardCutMusic() {
    if (!ctx || !musicOut) return;
    killAllScheduled();   // ピタッ: scheduled one-shots die with the music
    const now = ctx.currentTime;
    // zero through the stale-note window (0.45s lookahead), then ramp fully
    // back BEFORE the next track's first note (all starts are >= +0.6s) —
    // restoring at note time was shaving the attack off opening bass hits
    musicOut.gain.cancelScheduledValues(now);
    musicOut.gain.setValueAtTime(0.0001, now);
    musicOut.gain.setValueAtTime(0.0001, now + 0.45);
    musicOut.gain.linearRampToValueAtTime(1, now + 0.53);
    for (const g of [delayFb, delayWet]) {
      if (!g) continue;
      g.gain.cancelScheduledValues(now);
      g.gain.setValueAtTime(0.0001, now);
      g.gain.setValueAtTime(0.0001, now + 0.45);
    }
    if (delayFb) delayFb.gain.linearRampToValueAtTime(0.22, now + 0.53);
    if (delayWet) delayWet.gain.linearRampToValueAtTime(0.24, now + 0.53);
  }

  A.startMusic = function (level, delay) {
    if (!ctx) return;
    // R-spam / screen transitions: kill every note of the previous context
    hardCutMusic();
    A.setMusicLevel(level);
    music.playing = true;
    music.over = false;
    music.step = 0;
    music.transpose = 0;
    music.genre = 'phonk4';
    music.hypeBars = 0;
    drops.length = 0;
    cues.length = 0;
    music.nextT = ctx.currentTime + Math.max(delay || 0.08, 0.6);
  };
  // game-over loop: upbeat, hook-laden, and UNRESOLVED (ends on the dominant)
  // — the musical itch that makes you press ENTER again
  A.startOverMusic = function () {
    if (!ctx) return;
    hardCutMusic();
    music.playing = true;
    music.over = true;
    music.step = 0;
    music.transpose = 0;
    music.genre = 'over';
    music.hypeBars = 0;
    music.reachTier = 0;
    music.bpm = 126;
    drops.length = 0;
    cues.length = 0;
    music.nextT = ctx.currentTime + 0.6;
    syncDelay();
  };
  A.stopMusic = function () {
    music.playing = false; cues.length = 0;
    clearTimeout(goVoiceT);
    // scheduled notes (0.45s lookahead) must not bleed into what comes next
    if (ctx && musicOut) {
      const now = ctx.currentTime;
      musicOut.gain.cancelScheduledValues(now);
      musicOut.gain.setValueAtTime(0.0001, now);
    }
  };
  A.setMusicLevel = function (level) {
    music.level = level;
    music.tier = Math.min(5, 1 + Math.floor((level - 1) / 2));
    music.bpm = 132 + Math.min(level - 1, 12) * 2;   // 132–156: the phonk pocket
    syncDelay();
  };
  A.setDanger = function (d) {
    music.danger = d;
    // phonk mode carries the menace itself — keep the mix crisp, not muffled
    if (ctx) musicFilter.frequency.setTargetAtTime(d > 0.5 ? 11000 : 16000, ctx.currentTime, 0.25);
  };
  A.setPaused = function (p) {
    sfxPaused = p;
    if (p) {
      clearTimeout(goVoiceT);
      if ('speechSynthesis' in window) { try { speechSynthesis.cancel(); } catch (e) { } }
    }
    if (ctx) {
      musicOut.gain.cancelScheduledValues(ctx.currentTime);
      musicOut.gain.setTargetAtTime(p ? 0.08 : 1, ctx.currentTime, 0.12);
      if (sfxVol) {
        // already-scheduled one-shots (READY roll, celebration tails) must
        // not keep blaring over the pause screen
        sfxVol.gain.cancelScheduledValues(ctx.currentTime);
        sfxVol.gain.setTargetAtTime(p ? 0.05 : userVol.s, ctx.currentTime, 0.08);
      }
    }
  };

  function duckAt(t, depth, rel) {
    duck.gain.setValueAtTime(depth, t);
    duck.gain.setTargetAtTime(1, t + 0.05, rel || 0.09);
  }
  function kick(t, hard) {
    const h = hard || 1;
    tone({ type: 'sine', f0: 155, f1: 42, dur: 0.13, vol: 0.62 * h, t, dest: musicBus });
    noiseHit({ type: 'highpass', f0: 6000, dur: 0.015, vol: 0.1, t, dest: musicBus });
    duckAt(t, h > 1 ? 0.42 : 0.52);
    kicks.push(t);
  }
  function kick808(t) {
    tone({ type: 'sine', f0: 195, f1: 33, dur: 0.36, vol: 0.7, t, dest: crunch, a: 0.002 });
    noiseHit({ type: 'highpass', f0: 5200, dur: 0.02, vol: 0.12, t, dest: musicBus });
    duckAt(t, 0.44, 0.12);
    kicks.push(t);
  }
  function funkKick(t) {
    if (!smp('kick2', { t, vol: 0.95, rate: 1.1, dest: crunchKick })) {
      tone({ type: 'sine', f0: 175, f1: 55, dur: 0.14, vol: 0.85, t, dest: crunchKick, a: 0.001, slide: 0.025 });
    }
    noiseHit({ type: 'highpass', f0: 4500, dur: 0.012, vol: 0.15, t, dest: musicBus });
    duckAt(t, 0.4, 0.08);
    kicks.push(t);
  }
  function snare(t) {
    noiseHit({ type: 'bandpass', f0: 1900, q: 0.9, dur: 0.14, vol: 0.3, t, dest: musicBus });
    tone({ type: 'triangle', f0: 200, f1: 140, dur: 0.09, vol: 0.16, t, dest: musicBus });
  }
  function clapHit(t) {
    if (!smp('clap', { t, vol: 0.8, dest: musicOut, verb: 0.3 })) {
      for (let i = 0; i < 3; i++) {
        noiseHit({ type: 'bandpass', f0: 1400, q: 1.1, dur: 0.028, vol: 0.14, t: t + i * 0.011, dest: musicOut });
      }
      noiseHit({ type: 'bandpass', f0: 1550, q: 0.9, dur: 0.13, vol: 0.18, t: t + 0.032, dest: musicOut });
    }
  }
  function hat(t, open, vol) {
    const base = vol != null ? vol : (open ? 0.12 : 0.08);
    const v = base * (0.82 + Math.random() * 0.36);   // humanized velocity
    if (!smp(open ? 'ohh' : 'chh', { t, vol: v * (open ? 2.0 : 2.4), rate: 0.97 + Math.random() * 0.06 })) {
      noiseHit({ type: 'highpass', f0: 8200, dur: open ? 0.09 : 0.03, vol: v, t, dest: musicBus });
    }
  }
  function hatRoll(t, n, total) {
    for (let i = 0; i < n; i++) {
      const tt = t + (i * total) / n;
      if (!smp('chh', { t: tt, vol: 0.12 + i * 0.022, rate: 1 + i * 0.01 })) {
        noiseHit({ type: 'highpass', f0: 8600, dur: 0.024, vol: 0.05 + i * 0.009, t: tt, dest: musicBus });
      }
    }
  }
  // THE phonk voice: a real TR-808 cowbell one-shot, repitched to the melody
  // (playbackRate repitching is literally how phonk producers play cowbell),
  // driven through the crunch bus. Synth twin-square fallback below.
  function cowbell(t, midi, dur) {
    const d = Math.min(dur, 0.3);
    const rate = rateFor(midi, 'cowbellRoot', 75.27);
    // repitching stretches the sample's attack (rate<1 = slower onset), which
    // made prominent melody notes land audibly late — start slightly early so
    // the perceived hit sits on the grid
    const comp = Math.min(0.03, 0.008 / Math.max(0.3, rate));
    if (smp('cowbell', { t: t - comp, vol: 0.62, rate, dest: crunch, delay: true, verb: 0.22 })) return;
    const f = mf(midi);
    tone({ type: 'square', f0: f, f1: f * 0.988, dur: d, vol: 0.34, t, dest: crunch, lp: 5200, a: 0.002, delay: true, verb: 0.22 });
    tone({ type: 'square', f0: f * 1.481, f1: f * 1.474, dur: d * 0.72, vol: 0.2, t, dest: crunch, lp: 5200, a: 0.002 });
    tone({ type: 'square', f0: f * 2.0, dur: d * 0.5, vol: 0.07, t, dest: crunch, a: 0.002 });
  }
  // real 808 sub, repitched (rate1 gives the phonk glide via playbackRate ramp)
  function sub808(t, midi, dur, glideToMidi) {
    const r0 = rateFor(midi, 'subRoot', 17.67);
    const opts = { t, vol: 0.85, rate: r0, dur, dest: crunch };
    if (glideToMidi != null) { opts.rate1 = rateFor(glideToMidi, 'subRoot', 17.67); opts.slide = dur * 0.75; }
    if (smp('sub', opts)) return;
    const gl = glideToMidi != null ? mf(glideToMidi) / mf(midi) : 1;
    tone({ type: 'sine', f0: mf(midi), f1: mf(midi) * gl, dur, vol: 0.55, t, dest: crunch, a: 0.004, slide: dur * 0.75 });
  }
  // baile-funk stab
  function stab(t, midi, dur) {
    tone({ type: 'sawtooth', f0: mf(midi), dur, vol: 0.3, t, detune: -9, dest: musicBus, lp: 3300, a: 0.003, delay: true });
    tone({ type: 'sawtooth', f0: mf(midi - 12), dur, vol: 0.2, t, detune: 9, dest: musicBus, lp: 2300, a: 0.003 });
  }
  // EDM supersaw layer
  function superSaw(t, midi, dur, vol) {
    for (const c of [-45, -22, 0, 22, 45]) {
      tone({ type: 'sawtooth', f0: mf(midi), dur, vol: vol / 5, t, detune: c, dest: musicBus, lp: 5200, a: 0.012 });
    }
  }
  // cuíca squeak (brazilian friction drum)
  function cuica(t) {
    tone({ type: 'sine', f0: 430, f1: 780, dur: 0.12, vol: 0.13, t, dest: musicBus, slide: 0.1 });
    tone({ type: 'sine', f0: 750, f1: 420, dur: 0.13, vol: 0.11, t: t + 0.13, dest: musicBus, slide: 0.12 });
  }
  function downlifter(t) {
    noiseHit({ type: 'bandpass', f0: 4800, f1: 260, q: 0.8, dur: 0.7, vol: 0.2, t, dest: musicBus });
  }
  // four-on-the-floor phonk kick — 3 layers: fast-sweep body + knock + click.
  // The pitch envelope drops 160→48Hz in 30ms (not over the whole note) —
  // that fast sweep IS the punch; the body then holds at 48Hz.
  function kick4(t, hard) {
    const h = hard || 1;
    if (!smp('kick', { t, vol: 1.0 * h, dest: crunchKick })) {
      tone({ type: 'sine', f0: 160, f1: 48, dur: 0.17, vol: 0.95 * h, t, dest: crunchKick, a: 0.001, slide: 0.03 });
      tone({ type: 'square', f0: 1050, f1: 320, dur: 0.02, vol: 0.24 * h, t, dest: crunchKick, a: 0.0006, slide: 0.014 });
    }
    noiseHit({ type: 'highpass', f0: 4500, dur: 0.012, vol: 0.17 * h, t, dest: musicBus });
    duckAt(t, 0.32, 0.1);
    kicks.push(t);
  }
  function ghostKick(t) {
    if (!smp('kick2', { t, vol: 0.42, rate: 1.06, dest: crunchKick })) {
      tone({ type: 'sine', f0: 140, f1: 52, dur: 0.09, vol: 0.34, t, dest: crunchKick, a: 0.001, slide: 0.02 });
    }
  }
  // phonk snare: real 808 snare + brighter layer. Routed to musicOut so the
  // kick's sidechain duck can't crush its transient (they land on the same
  // beat) — the reverb send still rides the ducked path for a pumping tail.
  function phSnare(t, v) {
    v = v == null ? 1 : v;
    if (smp('snare', { t, vol: 0.8 * v, dest: musicOut, verb: 0.45 })) {
      smp('snare2', { t, vol: 0.3 * v, rate: 1.02, dest: musicOut });
    } else {
      noiseHit({ type: 'bandpass', f0: 1800, q: 0.8, dur: 0.09, vol: 0.4 * v, t, dest: musicOut, verb: 0.45 });
      noiseHit({ type: 'highpass', f0: 3200, dur: 0.17, vol: 0.2 * v, t, dest: musicOut });
      tone({ type: 'triangle', f0: 195, f1: 150, dur: 0.08, vol: 0.24 * v, t, dest: musicOut });
    }
  }
  // the 裏拍 "ts": real 808 open hat on every offbeat
  function openHat(t, vol) {
    const v = (vol || 0.15) * (0.88 + Math.random() * 0.24);
    if (!smp('ohh', { t, vol: v * 2.2, rate: 0.98 + Math.random() * 0.04, verb: 0.12 })) {
      noiseHit({ type: 'highpass', f0: 7400, dur: 0.13, vol: v, t, dest: musicBus, verb: 0.12 });
      noiseHit({ type: 'bandpass', f0: 9600, q: 2, dur: 0.09, vol: v * 0.4, t, dest: musicBus });
    }
  }
  // dark detuned drone bed
  function drone(t, root, dur) {
    tone({ type: 'sawtooth', f0: mf(root - 12), dur, vol: 0.1, t, detune: -11, dest: musicBus, lp: 520, a: 0.05 });
    tone({ type: 'sawtooth', f0: mf(root - 12), dur, vol: 0.1, t, detune: 11, dest: musicBus, lp: 520, a: 0.05 });
  }
  // vinyl crackle texture
  function crackle(t) {
    if (Math.random() < 0.6) {
      noiseHit({ type: 'highpass', f0: 5200 + Math.random() * 4200, dur: 0.008, vol: 0.014 + Math.random() * 0.02, t: t + Math.random() * 0.1, dest: musicBus });
    }
  }
  // unhinged siren sweep for hyper-phonk
  function siren(t, dur) {
    tone({ type: 'sawtooth', f0: 470, f1: 640, dur: dur / 2, vol: 0.09, t, dest: musicBus, lp: 2200, slide: dur / 2 });
    tone({ type: 'sawtooth', f0: 640, f1: 460, dur: dur / 2, vol: 0.09, t: t + dur / 2, dest: musicBus, lp: 2200, slide: dur / 2 });
  }
  // trap-style 32nd cowbell stutter
  function stutter(t, midi, six) {
    for (let i = 0; i < 3; i++) cowbell(t + (i * six) / 2, midi + 12, 0.06);
  }

  // ---------- ōendan (baseball cheer-squad) kit ----------
  function trumpet(t, midi, dur, vol) {
    const v = vol || 0.2;
    tone({ type: 'sawtooth', f0: mf(midi), f1: mf(midi) * 0.995, dur, vol: v, t, detune: -6, dest: musicBus, lp: 3000, a: 0.025, delay: true });
    tone({ type: 'sawtooth', f0: mf(midi), dur, vol: v * 0.7, t, detune: 7, dest: musicBus, lp: 2600, a: 0.02 });
  }
  function taiko(t, acc) {
    if (!smp('tom', { t, vol: acc ? 0.85 : 0.6, rate: acc ? 0.94 : 1.04 })) {
      tone({ type: 'sine', f0: 96, f1: 56, dur: 0.2, vol: acc ? 0.55 : 0.4, t, dest: musicBus, a: 0.003 });
      noiseHit({ type: 'lowpass', f0: 700, dur: 0.05, vol: 0.16, t, dest: musicBus });
    }
  }
  function oiShout(t) {
    noiseHit({ type: 'bandpass', f0: 720, q: 2.2, dur: 0.14, vol: 0.3, t, a: 0.012, dest: musicBus });
    noiseHit({ type: 'bandpass', f0: 420, q: 1.6, dur: 0.12, vol: 0.2, t, a: 0.01, dest: musicBus });
    tone({ type: 'square', f0: 138, f1: 108, dur: 0.12, vol: 0.16, t, dest: musicBus, lp: 900 });
  }
  function whistlePip(t) {
    tone({ type: 'square', f0: 2900, dur: 0.06, vol: 0.1, t, lp: 6000, dest: musicBus });
    tone({ type: 'square', f0: 2900, dur: 0.06, vol: 0.1, t: t + 0.11, lp: 6000, dest: musicBus });
  }
  function sambaWhistle(t) {
    for (let i = 0; i < 10; i++) {
      tone({ type: 'square', f0: i % 2 ? 3250 : 3650, dur: 0.035, vol: 0.07, t: t + i * 0.04, lp: 7000, dest: musicBus });
    }
  }
  // dancehall/reggaeton DJ air horn
  function airHorn() {
    if (!ctx) return;
    const base = ctx.currentTime;
    const blasts = [[0, 0.12], [0.17, 0.12], [0.34, 0.5]];
    for (const [off, dur] of blasts) {
      const t = base + off;
      tone({ type: 'sawtooth', f0: 316, f1: 300, dur, vol: 0.26, t, lp: 3200, a: 0.005 });
      tone({ type: 'sawtooth', f0: 632, f1: 604, dur, vol: 0.13, t, lp: 4200, a: 0.005 });
      tone({ type: 'sawtooth', f0: 948, f1: 906, dur, vol: 0.06, t, a: 0.005 });
    }
  }
  A.airHorn = airHorn;

  // ōendan chance-theme riffs (original, idiomatic; 8th-note grid, 2 bars)
  const HYPE_RIFF_A = [64, 64, 67, 69, 71, 71, 69, 67];
  const HYPE_RIFF_B = [71, 71, 74, 72, 71, 69, 67, 64];

  // quantized event→music cues: game events change the MUSIC, on the grid
  const cues = [];
  A.cue = function (name) { if (ctx) cues.push(name); };

  // Drift-phonk engine with real song structure:
  //   16-bar cycle = 8-bar VERSE (sparse, menacing) → build bar → DROP →
  //   8-bar CHORUS (everything). Offbeat open hats + backbeat snare always.
  //   Every repeating sound sits on the 16th grid — nothing free-runs.
  //   funk (FEVER) and hyper (danger) override the groove per bar.
  // continue-screen loop: the plain Korobeiniki melody (full 8 bars, as-is)
  // over a light groove — familiar tune, gentle pull back into the game.
  function scheduleOverStep(step, t, spb, six, eightDur) {
    const stepInBar = step % 16;
    const bar = ((step / 16) | 0) % 8;
    const slot8 = ((step / 2) | 0) % 64;
    if (stepInBar === 0 || stepInBar === 8) {
      if (!smp('kick', { t, vol: 0.5, dest: crunchKick })) {
        tone({ type: 'sine', f0: 150, f1: 48, dur: 0.15, vol: 0.4, t, dest: crunchKick, a: 0.001, slide: 0.03 });
      }
      duckAt(t, 0.6, 0.08);
      kicks.push(t);
    }
    if (stepInBar % 4 === 2) hat(t, false, 0.05);
    crackle(t);
    if (stepInBar === 0) sub808(t, BARS[bar][0] - 12, spb * 1.6);
    if (step % 2 === 0) {
      const n = LEAD[slot8];
      if (n) cowbell(t, n.m, n.len * eightDur * 0.9);
    }
    if (bar === 7 && stepInBar === 12) coinShower(3, t);   // "insert coin"
  }

  function scheduleStep(step, t) {
    const tier = music.tier;
    const stepInBar = step % 16;
    const bar = ((step / 16) | 0) % 8;
    const slot8 = ((step / 2) | 0) % 64;
    const spb = 60 / music.bpm;
    const six = spb / 4;
    const eightDur = spb / 2;
    const loopN = (step / 128) | 0;
    const chorus = loopN % 2 === 1;

    if (music.over) { scheduleOverStep(step, t, spb, six, eightDur); return; }

    // genre locks per bar so switches land on a downbeat.
    // Entering hyper is a gentle downlifter (not a crash) and its extra
    // layers creep in over the following bars — no sudden slam.
    if (stepInBar === 0) {
      const g2 = music.danger > 0.5 ? 'hyper' : (music.fever ? 'funk' : 'phonk4');
      if (g2 !== music.genre) {
        music.genre = g2;
        music.hyperBars = 0;
        if (g2 === 'hyper') downlifter(t);
        else if (!smp('crash', { t, vol: 0.42, verb: 0.2 })) {
          noiseHit({ type: 'highpass', f0: 4600, f1: 2800, dur: 0.6, vol: 0.18, t, dest: musicBus });
        }
      } else if (g2 === 'hyper') {
        music.hyperBars++;
      }
    }
    const g = music.genre;
    const hyp = music.hyperBars;   // bars spent in hyper — gates the creep-in

    // loop boundary: fever gear-change + THE DROP (into every chorus)
    if (step % 128 === 0) {
      music.transpose = music.fever ? Math.min(5, music.transpose + 1) : 0;
      if (step > 0 && chorus && tier >= 2) {
        if (!smp('crash', { t, vol: 0.55, verb: 0.25 })) {
          noiseHit({ type: 'highpass', f0: 4600, f1: 2600, dur: 0.8, vol: 0.24, t, dest: musicBus });
        }
        downlifter(t);
        drops.push(t);
      }
    }
    const TR = music.transpose;
    const root = BARS[bar][0] + TR;
    const buildBar = tier >= 2 && bar === 7 && !chorus;   // build at the end of the verse

    // consume game-event cues ON THE GRID — the music answers the play
    if (step % 2 === 0 && cues.length) {
      for (const c of cues) {
        if (c === 'hype') {
          music.hypeBars = Math.max(music.hypeBars, 4);   // チャンステーマ 4小節
        } else if (c === 'fill') {
          trumpet(t, 71 + TR, eightDur * 0.9, 0.22);
          trumpet(t + eightDur, 76 + TR, eightDur * 1.5, 0.24);
          taiko(t, true);
          taiko(t + six * 2, false);
        }
      }
      cues.length = 0;
    }

    // ---------------- melody: the 808 cowbell is the voice ----------------
    if (step % 2 === 0) {
      const n = LEAD[slot8];
      if (n) {
        const dur = n.len * eightDur * 0.92;
        const m = n.m + TR;
        if (g === 'funk') {
          cowbell(t, m, dur);                    // the Tetris melody keeps singing
          stab(t, m, Math.min(dur, 0.18));       // baile stab doubles it as accent
        } else {
          cowbell(t, m, dur);
          if (g === 'hyper' && hyp >= 1) cowbell(t + six, m + 12, 0.09);        // frantic octave echo
          else if (chorus && tier >= 2) cowbell(t + eightDur * 0.75, m + 12, 0.08); // dotted ghost
          if (chorus && tier >= 3 && g !== 'hyper') superSaw(t, m, dur, 0.15);  // chorus wall
          if (tier >= 5 && chorus && ((step * 7919) % 13) === 0) stutter(t + six * 2, m, six);
        }
      }
    }

    // ---------------- 808 bass line (sustains + the phonk glide) ----------------
    if (g !== 'funk') {
      if (stepInBar === 0) sub808(t, root - 12, spb * 1.4);
      else if (stepInBar === 6 || stepInBar === 8) sub808(t, root - 12, spb * 0.6);
      else if (stepInBar === 11) sub808(t, root - 12, spb * 0.9, root - 7);   // the phonk glide up
    }

    // ---------------- drums ----------------
    if (g === 'funk') {
      // tamborzão: the syncopated baile-funk kick grid
      if (stepInBar === 0 || stepInBar === 3 || stepInBar === 6 || stepInBar === 10) {
        funkKick(t);
        sub808(t, root - 12, 0.24, root - 22);
      }
      if (stepInBar === 4 || stepInBar === 12) { phSnare(t, 1.4); clapHit(t); }
      if (stepInBar % 4 === 2) openHat(t, 0.13);                          // 裏拍
      if (stepInBar % 2 === 1) hat(t, false, 0.07);
      if (stepInBar === 14 && bar % 2 === 1) cuica(t);
      if (stepInBar === 0 && bar % 4 === 2) sambaWhistle(t);
    } else {
      // FOUR ON THE FLOOR — the punchy engine
      if (stepInBar % 4 === 0) kick4(t, g === 'hyper' ? 1.1 : 1);
      // 裏拍: open hat "ts" on every single offbeat
      if (stepInBar % 4 === 2) openHat(t, g === 'hyper' ? 0.19 : (chorus ? 0.17 : 0.13));
      // backbeat snare on 2 & 4 — always; this is a song, not a loop
      if (stepInBar === 4 || stepInBar === 12) {
        phSnare(t, 1.45);
        if (chorus || tier >= 2) clapHit(t);
      }
      if (g === 'hyper' && hyp >= 2 && (stepInBar === 6 || stepInBar === 14)) ghostKick(t);
      // closed 16ths thicken the chorus
      if ((chorus && tier >= 2) || g === 'hyper') hat(t, false, 0.05);
      if ((g === 'hyper' && hyp >= 1 && stepInBar === 12) || (tier >= 4 && chorus && stepInBar === 12 && bar % 2 === 1)) {
        hatRoll(t, 8, six * 3);
      }
    }

    // ---------------- atmosphere ----------------
    if (g !== 'funk') {
      if (stepInBar === 0 && (!chorus || g === 'hyper')) drone(t, root, spb * 4);
      crackle(t);
      if (g === 'hyper' && !music.alarm && hyp >= 3 && stepInBar === 0 && bar % 2 === 0) {
        siren(t, spb * 4);
      }
      if (g === 'hyper' && hyp >= 2 && stepInBar === 10) stab(t, root + 6, 0.1);  // tritone jab
    }

    // ---------------- ōendan チャンステーマ layer (after big plays) ----------------
    if (music.hypeBars > 0) {
      if (step % 2 === 0) {
        const riff = (bar % 2 === 0) ? HYPE_RIFF_A : HYPE_RIFF_B;
        trumpet(t, riff[stepInBar >> 1] + TR, eightDur * 0.85, 0.19);
      }
      if (stepInBar === 0) { whistlePip(t); taiko(t, true); }
      if (stepInBar === 6 || stepInBar === 8 || stepInBar === 14) taiko(t, stepInBar === 8);
      if (stepInBar === 4 || stepInBar === 12) oiShout(t);
      if (stepInBar === 15) music.hypeBars--;
    }

    // ---------------- REACH: tension roll, fully on the grid ----------------
    // (replaces the old wall-clock drumroll that drifted against the beat)
    if (music.reachTier >= 2 && music.hypeBars <= 0) {
      const rv = (0.55 + music.reachTier * 0.25) * (0.55 + 0.45 * (stepInBar / 16));
      if (!smp('rim', { t, vol: 0.5 * rv })) {
        noiseHit({ type: 'bandpass', f0: 1800, q: 1.1, dur: 0.045, vol: 0.075 * rv, t, dest: musicBus });
      }
      if (stepInBar === 8 && bar % 2 === 0) oiShout(t);
    }

    // ---------------- build-up bar (roll + riser → drop) ----------------
    if (buildBar) {
      const p = stepInBar / 16;
      phSnare(t, 0.3 + p * 0.5);
      if (stepInBar >= 8) phSnare(t + six / 2, 0.3 + p * 0.5);
      if (stepInBar === 0) {
        noiseHit({ type: 'bandpass', f0: 350, f1: 6500, q: 1, dur: spb * 4, vol: 0.14, t, dest: musicBus });
        tone({ type: 'sawtooth', f0: 180, f1: 760, dur: spb * 4, vol: 0.08, t, dest: musicBus, lp: 2500, slide: spb * 4 });
      }
    }
  }

  A.update = function () {
    if (!ctx) return;
    const now = ctx.currentTime;
    if (music.playing) {
      // rAF stalled (hidden tab)? skip ahead keeping grid phase instead of
      // blasting every missed step at once on return
      const stepDur = 60 / music.bpm / 4;
      if (music.nextT < now - 0.6) {
        const behind = Math.ceil((now - music.nextT) / stepDur);
        music.step += behind;
        music.nextT += behind * stepDur;
      }
      // 0.45s lookahead: the celebration frames (TETRIS/FEVER burst + glyph
      // uploads) can hitch the main thread for 100-300ms — the schedule must
      // outlive the hitch or the music audibly drops out
      while (music.nextT < now + 0.45) {
        scheduleStep(music.step, music.nextT);
        music.step++;
        music.nextT += stepDur;
      }
    }
    // NOTE: the old wall-clock heartbeat/klaxon/drumroll lived here and drifted
    // against the beat — all tension layers are now scheduled on the grid
    // inside scheduleStep (reach roll, hyper sirens).
    // beat energy for visuals
    let e = 0;
    for (let i = kicks.length - 1; i >= 0; i--) {
      const dt = now - kicks[i];
      if (dt > 1.2) { kicks.splice(i, 1); continue; }
      if (dt >= 0) e = Math.max(e, Math.exp(-dt * 5.5));
    }
    A.energyVal = e;
  };

  // headless smoke test: run the scheduler through every genre/tier path
  A.testSchedule = function () {
    A.resume();
    if (!ctx) return 'no-ctx';
    const cases = [
      { tier: 1, fever: false, danger: 0 },
      { tier: 3, fever: false, danger: 0 },
      { tier: 5, fever: false, danger: 0 },   // edm
      { tier: 5, fever: true, danger: 0 },    // funk
      { tier: 5, fever: true, danger: 1 },    // phonk
    ];
    try {
      for (const c of cases) {
        music.tier = c.tier; music.fever = c.fever; music.danger = c.danger;
        music.alarm = c.danger > 0;
        music.genre = 'phonk4'; music.transpose = 0;
        music.hypeBars = 2; music.reachTier = 2;
        cues.push('hype', 'fill');
        for (let s = 0; s < 384; s++) scheduleStep(s, s * 0.001);
        music.reachTier = 0;
      }
      music.over = true; music.genre = 'over';
      for (let s = 0; s < 128; s++) scheduleStep(s, s * 0.001);
      music.over = false;
      return 'audiotest-ok';
    } catch (e) {
      return 'audiotest-fail: ' + e.message;
    }
  };

  window.TN = window.TN || {};
  window.TN.Audio = A;
})();
