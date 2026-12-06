// Rubik's Cube solver for make.fun's rubiks-cube-solver-01-run-20261206 bounty.
// Kociemba two-phase algorithm, implemented from scratch: cubie model, Kociemba
// coordinates (twist, flip, slice, URFtoDLF, URtoDF), move tables and pruning tables
// generated at runtime, d1-first two-phase search with a node budget (deterministic:
// it counts search nodes, never reads the clock). Half-turn metric throughout.
// Per cube: a first solution of at most 22 moves, then the remaining node budget
// improves it. 30M nodes per cube, ~22s for a set of 10 on the author's machine.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Rubik's Cube two-phase solver (Kociemba), written from scratch for the make.fun bounty.
// Own implementation: cubie model, Kociemba coordinates, move/pruning tables (generated at
// runtime), d1-first two-phase search with a node budget (deterministic, never the clock).
// Half-turn metric throughout (U, U2, U' each cost 1 move).

// ---------------------------------------------------------------- cube model
// Corners URF,UFL,ULB,UBR,DFR,DLF,DBL,DRB = 0..7; edges UR,UF,UL,UB,DR,DF,DL,DB,FR,FL,BL,BR = 0..11.
const FACES = 'URFDLB';
// The six face turns as cubie permutations (new[to] = old[from]) + orientation deltas.
// Standard Kociemba move cubes.
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // U
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // R
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] }, // F
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // D
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // L
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] }, // B
];
// Facelet indices (face*9 + row*3 + col, faces U,R,F,D,L,B) of each cubie position,
// in the order: U/D facelet first, then the other two clockwise as seen from outside.
const CORNER_FACELET = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET = [
  [5, 10], [7, 19], [3, 37], [1, 46],
  [32, 16], [28, 25], [30, 43], [34, 52],
  [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

function cubeFromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  const seenC = new Set(), seenE = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const c0 = s[CORNER_FACELET[i][ori]], c1 = s[CORNER_FACELET[i][(ori + 1) % 3]], c2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    let j = -1;
    for (let k = 0; k < 8; k++) if (CORNER_COLOR[k][0] === c0 && CORNER_COLOR[k][1] === c1 && CORNER_COLOR[k][2] === c2) { j = k; break; }
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j); cp[i] = j; co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]], b = s[EDGE_FACELET[i][1]];
    let j = -1, o = 0;
    for (let k = 0; k < 12; k++) if (EDGE_COLOR[k][0] === a && EDGE_COLOR[k][1] === b) { j = k; break; }
    if (j < 0) { for (let k = 0; k < 12; k++) if (EDGE_COLOR[k][0] === b && EDGE_COLOR[k][1] === a) { j = k; o = 1; break; } }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j); ep[i] = j; eo[i] = o;
  }
  const c = { cp, co, ep, eo };
  if (cubeToFacelets(c) !== s) return null;
  return c;
}

function cubeToFacelets(c) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + c.co[i]) % 3]] = CORNER_COLOR[c.cp[i]][n];
  for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + c.eo[i]) % 2]] = EDGE_COLOR[c.ep[i]][n];
  return out.join('');
}

function cubeTurn(c, m) {
  // m = face*3 + power (0 quarter, 1 half, 2 counter-quarter); apply face turn power+1 times.
  const f = BASIC[(m / 3) | 0];
  const reps = (m % 3) + 1;
  for (let r = 0; r < reps; r++) {
    const ncp = new Array(8), nco = new Array(8), nep = new Array(12), neo = new Array(12);
    for (let to = 0; to < 8; to++) { const from = f.cp[to]; ncp[to] = c.cp[from]; nco[to] = (c.co[from] + f.co[to]) % 3; }
    for (let to = 0; to < 12; to++) { const from = f.ep[to]; nep[to] = c.ep[from]; neo[to] = (c.eo[from] + f.eo[to]) % 2; }
    c.cp = ncp; c.co = nco; c.ep = nep; c.eo = neo;
  }
  return c;
}

