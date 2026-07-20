/* =========================================================================
 * TETRA NOVA — game.js
 * Guideline gameplay driver: DAS/ARR input, gravity, extended-placement
 * lock delay, hold, ARE; dispatches events to FX + Audio + HUD.
 * Also: demo scripts and deterministic "shot" mode for screenshots.
 * ========================================================================= */
(function () {
  'use strict';
  const G = {};
  const Core = () => window.TN.Core;
  const FX = () => window.TN.FX;
  const Audio = () => window.TN.Audio;
  const Pt = () => window.TN.Particles;

  let DAS = 0.135, ARR = 0.022;
  const SDF = 22;
  const HANDLING = [
    { name: 'ゆったり', das: 0.19, arr: 0.045 },
    { name: '標準', das: 0.135, arr: 0.022 },
    { name: 'キビキビ', das: 0.1, arr: 0.012 },
  ];
  function setHandling(i) {
    const h = HANDLING[Math.max(0, Math.min(2, i))] || HANDLING[1];
    DAS = h.das; ARR = h.arr;
  }
  // Post-20G difficulty. Design goal (user-directed): a seasoned player must
  // be able to KEEP playing normally past 200 lines — it keeps tightening,
  // but gently, never into TGM-Shirase frame-counting territory:
  //  Lv1-20  : guideline Extended Placement (0.5s, 15 move-resets); gravity
  //            reaches ~20G at lv20 — that alone is "normal hard"
  //  Lv21-30 : MASTER — lock delay eases 0.5 → 0.35s (15ms per level)
  //  Lv31-45 : GRAND MASTER — 0.35 → 0.28s, reset budget 15 → 12
  //  Lv46+   : slow drift to the 0.25s floor, resets 9 — hard, still human
  function lockDelaySec(lv) {
    if (lv <= 20) return 0.5;
    if (lv <= 30) return 0.5 - (lv - 20) * 0.015;
    if (lv <= 45) return 0.35 - (lv - 30) * (0.07 / 15);
    return Math.max(0.25, 0.28 - (lv - 45) * 0.002);
  }
  function lockResets(lv) {
    if (lv <= 30) return 15;
    if (lv <= 45) return 12;
    return 9;
  }
  // entry delay: zero on plain locks (responsiveness), a short beat after
  // line clears so the payoff lands — modern guideline line-clear delay.
  // Held inputs carry through it (charged DAS / IRS / IHS).
  const ARE = 0;

  G.mode = 'title';
  G.s = null;
  G.lockRatio = 0;
  let gravAcc = 0, lockTimer = 0, areTimer = 0, pendingSpawn = false;
  let soft = false, softStep = 0;
  let held = {};          // code -> true
  // 先行入力: taps during line-clear delay / READY buffer until next spawn.
  // Rotation + hold only (like PPT/TE) — a buffered hard drop would misdrop.
  let bufRot = 0, bufHold = false;
  let activeDir = 0, dasT = 0, arrT = 0;
  let playTime = 0, overTimer = 0;
  let danger = false, alarm = false, fever = false;
  let displayScore = 0;
  let fxLevel = 3;
  let script = [], scriptT = 0;
  let rainAcc = 0, tickAcc = 0;
  let cutinTimer = null;
  let reach = null, justJackpot = false, milestone = 25000;
  let prevEnergy = 0;
  let bestScore = 0, recordBroken = false;
  // attract demo (AI director) state
  let demoAuto = false, demoQueue = [], demoT = 0, demoWait = 0, demoSoftT = 0;
  let demoAct = 'tetris', demoActP = 0, demoSvPhase = 0, demoSvT = 0, demoRetries = 0;
  let demoRecovering = false, demoRecoverN = 0, demoRecP = 0;
  let demoSinceFire = 0, demoWrBest = 0, demoWrStuck = 0, demoFever = false, demoLastP = -1;
  let demoStallPrev = false;
  let demoTsdPlan = null, demoTsdC = 4, demoSoftLand = false, demoQueuePiece = -1, demoIdle = 0;
  let demoStatBase = '', demoStatT = 0;
  let rushT = 0, nearBestOn = false;
  let tetrisChain = 0, lastDiffTetris = false;
  const demoClone = new Uint8Array(240);
  let gradeIdx = -1;
  const runAch = new Set(); let persistAch = new Set();
  let toastQueue = [], toastT = 0;
  let stats = { maxCombo: 0, tspins: 0, tetrises: 0, pcs: 0, maxB2b: 0 };
  const dom = {};

  function hueRGB(h) {
    h = ((h % 1) + 1) % 1;
    const f = n => { const k = (n + h * 6) % 6; return 1 - Math.max(0, Math.min(k, 4 - k, 1)); };
    return [f(5), f(3), f(1)];
  }

  // ============ やり込みドーパミン: 段位・記録・実績 ============
  const GRADES = [
    ['9級', 2000], ['8級', 4000], ['7級', 7000], ['6級', 11000], ['5級', 16000],
    ['4級', 22000], ['3級', 30000], ['2級', 40000], ['1級', 52000],
    ['初段', 66000], ['二段', 82000], ['三段', 100000], ['四段', 121000], ['五段', 145000],
    ['六段', 175000], ['七段', 210000], ['八段', 252000], ['九段', 300000], ['十段', 360000],
    ['名人', 450000], ['神', 600000],
  ];

  const ACH = [
    ['tetris1', 'TETRIS 初達成', ev => ev.lines === 4],
    ['tsd', 'T-SPIN DOUBLE', ev => ev.tspin === 'full' && ev.lines === 2],
    ['tst', 'T-SPIN TRIPLE', ev => ev.tspin === 'full' && ev.lines === 3],
    ['pc', 'パーフェクトクリア', ev => ev.pc],
    ['combo5', '5 コンボ', ev => ev.combo >= 5],
    ['combo10', '10 コンボ', ev => ev.combo >= 10],
    ['b2b3', 'B2B ×3', ev => ev.b2b >= 3],
    ['chain3', '3連チャン', ev => ev.b2bBonus && ev.lines === 4 && ev.b2b >= 3],
    ['tetris5', 'TETRIS ×5', () => stats.tetrises >= 5],
    ['tspin5', 'T-SPIN ×5', () => stats.tspins >= 5],
    ['lv5', 'LEVEL 5 到達', ev => ev.level >= 5],
    ['lv10', 'LEVEL 10 到達', ev => ev.level >= 10],
    ['s50k', 'スコア 50,000', () => G.s.score >= 50000],
    ['s100k', 'スコア 100,000', () => G.s.score >= 100000],
    ['s250k', 'スコア 250,000', () => G.s.score >= 250000],
  ];

  function toast(text, isNew) { toastQueue.push({ text, isNew }); }

  function drainToasts(dtReal) {
    toastT -= dtReal;
    if (toastT > 0 || !toastQueue.length || !dom.toasts) return;
    toastT = 0.55;
    const { text, isNew } = toastQueue.shift();
    Audio().sfx.ach();
    const el = document.createElement('div');
    el.className = 'toast';
    el.innerHTML = text + (isNew ? ' <span class="new">NEW</span>' : '');
    dom.toasts.appendChild(el);
    void el.offsetWidth;
    el.classList.add('in');
    setTimeout(() => el.classList.add('out'), 2600);
    setTimeout(() => el.remove(), 3200);
  }

  function checkAch(ev) {
    for (const [id, name, cond] of ACH) {
      if (runAch.has(id)) continue;
      let hit = false;
      try { hit = !!cond(ev); } catch (e) { }
      if (!hit) continue;
      runAch.add(id);
      const isNew = !demoAuto && !persistAch.has(id);
      if (isNew) {
        persistAch.add(id);
        try { localStorage.setItem('tn-ach', JSON.stringify([...persistAch])); } catch (e) { }
      }
      toast(name, isNew);
      Pt().burst(8.6, 16, [1, 0.85, 0.3], 10, 7, { life: 0.7 });
    }
  }

  function checkGrade() {
    let promoted = -1;
    while (gradeIdx + 1 < GRADES.length && G.s.score >= GRADES[gradeIdx + 1][1]) {
      gradeIdx++; promoted = gradeIdx;
    }
    if (promoted < 0) return;
    const name = GRADES[promoted][0];
    dom.grade.textContent = name;
    dom.grade.classList.remove('pop'); void dom.grade.offsetWidth;
    dom.grade.classList.add('pop');
    const isDan = promoted >= 9;
    const big = promoted === 9 || promoted >= 19;   // 初段・名人・神
    Audio().sfx.promote(big, name);
    FX().popup((isDan ? '昇段 ' : '昇級 ') + name, { y: 15.2, size: big ? 1.7 : 1.0, style: 'gold', life: 1.2, delay: 0.05 });
    if (big) {
      FX().seal('段', [1, 0.85, 0.3], 6, 1.0);
      Pt().goldRain(120);
      cutin(name + ' 昇格', '段', 'gold');
    } else {
      toast((isDan ? '昇段: ' : '昇級: ') + name, false);
    }
  }

  function checkRecord() {
    if (demoAuto || recordBroken || bestScore <= 0 || !G.s || G.s.score <= bestScore) return;
    recordBroken = true;
    document.body.classList.add('record');
    FX().doGlitch(0.6);
    Audio().sfx.record();
    cutin('NEW RECORD', '冠', 'gold');
    FX().popup('NEW RECORD!!', { y: 16.5, size: 1.55, style: 'rainbow', life: 1.6, delay: 0.35 });
    Pt().goldRain(200);
    FX().doFlash(1, 0.9, 0.4, 0.3, 4);
    FX().orbitKick(0.8);
  }

  // ============ attract demo: AI director ============
  // Plays a REAL game (untouched bag/queue — only hold & placement choices)
  // staged to show off as many effects as possible, as a live explainer.

  // rows a vertical I dropped into column 9 would complete right now
  // (window of n rows above the I's landing spot)
  function wellRowsNAt(board, n) {
    let y0 = 23;
    for (let y = 23; y >= 0; y--) { if (board[y * 10 + 9]) break; y0 = y; }
    if (y0 > 20) return 0; // well blocked or too high
    let wr = 0;
    for (let y = y0; y < Math.min(24, y0 + n); y++) {
      let ok = true;
      for (let x = 0; x < 9; x++) if (!board[y * 10 + x]) { ok = false; break; }
      if (ok) wr++;
    }
    return wr;
  }
  function wellRowsAt(board) { return wellRowsNAt(board, 4); }

  // a 4-high I-shaft anywhere on the board (the demo no longer insists on
  // the col-9 well when another column is already tetris-ready)
  function wellRowsColAt(board, c) {
    let y0 = 23;
    for (let y = 23; y >= 0; y--) { if (board[y * 10 + c]) break; y0 = y; }
    if (y0 > 20) return 0;
    let wr = 0;
    for (let y = y0; y < Math.min(24, y0 + 4); y++) {
      let okRow = true;
      for (let x = 0; x < 10; x++) {
        if (x !== c && !board[y * 10 + x]) { okRow = false; break; }
      }
      if (okRow) wr++;
    }
    return wr;
  }
  function bestFireCol(board) {
    const C = Core();
    let bc = -1, bw = 0;
    for (let c = 9; c >= 0; c--) {
      const w = wellRowsColAt(board, c);
      if (w > bw && !C.collides(board, C.cellsOf('I', 1, c - 0.5, 21))) { bw = w; bc = c; }
    }
    return { c: bc, wr: bw };
  }

  function demoHoles(board) {
    let holes = 0;
    for (let x = 0; x < 10; x++) {
      let top = -1;
      for (let y = 23; y >= 0; y--) if (board[y * 10 + x]) { top = y; break; }
      for (let y = 0; y < top; y++) if (!board[y * 10 + x]) holes++;
    }
    return holes;
  }

  function demoCandidates(board, t) {
    const C = Core();
    const half = (t === 'I' || t === 'O') ? 0.5 : 0;
    const rotN = t === 'O' ? 1 : (t === 'I' || t === 'S' || t === 'Z') ? 2 : 4;
    const list = [];
    for (let rot = 0; rot < rotN; rot++) {
      for (let xi = -2; xi <= 11; xi++) {
        const cx = xi + half;
        if (C.collides(board, C.cellsOf(t, rot, cx, 21))) continue;
        let y = 21;
        while (!C.collides(board, C.cellsOf(t, rot, cx, y - 1))) y--;
        list.push({ rot, cx, cells: C.cellsOf(t, rot, cx, y) });
      }
    }
    return list;
  }

  // Dellacherie-style features for a candidate placement
  function demoEval(board, cells) {
    demoClone.set(board.subarray(0, 240));
    let lh = 0;
    for (const c of cells) { if (c[1] < 24) demoClone[c[1] * 10 + c[0]] = 1; lh += c[1]; }
    lh /= cells.length;
    let cleared = 0, eroded = 0;
    for (let y = 23; y >= 0; y--) {
      let full = true;
      for (let x = 0; x < 10; x++) if (!demoClone[y * 10 + x]) { full = false; break; }
      if (full) {
        cleared++;
        for (const c of cells) if (c[1] === y) eroded++;
        for (let yy = y; yy < 23; yy++) {
          for (let x = 0; x < 10; x++) demoClone[yy * 10 + x] = demoClone[(yy + 1) * 10 + x];
        }
        for (let x = 0; x < 10; x++) demoClone[23 * 10 + x] = 0;
      }
    }
    eroded *= cleared;
    let holes = 0, maxH = 0;
    const h = new Array(10).fill(0);
    for (let x = 0; x < 10; x++) {
      let top = -1;
      for (let y = 23; y >= 0; y--) if (demoClone[y * 10 + x]) { top = y; break; }
      h[x] = top + 1;
      if (h[x] > maxH) maxH = h[x];
      for (let y = 0; y < top; y++) if (!demoClone[y * 10 + x]) holes++;
    }
    let rowT = 0;
    const scanTop = Math.min(23, maxH);
    for (let y = 0; y < scanTop; y++) {
      let prev = 1;
      for (let x = 0; x < 10; x++) {
        const cur = demoClone[y * 10 + x] ? 1 : 0;
        if (cur !== prev) rowT++;
        prev = cur;
      }
      if (prev !== 1) rowT++;
    }
    let colT = 0;
    for (let x = 0; x < 10; x++) {
      let prev = 1;
      for (let y = 0; y < 24; y++) {
        const cur = demoClone[y * 10 + x] ? 1 : 0;
        if (cur !== prev) colT++;
        prev = cur;
      }
      if (prev !== 0) colT++;
    }
    // cumulative wells for cols 0-8; the col-9 well depth stays LINEAR so a
    // deep tetris well is cheap but a second channel is not
    let wells = 0, wells9 = 0;
    for (let x = 0; x < 10; x++) {
      for (let y = 23; y >= 0; y--) {
        if (demoClone[y * 10 + x]) continue;
        const lf = x === 0 || demoClone[y * 10 + x - 1];
        const rf = x === 9 || demoClone[y * 10 + x + 1];
        if (lf && rf) {
          let d = 0;
          for (let yy = y; yy >= 0 && !demoClone[yy * 10 + x]; yy--) d++;
          if (x === 9) wells9 += 1; else wells += d;
        }
      }
    }
    const wellRows = wellRowsAt(demoClone);
    return { cleared, eroded, lh, holes, rowT, colT, wells, wells9, maxH, col8: h[8], col9: h[9], wellRows };
  }

  // board after a placement (with line clears applied) — for 2-ply lookahead
  function demoApply(board, cells) {
    const nb = new Uint8Array(240);
    nb.set(board.subarray(0, 240));
    for (const c of cells) if (c[1] < 24) nb[c[1] * 10 + c[0]] = 1;
    for (let y = 23; y >= 0; y--) {
      let full = true;
      for (let x = 0; x < 10; x++) if (!nb[y * 10 + x]) { full = false; break; }
      if (full) {
        for (let yy = y; yy < 23; yy++) for (let x = 0; x < 10; x++) nb[yy * 10 + x] = nb[(yy + 1) * 10 + x];
        for (let x = 0; x < 10; x++) nb[23 * 10 + x] = 0;
      }
    }
    return nb;
  }

  // ---- T-Spin: brute-force spin-finishes (SRS kicks included via core) ----
  function tSpinFinishes(state) {
    const C = Core();
    const out = [];
    for (let rot = 0; rot < 4; rot++) {
      for (let cx = -2; cx <= 11; cx++) {
        if (C.collides(state.board, C.cellsOf('T', rot, cx, 21))) continue;
        let y = 21;
        while (!C.collides(state.board, C.cellsOf('T', rot, cx, y - 1))) y--;
        for (const d of [1, -1, 2]) {
          const c = {
            board: state.board,
            active: { t: 'T', rot, x: cx, y, lastRot: false, kick: 0, lowestY: y, resets: 0 },
          };
          if (!C.tryRotate(c, d)) continue;
          if (!C.collides(state.board, C.cellsOf('T', c.active.rot, c.active.x, c.active.y - 1))) continue;
          const cl = {
            board: new Uint8Array(state.board), active: { ...c.active },
            score: 0, lines: 0, level: state.level || 1, b2b: state.b2b || 0,
            combo: state.combo != null ? state.combo : -1, over: false,
          };
          const ev = C.lock(cl);
          if (ev.tspin === 'full' && ev.lines >= 1) out.push({ rot, cx, d, lines: ev.lines });
        }
      }
    }
    out.sort((a, b) => b.lines - a.lines);
    return out;
  }

  // ---- TSD opener: beam-search the first ~8 known pieces into a T-slot ----
  function tsdScoreC(b, c) {
    let sc = 0;
    for (let x = 0; x < 10; x++) { if (x !== c && b[x]) sc += 45; }
    for (let x = 0; x < 10; x++) { if ((x < c - 1 || x > c + 1) && b[10 + x]) sc += 45; }
    if (b[20 + c + 1]) sc += 60;
    const forb = [c, 10 + c - 1, 10 + c, 10 + c + 1, 20 + c - 1, 20 + c];
    for (const i of forb) if (b[i]) sc -= 500;
    for (let x = 0; x < 10; x++) { if (x !== c && !b[x] && b[10 + x]) sc -= 600; }
    for (let y = 3; y < 7; y++) for (let x = c - 1; x <= c + 1; x++) if (b[y * 10 + x]) sc -= 150;
    let maxH = 0, prev = -1, bump = 0, holes = 0;
    for (let x = 0; x < 10; x++) {
      let top = -1;
      for (let y = 23; y >= 0; y--) if (b[y * 10 + x]) { top = y; break; }
      const hh = top + 1;
      if (hh > maxH) maxH = hh;
      if (prev >= 0) bump += Math.abs(hh - prev);
      prev = hh;
      for (let y = 2; y < top; y++) if (!b[y * 10 + x]) holes++;
    }
    sc -= holes * 80 + Math.max(0, maxH - 5) * 30 + bump * 4;
    return sc;
  }
  function templateComplete(b, c) {
    for (let x = 0; x < 10; x++) { if (x !== c && !b[x]) return false; }
    for (let x = 0; x < 10; x++) { if ((x < c - 1 || x > c + 1) && !b[10 + x]) return false; }
    if (!b[20 + c + 1]) return false;
    return !b[c] && !b[10 + c - 1] && !b[10 + c] && !b[10 + c + 1] && !b[20 + c - 1] && !b[20 + c];
  }
  function tsdApply240(board, cells) {
    const nb = new Uint8Array(240);
    nb.set(board.subarray(0, 240));
    let cleared = 0;
    for (const cc of cells) if (cc[1] < 24) nb[cc[1] * 10 + cc[0]] = 1;
    for (let y = 23; y >= 0; y--) {
      let full = true;
      for (let x = 0; x < 10; x++) if (!nb[y * 10 + x]) { full = false; break; }
      if (full) cleared++;
    }
    return { b: nb, cleared };
  }
  function tsdApply400(board, cells) {
    const nb = new Uint8Array(400);
    nb.set(board.subarray(0, Math.min(400, board.length)));
    for (const cc of cells) if (cc[1] < 40) nb[cc[1] * 10 + cc[0]] = 1;
    for (let y = 23; y >= 0; y--) {
      let full = true;
      for (let x = 0; x < 10; x++) if (!nb[y * 10 + x]) { full = false; break; }
      if (full) {
        for (let yy = y; yy < 39; yy++) for (let x = 0; x < 10; x++) nb[yy * 10 + x] = nb[(yy + 1) * 10 + x];
      }
    }
    return nb;
  }
  // beam over the known queue with stash/hold branches; returns the FULL
  // committed action list of a template-completing line, else null
  function beamTSD(board, pieces, hold0, c) {
    const seed = new Uint8Array(240);
    seed.set(board.subarray(0, 240));
    let states = [{ b: seed, hold: hold0 || null, acts: [], sc: 0 }];
    for (let i = 0; i < pieces.length; i++) {
      const next = [];
      for (const st of states) {
        const opts = [{ pc: pieces[i], hold: st.hold, kind: 'place' }];
        if (st.hold && st.hold !== pieces[i]) {
          opts.push({ pc: st.hold, hold: pieces[i], kind: 'holdswap' });
        }
        if (!st.hold) {
          next.push({ b: st.b, hold: pieces[i], acts: [...st.acts, { kind: 'stash' }], sc: st.sc - 10 });
        }
        for (const o of opts) {
          if (o.pc === 'T') continue;
          for (const pp of demoCandidates(st.b, o.pc)) {
            const r = tsdApply240(st.b, pp.cells);
            if (r.cleared) continue;
            const sc2 = tsdScoreC(r.b, c);
            const acts = [...st.acts, { kind: o.kind, rot: pp.rot, cx: pp.cx }];
            if (templateComplete(r.b, c)) return acts;
            next.push({ b: r.b, hold: o.hold, acts, sc: sc2 });
          }
        }
      }
      next.sort((a, b2) => b2.sc - a.sc);
      states = next.slice(0, 40);
      if (!states.length) return null;
    }
    return null;
  }

  // queue the physical spin: move/rotate at the top, soft-drop to rest,
  // final rotation while grounded, 0-distance hard drop (lastRot survives)
  function enqueueSpinFinish(f) {
    const a = G.s.active;
    const r = (f.rot - a.rot + 4) % 4;
    if (r === 3) demoQueue.push({ t: 'rot', d: -1 });
    else if (r === 2) demoQueue.push({ t: 'rot', d: 2 });
    else for (let i = 0; i < r; i++) demoQueue.push({ t: 'rot', d: 1 });
    const dx = Math.round(f.cx - a.x);
    for (let i = 0; i < Math.abs(dx); i++) demoQueue.push({ t: 'mv', d: Math.sign(dx) });
    demoQueue.push({ t: 'softland' });
    demoQueue.push({ t: 'rot', d: f.d });
    demoQueue.push({ t: 'drop' });
  }

  /* profiles:
   * safe       — pure survival, burn everything
   * digShow    — survival dig that chases consecutive clears (combo show)
   * climbWell  — deliberate clean tower with the col-9 shaft open (survive ramp)
   * hover      — hold altitude in the alarm zone without clearing
   * show       — keep col-9 well, tetris only (digging allowed)
   * chainBank0 — banking between chains: dig only, no clean burns
   * chainBank1 — chain live: avoid breaking B2B */
  function demoScore(e, prof, holesBefore) {
    const base = -e.lh + e.eroded - e.rowT - e.colT - e.holes * 4 - e.wells;
    if (prof === 'safe') return base - e.wells9;
    if (prof === 'digShow') return base - e.wells9 + (e.cleared > 0 ? 40 + e.cleared * 8 : 0);
    if (prof === 'climbWell') {
      // deliberate tower with one clean shaft: no holes, col9 open, tidy rows
      return -e.holes * 90 - e.col9 * 60 + e.maxH * 26 - e.rowT * 1.5 - e.colT * 1.5
        + e.wellRows * 3 + (e.cleared ? -400 : 0) - Math.max(0, e.maxH - 19) * 400;
    }
    if (prof === 'hover') {
      // savor the alarm: stay high, stay clean, don't clear
      return -e.holes * 90 - e.col9 * 50 + e.maxH * 4 - e.rowT * 1.5 - e.colT * 1.5
        + (e.cleared ? -350 : 0) - Math.max(0, e.maxH - 19) * 500;
    }
    // show / chainBank
    let sc = base;
    if (e.maxH >= 15) {
      sc += e.cleared * 10 - e.wells9;           // panic: well no longer sacred
    } else {
      sc -= e.holes * 6;                          // extra hole aversion
      sc -= e.col9 * 8;                           // keep the well empty
      sc -= Math.max(0, e.wells9 - 10) * 2;       // but not bottomless
      sc += e.wellRows * 4;                       // reward ready tetris rows
      if (e.cleared > 0 && e.cleared < 4) {
        if (prof === 'chainBank1') sc -= 120;                // chain live: avoid breaking B2B
        else if (e.holes < holesBefore) sc += e.cleared * 6; // digging out garbage: good
        else if (prof === 'chainBank0') sc -= 120;           // banking: dig only
        else sc -= Math.max(0, 15 - e.maxH) * 10;            // burning clean rows: bad when low
      }
      if (e.cleared === 4) sc += 400;
    }
    return sc;
  }

  // 2-ply search: top-K ply-1 candidates expanded with the next piece.
  // The lookahead is what keeps the board hole-free enough to chain.
  function demoBestFor(t, prof, tNext) {
    const board = G.s.board;
    const hb = demoHoles(board);
    const scored = [];
    for (const p of demoCandidates(board, t)) {
      scored.push({ p, s1: demoScore(demoEval(board, p.cells), prof, hb) });
    }
    if (!scored.length) return { best: null, sc: -1e18 };
    scored.sort((a, b) => b.s1 - a.s1);
    if (!tNext) return { best: scored[0].p, sc: scored[0].s1 };
    let best = null, bestSc = -1e18;
    for (const c of scored.slice(0, 8)) {
      const nb = demoApply(board, c.p.cells);
      const hb2 = demoHoles(nb);
      let s2 = -1e18;
      for (const q of demoCandidates(nb, tNext)) {
        const v = demoScore(demoEval(nb, q.cells), prof, hb2);
        if (v > s2) s2 = v;
      }
      const tot = c.s1 + (s2 > -1e17 ? s2 * 0.7 : 0) + Math.random() * 0.4;
      if (tot > bestSc) { bestSc = tot; best = c.p; }
    }
    return { best, sc: bestSc };
  }

  function enqueuePlacement(p, useSoft) {
    const a = G.s.active;
    const r = (p.rot - a.rot + 4) % 4;
    if (r === 3) demoQueue.push({ t: 'rot', d: -1 });
    else if (r === 2) demoQueue.push({ t: 'rot', d: 2 });   // the 180° flip
    else for (let i = 0; i < r; i++) demoQueue.push({ t: 'rot', d: 1 });
    const dx = Math.round(p.cx - a.x);
    for (let i = 0; i < Math.abs(dx); i++) demoQueue.push({ t: 'mv', d: Math.sign(dx) });
    if (useSoft) demoQueue.push({ t: 'soft' });
    demoQueue.push({ t: 'drop' });
  }

  function demoNarrate(text) { flashMsg(text); }

  // persistent commentary line in the demo badge: base text = current plan,
  // transient text = the move happening right now (reverts automatically)
  function demoStatShow(text) {
    if (!dom.demoStat || dom.demoStat.textContent === text) return;
    dom.demoStat.textContent = text;
    dom.demoStat.classList.remove('pop'); void dom.demoStat.offsetWidth;
    dom.demoStat.classList.add('pop');
  }
  function demoStatus(text) { demoStatBase = text; demoStatT = 0; demoStatShow(text); }
  function demoStatFlash(text, sec) { demoStatT = sec; demoStatShow(text); }

  // Act-based director: tetris warm-up → 連チャン (B2B chains → FEVER) →
  // survive (deliberate alarm + combo dig-out) → finale (staged top-out).
  // Tuned offline in tools/demo_sim.js — keep the logic in sync.
  function planDemoMove() {
    const s = G.s, C = Core();
    const h = C.stackHeight(s);
    const t = s.active.t;
    const wr = wellRowsAt(s.board);
    const nxt = s.queue[0];

    // per-piece bookkeeping (planDemoMove may run twice per piece after a hold)
    if (s.pieces !== demoLastP) {
      demoLastP = s.pieces;
      demoActP++; demoSinceFire++;
      if (demoSoftLand) { demoSoftLand = false; soft = false; }
      if (wr > demoWrBest) { demoWrBest = wr; demoWrStuck = 0; } else demoWrStuck++;
      // repaired board = the jam is gone; the stall valve must RELEASE or it
      // becomes a one-way door into plain-burn play forever
      if (h <= 5 && demoHoles(s.board) <= 1) { demoWrStuck = 0; demoWrBest = 0; }
      if (s.combo >= 4 || s.b2b >= 4) demoFever = true;
    }

    const wellOpen = !C.collides(s.board, C.cellsOf('I', 1, 8.5, 21));
    const inActs = demoAct === 'tetris' || demoAct === 'chain';

    // ---- global safety hysteresis (tetris/chain acts only) ----
    if (inActs) {
      const canFire = wr >= 4 && (t === 'I' || s.hold === 'I') && wellOpen;
      if (!demoRecovering && h >= 16 && !canFire) {
        demoRecovering = true; demoRecoverN++; demoRecP = 0; demoWait = 1.2;
        demoNarrate('DEMO: 警報域 — 生還ショーの時間だ');
        demoStatus('⚠ 積みすぎた! 掘り下げて生還せよ');
        return;
      }
      if (demoRecovering) {
        demoRecP++;
        if (h <= 6 || (h <= 9 && demoHoles(s.board) <= 2) || demoRecP > 40) {
          demoRecovering = false; demoSinceFire = 0; demoWrBest = 0; demoWrStuck = 0;
          demoStatus(demoAct === 'chain' ? '第2幕:連チャン — B2Bを繋いでフィーバーへ'
            : '第1幕:右端を1列空けて TETRIS!');
          demoStatFlash('生還!! 立て直し完了', 1.8);
        }
      }
    }

    // ---- act transitions (paused while digging out) ----
    if (!demoRecovering) {
      if (demoAct === 'tetris' && (stats.tetrises >= 1 || demoActP > 45)) {
        demoAct = 'chain'; demoActP = 0;
        demoStatFlash(stats.tetrises >= 1 ? 'TETRIS達成 → 第2幕へ!' : 'テトリス不発…このまま第2幕へ', 2.2);
        demoStatus('第2幕:連チャン — B2Bを繋いでフィーバーへ');
      } else if (demoAct === 'chain' && (s.b2b >= 6 || demoActP > 90)) {
        if (s.b2b < 6 && !demoFever && demoRetries < 1) {
          demoRetries++; demoActP = 0;
          demoStatFlash('アンコール! もう一度連チャンを狙う', 2.2);
        } else {
          demoAct = 'survive'; demoActP = 0; demoSvPhase = 0; demoWait = 1.0;
          demoNarrate('DEMO: 第3幕 — わざと積んで警報を鳴らします');
          demoStatus('第3幕:限界まで積む(危険演出ショー)');
          demoStatFlash(demoFever ? 'フィーバー完遂 → 第3幕へ!' : '連チャン打ち止め…第3幕へ', 2.2);
        }
      }
    }

    // ---- opportunistic T-Spins: any act except the finale ----
    if (demoAct !== 'finale' && (t === 'T' || (s.hold === 'T' && !s.holdUsed))) {
      const minL = wr >= 4 ? 2 : 1;   // don't waste a loaded tetris on a TSS
      const fins = tSpinFinishes(s).filter(f => f.lines >= minL);
      if (fins.length) {
        if (t !== 'T') { demoQueue.push({ t: 'hold' }); return; }
        if (demoAct === 'tspin') {
          demoAct = 'tetris'; demoActP = 0;
          demoStatus('第1幕:右端を1列空けて TETRIS!');
        }
        demoStatFlash(fins[0].lines >= 2 ? 'T-SPIN DOUBLE 発射!!' : 'T-SPIN 発射!!', 2.4);
        enqueueSpinFinish(fins[0]);
        return;
      }
    }

    // ---- 序幕: beam-planned TSD opener on the fresh board ----
    if (demoAct === 'tspin') {
      const abort = () => {
        demoAct = 'tetris'; demoActP = 0; demoTsdPlan = null;
        demoStatus('第1幕:右端を1列空けて TETRIS!');
        demoStatFlash('このミノ順ではT-Spinを組めない…第1幕へ', 2.2);
      };
      if (demoActP > 22) abort();
      else if (templateComplete(s.board, demoTsdC)) {
        // slot ready — cycle pieces harmlessly until the T shows up
        if (t !== 'T' && !s.hold && !s.holdUsed) { demoQueue.push({ t: 'hold' }); return; }
        let bp = null, bs = -1e18;
        for (const p2 of demoCandidates(s.board, t)) {
          const r2 = tsdApply240(s.board, p2.cells);
          if (r2.cleared) continue;
          const sc2 = tsdScoreC(r2.b, demoTsdC);
          if (sc2 > bs) { bs = sc2; bp = p2; }
        }
        if (!bp) abort();
        else { enqueuePlacement(bp, false); return; }
      } else {
        if (!demoTsdPlan) {
          for (const c of [4, 3, 5, 6, 2]) {   // different bags fit different slots
            demoTsdPlan = beamTSD(s.board, [t, ...s.queue.slice(0, 7)], s.hold, c);
            if (demoTsdPlan) { demoTsdC = c; break; }
          }
          if (!demoTsdPlan) abort();
        }
        if (demoTsdPlan && !demoTsdPlan.length) abort();   // plan diverged: bail, don't freeze
        if (demoAct === 'tspin' && demoTsdPlan && demoTsdPlan.length) {
          const act2 = demoTsdPlan.shift();
          if (act2.kind === 'stash') { demoQueue.push({ t: 'hold' }); return; }
          if (act2.kind === 'holdswap') {
            demoQueue.push({ t: 'hold' });
            demoTsdPlan.unshift({ kind: 'place', rot: act2.rot, cx: act2.cx });
            return;
          }
          enqueuePlacement({ rot: act2.rot, cx: act2.cx }, false);
          return;
        }
      }
    }

    // stalled well: a buried hole or cork jams the window — burn through it
    const stalled = inActs && demoWrStuck > 10 && wr < 4;
    if (stalled && !demoStallPrev) {
      demoStatFlash(demoAct === 'chain'
        ? '盤面を整理中 — すぐ連チャンに戻る'
        : '盤面を整理中 — 仕切り直してTETRISを狙う', 2.2);
    }
    demoStallPrev = stalled;

    let prof, finale = false;
    if (demoAct === 'finale') finale = true;
    else if (demoRecovering || stalled) prof = 'safe';
    else if (demoAct === 'survive') {
      prof = demoSvPhase === 2 ? 'digShow'
        : demoSvPhase === 1 ? (h >= 18 ? 'safe' : 'hover') : 'climbWell';
    }
    else if (demoAct === 'chain') prof = s.b2b >= 1 ? 'chainBank1' : 'chainBank0';
    else prof = 'show';

    // ---- survive act phases: clean climb → savor the alarm → dig out ----
    if (demoAct === 'survive') {
      if (demoSvPhase === 0 && h >= 17) {
        demoSvPhase = 1; demoSvT = demoActP; demoRecoverN++; demoWait = 1.6; // savor the sirens
        demoNarrate('DEMO: 警報発動 — この高度で粘ります');
        demoStatus('⚠ 警報の中で粘る — テトリスで高さを調整');
        return;
      }
      if (demoSvPhase === 1 && demoActP - demoSvT > 24) {
        demoSvPhase = 2; demoSvT = demoActP;
        demoNarrate('DEMO: 生還開始 — 一気に掘ります');
        demoStatus('脱出開始 — 一気に消して生還!');
      }
      if (demoSvPhase === 2 &&
        ((h <= 10 && demoHoles(s.board) <= 3) || h <= 8 || demoActP - demoSvT > 45)) {
        demoAct = 'finale'; demoActP = 0; demoWait = 1.4;
        demoNarrate('DEMO: 終幕(わざと積みます)');
        demoStatus('終幕 — わざと積んでGAME OVER演出へ');
        demoStatFlash('生還成功!!', 1.6);
        finale = true;
      }
      if (!finale) {
        // fire the loaded tetris — B2B/fever stay alive through the alarm
        const svc = bestFireCol(s.board);
        const svFire = svc.wr >= 4 && (t === 'I' || s.hold === 'I') &&
          (demoSvPhase === 2 || (demoSvPhase === 1 && h >= 14));
        if (svFire) {
          if (t === 'I') {
            demoStatFlash('警報の中でTETRIS!!', 2.0);
            enqueuePlacement({ rot: 1, cx: svc.c - 0.5 }, false);
            return;
          }
          if (!s.holdUsed) { demoQueue.push({ t: 'hold' }); return; }
        }
        // keep an I loaded for altitude control
        if (demoSvPhase < 2 && t === 'I' && !s.hold && !s.holdUsed) {
          demoQueue.push({ t: 'hold' }); return;
        }
        // profile may have shifted with the phase this tick
        prof = demoSvPhase === 2 ? 'digShow'
          : demoSvPhase === 1 ? (h >= 18 ? 'safe' : 'hover') : 'climbWell';
      }
    }

    // ---- fire / stash (tetris & chain acts, healthy board) ----
    if (inActs && !demoRecovering && !stalled) {
      const fc = bestFireCol(s.board);
      const fire =
        (demoAct === 'tetris' && ((fc.wr >= 4) || (wr >= 3 && h >= 11) || (wr >= 2 && h >= 13))) ||
        (demoAct === 'chain' && fc.wr >= 4);
      const fireCx = fc.wr >= 4 ? fc.c - 0.5 : 8.5;
      if ((fc.wr >= 4 || wellOpen) && fire && (t === 'I' || s.hold === 'I')) {
        if (t === 'I') {
          demoStatFlash(s.b2b >= 1 ? (s.b2b + 1) + '連チャン発射!!' : '縦穴にIミノ投下 → TETRIS!!', 2.2);
          demoSinceFire = 0; demoWrBest = 0; demoWrStuck = 0;
          enqueuePlacement({ rot: 1, cx: fireCx }, false);
          return;
        }
        if (!s.holdUsed) { demoQueue.push({ t: 'hold' }); return; }
      }
      // stash an I for later while the well builds
      if (t === 'I' && !s.hold && !s.holdUsed && h < 13 && wr < 4) {
        demoStatFlash('Iミノをホールドに温存', 1.6);
        demoQueue.push({ t: 'hold' }); return;
      }
    }

    // ---- placement search ----
    if (finale) {
      let best = null, bestSc = -1e18;
      for (const p of demoCandidates(s.board, t)) {
        const e = demoEval(s.board, p.cells);
        let ax = 0; for (const c of p.cells) ax += c[0];
        const v = e.maxH * 50 - Math.abs(ax / 4 - 4.5) * 12 + e.holes * 5;
        if (v > bestSc) { bestSc = v; best = p; }
      }
      if (!best) { demoQueue.push({ t: 'drop' }); return; }
      enqueuePlacement(best, false);
      return;
    }
    const look = nxt;
    const cur = demoBestFor(t, prof, look);
    if (!cur.best) { demoQueue.push({ t: 'drop' }); return; }
    // hold-aware: would the held (or next) piece place meaningfully better?
    // (the I is reserved for the well — never spent on a flat placement here)
    if (inActs && !s.holdUsed) {
      const altT = s.hold || nxt;
      if (altT && altT !== t && altT !== 'I') {
        const alt = demoBestFor(altT, prof, look);
        if (alt.best && alt.sc > cur.sc + 3) { demoQueue.push({ t: 'hold' }); return; }
      }
    }
    enqueuePlacement(cur.best, demoAct === 'tetris' && h < 10 && Math.random() < 0.12);
  }

  function execDemoAction(a) {
    if (a.t === 'rot') rotate(a.d);
    else if (a.t === 'mv') moveDir(a.d);
    else if (a.t === 'hold') holdPiece();
    else if (a.t === 'soft') { demoSoftT = 0.42; demoWait = 0.48; }
    else if (a.t === 'softland') { demoSoftLand = true; soft = true; }
    else if (a.t === 'drop') { demoSoftT = 0; soft = false; hardDrop(); }
  }

  // shared teardown: any screen → title (over music keeps looping if playing)
  function backToTitle() {
    document.body.classList.remove('record');
    rushT = 0; nearBestOn = false;
    if (dom.rushBadge) dom.rushBadge.classList.remove('show');
    if (dom.best) dom.best.classList.remove('near');
    Audio().setPaused(false);
    setFever(false); setAlarm(false);
    Audio().setReach(0); Audio().setDanger(0);
    clearReachDom();
    document.body.classList.remove('danger');
    G.s = null; G.reach = null; reach = null;
    Pt().reset(); FX().reset(); FX().setIntensity(fxLevel);
    G.mode = 'title';
    showOverlay('title');
  }

  function exitDemoToTitle(keepMusic) {
    demoAuto = false;
    if (dom.demoBadge) dom.demoBadge.classList.remove('show');
    demoStatShow('');
    backToTitle();
    if (!keepMusic) {   // over music already looping when we come from game over
      Audio().stopMusic();
      Audio().startOverMusic();
    }
  }

  G.startDemoShow = function () {
    G.start();
    demoAuto = true; demoQueue = []; demoT = 0; demoSoftT = 0;
    demoAct = 'tspin'; demoActP = 0; demoSvPhase = 0; demoSvT = 0; demoRetries = 0;
    demoTsdPlan = null; demoTsdC = 4; demoSoftLand = false; demoQueuePiece = -1;
    demoRecovering = false; demoRecoverN = 0; demoRecP = 0;
    demoSinceFire = 0; demoWrBest = 0; demoWrStuck = 0; demoFever = false; demoLastP = -1;
    demoWait = 2.9;   // let the READY→GO intro land first
    if (dom.demoBadge) dom.demoBadge.classList.add('show');
    if (dom.tPause) dom.tPause.classList.add('on');   // phones need a pause control in the demo too
    demoNarrate('DEMO PLAY — 全演出ショーケース(ENTERで終了)');
    demoStatus('序幕:T-SPIN DOUBLE を仕込む');
  };

  // ---------------- init ----------------
  G.init = function (params) {
    G.params = params;
    for (const id of ['score', 'lines', 'level', 'time', 'pps', 'b2bWrap', 'b2bVal',
      'comboWrap', 'comboVal', 'holdCanvas', 'nextCanvas', 'overlay', 'ovTitle',
      'ovPause', 'ovOver', 'finalStats', 'hud', 'msg', 'cutin', 'cutinText',
      'cutinKanji', 'feverBadge', 'reachBadge', 'cbTop', 'cbBot',
      'grade', 'best', 'toasts', 'demoBadge', 'demoStat',
      'btnStart', 'btnDemo', 'btnRetry', 'btnTitle2', 'tPause',
      'ovSettings', 'setList', 'btnSettings', 'btnSettings2', 'btnQuit', 'btnRestart',
      'ovMusic', 'musList', 'btnMusic', 'btnMusicBack', 'btnSettingsBack',
      'rushBadge', 'rushVal', 'ovHelp', 'btnHelp', 'btnHelpBack',
      'ovKeys', 'keyList', 'btnKeysBack']) {
      dom[id] = document.getElementById(id);
    }
    try {
      bestScore = parseInt(localStorage.getItem('tn-best') || '0', 10) || 0;
      persistAch = new Set(JSON.parse(localStorage.getItem('tn-ach') || '[]'));
      if (localStorage.getItem('tn-mute') === '1') Audio().setMuted(true);
    } catch (e) { }
    loadSettings();
    loadKeys();
    if (dom.best) dom.best.textContent = bestScore.toLocaleString();
    if (params.fx != null) { fxLevel = params.fx | 0; FX().setIntensity(fxLevel); }
    window.addEventListener('keydown', onKeyDown, { passive: false });
    window.addEventListener('keyup', onKeyUp);
    initTouch();
    if (params.settings) setTimeout(openSettings, 50);   // dev/screenshot aid
    if (params.keys) setTimeout(() => { openSettings(); openKeys(); }, 50);
    if (params.music) setTimeout(openJukebox, 50);
    if (params.help) setTimeout(openHelp, 50);
    window.addEventListener('pointerdown', ensureTitleMusic);
    window.addEventListener('click', ensureTitleMusic);   // browsers that only grant audio on release
    // best-effort autoplay: browsers normally demand a gesture first, but
    // when the policy allows it (e.g. returning visitors with high media
    // engagement), the title BGM starts the moment the page opens
    setTimeout(() => {
      Audio().resume();
      setTimeout(() => { if (Audio().running()) ensureTitleMusic(); }, 350);
    }, 250);
    window.addEventListener('blur', () => { if (G.mode === 'playing') G.pause(true); });
    document.addEventListener('visibilitychange', () => {
      Audio().setHidden(document.hidden);   // hard-mute: no stray voices off-tab
      if (document.hidden && G.mode === 'playing') G.pause(true);
    });
    showOverlay('title');
  };

  function showOverlay(which) {
    dom.overlay.className = which ? 'show ' + which : '';
    dom.ovTitle.style.display = which === 'title' ? '' : 'none';
    dom.ovPause.style.display = which === 'pause' ? '' : 'none';
    dom.ovOver.style.display = which === 'over' ? '' : 'none';
    if (dom.ovSettings) dom.ovSettings.style.display = which === 'settings' ? '' : 'none';
    if (dom.ovMusic) dom.ovMusic.style.display = which === 'music' ? '' : 'none';
    if (dom.ovHelp) dom.ovHelp.style.display = which === 'help' ? '' : 'none';
    if (dom.ovKeys) dom.ovKeys.style.display = which === 'keys' ? '' : 'none';
    if (dom.tPause) dom.tPause.classList.toggle('on', !which);
  }

  function flashMsg(text) {
    dom.msg.textContent = text;
    dom.msg.classList.remove('pop'); void dom.msg.offsetWidth;
    dom.msg.classList.add('pop');
  }

  // title screen music: the continue loop, started on the first gesture
  // (browsers forbid audio before user input)
  let titleMusicOn = false, titleMusicPending = false;
  function ensureTitleMusic() {
    if (titleMusicOn || G.mode !== 'title') return;
    // EVERY gesture context must retry the unlock: pointerdown may be denied
    // while the same tap's click is granted — without this line the click
    // did nothing and the music only woke on the SECOND tap
    Audio().resume();
    if (titleMusicPending) return;   // a poller is already waiting to start playback
    titleMusicPending = true;
    Audio().resumeThen(() => {
      titleMusicPending = false;
      if (titleMusicOn) return;
      titleMusicOn = true;
      if (G.mode === 'title') Audio().startOverMusic();
    });
    setTimeout(() => { titleMusicPending = false; }, 2100);   // denied → retry next gesture
  }

  // pachinko-style full-screen cut-in banner
  function cutin(text, kanji, cls) {
    dom.cutinText.textContent = text;
    dom.cutinKanji.textContent = kanji || '';
    dom.cutin.className = ''; void dom.cutin.offsetWidth;
    dom.cutin.className = 'run ' + cls;
    // 「2連テトリス!!」等が縦画面で見切れないよう、はみ出す分だけ縮める
    // (フォントは大きいまま、画面に入り切る最大サイズで出す)
    dom.cutinText.style.fontSize = '';
    const maxW = window.innerWidth * 0.94;
    const w = dom.cutinText.scrollWidth;
    if (w > maxW) {
      const base = parseFloat(getComputedStyle(dom.cutinText).fontSize);
      dom.cutinText.style.fontSize = Math.max(24, base * maxW / w) + 'px';
    }
    if (cutinTimer) clearTimeout(cutinTimer);
    cutinTimer = setTimeout(() => { dom.cutin.className = ''; }, 950);
  }

  function setFever(on) {
    if (fever === on) return;
    fever = on;
    FX().feverTarget = on ? 1 : 0;
    Audio().setFever(on);
    dom.feverBadge.classList.toggle('show', on);
    if (on) {
      Audio().sfx.fever(true);
      cutin('FEVER TIME', '祭', 'rainbow big');
    }
  }

  function setAlarm(on) {
    if (alarm === on) return;
    alarm = on;
    FX().alarmTarget = on ? 1 : 0;
    Audio().setAlarm(on);
  }

  // ============ pachinko REACH system ============
  // The board is simulated to detect that a jackpot move is one piece away,
  // then the game teases it (spotlight, drumroll, cinema bars) before payoff.

  // would a vertical I dropped in column x clear 4 lines?
  function simIDrop(board, x) {
    let h = 0;
    for (let y = 23; y >= 0; y--) { if (board[y * 10 + x]) { h = y + 1; break; } }
    if (h > 19) return 0;
    let cleared = 0;
    for (let y = h; y < h + 4; y++) {
      let full = true;
      for (let xx = 0; xx < 10; xx++) {
        if (xx === x) continue;
        if (!board[y * 10 + xx]) { full = false; break; }
      }
      if (full) cleared++;
    }
    return cleared;
  }

  // pachinko lamp grammar: how close is the winning I piece?
  function iProximity() {
    const s = G.s;
    if ((s.active && s.active.t === 'I') || s.hold === 'I') return 3; // 激アツ
    const qi = s.queue.slice(0, 5).indexOf('I');
    if (qi >= 0 && qi <= 1) return 2;                                 // REACH
    return 1;                                                          // CHANCE
  }

  // can any near-future piece finish a perfect clear right now?
  const pcClone = new Uint8Array(240);
  function pcReachExists() {
    const C = Core();
    const s = G.s;
    let filled = 0;
    for (let i = 0; i < 200; i++) if (s.board[i]) filled++;
    if (filled === 0 || filled > 16) return false;
    const cand = new Set();
    if (s.active) cand.add(s.active.t);
    if (s.hold) cand.add(s.hold);
    for (const t of s.queue.slice(0, 2)) cand.add(t);
    for (const t of cand) {
      const half = (t === 'I' || t === 'O') ? 0.5 : 0;
      for (let rot = 0; rot < 4; rot++) {
        for (let xi = -2; xi <= 11; xi++) {
          const cx = xi + half;
          if (C.collides(s.board, C.cellsOf(t, rot, cx, 21))) continue;
          let y = 21;
          while (!C.collides(s.board, C.cellsOf(t, rot, cx, y - 1))) y--;
          pcClone.set(s.board.subarray(0, 240));
          for (const c of C.cellsOf(t, rot, cx, y)) {
            if (c[1] < 24) pcClone[c[1] * 10 + c[0]] = 1;
          }
          // PC ⟺ every row is now either full or empty (and one is full)
          let ok = true, sawFull = false;
          for (let ry = 0; ry < 24 && ok; ry++) {
            let full = true, empty = true;
            for (let x2 = 0; x2 < 10; x2++) {
              if (pcClone[ry * 10 + x2]) empty = false; else full = false;
            }
            if (full) sawFull = true;
            else if (!empty) ok = false;
          }
          if (ok && sawFull) return true;
        }
      }
    }
    return false;
  }

  function computeReach() {
    const s = G.s;
    if (!s || s.over || G.mode !== 'playing') return null;
    if (pcReachExists()) return { kind: 'pc', col: -1, tier: 3 };
    for (let x = 0; x < 10; x++) {
      if (simIDrop(s.board, x) >= 4) return { kind: 'tetris', col: x, tier: iProximity() };
    }
    return null;
  }

  // cinema bars are animated by the game loop itself (no CSS transition —
  // deterministic in every environment including the screenshot harness)
  let cineTarget = 0, cineH = 0;
  function setCinebars(on) {
    cineTarget = on ? 1 : 0;
  }
  function updateCinebars(dtReal) {
    if (Math.abs(cineH - cineTarget) < 0.003) {
      if (cineH !== cineTarget) {
        cineH = cineTarget;
        const h = (cineH * 6.5).toFixed(2) + 'vh';
        dom.cbTop.style.height = h; dom.cbBot.style.height = h;
      }
      return;
    }
    cineH += (cineTarget - cineH) * Math.min(1, dtReal * 9);
    const h = (cineH * 6.5).toFixed(2) + 'vh';
    dom.cbTop.style.height = h; dom.cbBot.style.height = h;
  }

  function clearReachDom() {
    dom.reachBadge.className = '';
    setCinebars(false);
  }

  function updateReach() {
    const old = reach;
    reach = computeReach();
    G.reach = reach;
    const tier = reach ? reach.tier : 0;
    const oldTier = old ? old.tier : 0;
    if (reach && (!old || old.kind !== reach.kind || tier > oldTier)) {
      Audio().setReach(tier);
      Audio().sfx.reach(tier);
      dom.reachBadge.textContent =
        reach.kind === 'pc' ? 'PERFECT CHANCE' : (tier >= 3 ? '激アツ' : tier >= 2 ? 'REACH' : 'CHANCE');
      dom.reachBadge.className = 'show tier' + tier;
      setCinebars(tier >= 2);
      if (tier >= 3) FX().doGlitch(0.3);
    } else if (reach && tier !== oldTier) {
      Audio().setReach(tier);
      dom.reachBadge.className = 'show tier' + tier;
      setCinebars(tier >= 2);
    } else if (!reach && old) {
      Audio().setReach(0);
      if (oldTier >= 2 && !justJackpot) Audio().sfx.reachBreak();
      clearReachDom();
    }
    justJackpot = false;
    drawNext();
  }

  // ---------------- game flow ----------------
  G.start = function (prep, instant) {
    const C = Core();
    const seed = G.params.seed != null ? G.params.seed : (Math.random() * 1e9) | 0;
    G.s = C.newGame(seed);
    FX().reset();
    FX().setIntensity(fxLevel);
    Pt().reset();
    gravAcc = 0; lockTimer = 0; areTimer = 0; pendingSpawn = false;
    soft = false; activeDir = 0; playTime = 0; overTimer = 0;
    bufRot = 0; bufHold = false;
    danger = false; displayScore = 0; scriptT = 0; script = [];
    rainAcc = 0; tickAcc = 0;
    stats = { maxCombo: 0, tspins: 0, tetrises: 0, pcs: 0, maxB2b: 0 };
    fever = false; alarm = false;
    reach = null; G.reach = null; justJackpot = false; milestone = 25000;
    demoAuto = false; demoQueue = []; demoSoftT = 0;
    demoAct = 'tetris'; demoActP = 0; demoRecovering = false; demoRecoverN = 0;
    if (dom.demoBadge) dom.demoBadge.classList.remove('show');
    recordBroken = false; gradeIdx = -1; runAch.clear();
    tetrisChain = 0; lastDiffTetris = false;
    rushT = 0; nearBestOn = false;
    if (dom.rushBadge) dom.rushBadge.classList.remove('show');
    if (dom.best) dom.best.classList.remove('near');
    toastQueue = []; toastT = 0;
    if (dom.toasts) dom.toasts.innerHTML = '';
    Audio().setPaused(false);   // R from pause: restore music volume too
    document.body.classList.remove('record');
    if (dom.grade) dom.grade.textContent = '—';
    if (dom.best) dom.best.textContent = bestScore.toLocaleString();
    Audio().setFever(false); Audio().setAlarm(false); Audio().setReach(0);
    dom.feverBadge.classList.remove('show');
    dom.cutin.className = '';
    clearReachDom();
    if (prep) prep(G.s);
    document.body.classList.remove('danger');
    G.mode = 'playing';
    showOverlay(null);
    Audio().resume();
    Audio().setDanger(0);
    if (instant) {
      Audio().startMusic(G.s.level);
      spawnPiece();
    } else {
      startIntro();
    }
    updateStats(true);
    drawHold(); drawNext();
  };

  // READY → GO round intro: full-screen cutins, detonation on GO, and the
  // FIRST PIECE + music beat 1 both land on the GO impact. Extracted so a
  // pause during the intro can cancel and replay it cleanly.
  let introActive = false, introInterrupted = false;
  function startIntro() {
    introActive = true;
    areTimer = 1.65; pendingSpawn = true;
    {
      Audio().startMusic(G.s.level, 1.69);   // hard-cuts the old context FIRST
      Audio().sfx.gameStart(1.65);           // …then the 溜め schedules cleanly
      cutin('READY', '準', 'purple');
      FX().launchOn(1.65);   // roller-coaster pull: the frame accelerates outward
      FX().schedule(0.7, () => FX().doGlitch(0.25));
      FX().schedule(1.1, () => FX().doGlitch(0.35));
      // READY の帯が消えた隙に GO カットインを不可視でラスタライズしておく
      // (初表示の巨大文字+フィルタ描画が1フレーム落として音声より遅れるため)
      FX().schedule(1.15, () => {
        if (dom.cutin.className) return;   // READY がまだ出ているなら触らない
        dom.cutinText.textContent = 'GO!!';
        dom.cutinKanji.textContent = '始';
        dom.cutin.className = 'warm rainbow mega';
      });
      FX().schedule(1.55, () => {
        if (/\bwarm\b/.test(dom.cutin.className)) dom.cutin.className = '';
      });
      FX().schedule(1.4, () => FX().doGlitch(0.5));
      FX().schedule(1.65, () => {
        FX().launchOff();
        cutin('GO!!', '始', 'rainbow mega');
        FX().doGlitch(1.2);
        FX().doFlash(1, 0.95, 0.6, 0.45, 5);
        FX().wave(0, 10, 0.9);
        FX().doBurst(0, 10, 0.8);
        FX().zoom(0.7);
        FX().shake(0.8);
        FX().orbitKick(0.9);
        FX().doGlitch(0.4);
        FX().slash([0.3, 0.9, 1], 3);
        Pt().goldRain(120);
        FX().firework(-7, 7, [0.2, 0.9, 1]);
        FX().firework(7, 7, [1, 0.85, 0.3]);
      });
      // stuttering glitch decay after the GO hit
      FX().schedule(1.83, () => FX().doGlitch(0.7));
      FX().schedule(2.0, () => FX().doGlitch(0.45));
      pendingSpawn = true;
      areTimer = 1.65;
    }
  }

  G.pause = function (on) {
    if (on && G.mode === 'playing') {
      G.mode = 'paused'; showOverlay('pause'); Audio().setPaused(true);
      held = {}; activeDir = 0; soft = false; dasT = 0; arrT = 0;
      bufRot = 0; bufHold = false;
      if (introActive && pendingSpawn) {
        // freeze mid-READY is messy — cancel the whole opener and replay it
        // from zero on resume, perfectly resynced
        FX().clearSchedules();
        FX().launchOff();
        Audio().stopMusic();
        dom.cutin.className = '';
        introInterrupted = true;
      }
    } else if (!on && G.mode === 'paused') {
      G.mode = 'playing'; showOverlay(null); Audio().setPaused(false);
      if (introInterrupted) { introInterrupted = false; startIntro(); }
    }
  };

  function spawnPiece(force) {
    introActive = false;
    const C = Core();
    const ok = C.spawn(G.s, force);
    if (!ok) { gameOver(); return; }
    const a = G.s.active;
    FX().onEvent({ kind: 'spawn', cells: C.cellsOf(a.t, a.rot, a.x, a.y), colorId: C.ID[a.t] });
    if (a.gold) {
      Audio().sfx.goldenSpawn();
      FX().popup('GOLDEN MINO!!', { y: 17.6, size: 1.0, style: 'gold', life: 1.3, delay: 0.05 });
      FX().doFlash(1, 0.85, 0.3, 0.12, 6);
    }
    gravAcc = 0; lockTimer = 0; G.lockRatio = 0;
    applyCarriedInput();
    updateReach();
  }

  // Modern-Tetris input inertia: keys still held when a piece spawns carry
  // straight into it — fully-charged DAS (instant auto-shift), held soft
  // drop, IRS (rotation applied at spawn) and IHS (hold at spawn). Makes the
  // READY→GO opener and same-direction placement streams feel seamless.
  function applyCarriedInput() {
    if (demoAuto || !G.s || !G.s.active) return;
    const l = actHeld('left'), r = actHeld('right');
    if (l && !r) activeDir = -1;
    else if (r && !l) activeDir = 1;
    else if (!l && !r) activeDir = 0;
    if (activeDir !== 0) { dasT = DAS; arrT = 0; moveDir(activeDir); }
    soft = actHeld('soft');
    if (actHeld('cw')) rotate(1);
    else if (actHeld('ccw')) rotate(-1);
    else if (actHeld('flip')) rotate(2);
    else if (bufRot) rotate(bufRot);   // buffered tap from during the delay
    if (actHeld('hold') || bufHold) holdPiece();
    bufRot = 0; bufHold = false;
  }

  function gameOver() {
    const C = Core();
    const s = G.s;
    if (!demoAuto && s.score > bestScore) {
      bestScore = s.score;
      try { localStorage.setItem('tn-best', String(bestScore)); } catch (e) { }
    }
    Audio().stopMusic();
    Audio().sfx.gameover();
    Audio().setDanger(0);
    setFever(false);
    setAlarm(false);
    Audio().setReach(0);
    reach = null; G.reach = null;
    clearReachDom();
    const cells = [];
    for (let y = 0; y < 24; y++) {
      for (let x = 0; x < 10; x++) {
        const id = s.board[y * 10 + x];
        if (id) cells.push({ x, y, id });
      }
    }
    s.board.fill(0);
    s.active = null;
    FX().onEvent({ kind: 'gameover', cells });
    G.mode = 'overAnim';
    overTimer = 2.4;
  }

  // ---------------- actions ----------------
  function grounded() { return Core().grounded(G.s); }

  function onGroundAction() {
    if (grounded() && lockTimer > 0 && G.s.active.resets < lockResets(G.s.level)) {
      G.s.active.resets++;
      lockTimer = 0;
    }
  }

  function moveDir(dir) {
    if (!G.s.active) return false;
    if (Core().tryMove(G.s, dir, 0)) {
      Audio().sfx.move((G.s.active.x - 4.5) / 6.5);
      FX().onEvent({ kind: 'move', dir });
      onGroundAction();
      return true;
    }
    return false;
  }

  function rotate(dir) {
    if (!G.s.active) return;
    const a = G.s.active;
    const r = Core().tryRotate(G.s, dir);
    if (r) {
      Audio().sfx.rotate((a.x - 4.5) / 6.5);
      FX().onEvent({ kind: 'rotate', cx: a.x, cy: a.y });
      onGroundAction();
    } else {
      Audio().sfx.rotateFail();
    }
  }

  function hardDrop() {
    const C = Core();
    const s = G.s;
    if (!s.active || pendingSpawn) return;
    const a = s.active;
    const startCells = C.cellsOf(a.t, a.rot, a.x, a.y);
    const d = C.hardDrop(s);
    const cells = C.cellsOf(a.t, a.rot, a.x, a.y);
    const set = new Set(cells.map(c => c[0] + ',' + c[1]));
    const bottomCells = cells.filter(c => !set.has(c[0] + ',' + (c[1] - 1)));
    let dropX = 0;
    for (const c of cells) dropX += c[0];
    Audio().sfx.drop(d, (dropX / 4 - 4.5) / 6.5);
    FX().onEvent({ kind: 'harddrop', dist: d, startCells, cells, bottomCells, colorId: C.ID[a.t] });
    lockNow();
  }

  function holdPiece() {
    const C = Core();
    const s = G.s;
    if (!s.active || s.holdUsed || pendingSpawn) return;
    const a = s.active;
    const cells = C.cellsOf(a.t, a.rot, a.x, a.y);
    const colorId = C.ID[a.t];
    if (C.swapHold(s)) {
      Audio().sfx.hold();
      FX().onEvent({ kind: 'hold', cells, colorId });
      gravAcc = 0; lockTimer = 0; G.lockRatio = 0;
      drawHold();
      updateReach();
    }
  }

  function lockNow() {
    const C = Core();
    const ev = C.lock(G.s);
    lockTimer = 0; G.lockRatio = 0;

    // consecutive-TETRIS chain (for honest 連チャン wording: a T-Spin keeps
    // B2B alive but is not a "N連テトリス")
    if (ev.lines === 4) {
      tetrisChain = (ev.b2bBonus && lastDiffTetris) ? tetrisChain + 1 : 1;
      lastDiffTetris = true;
    } else if (ev.tspin !== 'none' && ev.lines > 0) {
      lastDiffTetris = false;
    } else if (ev.lines > 0) {
      tetrisChain = 0; lastDiffTetris = false;
    }

    // audio
    const chain = ev.b2bBonus ? ev.b2b : 0;
    if (ev.pc) Audio().sfx.pc();
    else if (ev.tspin !== 'none' && ev.lines > 0) Audio().sfx.tspin(ev.lines, chain);
    else if (ev.lines === 4) Audio().sfx.tetris(chain);
    else if (ev.lines > 0) Audio().sfx.clear(ev.lines);
    else if (ev.tspin !== 'none') Audio().sfx.tspin(0);
    else {
      let lx = 0;
      for (const c of ev.cells) lx += c[0];
      Audio().sfx.lock((lx / 4 - 4.5) / 6.5);
    }
    if (ev.b2bBonus) setTimeout(() => Audio().sfx.b2b(ev.b2b), 130);
    if (ev.combo >= 1) Audio().sfx.combo(ev.combo);
    if (ev.levelUp) {
      Audio().sfx.levelup(ev.level);
      Audio().setMusicLevel(ev.level);
      if (ev.level === 21) {
        cutin('MASTER PHASE', '極', 'purple');
        toast('MASTER PHASE: ロック猶予が縮み始める', false);
        FX().doGlitch(0.5);
      } else if (ev.level === 31) {
        cutin('GRAND MASTER', '神', 'rainbow');
        toast('GRAND MASTER: ロック猶予がさらに縮む', false);
        FX().doGlitch(0.9);
        Pt().goldRain(150);
      }
    }

    // pachinko cut-in for headline events; a called REACH pays out as JACKPOT
    const isJackpot = ev.lines === 4 && reach && reach.kind === 'tetris';
    if (ev.pc) cutin('PERFECT CLEAR', '極', 'rainbow big');
    else if (ev.lines === 4 && chain >= 2) {
      // 連チャン display outranks the generic JACKPOT banner
      cutin(tetrisChain >= 2 ? tetrisChain + '連 TETRIS' : 'B2B TETRIS',
        (tetrisChain >= 4 ? '神' : '連'), 'gold big');
    } else if (isJackpot) cutin('JACKPOT', '当', 'gold big');
    else if (ev.tspin === 'full' && ev.lines >= 2) {
      cutin('T-SPIN ' + ['', '', 'DOUBLE', 'TRIPLE'][ev.lines], '回', 'purple');
    } else if (ev.lines === 4) cutin('TETRIS', '轟', 'cyan');
    if (isJackpot || ev.pc) {
      justJackpot = true;
      if (rushT <= 0) {
        rushT = 20;
        Audio().sfx.rushStart();
        if (dom.rushBadge) dom.rushBadge.classList.add('show');
        FX().schedule(0.6, () => FX().popup('RUSH TIME ×1.5', { y: 14.2, size: 1.3, style: 'gold', life: 1.6 }));
      } else {
        rushT = Math.min(30, rushT + 10);
      }
      Audio().sfx.jackpot();
      if (chain < 2) FX().schedule(0.5, () => FX().popup('JACKPOT!!', { y: 17.4, size: 1.1, style: 'gold', life: 1.5 }));
      Pt().confetti(280);
      FX().doFlash(1, 0.8, 0.25, 0.3, 5);
    }

    // behavioral-economics mix: fixed milestone payouts on top of variable wins
    while (G.s.score >= milestone) {
      Audio().sfx.bonus();
      FX().popup('BONUS', { y: 7.2, size: 0.85, style: 'gold', life: 0.9 });
      FX().doFlash(1, 0.85, 0.3, 0.1);
      milestone += 25000;
    }

    // stats
    if (ev.combo > stats.maxCombo) stats.maxCombo = ev.combo;
    if (ev.b2b > stats.maxB2b) stats.maxB2b = ev.b2b;
    if (ev.tspin !== 'none' && ev.lines > 0) stats.tspins++;
    if (ev.lines === 4) stats.tetrises++;
    if (ev.pc) stats.pcs++;

    FX().onEvent({ kind: 'lock', ev });
    updateStats();
    checkAch(ev);
    // GOLDEN payout (score already doubled in core)
    if (ev.golden) {
      Audio().sfx.goldenClear();
      Pt().goldRain(160);
      FX().popup('GOLD ×2!!', { y: 15.6, size: 1.5, style: 'gold', life: 1.7, delay: 0.15 });
      FX().doFlash(1, 0.85, 0.3, 0.22, 5);
    }
    // RUSH TIME: multiplier window opened by a JACKPOT, extended by tetrises
    if (rushT > 0 && ev.points > 0) {
      const bonus = Math.round(ev.points * 0.5);
      G.s.score += bonus;
      FX().popup('+' + bonus.toLocaleString() + ' RUSH', { y: 8.2, size: 0.7, style: 'gold', life: 1.1, delay: 0.3, vy: 1.2 });
      if (ev.lines === 4) {
        rushT = Math.min(30, rushT + 10);
        FX().popup('RUSH延長!!', { y: 16.8, size: 0.95, style: 'gold', life: 1.2, delay: 0.4 });
      }
    }

    if (G.s.over) { gameOver(); return; }
    pendingSpawn = true;
    const bigClear = ev.lines === 4 || (ev.tspin !== 'none' && ev.lines >= 2) || ev.pc || ev.golden;
    areTimer = ev.lines > 0 ? (bigClear ? 0.7 : 0.4) : ARE;

    // fever mode: hot combo or B2B streak
    setFever(G.s.combo >= 4 || G.s.b2b >= 4);

    // danger / alarm state
    const h = C.stackHeight(G.s);
    if (!danger && h >= 14) {
      danger = true;
      FX().onEvent({ kind: 'danger', on: true });
      Audio().setDanger(1);
      document.body.classList.add('danger');
      flashMsg('⚠ DRIFT PHONK MODE');
    } else if (danger && h < 12) {
      danger = false;
      FX().onEvent({ kind: 'danger', on: false });
      Audio().setDanger(0);
      document.body.classList.remove('danger');
      // 生還: coming back from the brink is its own dopamine hit
      Audio().sfx.recover();
      FX().popup('SURVIVED!!', { y: 14.5, size: 1.2, style: 'cyan', life: 1.2, delay: 0.1 });
      Pt().burst(0, 12, [0.4, 1, 0.7], 30, 9, { life: 1 });
      FX().doFlash(0.5, 1, 0.8, 0.15, 6);
      toast('危機回避!', false);
    }
    setAlarm(h >= 17);
  }

  // ---------------- settings ----------------
  const SET_DEF = [
    { id: 'mv', label: 'マスター音量', type: 'pct', def: 10 },
    { id: 'bv', label: 'BGM音量', type: 'pct', def: 10 },
    { id: 'sv', label: '効果音量', type: 'pct', def: 10 },
    { id: 'voice', label: '実況ボイス', type: 'onoff', def: 1 },
    { id: 'fx', label: '演出強度', type: 'list', opts: ['MINIMAL', 'LOW', 'HIGH', 'ULTRA'], def: 3 },
    { id: 'shake', label: '画面の揺れ', type: 'pct', def: 10 },
    { id: 'photo', label: '低刺激モード(点滅を抑える)', type: 'onoff', def: 0 },
    { id: 'ghost', label: 'ゴーストピース(落下位置の表示)', type: 'onoff', def: 1 },
    { id: 'speed', label: '横移動の速さ', type: 'list', opts: ['ゆったり', '標準', 'キビキビ'], def: 1 },
    { id: 'keys', label: 'キー設定(操作キーの変更)', type: 'sub' },
    { id: 'reset', label: '⚠ 記録の初期化(ベスト・実績が消えます)', type: 'action' },
  ];
  let setVals = {}, setSel = 0, settingsOpen = false, setReturn = 'title', resetArmed = false;

  function loadSettings() {
    try { setVals = JSON.parse(localStorage.getItem('tn-set') || '{}') || {}; } catch (e) { setVals = {}; }
    // migrate the pre-settings FX key once
    try {
      const fx = localStorage.getItem('tn-fx');
      if (fx != null && setVals.fx == null) setVals.fx = parseInt(fx, 10) || 0;
    } catch (e) { }
    // phones: OS-level TTS ducks ALL other audio around each utterance
    // (the "BGM goes quiet around READY→GO" report) — announcer defaults
    // OFF on touch devices
    const touchLike = (window.matchMedia && matchMedia('(pointer: coarse)').matches) ||
      (navigator.maxTouchPoints || 0) > 0;
    if (setVals.voice == null && touchLike) setVals.voice = 0;
    for (const d of SET_DEF) if (d.type !== 'action' && setVals[d.id] == null) setVals[d.id] = d.def;
    applySettings();
  }
  function saveSettings() { try { localStorage.setItem('tn-set', JSON.stringify(setVals)); } catch (e) { } }
  function applySettings() {
    Audio().setVolumes({ m: setVals.mv / 10, b: setVals.bv / 10, s: setVals.sv / 10 });
    Audio().voiceOn = !!setVals.voice;
    fxLevel = setVals.fx | 0;
    FX().setIntensity(fxLevel);
    FX().shakeScale = setVals.shake / 10;
    FX().photoSafe = !!setVals.photo;
    G.showGhost = !!setVals.ghost;
    setHandling(setVals.speed | 0);
  }
  function setDisplay(d) {
    if (d.type === 'pct') return (setVals[d.id] * 10) + '%';
    if (d.type === 'onoff') return setVals[d.id] ? 'ON' : 'OFF';
    if (d.type === 'list') return d.opts[setVals[d.id]] || d.opts[0];
    if (d.type === 'sub') return '開く ›';
    return resetArmed ? 'もう一度押すと消えます!' : '2回押しで実行';
  }
  function buildSettingsDom() {
    if (!dom.setList || dom.setList.childElementCount) return;
    SET_DEF.forEach((d, i) => {
      const row = document.createElement('div');
      row.className = d.type === 'action' ? 'srow danger' : 'srow';
      if (d.id === 'keys') row.classList.add('kbonly');   // pointless without a keyboard
      if (d.type === 'sub') row.classList.add('subrow');  // navigation row, not a value row
      row.innerHTML = '<span class="slabel">' + d.label + '</span>' +
        (d.type === 'action' || d.type === 'sub'
          ? '<span class="sctrl"><b class="sval" id="sv_' + d.id + '">実行</b></span>'
          : '<span class="sctrl"><span class="sarr" data-d="-1">◀</span><b class="sval" id="sv_' + d.id + '"></b><span class="sarr" data-d="1">▶</span></span>');
      row.addEventListener('click', (e) => {
        if (setSel !== i) { setSel = i; resetArmed = false; }
        const arr = e.target.closest('.sarr');
        settingAdjust(arr ? parseInt(arr.dataset.d, 10) : 1);
        renderSettings();
      });
      dom.setList.appendChild(row);
    });
  }
  function renderSettings() {
    SET_DEF.forEach((d, i) => {
      const el = document.getElementById('sv_' + d.id);
      if (el) el.textContent = setDisplay(d);
      const row = dom.setList.children[i];
      if (row) row.classList.toggle('sel', i === setSel);
    });
  }
  function settingAdjust(dir) {
    const d = SET_DEF[setSel];
    Audio().resume();
    if (d.type === 'sub') { openKeys(); return; }
    if (d.type === 'action') {
      if (!resetArmed) resetArmed = true;
      else {
        resetArmed = false;
        try { localStorage.removeItem('tn-best'); localStorage.removeItem('tn-ach'); } catch (e) { }
        bestScore = 0; persistAch.clear();
        if (dom.best) dom.best.textContent = '0';
        toast('記録をリセットしました', false);
      }
      Audio().sfx.ui();
      return;
    }
    resetArmed = false;
    const max = d.type === 'pct' ? 10 : d.type === 'onoff' ? 1 : d.opts.length - 1;
    let v = (setVals[d.id] | 0) + dir;
    if (d.type === 'pct') v = Math.max(0, Math.min(max, v));
    else v = (v + max + 1) % (max + 1);   // toggles/lists wrap around
    setVals[d.id] = v;
    applySettings(); saveSettings();
    Audio().sfx.ui();
  }
  function openSettings() {
    if (settingsOpen || (G.mode !== 'title' && G.mode !== 'paused')) return;
    settingsOpen = true; resetArmed = false;
    setReturn = G.mode === 'paused' ? 'pause' : 'title';
    buildSettingsDom(); renderSettings();
    showOverlay('settings');
    Audio().sfx.ui();
  }
  function closeSettings() {
    settingsOpen = false;
    saveSettings();
    showOverlay(setReturn);
  }

  // ---------------- key bindings (キー設定) ----------------
  // Each gameplay action has two rebindable slots. System keys (pause,
  // restart, mute, …) stay fixed so a bad config can never lock the player out.
  const KEY_ACTIONS = [
    { id: 'left', label: '左に移動' },
    { id: 'right', label: '右に移動' },
    { id: 'soft', label: 'ソフトドロップ' },
    { id: 'hard', label: 'ハードドロップ' },
    { id: 'cw', label: '右回転' },
    { id: 'ccw', label: '左回転' },
    { id: 'flip', label: '180°回転' },
    { id: 'hold', label: 'ホールド' },
  ];
  // defaults = the original fixed mapping, in full (incl. both Shifts)
  const KEY_DEF = {
    left: ['ArrowLeft'], right: ['ArrowRight'], soft: ['ArrowDown'],
    hard: ['Space'], cw: ['ArrowUp', 'KeyX'], ccw: ['KeyZ'],
    flip: ['KeyA'], hold: ['KeyC', 'ShiftLeft', 'ShiftRight'],
  };
  const KEY_MAX = 4;   // bindings per action
  const KEY_RESERVED = {
    Escape: 'ポーズ', Enter: '決定', KeyP: 'ポーズ', KeyQ: 'タイトルへ戻る',
    KeyR: 'リスタート', KeyM: 'ミュート', KeyF: '演出強度',
    Backspace: '割り当て解除', Delete: '割り当て解除',
  };
  const KEY_NAMES = {
    ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓',
    Space: 'SPACE', ShiftLeft: '左SHIFT', ShiftRight: '右SHIFT',
    Tab: 'TAB', CapsLock: 'CAPS', Backquote: '`', Minus: '-', Equal: '=',
    BracketLeft: '[', BracketRight: ']', Backslash: '\\', Semicolon: ';',
    Quote: "'", Comma: ',', Period: '.', Slash: '/', IntlRo: '\\(ろ)', IntlYen: '¥',
  };
  let keyBinds = {}, keyMap = {};
  let keysOpen = false, keySel = 0, keySlot = 0, keyCapturing = false, keyResetArmed = false;

  function keyName(code) {
    if (!code) return '—';
    if (KEY_NAMES[code]) return KEY_NAMES[code];
    if (code.startsWith('Key')) return code.slice(3);
    if (code.startsWith('Digit')) return code.slice(5);
    if (code.startsWith('Numpad')) return 'テンキー' + code.slice(6);
    return code;
  }
  function buildKeyMap() {
    keyMap = {};
    for (const a of KEY_ACTIONS) {
      for (const c of keyBinds[a.id]) if (c) keyMap[c] = a.id;
    }
    const p = new Set(['ArrowLeft', 'ArrowRight', 'ArrowDown', 'ArrowUp', 'Space',
      'ShiftLeft', 'ShiftRight']);
    for (const c in keyMap) p.add(c);
    PREVENT = [...p];
    renderTitleControls();
  }
  function titleKeyLabel(codes) {
    const both = codes.includes('ShiftLeft') && codes.includes('ShiftRight');
    const names = [];
    for (const c of codes) {
      const n = (both && (c === 'ShiftLeft' || c === 'ShiftRight')) ? 'SHIFT' : keyName(c);
      if (!names.includes(n)) names.push(n);
    }
    return names.join(' / ');
  }
  // the title-screen controls list always mirrors the current bindings
  function renderTitleControls() {
    const el = dom.ovTitle && dom.ovTitle.querySelector('.controls');
    if (!el) return;
    const rows = [];
    for (const a of KEY_ACTIONS) rows.push([titleKeyLabel(keyBinds[a.id]), a.label]);
    // demo/settings/sound-test/help keys already sit on their buttons below
    rows.push(['ESC / P', 'ポーズ'], ['M', 'ミュート'],
      ['R', 'リスタート'], ['F', '演出強度']);
    el.innerHTML = rows.map(r =>
      '<div><b>' + r[0] + '</b><span>' + r[1] + '</span></div>').join('');
  }
  function actHeld(a) { return keyBinds[a].some(c => c && held[c]); }
  function loadKeys() {
    let raw = {};
    // tn-keys4: earlier schema versions could store partial/gapped mappings
    try { raw = JSON.parse(localStorage.getItem('tn-keys4') || '{}') || {}; } catch (e) { }
    keyBinds = {};
    for (const a of KEY_ACTIONS) {
      let v = Array.isArray(raw[a.id]) ? raw[a.id] : null;
      if (v) v = [...new Set(v.filter(c => typeof c === 'string' && c && !KEY_RESERVED[c]))].slice(0, KEY_MAX);
      keyBinds[a.id] = v || KEY_DEF[a.id].slice();
    }
    // sanitize: a key may only belong to one action (first wins) …
    const taken = new Set();
    for (const a of KEY_ACTIONS) {
      keyBinds[a.id] = keyBinds[a.id].filter(c => !taken.has(c));
      keyBinds[a.id].forEach(c => taken.add(c));
    }
    // … and no action may be left unbound — refill from free default keys
    for (const a of KEY_ACTIONS) {
      if (keyBinds[a.id].length) continue;
      keyBinds[a.id] = KEY_DEF[a.id].filter(c => !taken.has(c));
      if (!keyBinds[a.id].length) keyBinds[a.id] = KEY_DEF[a.id].slice();   // last resort
      keyBinds[a.id].forEach(c => taken.add(c));
    }
    buildKeyMap();
  }
  function saveKeys() { try { localStorage.setItem('tn-keys4', JSON.stringify(keyBinds)); } catch (e) { } }

  function keyRowCount() { return KEY_ACTIONS.length + 1; }   // +1 = default-restore row
  function keyChipCount(id) {   // bound keys + the「+」chip while below the cap
    const n = keyBinds[id].length;
    return n < KEY_MAX ? n + 1 : n;
  }
  function buildKeysDom() {
    if (!dom.keyList || dom.keyList.childElementCount) return;
    const intro = document.createElement('p');
    intro.className = 'kintro';
    intro.textContent = '変えたい操作のキーをクリック(または ENTER で決定)すると「キー入力待ち」になり、' +
      '次に押したキーがそのまま割り当てられます。「+」で同じ操作に別のキーを追加、' +
      'BackSpace で選んでいる割り当てを削除できます。';
    dom.keyList.appendChild(intro);
    KEY_ACTIONS.forEach((a) => {
      const row = document.createElement('div');
      row.className = 'srow';
      row.innerHTML = '<span class="slabel">' + a.label + '</span><span class="sctrl kctrl"></span>';
      dom.keyList.appendChild(row);
    });
    const rst = document.createElement('div');
    rst.className = 'srow danger';
    rst.innerHTML = '<span class="slabel">⚠ キー設定の初期化(デフォルトに戻す)</span><span class="sctrl"><b class="sval" id="kv_reset"></b></span>';
    rst.addEventListener('click', () => { keySel = KEY_ACTIONS.length; keysResetPress(); renderKeys(); });
    dom.keyList.appendChild(rst);
    // chips are re-rendered per change, so clicks are delegated
    dom.keyList.addEventListener('click', (e) => {
      const chip = e.target.closest('.kslot');
      if (!chip) return;
      keySel = parseInt(chip.dataset.row, 10);
      keySlot = parseInt(chip.dataset.slot, 10);
      keyCapturing = true;
      Audio().sfx.ui();
      renderKeys();
    });
  }
  function renderKeys() {
    KEY_ACTIONS.forEach((a, i) => {
      const row = dom.keyList.children[i + 1];   // children[0] = intro text
      if (!row) return;
      const binds = keyBinds[a.id];
      if (i === keySel) keySlot = Math.max(0, Math.min(keySlot, keyChipCount(a.id) - 1));
      row.classList.toggle('sel', i === keySel);
      let html = '';
      const chip = (s, label, add) => {
        const capHere = keyCapturing && i === keySel && s === keySlot;
        const selHere = !capHere && i === keySel && s === keySlot;
        return '<span class="kslot' + (add ? ' add' : '') + (capHere ? ' cap' : '') +
          (selHere ? ' sel' : '') + '" data-row="' + i + '" data-slot="' + s + '">' +
          (capHere ? 'キー入力待ち…' : label) + '</span>';
      };
      binds.forEach((c, s) => { html += chip(s, keyName(c), false); });
      if (binds.length < KEY_MAX) html += chip(binds.length, '+', true);
      row.querySelector('.kctrl').innerHTML = html;
    });
    const rst = dom.keyList.children[KEY_ACTIONS.length + 1];
    if (rst) rst.classList.toggle('sel', keySel === KEY_ACTIONS.length);
    const rv = document.getElementById('kv_reset');
    if (rv) rv.textContent = keyResetArmed ? 'もう一度押すと戻ります!' : '2回押しで実行';
  }
  function keysResetPress() {
    if (!keyResetArmed) { keyResetArmed = true; Audio().sfx.ui(); return; }
    keyResetArmed = false;
    for (const a of KEY_ACTIONS) keyBinds[a.id] = KEY_DEF[a.id].slice();
    buildKeyMap(); saveKeys();
    toast('キー設定をデフォルトに戻しました', false);
    Audio().sfx.ui();
  }
  function keysRemoveSlot() {
    const arr = keyBinds[KEY_ACTIONS[keySel].id];
    if (keySlot < arr.length) {
      arr.splice(keySlot, 1);
      buildKeyMap(); saveKeys(); Audio().sfx.ui();
    }
    keyCapturing = false;
    renderKeys();
  }
  function keysAssign(code) {
    if (KEY_RESERVED[code]) {
      toast(keyName(code) + ' は「' + KEY_RESERVED[code] + '」用に固定されています', false);
      return;   // stay in capture mode
    }
    const target = KEY_ACTIONS[keySel];
    let stolen = null;
    for (const a of KEY_ACTIONS) {   // a key can only mean one thing
      if (a.id !== target.id && keyBinds[a.id].includes(code)) stolen = a;
      keyBinds[a.id] = keyBinds[a.id].filter(c => c !== code);
    }
    const arr = keyBinds[target.id];
    if (keySlot >= arr.length) { if (arr.length < KEY_MAX) arr.push(code); }
    else arr[keySlot] = code;
    keyCapturing = false;
    // never silently strip a key from another action — say it out loud
    if (stolen) {
      toast('「' + keyName(code) + '」を ' + stolen.label + ' から ' + target.label + ' に付け替えました', false);
      if (!keyBinds[stolen.id].length) toast('⚠ ' + stolen.label + ' のキーが無くなりました', true);
    }
    buildKeyMap(); saveKeys(); renderKeys();
    Audio().sfx.ui();
  }
  function keysKey(code) {
    if (keyCapturing) {
      if (code === 'Escape') { keyCapturing = false; renderKeys(); Audio().sfx.ui(); }
      else if (code === 'Backspace' || code === 'Delete') keysRemoveSlot();
      else keysAssign(code);
      return;
    }
    if (code === 'Escape') { Audio().sfx.ui(); closeKeys(); }
    else if (code === 'ArrowUp') { keySel = (keySel + keyRowCount() - 1) % keyRowCount(); keySlot = 0; keyResetArmed = false; renderKeys(); }
    else if (code === 'ArrowDown') { keySel = (keySel + 1) % keyRowCount(); keySlot = 0; keyResetArmed = false; renderKeys(); }
    else if (code === 'ArrowLeft') { keySlot = Math.max(0, keySlot - 1); renderKeys(); }
    else if (code === 'ArrowRight') {
      if (keySel < KEY_ACTIONS.length) keySlot = Math.min(keyChipCount(KEY_ACTIONS[keySel].id) - 1, keySlot + 1);
      renderKeys();
    } else if (code === 'Enter') {
      if (keySel === KEY_ACTIONS.length) { keysResetPress(); renderKeys(); }
      else { keyCapturing = true; renderKeys(); Audio().sfx.ui(); }
    } else if (code === 'Backspace' || code === 'Delete') {
      if (keySel < KEY_ACTIONS.length) keysRemoveSlot();
    }
  }
  function openKeys() {
    keysOpen = true; keyCapturing = false; keySel = 0; keySlot = 0; keyResetArmed = false;
    buildKeysDom(); renderKeys();
    showOverlay('keys');
    Audio().sfx.ui();
  }
  function closeKeys() {
    keysOpen = false; keyCapturing = false;
    showOverlay(settingsOpen ? 'settings' : setReturn);
    if (settingsOpen) renderSettings();
  }

  // ---------------- help (遊び方) ----------------
  let helpOpen = false;
  function openHelp() {
    if (helpOpen || G.mode !== 'title') return;
    helpOpen = true;
    showOverlay('help');
    Audio().resume(); Audio().sfx.ui();
  }
  function closeHelp() {
    helpOpen = false;
    showOverlay('title');
  }

  // ---------------- sound test (jukebox) ----------------
  const TRACKS = [
    { name: 'タイトル曲(ループ)', hint: 'GAME OVER後にも流れる', play: A2 => { A2.startOverMusic(); } },
    { name: 'ドリフトフォンク(序盤)', hint: 'シンプルな4つ打ち', play: A2 => { A2.startMusic(1, 0.55); } },
    { name: 'ドリフトフォンク(フル編成)', hint: 'サビの全部乗せ', play: A2 => { A2.startMusic(9, 0.55); } },
    { name: 'バイレファンキ(FEVER)', hint: '8小節ごとに転調', play: A2 => { A2.startMusic(9, 0.55); A2.setFever(true); A2.warmGenre(); } },
    { name: 'ハイパーフォンク(危険域)', hint: 'キック連打+サイレン', play: A2 => { A2.startMusic(11, 0.55); A2.setDanger(1); A2.warmGenre(); } },
    { name: '警報フル(危険+アラーム)', hint: 'パトカーのサイレン入り', play: A2 => { A2.startMusic(11, 0.55); A2.setDanger(1); A2.setAlarm(true); A2.warmGenre(); } },
  ];
  let musicOpen = false, musSel = 0, musPlaying = -1;

  function jukeReset() {
    const A2 = Audio();
    A2.setFever(false); A2.setDanger(0); A2.setAlarm(false); A2.setReach(0);
  }
  function jukePlay(i) {
    musPlaying = i;
    jukeReset();
    TRACKS[i].play(Audio());
    Audio().sfx.ui();
    renderJukebox();
  }
  function buildJukeboxDom() {
    if (!dom.musList || dom.musList.childElementCount) return;
    TRACKS.forEach((tr, i) => {
      const row = document.createElement('div');
      row.className = 'srow';
      row.innerHTML = '<span class="slabel">' + tr.name + '</span>' +
        '<span class="sctrl"><span class="shint" id="mus_' + i + '">' + tr.hint + '</span></span>';
      row.addEventListener('click', () => { musSel = i; jukePlay(i); });
      dom.musList.appendChild(row);
    });
  }
  function renderJukebox() {
    TRACKS.forEach((tr, i) => {
      const row = dom.musList.children[i];
      if (row) row.classList.toggle('sel', i === musSel);
      const el = document.getElementById('mus_' + i);
      if (el) {
        el.textContent = i === musPlaying ? '♪ 再生中' : tr.hint;
        el.classList.toggle('on', i === musPlaying);
      }
    });
  }
  function openJukebox() {
    if (musicOpen || G.mode !== 'title') return;
    musicOpen = true;
    ensureTitleMusic();                // J as the very first input: start it now
    musSel = 0;                        // the title loop is what's playing now
    musPlaying = 0;
    buildJukeboxDom(); renderJukebox();
    showOverlay('music');
    Audio().resume(); Audio().sfx.ui();
  }
  function closeJukebox() {
    musicOpen = false;
    jukeReset();
    // if the title loop is already what's playing, let it run — restarting
    // it from bar 1 on every exit sounded unnatural
    if (musPlaying !== 0) Audio().startOverMusic();
    showOverlay('title');
  }

  // ---------------- touch input ----------------
  // Gestures (axis-locked per touch): drag = move, slow drag down = soft
  // drop, fast down flick = hard drop, up flick = hold, tap L/R = rotate.
  let touchMode = false;
  // 携帯の1タップ目は「音を起こすだけ」— タップの瞬間にBGMが未再生なら
  // そのタップでゲームは始めない(自動再生が許可済みの環境では1タップ目で開始)
  let musicOnAtDown = true;
  function titleTapArmed() { return !touchMode || musicOnAtDown; }
  function initTouch() {
    touchMode = (window.matchMedia && matchMedia('(pointer: coarse)').matches) ||
      (navigator.maxTouchPoints || 0) > 0 || !!(G.params && G.params.touch);
    // overlay buttons work for mouse users too
    if (dom.btnDemo) dom.btnDemo.addEventListener('click', (e) => {
      e.stopPropagation();
      if (G.mode !== 'title') return;
      if (!titleTapArmed()) { ensureTitleMusic(); return; }
      Audio().resume(); G.startDemoShow();
    });
    if (dom.btnStart) dom.btnStart.addEventListener('click', () => {
      if (G.mode !== 'title') return;
      if (!titleTapArmed()) { ensureTitleMusic(); return; }
      Audio().resume(); Audio().sfx.ui(); G.start();
    });
    if (dom.btnRetry) dom.btnRetry.addEventListener('click', () => {
      if (G.mode !== 'over') return;
      Audio().resume(); Audio().sfx.ui();
      if (demoAuto) G.startDemoShow(); else G.start();
    });
    if (dom.btnTitle2) dom.btnTitle2.addEventListener('click', () => {
      if (G.mode !== 'over') return;
      Audio().sfx.ui();
      if (demoAuto) exitDemoToTitle(true); else backToTitle();
    });
    if (dom.btnSettings) dom.btnSettings.addEventListener('click', (e) => {
      e.stopPropagation();
      if (G.mode === 'title' && !titleTapArmed()) { ensureTitleMusic(); return; }
      openSettings();
    });
    if (dom.btnMusic) dom.btnMusic.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!titleTapArmed()) { ensureTitleMusic(); return; }
      openJukebox();
    });
    if (dom.btnHelp) dom.btnHelp.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!titleTapArmed()) { ensureTitleMusic(); return; }
      openHelp();
    });
    if (dom.btnHelpBack) dom.btnHelpBack.addEventListener('click', () => {
      if (helpOpen) { Audio().sfx.ui(); closeHelp(); }
    });
    if (dom.btnMusicBack) dom.btnMusicBack.addEventListener('click', () => {
      if (musicOpen) { Audio().sfx.ui(); closeJukebox(); }
    });
    if (dom.btnSettingsBack) dom.btnSettingsBack.addEventListener('click', () => {
      if (settingsOpen) { Audio().sfx.ui(); closeSettings(); }
    });
    if (dom.btnKeysBack) dom.btnKeysBack.addEventListener('click', () => {
      if (keysOpen) { Audio().sfx.ui(); closeKeys(); }
    });
    if (dom.btnSettings2) dom.btnSettings2.addEventListener('click', (e) => {
      e.stopPropagation(); openSettings();
    });
    if (dom.ovTitle) dom.ovTitle.addEventListener('pointerdown', () => {
      // record BEFORE the window-level pointerdown starts the music:
      // ovTitle's bubble listener runs first on the same gesture
      musicOnAtDown = titleMusicOn;
    });
    if (dom.ovTitle) dom.ovTitle.addEventListener('click', (e) => {
      // whole title screen is the start button on touch (demo link excepted)
      if (!touchMode || G.mode !== 'title') return;
      if (e.target.closest('#btnDemo') || e.target.closest('#btnSettings') ||
        e.target.closest('#btnMusic') || e.target.closest('#btnHelp')) return;
      if (!titleTapArmed()) { ensureTitleMusic(); return; }   // 1st tap = wake audio only
      Audio().resume(); Audio().sfx.ui(); G.start();
    });
    if (dom.tPause) dom.tPause.addEventListener('click', () => {
      if (G.mode === 'playing') G.pause(true);
    });
    if (dom.btnQuit) dom.btnQuit.addEventListener('click', (e) => {
      e.stopPropagation();
      if (G.mode !== 'paused') return;
      Audio().sfx.ui();
      if (demoAuto) { exitDemoToTitle(false); return; }
      backToTitle();
      Audio().stopMusic(); Audio().startOverMusic();
    });
    if (dom.btnRestart) dom.btnRestart.addEventListener('click', (e) => {
      e.stopPropagation();
      if (G.mode !== 'paused') return;
      Audio().sfx.ui();
      if (demoAuto) G.startDemoShow(); else G.start();
    });
    if (dom.ovPause) dom.ovPause.addEventListener('click', (e) => {
      if (e.target.closest('#btnSettings2') || e.target.closest('#btnQuit') || e.target.closest('#btnRestart')) return;
      if (G.mode === 'paused' && !settingsOpen) G.pause(false);
    });
    if (dom.demoBadge) dom.demoBadge.addEventListener('click', () => {
      if (demoAuto) exitDemoToTitle(G.mode === 'over');
    });
    if (!touchMode) return;
    document.body.classList.add('touch');
    // no keyboard here — strip every key name from the UI text
    if (dom.btnStart) dom.btnStart.textContent = 'タップでスタート';
    if (dom.btnRetry) dom.btnRetry.textContent = 'もう一度';
    if (dom.btnTitle2) dom.btnTitle2.textContent = 'タイトルへ';
    if (dom.btnDemo) dom.btnDemo.textContent = '▶ 演出デモを見る';
    if (dom.btnHelp) dom.btnHelp.textContent = '? 遊び方';
    if (dom.btnSettings) dom.btnSettings.textContent = '⚙ 設定';
    if (dom.btnMusic) dom.btnMusic.textContent = '♪ サウンドテスト';
    if (dom.btnSettings2) dom.btnSettings2.textContent = '⚙ 設定';
    if (dom.btnRestart) dom.btnRestart.textContent = 'リスタート';
    if (dom.btnQuit) dom.btnQuit.textContent = 'タイトルへ戻る';
    const pausePress = dom.ovPause && dom.ovPause.querySelector('.press');
    if (pausePress) pausePress.textContent = 'タップで再開';
    const notice = dom.ovTitle && dom.ovTitle.querySelector('.notice');
    if (notice) notice.textContent = '⚠ 光の点滅表現があります(設定の「演出強度」で弱められます)';
    const helpPress = dom.ovHelp && dom.ovHelp.querySelector('.pressMini');
    if (helpPress) helpPress.style.display = 'none';
    const musicPress = dom.ovMusic && dom.ovMusic.querySelector('.pressMini');
    if (musicPress) musicPress.textContent = 'タップで再生';
    const setPress = dom.ovSettings && dom.ovSettings.querySelector('.pressMini');
    if (setPress) setPress.textContent = 'タップで変更';
    const helpBody = document.getElementById('helpBody');
    if (helpBody) {
      helpBody.innerHTML = helpBody.innerHTML
        .replace('設定(S)の', '設定の')
        .replace('操作が忙しい場合は<b>横移動の速さ</b>を「ゆったり」に。', '')
        .replace('タイトルで <b>D</b> を押すとAIによる実演デモが',
          'タイトルの「▶ 演出デモ」をタップするとAIによる実演デモが');
    }
    // tap the HOLD panel = hold (the up-flick alone was hard to discover)
    const holdPanel = document.getElementById('holdPanel');
    if (holdPanel) holdPanel.addEventListener('click', () => {
      if (G.mode === 'playing' && !demoAuto && G.s && G.s.active) holdPiece();
    });

    let sx = 0, sy = 0, st = 0, movedX = 0, axis = null, tracking = false;
    // 長押し=高速落下: 300ms静止で発動(タップ判定280msより長い)、指が
    // 動き出したら即キャンセルするのでスワイプの出だしには誤反応しない
    let lpT = 0, longPressed = false;
    const cellPx = () => 2 * Math.min(innerHeight * 0.31, innerWidth * 0.40) / 10;
    window.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse') return;
      if (e.target.closest('#overlay') || e.target.closest('#tPause') ||
        e.target.closest('#demoBadge') || e.target.closest('#holdPanel')) return;
      if (G.mode !== 'playing' || demoAuto) return;
      tracking = true; axis = null; movedX = 0;
      sx = e.clientX; sy = e.clientY; st = performance.now();
      longPressed = false;
      clearTimeout(lpT);
      lpT = setTimeout(() => {
        if (tracking && !axis && G.mode === 'playing') { longPressed = true; soft = true; }
      }, 300);
    }, { passive: true });
    window.addEventListener('pointermove', (e) => {
      if (!tracking || e.pointerType === 'mouse') return;
      if (G.mode !== 'playing') { tracking = false; soft = false; clearTimeout(lpT); return; }
      const dx = e.clientX - sx, dy = e.clientY - sy;
      const cell = cellPx();
      // any real finger travel disarms the pending long-press
      if (!axis && !longPressed &&
        (Math.abs(dx) > cell * 0.35 || Math.abs(dy) > cell * 0.35)) clearTimeout(lpT);
      if (!axis) {
        if (Math.abs(dx) > cell * 0.55) axis = 'x';
        else if (dy > cell * 0.55) axis = 'y';
        else if (dy < -cell * 0.8) axis = 'up';
      }
      if (axis === 'x') {
        if (longPressed) { longPressed = false; soft = false; }   // slid away → stop dropping
        const steps = Math.round(dx / cell);
        while (movedX < steps) { moveDir(1); movedX++; }
        while (movedX > steps) { moveDir(-1); movedX--; }
      } else if (axis === 'y') {
        soft = true;
      }
    }, { passive: true });
    const endTouch = (e) => {
      if (!tracking || e.pointerType === 'mouse') return;
      tracking = false;
      soft = false;
      clearTimeout(lpT); longPressed = false;
      if (G.mode !== 'playing' || demoAuto || !G.s || !G.s.active) return;
      const dx = e.clientX - sx, dy = e.clientY - sy;
      const dt = Math.max(1, performance.now() - st);
      const cell = cellPx();
      if (axis === 'y' && dy > cell * 1.5 && dy / dt > 0.7) { hardDrop(); return; }
      if (axis === 'up' && -dy / dt > 0.5) { holdPiece(); return; }
      if (!axis && dt < 280) rotate(e.clientX < innerWidth / 2 ? -1 : 1);
    };
    window.addEventListener('pointerup', endTouch, { passive: true });
    window.addEventListener('pointercancel', () => {
      tracking = false; soft = false; clearTimeout(lpT); longPressed = false;
    }, { passive: true });
  }

  // ---------------- input ----------------
  let PREVENT = [];   // rebuilt from key bindings in buildKeyMap()

  function onKeyDown(e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;   // leave browser shortcuts alone
    if (e.repeat) { if (PREVENT.includes(e.code)) e.preventDefault(); return; }
    const code = e.code === 'NumpadEnter' ? 'Enter' : e.code;
    if (PREVENT.includes(code)) e.preventDefault();
    held[code] = true;
    Audio().resume();
    if (keysOpen) { e.preventDefault(); keysKey(code); return; }
    if (helpOpen) {
      if (code === 'Escape' || code === 'KeyH') { Audio().sfx.ui(); closeHelp(); }
      return;
    }
    if (musicOpen) {
      if (code === 'Escape' || code === 'KeyJ') { Audio().sfx.ui(); closeJukebox(); }
      else if (code === 'ArrowUp') { musSel = (musSel + TRACKS.length - 1) % TRACKS.length; renderJukebox(); }
      else if (code === 'ArrowDown') { musSel = (musSel + 1) % TRACKS.length; renderJukebox(); }
      else if (code === 'Enter' || code === 'ArrowRight') { jukePlay(musSel); }
      return;
    }
    if (settingsOpen) {
      if (code === 'Escape' || code === 'KeyS') { Audio().sfx.ui(); closeSettings(); }
      else if (code === 'ArrowUp') { setSel = (setSel + SET_DEF.length - 1) % SET_DEF.length; resetArmed = false; renderSettings(); }
      else if (code === 'ArrowDown') { setSel = (setSel + 1) % SET_DEF.length; resetArmed = false; renderSettings(); }
      else if (code === 'ArrowLeft') { settingAdjust(-1); renderSettings(); }
      else if (code === 'ArrowRight' || code === 'Enter') { settingAdjust(1); renderSettings(); }
      return;
    }
    if (code === 'KeyS' && (G.mode === 'title' || G.mode === 'paused')) { openSettings(); return; }
    if (code === 'KeyJ' && G.mode === 'title') { openJukebox(); return; }
    if (code === 'KeyH' && G.mode === 'title') { openHelp(); return; }
    if (G.mode === 'title' && code !== 'Enter') ensureTitleMusic();
    if (G.mode === 'title' && code === 'KeyD') { G.startDemoShow(); return; }
    if (demoAuto && code !== 'KeyM' && code !== 'KeyF') {
      if (G.mode === 'paused') {
        if (code === 'KeyQ') { Audio().sfx.ui(); exitDemoToTitle(false); }
        else if (code === 'KeyR') { Audio().sfx.ui(); G.startDemoShow(); }
        else G.pause(false);                          // ESC/ENTER/P resume, same as normal play
        return;
      }
      const atOver = G.mode === 'over' || G.mode === 'overAnim';
      if (code === 'KeyR' || (code === 'Enter' && atOver)) {
        Audio().sfx.ui(); G.startDemoShow();          // retry = one more demo
      } else if ((code === 'Escape' || code === 'KeyP') && !atOver) {
        G.pause(true);                                // ESC pauses here too — no trap
      } else if (code === 'Enter' || code === 'KeyQ' || code === 'Escape') {
        exitDemoToTitle(G.mode === 'over');           // over music only on the over screen
      }
      return;
    }

    if (code === 'Enter') {
      if (G.mode === 'title' || G.mode === 'over' || G.mode === 'overAnim') { Audio().resume(); Audio().sfx.ui(); G.start(); }
      else if (G.mode === 'paused') G.pause(false);
      return;
    }
    if (code === 'KeyQ') {
      if (G.mode === 'paused') {
        Audio().sfx.ui(); backToTitle();
        Audio().stopMusic(); Audio().startOverMusic();
      }
      return;
    }
    if (code === 'Escape' || code === 'KeyP') {
      if (G.mode === 'playing') G.pause(true);
      else if (G.mode === 'paused') G.pause(false);
      else if (G.mode === 'over' || G.mode === 'overAnim') {
        const needMusic = G.mode === 'overAnim';   // over screen already loops it
        Audio().sfx.ui(); backToTitle();
        if (needMusic) Audio().startOverMusic();
      }
      return;
    }
    if (code === 'KeyR') {
      if (G.mode !== 'title') { Audio().sfx.ui(); G.start(); }
      return;
    }
    if (code === 'KeyM') {
      Audio().resume();
      const m = Audio().toggleMute();
      flashMsg(m ? 'ミュート' : 'ミュート解除');
      try { localStorage.setItem('tn-mute', m ? '1' : '0'); } catch (err) { }
      return;
    }
    if (code === 'KeyF') {
      fxLevel = (fxLevel + 1) % 4;
      FX().setIntensity(fxLevel);
      flashMsg('FX: ' + ['MINIMAL', 'LOW', 'HIGH', 'ULTRA'][fxLevel]);
      setVals.fx = fxLevel; saveSettings();
      return;
    }

    if (G.mode !== 'playing' || !G.s) return;
    if (!G.s.active || pendingSpawn) {
      if (demoAuto) return;
      switch (keyMap[code]) {   // 先行入力 buffer — consumed at next spawn
        case 'cw': bufRot = 1; break;
        case 'ccw': bufRot = -1; break;
        case 'flip': bufRot = 2; break;
        case 'hold': bufHold = true; break;
      }
      return;
    }
    switch (keyMap[code]) {
      case 'left':
        activeDir = -1; dasT = 0; arrT = 0; moveDir(-1); break;
      case 'right':
        activeDir = 1; dasT = 0; arrT = 0; moveDir(1); break;
      case 'soft':
        soft = true; break;
      case 'cw':
        rotate(1); break;
      case 'ccw':
        rotate(-1); break;
      case 'flip':
        rotate(2); break;
      case 'hard':
        hardDrop(); break;
      case 'hold':
        holdPiece(); break;
    }
  }

  function onKeyUp(e) {
    held[e.code] = false;
    const act = keyMap[e.code];
    if (act === 'soft' && !actHeld('soft')) soft = false;
    if (act === 'left' && activeDir === -1 && !actHeld('left')) {
      activeDir = actHeld('right') ? 1 : 0; dasT = 0; arrT = 0;
    }
    if (act === 'right' && activeDir === 1 && !actHeld('right')) {
      activeDir = actHeld('left') ? -1 : 0; dasT = 0; arrT = 0;
    }
  }

  // ---------------- update ----------------
  G.update = function (dtReal) {
    const fx = FX();
    // Gameplay runs on REAL time — hitstop/slow-mo affects visuals only,
    // so input is never gated by effects.
    const dt = dtReal;

    // lean target from input
    fx.lean = activeDir * 0.5;

    // ambient embers
    const accent = window.TN.Renderer.theme ? window.TN.Renderer.theme.accent : [1, 0.6, 0.3];
    const rate = G.mode === 'playing'
      ? 3 + (G.s ? G.s.level : 1) * 0.7 + fx.dangerT * 10 + fx.comboGlow * 12 + fx.fever * 16
      : 6;
    Pt().embers(dt, rate, accent);

    // fever mode: tetrominoes rain + concert laser fans
    if (fx.fever > 0.15 && G.mode === 'playing') {
      rainAcc += dtReal * (0.7 + fx.fever * 1.3);
      while (rainAcc >= 1) { rainAcc -= 1; Pt().pieceRain(1); }
      for (let i = 0; i < 3; i++) {
        const ang = Math.PI / 2 + Math.sin(fx.time * (0.6 + i * 0.21) + i * 2.1) * 0.95;
        Pt().laser(-8 + i * 8, -1.4, ang, hueRGB(fx.time * 0.3 + i * 0.33));
      }
    }

    // cinematic foreground bokeh (subtle depth layer)
    Pt().bokeh(dtReal, 0.8 + fx.fever * 2.5 + fx.dangerT, accent);

    // music-video beat pump: camera breathes with every kick
    const eng = Audio().energyVal || 0;
    // HUD frames breathe with the music via a CSS variable
    if (Math.abs(eng - (G._beatCss || 0)) > 0.02) {
      G._beatCss = eng;
      document.documentElement.style.setProperty('--beat', eng.toFixed(3));
    }
    if (eng > prevEnergy + 0.45 && G.mode === 'playing') {
      FX().zoom(0.045);
      // beat-synced pulses while the run is hot: RGB split (readable)
      // plus only a whisper of structural glitch
      if (fx.fever > 0.3 || fx.comboGlow > 0.35) {
        FX().kickCA(0.22);
        FX().doGlitch(0.06);
      }
    }
    prevEnergy = eng;

    // EDM/funk drop: visuals land exactly on the musical downbeat
    if (G.mode === 'playing' && Audio().pollDrop && Audio().pollDrop()) {
      FX().doFlash(1, 1, 1, 0.2, 7);
      FX().wave(0, 10, 0.55);
      FX().kickCA(0.35);
      FX().zoom(0.3);
      FX().doGlitch(0.4);
      Pt().confetti(70);
    }

    // HUD shake follows camera
    if (dom.hud) {
      const sx = fx.shakeOff.x * 26, sy = -fx.shakeOff.y * 26;
      dom.hud.style.transform = `translate(${sx.toFixed(1)}px, ${sy.toFixed(1)}px)`;
    }
    updateCinebars(dtReal);
    drainToasts(dtReal);

    if (G.mode === 'overAnim') {
      overTimer -= dtReal;
      if (overTimer <= 0) {
        G.mode = 'over';
        fillFinalStats();
        showOverlay('over');
        Audio().startOverMusic();   // the "one more run" itch loop
        if (demoAuto) {
          overTimer = 8;   // attract loop: linger, then back to title
          demoStatus('GAME OVER — R/ENTERでもう一回デモ、まもなくタイトルへ');
        }
      }
    } else if (G.mode === 'over' && demoAuto) {
      overTimer -= dtReal;
      if (overTimer <= 0) exitDemoToTitle(true);
    }

    if (G.mode !== 'playing') return;
    playTime += dt;

    // demo script
    if (script.length) {
      scriptT += dt;
      while (script.length && script[0].t <= scriptT) script.shift().fn();
    }

    // attract-demo AI director
    if (demoAuto) {
      if (demoStatT > 0) {   // transient commentary reverts to the base plan
        demoStatT -= dt;
        if (demoStatT <= 0) demoStatShow(demoStatBase);
      }
      if (demoSoftT > 0) {
        soft = true;
        demoSoftT -= dt;
        if (demoSoftT <= 0) { demoSoftT = 0; soft = false; }
      }
      if (demoSoftLand && G.s.active) {
        // riding the soft drop down to the floor before the final spin
        soft = true;
        const a2 = G.s.active;
        if (Core().collides(G.s.board, Core().cellsOf(a2.t, a2.rot, a2.x, a2.y - 1))) {
          demoSoftLand = false; soft = false;
        }
      }
      if (demoWait > 0) demoWait -= dt;
      else if (G.s.active && !pendingSpawn && !demoSoftLand) {
        // SPACE 長押し: デモの指だけ 2 倍速（重力・演出は等速のまま）
        demoT += held['Space'] ? dt * 2 : dt;
        // faster fingers as gravity rises or the stack closes in,
        // or the piece outruns the plan
        const hNow = Core().stackHeight(G.s);
        const cadence = hNow >= 15 ? 0.045 : G.s.level >= 9 ? 0.05 :
          hNow >= 10 ? 0.07 : 0.095;
        if (demoT >= cadence) {
          demoT = 0;
          if (demoQueue.length && demoQueuePiece !== G.s.pieces) demoQueue.length = 0;
          if (!demoQueue.length) { demoQueuePiece = G.s.pieces; planDemoMove(); }
          else execDemoAction(demoQueue.shift());
          // freeze-proofing: a planner that keeps deciding nothing lets the
          // piece drift down and die — after ~6 empty ticks, just place well
          if (!demoQueue.length) {
            demoIdle++;
            if (demoIdle > 5 && G.s.active) {
              const r = demoBestFor(G.s.active.t, 'safe', null);
              if (r.best) enqueuePlacement(r.best, false);
              else demoQueue.push({ t: 'drop' });
              demoIdle = 0;
            }
          } else demoIdle = 0;
        }
      }
    }

    const s = G.s;

    // ARE (entry delay)
    if (pendingSpawn) {
      areTimer -= dt;
      if (areTimer <= 0) { pendingSpawn = false; spawnPiece(); }
      updateHudFrame(dtReal);
      return;
    }
    if (!s.active) { updateHudFrame(dtReal); return; }

    // DAS / ARR
    if (activeDir !== 0) {
      dasT += dt;
      if (dasT >= DAS) {
        arrT += dt;
        while (arrT >= ARR) {
          arrT -= ARR;
          if (!moveDir(activeDir)) { arrT = 0; break; }
        }
      }
    }

    // gravity
    const C = Core();
    let g = C.gravitySec(s.level);
    if (soft) g = Math.min(g / SDF, 0.035);
    gravAcc += dt;
    while (gravAcc >= g) {
      gravAcc -= g;
      if (C.tryMove(s, 0, -1)) {
        lockTimer = 0;
        if (soft) {
          s.score += 1;
          if (++softStep % 2 === 0) Audio().sfx.soft(softStep >> 1);
        }
      } else {
        gravAcc = 0;
        break;
      }
    }

    // lock delay (extended placement, squeezed past level 20)
    if (C.grounded(s)) {
      const L = lockDelaySec(s.level);
      lockTimer += dt;
      G.lockRatio = Math.min(1, lockTimer / L);
      if (lockTimer >= L) lockNow();
    } else {
      G.lockRatio = 0;
    }

    updateHudFrame(dtReal);
  };

  // ---------------- HUD ----------------
  function updateHudFrame(dtReal) {
    if (!G.s) return;
    if (rushT > 0 && G.mode === 'playing') {
      rushT -= dtReal;
      if (dom.rushVal) dom.rushVal.textContent = Math.max(0, rushT).toFixed(1);
      if (rushT <= 0) {
        rushT = 0;
        if (dom.rushBadge) dom.rushBadge.classList.remove('show');
        Audio().sfx.rushEnd();
      }
    }
    const target = G.s.score;
    if (displayScore !== target) {
      displayScore += (target - displayScore) * Math.min(1, dtReal * 9);
      if (Math.abs(target - displayScore) < 1) displayScore = target;
      dom.score.textContent = Math.round(displayScore).toLocaleString();
      // casino counter tick while the score rolls
      tickAcc += dtReal;
      if (tickAcc > 0.045 && target - displayScore > 2) {
        tickAcc = 0;
        Audio().sfx.scoreTick(Math.min(1, (target - displayScore) / 2500));
      }
    }
    if (G.mode === 'playing') {
      if (!demoAuto && !recordBroken && !nearBestOn && bestScore > 8000 &&
        G.s.score > bestScore * 0.85 && G.s.score <= bestScore) {
        nearBestOn = true;
        if (dom.best) dom.best.classList.add('near');
        flashMsg('自己ベストまで あと' + Math.max(1, bestScore - G.s.score).toLocaleString());
        Audio().sfx.reach(1);
      }
      checkGrade();
      checkRecord();
      if (recordBroken && dom.best) dom.best.textContent = G.s.score.toLocaleString();
    }
    const t = playTime | 0;
    dom.time.textContent = String((t / 60) | 0).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0');
    dom.pps.textContent = playTime > 0 ? (G.s.pieces / playTime).toFixed(2) : '0.00';
  }

  function updateStats(initial) {
    const s = G.s;
    dom.score.textContent = initial ? '0' : dom.score.textContent;
    dom.lines.textContent = s.lines;
    dom.level.textContent = s.level;
    const b2bOn = s.b2b >= 2;
    dom.b2bWrap.classList.toggle('show', b2bOn);
    if (b2bOn) {
      dom.b2bVal.textContent = '×' + s.b2b;
      dom.b2bWrap.classList.remove('pop'); void dom.b2bWrap.offsetWidth;
      dom.b2bWrap.classList.add('pop');
    }
    const comboOn = s.combo >= 1;
    dom.comboWrap.classList.toggle('show', comboOn);
    if (comboOn) {
      dom.comboVal.textContent = s.combo;
      dom.comboWrap.classList.remove('pop'); void dom.comboWrap.offsetWidth;
      dom.comboWrap.classList.add('pop');
    }
  }

  function fillFinalStats() {
    const s = G.s;
    const t = playTime | 0;
    dom.finalStats.innerHTML =
      `<div class="row"><span>SCORE</span><b>${s.score.toLocaleString()}</b></div>` +
      `<div class="row"><span>LINES</span><b>${s.lines}</b></div>` +
      `<div class="row"><span>LEVEL</span><b>${s.level}</b></div>` +
      `<div class="row"><span>TIME</span><b>${String((t / 60) | 0).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}</b></div>` +
      `<div class="row"><span>PIECES</span><b>${s.pieces}</b></div>` +
      `<div class="row"><span>T-SPINS</span><b>${stats.tspins}</b></div>` +
      `<div class="row"><span>TETRISES</span><b>${stats.tetrises}</b></div>` +
      `<div class="row"><span>MAX COMBO</span><b>${Math.max(0, stats.maxCombo)}</b></div>` +
      `<div class="row"><span>GRADE</span><b>${gradeIdx >= 0 ? GRADES[gradeIdx][0] : '—'}</b></div>` +
      `<div class="row"><span>BEST</span><b>${bestScore.toLocaleString()}</b></div>` +
      (stats.pcs ? `<div class="row pcrow"><span>PERFECT CLEARS</span><b>${stats.pcs}</b></div>` : '') +
      (recordBroken ? `<div class="row pcrow"><span>🏆 NEW RECORD</span><b>${s.score.toLocaleString()}</b></div>` : '');
  }

  function pieceMiniCells(t) {
    const C = Core();
    const offs = C.SHAPES[t];
    let minX = 9, maxX = -9, minY = 9, maxY = -9;
    for (const o of offs) {
      minX = Math.min(minX, o[0]); maxX = Math.max(maxX, o[0]);
      minY = Math.min(minY, o[1]); maxY = Math.max(maxY, o[1]);
    }
    const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
    return offs.map(o => [o[0] - cx, o[1] - cy]);
  }

  function drawMini(ctx, t, px, py, cell) {
    const C = Core();
    const hex = C.COLORS[C.ID[t]].hex;
    ctx.save();
    ctx.shadowColor = hex; ctx.shadowBlur = cell * 0.7;
    ctx.fillStyle = hex;
    for (const c of pieceMiniCells(t)) {
      const x = px + c[0] * cell - cell * 0.44;
      const y = py - c[1] * cell - cell * 0.44;
      ctx.beginPath();
      ctx.roundRect(x, y, cell * 0.88, cell * 0.88, cell * 0.18);
      ctx.fill();
    }
    ctx.shadowBlur = 0;
    ctx.fillStyle = 'rgba(255,255,255,0.35)';
    for (const c of pieceMiniCells(t)) {
      const x = px + c[0] * cell - cell * 0.44;
      const y = py - c[1] * cell - cell * 0.44;
      ctx.beginPath();
      ctx.roundRect(x + cell * 0.08, y + cell * 0.08, cell * 0.72, cell * 0.26, cell * 0.12);
      ctx.fill();
    }
    ctx.restore();
  }

  function drawHold() {
    const c = dom.holdCanvas, x = c.getContext('2d');
    x.clearRect(0, 0, c.width, c.height);
    if (G.s && G.s.hold) drawMini(x, G.s.hold, c.width / 2, c.height / 2, 26);
  }

  // pachinko 保留ランプ colors: blue < red < gold
  const LAMP = { 1: '#3fa9ff', 2: '#ff3b4e', 3: '#ffd24a' };

  function drawNext() {
    const c = dom.nextCanvas, x = c.getContext('2d');
    x.clearRect(0, 0, c.width, c.height);
    if (!G.s) return;
    const lampIdx = (reach && reach.kind === 'tetris') ? G.s.queue.slice(0, 5).indexOf('I') : -1;
    for (let i = 0; i < 5 && i < G.s.queue.length; i++) {
      const cell = i === 0 ? 26 : 20;
      const cy = 52 + i * 84;
      if (i === lampIdx) {
        const col = LAMP[reach.tier] || LAMP[1];
        const g = x.createRadialGradient(c.width / 2, cy, 6, c.width / 2, cy, 46);
        g.addColorStop(0, col + 'cc');
        g.addColorStop(1, col + '00');
        x.fillStyle = g;
        x.fillRect(0, cy - 48, c.width, 96);
      }
      drawMini(x, G.s.queue[i], c.width / 2, cy, cell);
    }
  }

  // ---------------- demo / screenshot support ----------------
  G.startDemo = function (kind) {
    const C = Core();
    G.start(s => {
      const fillRow = (y, except) => {
        const ex = new Set(except || []);
        for (let x = 0; x < 10; x++) if (!ex.has(x)) s.board[y * 10 + x] = 1 + ((x + y) % 7);
      };
      if (kind === 'tetris') {
        for (let y = 0; y < 4; y++) fillRow(y, [9]);
        for (let y = 4; y < 7; y++) fillRow(y, [3, 4, 5, 6, 7, 8, 9]);
        s.queue.unshift('I');
      } else if (kind === 'tspin') {
        fillRow(0, [4]);
        fillRow(1, [3, 4, 5]);
        s.board[2 * 10 + 5] = 7;
        for (let y = 2; y < 6; y++) { s.board[y * 10 + 0] = 2; s.board[y * 10 + 1] = 3; s.board[y * 10 + 9] = 6; }
        s.queue.unshift('T');
      } else if (kind === 'pc') {
        fillRow(0, [6, 7, 8, 9]);
        s.queue.unshift('I');
      } else if (kind === 'reach') {
        for (let y = 0; y < 4; y++) fillRow(y, [9]);
        s.queue.unshift('I');
        s.queue.unshift('S');
      } else if (kind === 'chain') {
        for (let y = 0; y < 8; y++) fillRow(y, [9]);
        s.board[10 * 10 + 0] = 3;   // sentinel: keeps it from becoming a PC
        s.queue.unshift('I');
        s.queue.unshift('I');
      }
    }, true);
    if (kind === 'tetris') {
      script = [
        { t: 0.45, fn: () => rotate(1) },
        { t: 0.6, fn: () => moveDir(1) }, { t: 0.7, fn: () => moveDir(1) },
        { t: 0.8, fn: () => moveDir(1) }, { t: 0.9, fn: () => moveDir(1) },
        { t: 1.25, fn: () => hardDrop() },
      ];
    } else if (kind === 'tspin') {
      script = [
        { t: 0.5, fn: () => { const a = G.s.active; a.rot = 2; a.x = 4; a.y = 1; a.lastRot = true; a.kick = 0; } },
        { t: 0.75, fn: () => lockNow() },
      ];
    } else if (kind === 'pc') {
      script = [
        { t: 0.45, fn: () => moveDir(1) }, { t: 0.55, fn: () => moveDir(1) },
        { t: 0.65, fn: () => moveDir(1) },
        { t: 1.1, fn: () => hardDrop() },
      ];
    } else if (kind === 'reach') {
      script = [
        { t: 0.4, fn: () => moveDir(-1) }, { t: 0.5, fn: () => moveDir(-1) },
        { t: 0.6, fn: () => moveDir(-1) },
        { t: 0.9, fn: () => hardDrop() },       // S out of the way → I in hand, 激アツ
        { t: 1.7, fn: () => rotate(1) },
        { t: 1.85, fn: () => moveDir(1) }, { t: 1.95, fn: () => moveDir(1) },
        { t: 2.05, fn: () => moveDir(1) }, { t: 2.15, fn: () => moveDir(1) },
        { t: 2.45, fn: () => hardDrop() },      // JACKPOT
      ];
    } else if (kind === 'chain') {
      const seq = (t0) => [
        { t: t0, fn: () => rotate(1) },
        { t: t0 + 0.15, fn: () => moveDir(1) }, { t: t0 + 0.25, fn: () => moveDir(1) },
        { t: t0 + 0.35, fn: () => moveDir(1) }, { t: t0 + 0.45, fn: () => moveDir(1) },
        { t: t0 + 0.7, fn: () => hardDrop() },
      ];
      script = [...seq(0.4), ...seq(1.6)];    // tetris → B2B tetris = 2連チャン
    }
  };

  // Synchronously simulate `ms` of game+fx time (for deterministic screenshots)
  G.shotAdvance = function (ms) {
    const steps = Math.round(ms / (1000 / 60));
    for (let i = 0; i < steps; i++) {
      window.TN.FX.update(1 / 60);
      G.update(1 / 60);
      window.TN.Particles.update(window.TN.FX.simDt);
    }
  };

  window.TN = window.TN || {};
  window.TN.Game = G;
})();
