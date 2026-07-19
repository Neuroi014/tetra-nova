/* =========================================================================
 * TETRA NOVA — core.js
 * Pure game logic: board, SRS rotation (guideline kick tables), 7-bag,
 * T-Spin detection (3-corner rule + TST-kick upgrade), guideline scoring,
 * B2B / combo / perfect clear. No DOM, no WebGL — runs in Node for tests.
 * Coordinates: x → right [0..9], y → UP [0..39]. Rows 0..19 are visible.
 * ========================================================================= */
(function () {
  'use strict';

  const W = 10, H = 40, VISIBLE = 20;

  const TYPES = ['I', 'J', 'L', 'O', 'S', 'Z', 'T'];
  const ID = { I: 1, J: 2, L: 3, O: 4, S: 5, Z: 6, T: 7 };

  // Neon palette (0..1 rgb) + hex for 2D HUD
  const COLORS = {
    0: { rgb: [0, 0, 0], hex: '#000000' },
    1: { rgb: [0.00, 0.94, 1.00], hex: '#00f0ff' }, // I  cyan
    2: { rgb: [0.16, 0.42, 1.00], hex: '#2a6cff' }, // J  blue
    3: { rgb: [1.00, 0.60, 0.00], hex: '#ff9900' }, // L  orange
    4: { rgb: [1.00, 0.84, 0.00], hex: '#ffd500' }, // O  yellow
    5: { rgb: [0.00, 1.00, 0.53], hex: '#00ff88' }, // S  green
    6: { rgb: [1.00, 0.18, 0.33], hex: '#ff2d55' }, // Z  red
    7: { rgb: [0.78, 0.00, 1.00], hex: '#c800ff' }, // T  purple
  };

  // Spawn-state cell offsets from rotation center (y-up, guideline shapes).
  const SHAPES = {
    I: [[-1.5, 0.5], [-0.5, 0.5], [0.5, 0.5], [1.5, 0.5]],
    J: [[-1, 1], [-1, 0], [0, 0], [1, 0]],
    L: [[1, 1], [-1, 0], [0, 0], [1, 0]],
    O: [[-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5], [0.5, 0.5]],
    S: [[-1, 0], [0, 0], [0, 1], [1, 1]],
    Z: [[-1, 1], [0, 1], [0, 0], [1, 0]],
    T: [[-1, 0], [0, 0], [1, 0], [0, 1]],
  };

  const SPAWN = {
    I: { x: 4.5, y: 19.5 },
    O: { x: 4.5, y: 20.5 },
    J: { x: 4, y: 20 }, L: { x: 4, y: 20 }, S: { x: 4, y: 20 },
    Z: { x: 4, y: 20 }, T: { x: 4, y: 20 },
  };

  // SRS kick tables, y-up convention, verbatim from the guideline.
  // Rotation states: 0=spawn, 1=CW(east), 2=180, 3=CCW(west).
  const KICK_JLSTZ = {
    '0>1': [[0, 0], [-1, 0], [-1, 1], [0, -2], [-1, -2]],
    '1>0': [[0, 0], [1, 0], [1, -1], [0, 2], [1, 2]],
    '1>2': [[0, 0], [1, 0], [1, -1], [0, 2], [1, 2]],
    '2>1': [[0, 0], [-1, 0], [-1, 1], [0, -2], [-1, -2]],
    '2>3': [[0, 0], [1, 0], [1, 1], [0, -2], [1, -2]],
    '3>2': [[0, 0], [-1, 0], [-1, -1], [0, 2], [-1, 2]],
    '3>0': [[0, 0], [-1, 0], [-1, -1], [0, 2], [-1, 2]],
    '0>3': [[0, 0], [1, 0], [1, 1], [0, -2], [1, -2]],
  };
  const KICK_I = {
    '0>1': [[0, 0], [-2, 0], [1, 0], [-2, -1], [1, 2]],
    '1>0': [[0, 0], [2, 0], [-1, 0], [2, 1], [-1, -2]],
    '1>2': [[0, 0], [-1, 0], [2, 0], [-1, 2], [2, -1]],
    '2>1': [[0, 0], [1, 0], [-2, 0], [1, -2], [-2, 1]],
    '2>3': [[0, 0], [2, 0], [-1, 0], [2, 1], [-1, -2]],
    '3>2': [[0, 0], [-2, 0], [1, 0], [-2, -1], [1, 2]],
    '3>0': [[0, 0], [1, 0], [-2, 0], [1, -2], [-2, 1]],
    '0>3': [[0, 0], [-1, 0], [2, 0], [-1, 2], [2, -1]],
  };
  // 180 spins: lenient modern extension (not in the 2009 guideline, standard in modern clients)
  const KICK_180 = [[0, 0], [0, 1], [1, 0], [-1, 0], [0, -1]];

  // ---- RNG (deterministic, seedable) ----
  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // ---- Piece cell math ----
  function rotOffsets(type, rot) {
    const base = SHAPES[type];
    const out = [];
    for (let i = 0; i < 4; i++) {
      let x = base[i][0], y = base[i][1];
      for (let r = 0; r < rot; r++) { const nx = y, ny = -x; x = nx; y = ny; }
      out.push([x, y]);
    }
    return out;
  }

  // Precompute all offsets [type][rot] once.
  const OFFS = {};
  for (const t of TYPES) { OFFS[t] = [0, 1, 2, 3].map(r => rotOffsets(t, r)); }

  function cellsOf(type, rot, x, y) {
    const o = OFFS[type][rot & 3];
    const out = [];
    for (let i = 0; i < 4; i++) out.push([Math.round(x + o[i][0]), Math.round(y + o[i][1])]);
    return out;
  }

  function cellFilled(board, x, y) {
    if (x < 0 || x >= W || y < 0) return true;   // walls & floor count as filled
    if (y >= H) return false;
    return board[y * W + x] !== 0;
  }

  function collides(board, cells) {
    for (let i = 0; i < 4; i++) {
      const c = cells[i];
      if (c[0] < 0 || c[0] >= W || c[1] < 0) return true;
      if (c[1] < H && board[c[1] * W + c[0]] !== 0) return true;
    }
    return false;
  }

  // ---- Game state ----
  function newGame(seed) {
    const s = {
      board: new Uint8Array(W * H),
      rng: mulberry32(seed == null ? (Math.random() * 1e9) | 0 : seed),
      bag: [],
      queue: [],
      hold: null,
      holdUsed: false,
      active: null,       // {t, rot, x, y, lastRot, kick, lowestY, resets}
      score: 0,
      lines: 0,
      level: 1,
      combo: -1,
      b2b: 0,             // consecutive difficult clears
      pieces: 0,
      over: false,
      overReason: null,
      lastClear: null,    // last lock event (for UI)
    };
    refillQueue(s);
    return s;
  }

  function refillQueue(s) {
    while (s.queue.length < 8) {
      if (s.bag.length === 0) {
        s.bag = TYPES.slice();
        for (let i = s.bag.length - 1; i > 0; i--) {
          const j = (s.rng() * (i + 1)) | 0;
          const tmp = s.bag[i]; s.bag[i] = s.bag[j]; s.bag[j] = tmp;
        }
      }
      s.queue.push(s.bag.pop());
    }
  }

  function spawn(s, forceType) {
    refillQueue(s);
    const t = forceType || s.queue.shift();
    refillQueue(s);
    const sp = SPAWN[t];
    // golden mino: rare variable-ratio jackpot (score x2 on its clears)
    const a = { t, rot: 0, x: sp.x, y: sp.y, lastRot: false, kick: 0, lowestY: sp.y, resets: 0,
      gold: !forceType && s.rng() < 0.011 };
    if (collides(s.board, cellsOf(t, 0, a.x, a.y))) {
      s.over = true; s.overReason = 'blockout';
      s.active = a;
      return false;
    }
    s.active = a;
    s.holdUsed = false;
    s.pieces++;
    return true;
  }

  function tryMove(s, dx, dy) {
    const a = s.active; if (!a || s.over) return false;
    const cells = cellsOf(a.t, a.rot, a.x + dx, a.y + dy);
    if (collides(s.board, cells)) return false;
    a.x += dx; a.y += dy;
    a.lastRot = false;
    if (a.y < a.lowestY) { a.lowestY = a.y; a.resets = 0; }
    return true;
  }

  // dir: 1 = CW, -1 = CCW, 2 = 180. Returns false or {kick: index}.
  function tryRotate(s, dir) {
    const a = s.active; if (!a || s.over) return false;
    if (a.t === 'O') { a.lastRot = true; a.kick = 0; return { kick: 0 }; }
    const from = a.rot & 3;
    const to = (from + dir + 4) & 3;
    let kicks;
    if (dir === 2) kicks = KICK_180;
    else kicks = (a.t === 'I' ? KICK_I : KICK_JLSTZ)[from + '>' + to];
    for (let k = 0; k < kicks.length; k++) {
      const nx = a.x + kicks[k][0], ny = a.y + kicks[k][1];
      if (!collides(s.board, cellsOf(a.t, to, nx, ny))) {
        a.x = nx; a.y = ny; a.rot = to;
        a.lastRot = true; a.kick = (dir === 2) ? 0 : k;
        if (a.y < a.lowestY) { a.lowestY = a.y; a.resets = 0; }
        return { kick: a.kick };
      }
    }
    return false;
  }

  function grounded(s) {
    const a = s.active; if (!a) return false;
    return collides(s.board, cellsOf(a.t, a.rot, a.x, a.y - 1));
  }

  function ghostDist(s) {
    const a = s.active; if (!a) return 0;
    let d = 0;
    while (!collides(s.board, cellsOf(a.t, a.rot, a.x, a.y - d - 1))) d++;
    return d;
  }

  function hardDrop(s) {
    const d = ghostDist(s);
    if (d > 0) { s.active.y -= d; s.active.lastRot = false; }
    s.score += d * 2;
    return d;
  }

  function swapHold(s) {
    if (s.holdUsed || s.over || !s.active) return false;
    const cur = s.active.t;
    const curGold = !!s.active.gold;
    const held = s.hold;
    const heldGold = !!s.holdGold;
    s.hold = cur;
    s.holdGold = curGold;      // the golden shine survives a trip through hold
    if (held) { spawn(s, held); if (s.active) s.active.gold = heldGold; }
    else spawn(s);
    s.holdUsed = true;
    return true;
  }

  // ---- T-Spin: 3-corner rule ----
  // Corners around T center; "front" = the two corners on the pointing side.
  // rot 0 → points up (NW,NE front) / 1 → east (NE,SE) / 2 → down (SE,SW) / 3 → west (SW,NW)
  const T_FRONT = { 0: [[-1, 1], [1, 1]], 1: [[1, 1], [1, -1]], 2: [[1, -1], [-1, -1]], 3: [[-1, -1], [-1, 1]] };
  const T_BACK = { 0: [[1, -1], [-1, -1]], 1: [[-1, 1], [-1, -1]], 2: [[-1, 1], [1, 1]], 3: [[1, 1], [1, -1]] };

  function checkTSpin(s) {
    const a = s.active;
    if (!a || a.t !== 'T' || !a.lastRot) return 'none';
    const cx = Math.round(a.x), cy = Math.round(a.y);
    const f = T_FRONT[a.rot & 3], b = T_BACK[a.rot & 3];
    const fc = (cellFilled(s.board, cx + f[0][0], cy + f[0][1]) ? 1 : 0) +
               (cellFilled(s.board, cx + f[1][0], cy + f[1][1]) ? 1 : 0);
    const bc = (cellFilled(s.board, cx + b[0][0], cy + b[0][1]) ? 1 : 0) +
               (cellFilled(s.board, cx + b[1][0], cy + b[1][1]) ? 1 : 0);
    if (fc === 2 && bc >= 1) return 'full';
    if (bc === 2 && fc >= 1) return (a.kick === 4) ? 'full' : 'mini'; // TST-kick upgrade
    return 'none';
  }

  // ---- Scoring (Tetris Guideline) ----
  const SCORE_LINES = { 1: 100, 2: 300, 3: 500, 4: 800 };
  const SCORE_TSPIN = { 0: 400, 1: 800, 2: 1200, 3: 1600 };
  const SCORE_MINI = { 0: 100, 1: 200, 2: 400 };
  const SCORE_PC = { 1: 800, 2: 1200, 3: 1800, 4: 2000 };

  function gravitySec(level) {
    const L = Math.min(level, 20);
    return Math.pow(0.8 - (L - 1) * 0.007, L - 1);
  }

  function lock(s) {
    const a = s.active;
    const tspin = checkTSpin(s);
    const cells = cellsOf(a.t, a.rot, a.x, a.y);

    const id = ID[a.t];
    for (const c of cells) if (c[1] < H) s.board[c[1] * W + c[0]] = id;

    // Find and clear full rows
    const rows = [];
    for (let y = 0; y < H; y++) {
      let full = true;
      for (let x = 0; x < W; x++) if (s.board[y * W + x] === 0) { full = false; break; }
      if (full) {
        const colors = [];
        for (let x = 0; x < W; x++) colors.push(s.board[y * W + x]);
        rows.push({ y, colors });
      }
    }
    if (rows.length) {
      let wy = 0;
      const cleared = new Set(rows.map(r => r.y));
      for (let y = 0; y < H; y++) {
        if (cleared.has(y)) continue;
        if (wy !== y) for (let x = 0; x < W; x++) s.board[wy * W + x] = s.board[y * W + x];
        wy++;
      }
      for (let y = wy; y < H; y++) for (let x = 0; x < W; x++) s.board[y * W + x] = 0;
    }

    const n = rows.length;
    const levelBefore = s.level;

    // Combo
    s.combo = n > 0 ? s.combo + 1 : -1;

    // B2B
    const difficult = n > 0 && (n === 4 || tspin !== 'none');
    let b2bBonus = false;
    if (n > 0) {
      if (difficult) { s.b2b++; b2bBonus = s.b2b >= 2; }
      else s.b2b = 0;
    }

    // Base action points
    let pts = 0;
    if (tspin === 'full') pts = SCORE_TSPIN[n] || 0;
    else if (tspin === 'mini') pts = SCORE_MINI[n] || 0;
    else if (n > 0) pts = SCORE_LINES[n] || 0;
    if (b2bBonus) pts = Math.floor(pts * 1.5);

    // Combo bonus
    let comboPts = 0;
    if (s.combo >= 1) comboPts = 50 * s.combo;

    // Perfect clear
    let pc = false;
    if (n > 0) {
      pc = true;
      for (let i = 0; i < W * H; i++) if (s.board[i] !== 0) { pc = false; break; }
    }
    let pcPts = 0;
    if (pc) pcPts = (n === 4 && b2bBonus) ? 3200 : (SCORE_PC[n] || 0);

    let golden = false;
    if (a.gold && n > 0) { pts *= 2; golden = true; }   // GOLDEN payout
    const gained = (pts + comboPts + pcPts) * levelBefore;
    s.score += gained;

    // Lines & level
    s.lines += n;
    const newLevel = 1 + Math.floor(s.lines / 10);
    const levelUp = newLevel > s.level;
    s.level = newLevel;

    // Modern top-out rule: locking above the skyline is SAFE — the game only
    // ends when a new piece can't spawn (block out). Enables high-stack REN play.

    const ev = {
      type: 'lock',
      piece: a.t,
      cells,
      lines: n,
      rows,
      tspin,
      b2b: s.b2b,
      b2bBonus,
      combo: s.combo,
      points: gained,
      golden,
      pc,
      levelBefore,
      level: s.level,
      levelUp,
      over: s.over,
    };
    s.lastClear = ev;
    s.active = null;
    return ev;
  }

  function stackHeight(s) {
    for (let y = H - 1; y >= 0; y--) {
      for (let x = 0; x < W; x++) if (s.board[y * W + x] !== 0) return y + 1;
    }
    return 0;
  }

  const Core = {
    W, H, VISIBLE, TYPES, ID, COLORS, SHAPES, OFFS,
    newGame, spawn, refillQueue,
    cellsOf, collides, cellFilled,
    tryMove, tryRotate, grounded, ghostDist, hardDrop, swapHold,
    checkTSpin, lock, gravitySec, stackHeight,
    mulberry32,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = Core;
  if (typeof window !== 'undefined') { window.TN = window.TN || {}; window.TN.Core = Core; }
})();