function cubeSolved(c) {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// ---------------------------------------------------------------- coordinates
const Cnk = (n, k) => {
  if (n < k) return 0;
  if (k > n / 2) k = n - k;
  let s = 1;
  for (let i = n, j = 1; i !== n - k; i--, j++) { s *= i; s /= j; }
  return s;
};
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320, 362880, 3628800, 39916800, 479001600];

// Permutation index of the cubies `lo..hi` (corners if isCorner) among their positions.
// Encoding: index = comb * fact(k) + perm, k = hi-lo+1, where `comb` ranks the set of
// positions the subset occupies and `perm` is the Lehmer code of the subset in scan order.
// With fromEnd=false the combination is ranked scanning positions upward (colex);
// with fromEnd=true it is ranked scanning downward, so combination 0 is the HIGHEST
// positions -- for the slice edges (8..11) that means combination 0 is the slice
// positions {8,9,10,11}, which phase-2 moves preserve as a set (Kociemba's convention:
// the phase-2 slice coordinate is then just the permutation of the slice edges, 0..23).
// (Self-consistent encoding; move tables are built from get/set so any bijection works,
// as long as get and set invert each other.)
function coordGet(c, isCorner, lo, hi, fromEnd = false) {
  const perm = isCorner ? c.cp : c.ep;
  const N = isCorner ? 8 : 12;
  const k = hi - lo + 1;
  let comb = 0, x = 0;
  const our = [];
  if (!fromEnd) {
    for (let j = 0; j < N; j++) {
      if (lo <= perm[j] && perm[j] <= hi) { comb += Cnk(j, x + 1); our.push(perm[j]); x++; }
    }
  } else {
    for (let j = N - 1; j >= 0; j--) {
      if (lo <= perm[j] && perm[j] <= hi) { comb += Cnk(N - 1 - j, x + 1); our.push(perm[j]); x++; }
    }
    // The permutation code is always computed on the cubies in ASCENDING position order
    // (so the identity maps to code 0); the descending scan above collected them reversed.
    our.reverse();
  }
  // Lehmer code of `our` in scan order
  let p = 0;
  for (let i = 0; i < k; i++) {
    let cnt = 0;
    for (let j = i + 1; j < k; j++) if (our[j] < our[i]) cnt++;
    p = p * (k - i) + cnt;
  }
  return comb * FACT[k] + p;
}
function coordSet(c, isCorner, lo, hi, index, fromEnd = false) {
  const k = hi - lo + 1;
  const N = isCorner ? 8 : 12;
  const perm = isCorner ? c.cp : c.ep;
  for (let j = 0; j < N; j++) perm[j] = -1; // positions outside the subset are "don't care"
  const b = index % FACT[k];
  let a = (index / FACT[k]) | 0;
  // Unrank the combination. Both encodings rank a set {r_0 < ... < r_{k-1}} as
  // sum_i C(r_i, i+1) (colex): for fromEnd=false the r's ARE the positions; for
  // fromEnd=true the positions are N-1-r_i (descending). Standard colex unranking:
  // the largest element is the largest j with C(j, k) <= a, then recurse.
  const r = [];
  let rem = k - 1;
  for (let j = N - 1; j >= 0; j--) {
    const cc = Cnk(j, rem + 1);
    if (a >= cc) { r.push(j); a -= cc; rem--; }
  }
  r.reverse(); // ascending r_0 < ... < r_{k-1}
  // Scan order of `get`'s permutation part is ASCENDING positions in both encodings:
  // fromEnd=false positions are r as is; fromEnd=true positions are N-1-r_i, reversed
  // to ascending order.
  const scanPos = fromEnd ? r.map((v) => N - 1 - v).reverse() : r;
  // Unrank the permutation (Lehmer code, digits extracted least-significant first).
  const digits = new Array(k);
  let bb = b;
  for (let i = k - 1; i >= 0; i--) { digits[i] = bb % (k - i); bb = (bb / (k - i)) | 0; }
  const avail = [];
  for (let v = lo; v <= hi; v++) avail.push(v);
  for (let i = 0; i < k; i++) perm[scanPos[i]] = avail.splice(digits[i], 1)[0];
  return c;
}
const twistGet = (c) => { let v = 0; for (let i = 0; i < 7; i++) v = 3 * v + c.co[i]; return v; };
const twistSet = (c, t) => {
  let parity = 0;
  for (let i = 6; i >= 0; i--) { const o = t % 3; t = (t / 3) | 0; c.co[i] = o; parity += o; }
  c.co[7] = (3 - (parity % 3)) % 3; return c;
};
const flipGet = (c) => { let v = 0; for (let i = 0; i < 11; i++) v = 2 * v + c.eo[i]; return v; };
const flipSet = (c, f) => {
  let parity = 0;
  for (let i = 10; i >= 0; i--) { const o = f % 2; f = (f / 2) | 0; c.eo[i] = o; parity += o; }
  c.eo[11] = (2 - (parity % 2)) % 2; return c;
};
const cornerParity = (c) => {
  let s = 0;
  for (let i = 7; i >= 1; i--) for (let j = i - 1; j >= 0; j--) if (c.cp[j] > c.cp[i]) s++;
  return s % 2;
};

