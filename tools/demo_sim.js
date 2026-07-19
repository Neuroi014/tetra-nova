/* Offline harness for the attract-demo placement AI (act-based director).
 * Mirrors the planner in js/game.js — keep the two in sync when tuning.
 * Acts: tetris warm-up → chain (連チャン) → combo (FEVER) → survive → finale.
 * Run: node tools/demo_sim.js [seeds...] */
'use strict';
const Core = require('../js/core.js');

/* rows a vertical I dropped into col 9 would complete right now (window n) */
function wellRowsNAt(board, n) {
  let y0 = 23;
  for (let y = 23; y >= 0; y--) { if (board[y * 10 + 9]) break; y0 = y; }
  if (y0 > 20) return 0;
  let wr = 0;
  for (let y = y0; y < Math.min(24, y0 + n); y++) {
    let ok = true;
    for (let x = 0; x < 9; x++) if (!board[y * 10 + x]) { ok = false; break; }
    if (ok) wr++;
  }
  return wr;
}
const wellRowsAt = b => wellRowsNAt(b, 4);

/* a tetris-ready I-shaft in ANY column (col-9 preferred but not required) */
function wellRowsColAt(board, c) {
  let y0 = 23;
  for (let y = 23; y >= 0; y--) { if (board[y * 10 + c]) break; y0 = y; }
  if (y0 > 20) return 0;
  let wr = 0;
  for (let y = y0; y < Math.min(24, y0 + 4); y++) {
    let ok2 = true;
    for (let x = 0; x < 10; x++) if (x !== c && !board[y * 10 + x]) { ok2 = false; break; }
    if (ok2) wr++;
  }
  return wr;
}
function bestFireCol(board) {
  let bc = -1, bw = 0;
  for (let c = 9; c >= 0; c--) {
    const w = wellRowsColAt(board, c);
    if (w > bw && !Core.collides(board, Core.cellsOf('I', 1, c - 0.5, 21))) { bw = w; bc = c; }
  }
  return { c: bc, wr: bw };
}

/* rows ready for the 2-wide combo channel (cols 8+9): bottom 10 rows with
 * cols 0-7 full and the channel not yet closed */
function comboBankAt(board) {
  let n = 0;
  for (let y = 0; y < 10; y++) {
    let full = true;
    for (let x = 0; x < 8; x++) if (!board[y * 10 + x]) { full = false; break; }
    if (full && !(board[y * 10 + 8] && board[y * 10 + 9])) n++;
  }
  return n;
}

function countHoles(board) {
  let holes = 0;
  for (let x = 0; x < 10; x++) {
    let top = -1;
    for (let y = 23; y >= 0; y--) if (board[y * 10 + x]) { top = y; break; }
    for (let y = 0; y < top; y++) if (!board[y * 10 + x]) holes++;
  }
  return holes;
}

