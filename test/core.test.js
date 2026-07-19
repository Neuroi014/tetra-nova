/* Node unit tests for core.js — run: node test/core.test.js */
'use strict';
const Core = require('../js/core.js');

let pass = 0, fail = 0;
function eq(actual, expected, msg) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (ok) { pass++; console.log('  ok  ' + msg); }
  else { fail++; console.error('  FAIL ' + msg + '\n       expected ' + JSON.stringify(expected) + ' got ' + JSON.stringify(actual)); }
}
function approx(actual, expected, eps, msg) {
  if (Math.abs(actual - expected) <= eps) { pass++; console.log('  ok  ' + msg); }
  else { fail++; console.error('  FAIL ' + msg + ' expected ~' + expected + ' got ' + actual); }
}
function fill(s, x, y, id) { s.board[y * Core.W + x] = id || 8 % 8 || 1; }
function fillRow(s, y, exceptCols) {
  const ex = new Set(exceptCols || []);
  for (let x = 0; x < Core.W; x++) if (!ex.has(x)) s.board[y * Core.W + x] = 1;
}

console.log('== 7-bag randomizer ==');
{
  const s = Core.newGame(123);
  const seen = [];
  for (let i = 0; i < 14; i++) { Core.spawn(s); seen.push(s.active.t); s.active = null; }
  const first7 = seen.slice(0, 7).sort().join('');
  const next7 = seen.slice(7).sort().join('');
  eq(first7, 'IJLOSTZ', 'first bag has each of 7 pieces once');
  eq(next7, 'IJLOSTZ', 'second bag has each of 7 pieces once');
}

console.log('== SRS basic rotation ==');
{
  const s = Core.newGame(1);
  Core.spawn(s, 'I');
  const r = Core.tryRotate(s, 1);
  eq(r && r.kick, 0, 'I spawn CW rotation uses kick 0');
  const cells = Core.cellsOf('I', s.active.rot, s.active.x, s.active.y).sort((a, b) => a[1] - b[1]);
  eq(cells, [[5, 18], [5, 19], [5, 20], [5, 21]], 'I becomes vertical in column 5');
}

console.log('== SRS wall kick ==');
{
  const s = Core.newGame(1);
  Core.spawn(s, 'T');
  s.active.rot = 1; s.active.x = 0; s.active.y = 1; // east-facing T hugging left wall
  const r = Core.tryRotate(s, -1); // 1 -> 0
  eq(!!r, true, 'T CCW at wall succeeds');
  eq(r.kick, 1, 'used kick test 2 (+1,0)');
  eq(s.active.x, 1, 'kicked one cell right');
}

console.log('== T-Spin 3-corner detection ==');
{
  const s = Core.newGame(1);
  // T pointing down at center (4,1): front corners (3,0),(5,0); back (3,2),(5,2)
  s.active = { t: 'T', rot: 2, x: 4, y: 1, lastRot: true, kick: 0, lowestY: 1, resets: 0 };
  fill(s, 3, 0, 1); fill(s, 5, 0, 1); fill(s, 5, 2, 1);
  eq(Core.checkTSpin(s), 'full', 'front×2 + back×1 = full T-Spin');

  const s2 = Core.newGame(1);
  s2.active = { t: 'T', rot: 2, x: 4, y: 1, lastRot: true, kick: 0, lowestY: 1, resets: 0 };
  fill(s2, 3, 2, 1); fill(s2, 5, 2, 1); fill(s2, 3, 0, 1);
  eq(Core.checkTSpin(s2), 'mini', 'back×2 + front×1 = mini');
  s2.active.kick = 4;
  eq(Core.checkTSpin(s2), 'full', 'TST kick (test 5) upgrades mini to full');
  s2.active.kick = 0; s2.active.lastRot = false;
  eq(Core.checkTSpin(s2), 'none', 'no rotation as last move = no T-Spin');
}

console.log('== T-Spin Double scoring ==');
{
  const s = Core.newGame(1);
  fillRow(s, 0, [4]);
  fillRow(s, 1, [3, 4, 5]);
  fill(s, 5, 2, 1); // overhang / back corner
  s.active = { t: 'T', rot: 2, x: 4, y: 1, lastRot: true, kick: 0, lowestY: 1, resets: 0 };
  const ev = Core.lock(s);
  eq(ev.lines, 2, 'clears 2 lines');
  eq(ev.tspin, 'full', 'detected as full T-Spin');
  eq(ev.points, 1200, 'TSD = 1200 x level 1');
  eq(s.board[0 * 10 + 5], 1, 'overhang block fell to row 0');
}