const N_TWIST = 2187, N_FLIP = 2048, N_FRTOBR = 11880, N_SLICE = 495, N_SLICE2 = 24;
const N_URFTODLF = 20160, N_URTODF = 20160, N_URTOUL = 1320, N_UBTODF = 1320;

// ---------------------------------------------------------------- tables
const T = {};
let tablesReady = false;

function freshCube() {
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
}
function moveTable(size, get, set) {
  const table = new Int32Array(size * 18); // values can exceed 16 bits (URtoDF reaches 665,279)
  const cube = freshCube();
  for (let i = 0; i < size; i++) {
    set(cube, i);
    for (let f = 0; f < 6; f++) {
      for (let p = 0; p < 3; p++) {
        cubeTurn(cube, f * 3); // one quarter turn; entries are for 1, 2, 3 quarter turns
        table[i * 18 + f * 3 + p] = get(cube);
      }
      cubeTurn(cube, f * 3); // fourth quarter turn restores the face
    }
  }
  return table;
}
// Specialized BFS for the combined (twist, flip) table: index = twist*2048 + flip.
// Inlined transitions (no callback, no division: 2048 is a power of two).
function pruningTwistFlip() {
  const size = N_TWIST * N_FLIP;
  const table = new Uint8Array(size).fill(255);
  table[0] = 0;
  const queue = new Uint32Array(size);
  let head = 0, tail = 0;
  queue[tail++] = 0;
  const tw = T.twist, fl = T.flip;
  while (head < tail) {
    const i = queue[head++];
    const d = table[i] + 1;
    const twBase = (i >> 11) * 18, flBase = (i & 2047) * 18;
    for (let m = 0; m < 18; m++) {
      const j = tw[twBase + m] * 2048 + fl[flBase + m];
      if (table[j] === 255) { table[j] = d; queue[tail++] = j; }
    }
  }
  return table;
}
// Specialized BFS for a (slice, coord) table: index = coord*495 + slice, where the slice
// transition comes from the FRtoBR move table with permutation 0 as representative.
function pruningSliceCoord(coordTable, coordSize) {
  const size = N_SLICE * coordSize;
  const table = new Uint8Array(size).fill(255);
  table[0] = 0;
  const queue = new Uint32Array(size);
  let head = 0, tail = 0;
  queue[tail++] = 0;
  const FR = T.FRtoBR;
  while (head < tail) {
    const i = queue[head++];
    const d = table[i] + 1;
    const slice = i % N_SLICE, cBase = ((i / N_SLICE) | 0) * 18, frBase = slice * 24 * 18;
    for (let m = 0; m < 18; m++) {
      const j = coordTable[cBase + m] * N_SLICE + ((FR[frBase + m] / 24) | 0);
      if (table[j] === 255) { table[j] = d; queue[tail++] = j; }
    }
  }
  return table;
}
// Specialized BFS for a phase-2 (coord, slicePerm, parity) table:
// index = (coord*24 + slicePerm)*2 + parity; only the 10 phase-2 moves.
function pruningPhase2(coordTable, coordSize) {
  const size = N_SLICE2 * coordSize * 2;
  const table = new Uint8Array(size).fill(255);
  table[0] = 0;
  const queue = new Uint32Array(size);
  let head = 0, tail = 0;
  queue[tail++] = 0;
  const FR = T.FRtoBR, PM = T.PARITY_MOVE;
  while (head < tail) {
    const i = queue[head++];
    const d = table[i] + 1;
    const parity = i & 1, slice = ((i >> 1) % N_SLICE2), cBase = ((i / 48) | 0) * 18;
    for (let k = 0; k < 10; k++) {
      const m = MOVES2[k];
      const j = (coordTable[cBase + m] * N_SLICE2 + FR[slice * 18 + m]) * 2 + PM[parity][m];
      if (table[j] === 255) { table[j] = d; queue[tail++] = j; }
    }
  }
  return table;
}