/* Dellacherie-style features for a candidate placement */
function evalPlace(board, cells) {
  const clone = new Uint8Array(240);
  clone.set(board.subarray(0, 240));
  let lh = 0;
  for (const c of cells) { if (c[1] < 24) clone[c[1] * 10 + c[0]] = 1; lh += c[1]; }
  lh /= cells.length;
  let cleared = 0, eroded = 0;
  for (let y = 23; y >= 0; y--) {
    let full = true;
    for (let x = 0; x < 10; x++) if (!clone[y * 10 + x]) { full = false; break; }
    if (full) {
      cleared++;
      for (const c of cells) if (c[1] === y) eroded++;
      for (let yy = y; yy < 23; yy++) for (let x = 0; x < 10; x++) clone[yy * 10 + x] = clone[(yy + 1) * 10 + x];
      for (let x = 0; x < 10; x++) clone[23 * 10 + x] = 0;
    }
  }
  eroded *= cleared;
  const h = new Array(10).fill(0);
  let holes = 0, maxH = 0;
  for (let x = 0; x < 10; x++) {
    let top = -1;
    for (let y = 23; y >= 0; y--) if (clone[y * 10 + x]) { top = y; break; }
    h[x] = top + 1;
    if (h[x] > maxH) maxH = h[x];
    for (let y = 0; y < top; y++) if (!clone[y * 10 + x]) holes++;
  }
  let rowT = 0;
  const scanTop = Math.min(23, maxH);
  for (let y = 0; y < scanTop; y++) {
    let prev = 1;
    for (let x = 0; x < 10; x++) {
      const cur = clone[y * 10 + x] ? 1 : 0;
      if (cur !== prev) rowT++;
      prev = cur;
    }
    if (prev !== 1) rowT++;
  }
  let colT = 0;
  for (let x = 0; x < 10; x++) {
    let prev = 1;
    for (let y = 0; y < 24; y++) {
      const cur = clone[y * 10 + x] ? 1 : 0;
      if (cur !== prev) colT++;
      prev = cur;
    }
    if (prev !== 0) colT++;
  }
  let wells = 0, wells9 = 0;
  for (let x = 0; x < 10; x++) {
    for (let y = 23; y >= 0; y--) {
      if (clone[y * 10 + x]) continue;
      const lf = x === 0 || clone[y * 10 + x - 1];
      const rf = x === 9 || clone[y * 10 + x + 1];
      if (lf && rf) {
        let d = 0;
        for (let yy = y; yy >= 0 && !clone[yy * 10 + x]; yy--) d++;
        if (x === 9) wells9 += 1; else wells += d;
      }
    }
  }
  let tNotch = 0;
  for (let x = 1; x < 8; x++) {
    const top = h[x];   // first empty row in col x
    if (top >= 20) continue;
    const i = top * 10 + x;
    if (!clone[i] && clone[i - 1] && clone[i + 1] && !clone[i + 10] &&
      (clone[i + 9] || clone[i + 11])) tNotch = 1;
  }
  return {
    cleared, eroded, lh, holes, rowT, colT, wells, wells9, maxH,
    col8: h[8], col9: h[9], tNotch,
    wellRows: wellRowsAt(clone), comboBank: comboBankAt(clone),
  };
}

/* ---- T-Spin: brute-force spin-finishes (SRS kicks included via core) ----
 * A finish = a hard-drop-reachable rest position + one final rotation that
 * lands grounded and locks as a full T-Spin. */
function tSpinFinishes(s) {
  const out = [];
  for (let rot = 0; rot < 4; rot++) {
    for (let xi = -2; xi <= 11; xi++) {
      const cx = xi;
      if (Core.collides(s.board, Core.cellsOf('T', rot, cx, 21))) continue;
      let y = 21;
      while (!Core.collides(s.board, Core.cellsOf('T', rot, cx, y - 1))) y--;
      for (const d of [1, -1, 2]) {
        const c = {
          board: s.board,
          active: { t: 'T', rot, x: cx, y, lastRot: false, kick: 0, lowestY: y, resets: 0 },
        };
        if (!Core.tryRotate(c, d)) continue;
        // must be grounded right after the spin (no falling — lastRot survives)
        if (!Core.collides(s.board, Core.cellsOf('T', c.active.rot, c.active.x, c.active.y - 1))) continue;
        const cl = {
          board: new Uint8Array(s.board), active: { ...c.active },
          score: 0, lines: 0, level: s.level, b2b: s.b2b, combo: s.combo, over: false,
        };
        const ev = Core.lock(cl);
        if (ev.tspin === 'full' && ev.lines >= 1) {
          out.push({ rot, cx, d, lines: ev.lines });
        }
      }
    }
  }
  out.sort((a, b) => b.lines - a.lines);
  return out;
}


/* ---- TSD opener: beam-search the first ~6 known pieces into a T-slot ----
 * template (slot center c): row0 full except c; row1 full except c-1..c+1;
 * roof at (c+1, 2). Abort instantly if the bag order can't build it. */