console.log('== Back-to-Back Tetris ==');
{
  const s = Core.newGame(1);
  fill(s, 0, 10, 1); // sentinel block so clears are never perfect clears
  const doTetris = () => {
    for (let y = 0; y < 4; y++) fillRow(s, y, [9]);
    Core.spawn(s, 'I');
    Core.tryRotate(s, 1);
    for (let i = 0; i < 4; i++) Core.tryMove(s, 1, 0);
    Core.hardDrop(s);
    return Core.lock(s);
  };
  const e1 = doTetris();
  eq(e1.lines, 4, 'first tetris clears 4');
  eq(e1.points, 800, 'first tetris = 800');
  eq(e1.b2bBonus, false, 'no B2B bonus yet');
  const e2 = doTetris();
  eq(e2.b2bBonus, true, 'second consecutive tetris gets B2B');
  eq(e2.points, 1250, 'B2B tetris 1200 + combo 50');
  eq(s.score, 836 + 36 + 1250, 'total score incl. hard-drop cells');
}

console.log('== Combo ==');
{
  const s = Core.newGame(1);
  fillRow(s, 0, [4, 5]);
  Core.spawn(s, 'O'); Core.hardDrop(s);
  const e1 = Core.lock(s);
  eq(e1.lines, 1, 'first single');
  eq(e1.combo, 0, 'combo starts at 0');
  // leftover O cells now at (4,0),(5,0); complete the rest of row 0 again
  fillRow(s, 0, [4, 5]);
  s.board[0 * 10 + 4] = 0; s.board[0 * 10 + 5] = 0;
  Core.spawn(s, 'O'); Core.hardDrop(s);
  const e2 = Core.lock(s);
  eq(e2.lines, 1, 'second single');
  eq(e2.combo, 1, 'combo = 1');
  eq(e2.points, 150, '100 + combo 50');
}

console.log('== Perfect Clear ==');
{
  const s = Core.newGame(1);
  fillRow(s, 0, [6, 7, 8, 9]);
  Core.spawn(s, 'I');
  for (let i = 0; i < 3; i++) Core.tryMove(s, 1, 0);
  Core.hardDrop(s);
  const ev = Core.lock(s);
  eq(ev.lines, 1, 'single clear');
  eq(ev.pc, true, 'perfect clear detected');
  eq(ev.points, 900, '100 + PC 800');
}

console.log('== Gravity curve ==');
{
  approx(Core.gravitySec(1), 1.0, 1e-9, 'level 1 = 1.0s per row');
  approx(Core.gravitySec(5), Math.pow(0.772, 4), 1e-9, 'level 5 matches guideline formula');
  approx(Core.gravitySec(25), Core.gravitySec(20), 1e-12, 'speed caps at level 20');
}

console.log('== Hold ==');
{
  const s = Core.newGame(7);
  Core.spawn(s);
  const t0 = s.active.t;
  eq(Core.swapHold(s), true, 'first hold ok');
  eq(s.hold, t0, 'piece stored');
  eq(Core.swapHold(s), false, 'second hold same piece blocked');
}

console.log('== Top out ==');
{
  const s = Core.newGame(1);
  fill(s, 4, 20, 1);
  Core.spawn(s, 'T');
  eq(s.over, true, 'block out on obstructed spawn');
  eq(s.overReason, 'blockout', 'reason = blockout');

  const s2 = Core.newGame(1);
  for (let y = 0; y < 20; y++) { fill(s2, 3, y, 1); fill(s2, 4, y, 1); fill(s2, 5, y, 1); }
  Core.spawn(s2, 'T');
  eq(s2.over, false, 'spawns above stack');
  Core.lock(s2);
  eq(s2.over, false, 'locking above the skyline is SAFE (modern rule)');
  Core.spawn(s2, 'T');
  eq(s2.over, true, 'block out when spawn cells are occupied');
  eq(s2.overReason, 'blockout', 'reason = blockout');
}

console.log('== Ghost ==');
{
  const s = Core.newGame(1);
  Core.spawn(s, 'T');
  eq(Core.ghostDist(s), 20, 'T falls 20 to floor on empty board');
}

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