function initTables() {
  if (tablesReady) return;
  const t0 = Date.now();
  const bd = {};
  const mark = (name) => { bd[name] = Date.now() - t0; };
  T.twist = moveTable(N_TWIST, twistGet, twistSet); mark('twist');
  T.flip = moveTable(N_FLIP, flipGet, flipSet); mark('flip');
  T.FRtoBR = moveTable(N_FRTOBR, (c) => coordGet(c, false, 8, 11, true), (c, i) => coordSet(c, false, 8, 11, i, true)); mark('FRtoBR');
  T.URFtoDLF = moveTable(N_URFTODLF, (c) => coordGet(c, true, 0, 5), (c, i) => coordSet(c, true, 0, 5, i)); mark('URFtoDLF');
  T.URtoDF = moveTable(N_URTODF, (c) => coordGet(c, false, 0, 5), (c, i) => coordSet(c, false, 0, 5, i)); mark('URtoDF');
  T.URtoUL = moveTable(N_URTOUL, (c) => coordGet(c, false, 0, 2), (c, i) => coordSet(c, false, 0, 2, i)); mark('URtoUL');
  T.UBtoDF = moveTable(N_UBTODF, (c) => coordGet(c, false, 3, 5), (c, i) => coordSet(c, false, 3, 5, i)); mark('UBtoDF');
  // Merge URtoUL + UBtoDF -> URtoDF (for a phase-1 leaf; -1 when the two subsets overlap).
  T.merge = new Int32Array(336 * 336);
  const a = freshCube(), b = freshCube();
  for (let x = 0; x < 336; x++) {
    for (let y = 0; y < 336; y++) {
      coordSet(a, false, 0, 2, x);
      coordSet(b, false, 3, 5, y);
      let bad = false;
      for (let i = 0; i < 8; i++) {
        if (a.ep[i] !== -1) {
          if (b.ep[i] !== -1) { bad = true; break; }
          b.ep[i] = a.ep[i];
        }
      }
      // fill the remaining edge slots with the non-subset edges in order (they are -1 in both;
      // URtoDF only reads edges 0..5, whose positions are all covered by a/b)
      T.merge[x * 336 + y] = bad ? -1 : coordGet(b, false, 0, 5);
    }
  }
  T.sliceTwist = pruningSliceCoord(T.twist, N_TWIST); mark('sliceTwist');
  T.sliceFlip = pruningSliceCoord(T.flip, N_FLIP); mark('sliceFlip');
  const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
  const PARITY_MOVE = [
    [1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1],
    [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0],
  ];
  T.PARITY_MOVE = PARITY_MOVE;
  T.sliceURFtoDLFParity = pruningPhase2(T.URFtoDLF, N_URFTODLF); mark('sliceURFtoDLFParity');
  T.sliceURtoDFParity = pruningPhase2(T.URtoDF, N_URTODF); mark('sliceURtoDFParity');
  // Extra phase-1 bound: combined (twist, flip) distance, ignoring slice.
  T.twistFlip = pruningTwistFlip(); mark('twistFlip');
  T.genMs = Date.now() - t0;
  T.genBreakdown = bd;
  tablesReady = true;
}