const TSD_C = 4;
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
function apply240(board, cells) {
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
/* beam over [current, next...] with stash/hold branches; returns the FULL
 * action list of a line that completes the template, else null. Pieces are
 * deterministic, so the plan can be committed and executed verbatim. */
function beamTSD(board, pieces, hold0, c) {
  let states = [{ b: board, hold: hold0 || null, acts: [], sc: 0 }];
  for (let i = 0; i < pieces.length; i++) {
    const next = [];
    for (const st of states) {
      const opts = [{ pc: pieces[i], hold: st.hold, kind: 'place' }];
      if (st.hold && st.hold !== pieces[i]) {
        opts.push({ pc: st.hold, hold: pieces[i], kind: 'holdswap' });
      }
      if (!st.hold) {
        // stash: consumes the piece, no placement this ply
        next.push({ b: st.b, hold: pieces[i], acts: [...st.acts, { kind: 'stash' }], sc: st.sc - 10 });
      }
      for (const o of opts) {
        if (o.pc === 'T') continue;   // the T is the payload, never a brick
        for (const p of candidates(st.b, o.pc)) {
          const r = apply240(st.b, p.cells);
          if (r.cleared) continue;    // clears would shift the template rows
          const sc = tsdScoreC(r.b, c);
          const acts = [...st.acts, { kind: o.kind, rot: p.rot, cx: p.cx }];
          if (templateComplete(r.b, c)) return acts;
          next.push({ b: r.b, hold: o.hold, acts, sc });
        }
      }
    }
    next.sort((a, b2) => b2.sc - a.sc);
    states = next.slice(0, 40);
    if (!states.length) return null;
  }
  return null;
}

/* profiles:
 * safe       — pure survival, burn everything
 * show       — keep col-9 well, tetris only (digging allowed)
 * chainBank  — like show but NO burns at all (a burn breaks B2B)
 * comboBuild — keep the 2-wide channel (cols 8+9), bank combo rows
 * climb      — deliberately stack high, no clears (survive-act ramp)
 */
function score(e, prof, holesBefore) {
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
  if (prof === 'comboBuild') {
    let sc = base - (e.col8 + e.col9) * 8 + e.comboBank * 6;
    if (e.cleared > 0) {
      if (e.holes < holesBefore) sc += e.cleared * 4;
      else sc -= 40;
    }
    return sc;
  }
  // show / chainBank
  let sc = base;
  if (e.maxH >= 15) {
    sc += e.cleared * 10 - e.wells9;
  } else {
    sc -= e.holes * 6;
    sc -= e.col9 * 8;
    sc -= Math.max(0, e.wells9 - 10) * 2;
    sc += e.wellRows * 4;
    sc += e.tNotch * 10;
    if (e.cleared > 0 && e.cleared < 4) {
      if (prof === 'chainBank1') sc -= 120;              // chain live: avoid breaking B2B
      else if (e.holes < holesBefore) sc += e.cleared * 6;
      else if (prof === 'chainBank0') sc -= 120;         // banking: dig only
      else sc -= Math.max(0, 15 - e.maxH) * 10;
    }
    if (e.cleared === 4) sc += 400;
  }
  return sc;
}

function candidates(board, t, dumpOnly) {
  const half = (t === 'I' || t === 'O') ? 0.5 : 0;
  const rotN = t === 'O' ? 1 : (t === 'I' || t === 'S' || t === 'Z') ? 2 : 4;
  const list = [];
  for (let rot = 0; rot < rotN; rot++) {
    for (let xi = -2; xi <= 11; xi++) {
      const cx = xi + half;
      if (Core.collides(board, Core.cellsOf(t, rot, cx, 21))) continue;
      let y = 21;
      while (!Core.collides(board, Core.cellsOf(t, rot, cx, y - 1))) y--;
      const cells = Core.cellsOf(t, rot, cx, y);
      if (dumpOnly && cells.some(c => c[0] < 8)) continue;
      list.push({ rot, cx, cells });
    }
  }
  return list;
}

function applyPlace400(board, cells) {
  const nb = new Uint8Array(400);
  nb.set(board.subarray(0, Math.min(400, board.length)));
  for (const c of cells) if (c[1] < 40) nb[c[1] * 10 + c[0]] = 1;
  for (let y = 23; y >= 0; y--) {
    let full = true;
    for (let x = 0; x < 10; x++) if (!nb[y * 10 + x]) { full = false; break; }
    if (full) {
      for (let yy = y; yy < 39; yy++) for (let x = 0; x < 10; x++) nb[yy * 10 + x] = nb[(yy + 1) * 10 + x];
    }
  }
  return nb;
}

function applyPlace(board, cells) {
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

/* 2-ply search: top-K ply-1 candidates expanded with the next piece */
function bestFor(board, t, prof, tNext) {
  const hb = countHoles(board);
  const scored = [];
  for (const p of candidates(board, t)) {
    scored.push({ p, s1: score(evalPlace(board, p.cells), prof, hb) });
  }
  if (!scored.length) return { best: null, sc: -1e18 };
  scored.sort((a, b) => b.s1 - a.s1);
  if (!tNext) return { best: scored[0].p, sc: scored[0].s1 };
  let best = null, bestSc = -1e18;
  for (const c of scored.slice(0, 8)) {
    const nb = applyPlace(board, c.p.cells);
    const hb2 = countHoles(nb);
    let s2 = -1e18;
    for (const q of candidates(nb, tNext)) {
      const v = score(evalPlace(nb, q.cells), prof, hb2);
      if (v > s2) s2 = v;
    }
    const tot = c.s1 + (s2 > -1e17 ? s2 * 0.7 : 0);
    if (tot > bestSc) { bestSc = tot; best = c.p; }
  }
  return { best, sc: bestSc };
}

/* dump: best 2-wide-channel placement, clears first */
function bestDump(board, t) {
  let best = null, bestKey = -1e18;
  for (const p of candidates(board, t, true)) {
    const e = evalPlace(board, p.cells);
    const key = (e.cleared > 0 ? 1000 : 0) - e.cleared * 60 - e.maxH * 5 - e.holes * 20;
    if (key > bestKey) { bestKey = key; best = { p, cleared: e.cleared }; }
  }
  return best;
}

function newDirector() {
  return {
    act: 'tspin', actP: 0, tsdPlan: null, tsdC: 4, chainPhase: 0, comboPhase: 0, svPhase: 0, svT: 0,
    recovering: false, recoverN: 0, recP: 0, sinceFire: 0, wrBest: 0, wrStuckP: 0, retries: 0,
    chainMax: 0, feverSeen: false, tetrises: 0, tspins: 0,
  };
}

/* One planning+placement step. Mutates s and D. Returns lock event. */
function stepDirector(s, D) {
  if (!Core.spawn(s)) return { spawnFail: true };
  D.actP++;
  const t = s.active.t;
  const h = Core.stackHeight(s);
  const wr = wellRowsAt(s.board);

  // ---- global safety hysteresis (not during survive-dig / finale) ----
  if (D.act !== 'finale' && D.act !== 'survive') {
    // never bail into recovery while a tetris is loaded and ready to fire
    const canFire = wr >= 4 && (t === 'I' || s.hold === 'I') &&
      !Core.collides(s.board, Core.cellsOf('I', 1, 8.5, 21));
    if (!D.recovering && h >= 16 && !canFire) { D.recovering = true; D.recP = 0; D.recoverN++; }
    if (D.recovering) {
      D.recP++;
      if (h <= 6 || (h <= 9 && countHoles(s.board) <= 2) || D.recP > 40) {
        D.recovering = false;
        D.sinceFire = 0;
      }
    }
  }

  const place = (p) => {
    s.active.rot = p.rot; s.active.x = p.cx;
    Core.hardDrop(s);
    return Core.lock(s);
  };
  const holdSwap = () => {
    if (!Core.swapHold(s)) return false;
    if (!s.active) Core.spawn(s);
    return !!s.active;
  };
  const wellOpen = !Core.collides(s.board, Core.cellsOf('I', 1, 8.5, 21));

  // danger-zone dwell metric (music mode showcase length)
  if (h >= 14) D.dangerP = (D.dangerP || 0) + 1;

  let ev = null;

  const nxt = () => s.queue[0];

  // opportunistic T-Spins — ANY phase (incl. the built opener template).
  // They keep B2B alive and light the purple cutin.
  if (D.act !== 'finale' && (t === 'T' || (s.hold === 'T' && !s.holdUsed))) {
    const minL = wr >= 4 ? 2 : 1;   // don't waste a loaded tetris on a TSS
    const fins = tSpinFinishes(s).filter(f => f.lines >= minL);
    if (fins.length && (t === 'T' || Core.swapHold(s))) {
      if (!s.active) Core.spawn(s);
      if (s.active && s.active.t === 'T') {
        const f0 = fins[0];
        s.active.rot = f0.rot; s.active.x = f0.cx;
        let yy = 21;
        while (!Core.collides(s.board, Core.cellsOf('T', f0.rot, f0.cx, yy - 1))) yy--;
        s.active.y = yy; s.active.lowestY = yy;
        Core.tryRotate(s, f0.d);
        ev = Core.lock(s);
        if (ev.tspin === 'full') { D.tspins++; if (ev.b2bBonus) D.chainMax = Math.max(D.chainMax, s.b2b); }
      }
    }
  }
  if (ev) {
    if (D.act === 'tspin' && D.tspins >= 1) { D.act = 'tetris'; D.actP = 0; }
    if (s.combo >= 4 || s.b2b >= 4) D.feverSeen = true;
    return ev;
  }
  // slot-maker: T waits in hand/hold during a dig — bend the burn placements
  // toward creating a spinnable T-slot for it
  const tSoon = s.hold === 'T' || t === 'T' || s.queue[0] === 'T';
  const digging = D.recovering || (D.act === 'survive' && D.svPhase >= 1);
  function placeWithSlotBonus(prof) {
    const hb = countHoles(s.board);
    let bp = null, bs = -1e18;
    for (const p of candidates(s.board, s.active.t)) {
      let sc = score(evalPlace(s.board, p.cells), prof, hb);
      if (tSoon && s.active.t !== 'T') {
        const nb = applyPlace400(s.board, p.cells);
        const fins = tSpinFinishes({ board: nb, level: s.level, b2b: s.b2b, combo: s.combo });
        if (fins.length) sc += fins[0].lines >= 2 ? 1500 : 700;
      }
      if (sc > bs) { bs = sc; bp = p; }
    }
    return bp;
  }

  if (D.act === 'tspin') {
    // template done? wait for the T (global fire above handles it) while
    // parking pieces where they do no harm
    if (templateComplete(s.board, D.tsdC)) {
      if (t === 'T' || s.hold === 'T') {
        // the global opportunistic block should have fired — force-check
        const fins = tSpinFinishes(s);
        if (!fins.length) { D.act = 'tetris'; D.actP = 0; }
      }
      if (t !== 'T' && !s.hold && !s.holdUsed && Core.swapHold(s)) {
        if (!s.active) Core.spawn(s);
      }
      if (D.act === 'tspin') {
        let bp = null, bs = -1e18;
        for (const p of candidates(s.board, s.active.t)) {
          const r = apply240(s.board, p.cells);
          if (r.cleared) continue;
          const sc = tsdScoreC(r.b, D.tsdC);
          if (sc > bs) { bs = sc; bp = p; }
        }
        if (!bp) { D.act = 'tetris'; D.actP = 0; }
        else ev = place(bp);
      }
    } else {
      if (!D.tsdPlan) {
        for (const c of [4, 3, 5, 6, 2]) {   // different bags fit different slots
          D.tsdPlan = beamTSD(s.board, [t, ...s.queue.slice(0, 7)], s.hold, c);
          if (D.tsdPlan) { D.tsdC = c; break; }
        }
        if (!D.tsdPlan) { D.act = 'tetris'; D.actP = 0; }
      }
      let guard = 0;
      while (D.act === 'tspin' && D.tsdPlan && D.tsdPlan.length && !ev && guard++ < 3) {
        const act = D.tsdPlan.shift();
        if (act.kind === 'stash' || act.kind === 'holdswap') {
          if (Core.swapHold(s)) { if (!s.active) Core.spawn(s); }
          else { D.act = 'tetris'; D.actP = 0; break; }
        }
        if (act.kind !== 'stash' && s.active) {
          ev = place({ rot: act.rot, cx: act.cx });   // stash falls through to next act
        }
      }
    }
    if (D.actP > 22) { D.act = 'tetris'; D.actP = 0; }
    if (!ev && D.act !== 'tspin') {
      // act aborted this step and nothing placed yet — place safely
      const r = bestFor(s.board, s.active.t, 'show', nxt());
      if (!r.best) return { spawnFail: true };
      ev = place(r.best);
    }
    if (!ev && D.act === 'tspin' && !s.over) {
      // stash consumed the ply without a placement
      ev = {};
    }
  } else if (D.recovering) {
    const bp = digging && tSoon ? placeWithSlotBonus('safe') : null;
    if (bp) { ev = place(bp); }
    else {
      const r = bestFor(s.board, s.active.t, 'safe', nxt());
      if (!r.best) return { spawnFail: true };
      ev = place(r.best);
    }
  } else if (D.act === 'tetris' || D.act === 'chain') {
    if (!ev) {
    D.sinceFire++;
    // stall = the well window has stopped improving (a buried hole or cork
    // is jamming it) — burn through with the survival brain
    if (wr > D.wrBest) { D.wrBest = wr; D.wrStuckP = 0; } else D.wrStuckP++;
    // repaired board = the jam is gone; stall must RELEASE or it becomes a
    // one-way door into plain-burn play forever
    if (h <= 5 && countHoles(s.board) <= 1) { D.wrStuckP = 0; D.wrBest = 0; }
    const stalled = D.wrStuckP > 10 && wr < 4;
    const chainLive = D.act === 'chain' && s.b2b >= 1 && !stalled;
    const wr8 = wellRowsNAt(s.board, 8);
    const prof = stalled ? 'safe'
      : D.act === 'chain' ? (chainLive ? 'chainBank1' : 'chainBank0') : 'show';
    const fc = bestFireCol(s.board);
    const fire =
      (D.act === 'tetris' && ((fc.wr >= 4) || (wr >= 3 && h >= 11) || (wr >= 2 && h >= 13))) ||
      (D.act === 'chain' && fc.wr >= 4);
    const fireCx = fc.wr >= 4 ? fc.c - 0.5 : 8.5;
    if ((fc.wr >= 4 || wellOpen) && fire && (t === 'I' || s.hold === 'I')) {
      if (t !== 'I') holdSwap();
      if (s.active && s.active.t === 'I') {
        ev = place({ rot: 1, cx: fireCx });
        if (ev.lines === 4) {
          D.tetrises++;
          D.sinceFire = 0; D.wrBest = 0; D.wrStuckP = 0;
          if (ev.b2bBonus) D.chainMax = Math.max(D.chainMax, s.b2b);
        }
      }
    }
    if (!ev) {
      // stash an I while banking
      if (t === 'I' && !s.hold && !s.holdUsed && h < 13) {
        if (!holdSwap()) return { spawnFail: true };
      }
      const cur = bestFor(s.board, s.active.t, prof, nxt());
      const altT = s.hold || s.queue[0];
      let useHold = false;
      if (altT && altT !== s.active.t && altT !== 'I' && !s.holdUsed) {
        const alt = bestFor(s.board, altT, prof, nxt());
        if (alt.best && alt.sc > cur.sc + 3) useHold = true;
      }
      if (useHold) holdSwap();
      const fin = useHold ? bestFor(s.board, s.active.t, prof, nxt()) : cur;
      if (!fin.best) return { spawnFail: true };
      ev = place(fin.best);
      if (ev.lines === 4) D.tetrises++;
    }
    }
    // transitions
    if (D.act === 'tetris' && (D.tetrises >= 1 || D.actP > 45)) { D.act = 'chain'; D.actP = 0; }
    else if (D.act === 'chain' && (s.b2b >= 6 || D.actP > 90)) {
      if (s.b2b < 6 && !D.feverSeen && D.retries < 1) {
        D.retries++; D.actP = 0;              // encore: keep hunting the fever
      } else { D.act = 'survive'; D.actP = 0; D.svPhase = 0; }
    }
  } else if (D.act === 'survive') {
    if (D.svPhase === 0 && h >= 17) { D.svPhase = 1; D.svT = D.actP; D.recoverN++; }
    if (D.svPhase === 1 && D.actP - D.svT > 24) { D.svPhase = 2; D.svT = D.actP; }
    const svc = bestFireCol(s.board);
    const fireable = svc.wr >= 4 && (t === 'I' || s.hold === 'I');
    if (D.svPhase === 0) {
      if (t === 'I' && !s.hold && !s.holdUsed) {
        if (!holdSwap()) return { spawnFail: true };
      }
      const r = bestFor(s.board, s.active.t, 'climbWell', s.queue[0]);
      if (!r.best) return { spawnFail: true };
      ev = place(r.best);
    } else if (D.svPhase === 1) {
      // savor: hold the alarm zone, firing B2B tetrises to control altitude
      if (fireable && h >= 14) {
        if (t !== 'I') holdSwap();
        if (s.active && s.active.t === 'I') {
          ev = place({ rot: 1, cx: svc.c - 0.5 });
          if (ev.lines === 4) D.tetrises++;
        }
      }
      if (!ev) {
        if (t === 'I' && !s.hold && !s.holdUsed) {
          if (!holdSwap()) return { spawnFail: true };
        }
        const prof2 = h >= 18 ? 'safe' : 'hover';
        const r = bestFor(s.board, s.active.t, prof2, s.queue[0]);
        if (!r.best) return { spawnFail: true };
        ev = place(r.best);
      }
      if (s.combo >= 4 || s.b2b >= 4) D.feverSeen = true;
    } else {
      // dig out — start with any loaded tetris, then burn down
      if (fireable) {
        if (t !== 'I') holdSwap();
        if (s.active && s.active.t === 'I') {
          ev = place({ rot: 1, cx: svc.c - 0.5 });
          if (ev.lines === 4) D.tetrises++;
        }
      }
      if (!ev) {
        if (t === 'T' && !s.hold && !s.holdUsed && Core.swapHold(s)) {
          if (!s.active) Core.spawn(s);
        }
        const bp = tSoon && s.active.t !== 'T' ? placeWithSlotBonus('digShow') : null;
        if (bp) ev = place(bp);
        else {
          const r = bestFor(s.board, s.active.t, 'digShow', nxt());
          if (!r.best) return { spawnFail: true };
          ev = place(r.best);
        }
      }
      const hh = Core.stackHeight(s);
      if ((hh <= 10 && countHoles(s.board) <= 3) || hh <= 8 || D.actP - D.svT > 45) { D.act = 'finale'; D.actP = 0; }
    }
  } else { // finale
    let best = null, bestSc = -1e18;
    for (const p of candidates(s.board, s.active.t)) {
      const e = evalPlace(s.board, p.cells);
      let ax = 0; for (const c of p.cells) ax += c[0];
      const v = e.maxH * 50 - Math.abs(ax / 4 - 4.5) * 12 + e.holes * 5;
      if (v > bestSc) { bestSc = v; best = p; }
    }
    if (!best) return { spawnFail: true };
    ev = place(best);
  }
  if (s.combo >= 4 || s.b2b >= 4) D.feverSeen = true;
  return ev || {};
}

function runSeed(seed, maxPieces) {
  const s = Core.newGame(seed);
  const D = newDirector();
  let pieces = 0, lines = 0;
  const actHist = [];
  let lastAct = '';
  while (pieces < maxPieces) {
    const ev = stepDirector(s, D);
    pieces++;
    if (ev.lines) lines += ev.lines;
    if (D.act !== lastAct) { actHist.push(D.act + '@' + pieces); lastAct = D.act; }
    if (ev.spawnFail || s.over) break;
  }
  return {
    pieces, lines, over: s.over, act: D.act,
    tetrises: D.tetrises, chainMax: D.chainMax, feverSeen: D.feverSeen, tspins: D.tspins,
    recoverN: D.recoverN, dangerP: D.dangerP || 0, hist: actHist.join(' '),
  };
}

const seeds = process.argv.slice(2).filter(a => /^\d+$/.test(a)).map(Number);
const list = seeds.length ? seeds : Array.from({ length: 20 }, (_, i) => i + 1);
let okChain = 0, okFever = 0, okFinale = 0, early = 0;
for (const sd of list) {
  const r = runSeed(sd, 500);
  if (r.chainMax >= 2) okChain++;
  if (r.feverSeen) okFever++;
  if (r.act === 'finale' && r.over) okFinale++;
  if (r.over && r.act !== 'finale') early++;
  console.log(`seed ${sd}: p=${r.pieces} lines=${r.lines} tet=${r.tetrises} chainMax=${r.chainMax} fever=${r.feverSeen ? 'YES' : 'no '} tsp=${r.tspins} rec=${r.recoverN} danger=${r.dangerP} end=${r.act}${r.over ? '/DEAD' : ''}  [${r.hist}]`);
}
let okTsp = 0;
console.log(`\nchain>=2: ${okChain}/${list.length}  fever: ${okFever}/${list.length}  finale-death: ${okFinale}/${list.length}  early-death: ${early}`);
// CI gate: the showcase must hit its statistical marks
const n = list.length;
const fail = [];
if (okChain / n < 0.8) fail.push('chain<80%');
if (okFever / n < 0.65) fail.push('fever<65%');
if (okFinale / n < 0.8) fail.push('finale<80%');
if (early / n > 0.15) fail.push('early-death>15%');
if (fail.length) { console.error('SIM FAIL: ' + fail.join(', ')); process.exitCode = 1; }
else console.log('SIM PASS');