// ---------------------------------------------------------------- search
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;
const NEXT1 = Array.from({ length: 7 }, (_, last) => {
  const out = [];
  for (let face = 0; face < 6; face++) if (last === 6 || (face !== last && face !== last - 3)) for (let p = 0; p < 3; p++) out.push(face * 3 + p);
  return Int8Array.from(out);
});
const NEXT2 = Array.from({ length: 7 }, (_, last) => Int8Array.from(MOVES2.filter((m) => last === 6 || (((m / 3) | 0) !== last && ((m / 3) | 0) !== last - 3))));

/**
 * Search for a solution of `cube` with length <= maxLength, spending at most `nodeLimit`
 * search nodes. With `stopAtFirst`, returns the first solution found; otherwise keeps
 * searching for shorter ones until the budget is spent or the tree is exhausted.
 * Returns { moves: number[]|null, nodes }.
 */
function solve(cube, { maxLength = 22, nodeLimit = Infinity, stopAtFirst = false, useTwistFlip = true, initialBest = null } = {}) {
  initTables();
  const flip0 = flipGet(cube), twist0 = twistGet(cube);
  const frtobr0 = coordGet(cube, false, 8, 11, true);
  const slice0 = (frtobr0 / 24) | 0;
  const parity0 = cornerParity(cube);
  const urftodlf0 = coordGet(cube, true, 0, 5);
  const urtoul0 = coordGet(cube, false, 0, 2);
  const ubtodf0 = coordGet(cube, false, 3, 5);
  const sliceTwist = T.sliceTwist, sliceFlip = T.sliceFlip, twistFlip = T.twistFlip;
  const FRtoBR = T.FRtoBR, URFtoDLF = T.URFtoDLF, URtoDF = T.URtoDF, URtoUL = T.URtoUL, UBtoDF = T.UBtoDF;
  const pURF = T.sliceURFtoDLFParity, pUR = T.sliceURtoDFParity, PARITY_MOVE = T.PARITY_MOVE;

  const path = new Int8Array(64);
  let best = initialBest ? Array.from(initialBest) : null;
  let bestLen = initialBest ? initialBest.length : maxLength + 1;
  let spent = 0, stop = false;

  const dist1 = (flip, twist, slice) => {
    const a = sliceFlip[N_SLICE * flip + slice];
    const b = sliceTwist[N_SLICE * twist + slice];
    if (!useTwistFlip) return a > b ? a : b;
    const c = twistFlip[N_FLIP * twist + flip];
    return a > b ? (a > c ? a : c) : (b > c ? b : c);
  };
  const dist2 = (urtodf, urftodlf, frtobr, parity) => {
    const a = pUR[(N_SLICE2 * urtodf + frtobr) * 2 + parity];
    const b = pURF[(N_SLICE2 * urftodlf + frtobr) * 2 + parity];
    return a > b ? a : b;
  };

  // NOTE: phase2's success depth is recorded through `foundDepth`.
  let foundDepth = -1;
  function phase2(depth, togo, urtodf, urftodlf, frtobr, parity, last) {
    if (++spent > nodeLimit) { stop = true; return false; }
    if (urtodf === 0 && urftodlf === 0 && frtobr === 0 && parity === 0) { foundDepth = depth; return true; }
    if (togo === 0) return false;
    if (dist2(urtodf, urftodlf, frtobr, parity) > togo) return false;
    const next = NEXT2[last];
    const urtoDFBase = urtodf * 18, urfBase = urftodlf * 18, frBase = frtobr * 18;
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      if (phase2(depth + 1, togo - 1, URtoDF[urtoDFBase + m], URFtoDLF[urfBase + m], FRtoBR[frBase + m], PARITY_MOVE[parity][m], (m / 3) | 0)) return true;
      if (stop) return false;
    }
    return false;
  }
  // Phase 2: iterative deepening on the completion length, so each phase-1 leaf yields
  // its SHORTEST completion (a single DFS bounded by the limit tends to return a longer
  // one first, which measurably costs score at a fixed node budget).
  function startPhase2(d1) {
    let urftodlf = urftodlf0, frtobr = frtobr0, parity = parity0, urtoul = urtoul0, ubtodf = ubtodf0;
    for (let i = 0; i < d1; i++) {
      const m = path[i];
      urftodlf = URFtoDLF[urftodlf * 18 + m];
      frtobr = FRtoBR[frtobr * 18 + m];
      parity = PARITY_MOVE[parity][m];
      urtoul = URtoUL[urtoul * 18 + m];
      ubtodf = UBtoDF[ubtodf * 18 + m];
    }
    const urtodf = T.merge[urtoul * 336 + ubtodf];
    if (urtodf < 0) return;
    const slice = frtobr % 24;
    const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    const limit = bestLen - 1 - d1;
    if (limit < 0) return;
    const d2min = dist2(urtodf, urftodlf, slice, parity);
    if (d2min > limit) return;
    for (let d2 = d2min; d2 <= limit; d2++) {
      foundDepth = -1;
      if (phase2(d1, d2, urtodf, urftodlf, slice, parity, last)) {
        best = Array.from(path.subarray(0, foundDepth));
        bestLen = foundDepth;
        if (stopAtFirst) stop = true;
        return;
      }
      if (stop) return;
    }
  }

  function phase1(depth, togo, flip, twist, slice, last) {
    if (++spent > nodeLimit) { stop = true; return; }
    if (togo === 0) {
      if (dist1(flip, twist, slice) === 0 && (depth === 0 || !IN_MOVES2[path[depth - 1]])) startPhase2(depth);
      return;
    }
    if (dist1(flip, twist, slice) > togo) return;
    const next = NEXT1[last];
    const flipBase = flip * 18, twistBase = twist * 18, frBase = slice * 24 * 18;
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      phase1(depth + 1, togo - 1, T.flip[flipBase + m], T.twist[twistBase + m], (T.FRtoBR[frBase + m] / 24) | 0, (m / 3) | 0);
      if (stop) return;
    }
  }

  for (let d1 = 0; d1 < bestLen && !stop; d1++) phase1(0, d1, flip0, twist0, slice0, 6);
  return { moves: best, nodes: Math.min(spent, nodeLimit) };
}

// Phase B spends the rest improving it.

const PER_CUBE_NODES = 30000000;
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

initTables();
for (const id of readdirSync(I).sort()) {
  const text = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
  const cube = cubeFromFacelets(text);
  let best = null;
  if (cube) {
    if (cubeSolved(cube)) {
      best = [];
    } else {
      const first = solve(cube, { maxLength: 22, nodeLimit: PER_CUBE_NODES, stopAtFirst: true });
      best = first.moves;
      if (best && first.nodes < PER_CUBE_NODES) {
        const improved = solve(cube, { maxLength: 22, nodeLimit: PER_CUBE_NODES - first.nodes, initialBest: best });
        if (improved.moves) best = improved.moves;
      }
    }
  }
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), (best ?? []).map(moveName).join(' ') + '\n');
}
