// Quantum Chess 3D — game logic.
// Classical chess via chess.js; the quantum layer (superposition, split, merge,
// measurement on capture) is implemented here, following Cantwell's quantum
// chess rules where possible. Departures are documented in the rules panel
// and in README.md.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Chess } from 'chess.js';

// ---------------------------------------------------------------------------
// Board coordinates
// ---------------------------------------------------------------------------
export const FILES = 'abcdefgh';
export function sqCoords(sq) {
  return { f: FILES.indexOf(sq[0]), r: sq.charCodeAt(1) - 49 }; // r 0..7
}
export function coordsToSq(f, r) {
  if (f < 0 || f > 7 || r < 0 || r > 7) return null;
  return FILES[f] + String(r + 1);
}
export function squareToWorld(sq) {
  const { f, r } = sqCoords(sq);
  return { x: f - 3.5, z: 4.5 - (r + 1) };
}
export function worldToSquare(x, z) {
  const f = Math.round(x + 3.5);
  const r = Math.round(4.5 - z) - 1;
  return coordsToSq(f, r);
}
export const PIECE_NAMES = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
export const PIECE_LETTER = { p: '', n: 'N', b: 'B', r: 'R', q: 'Q', k: 'K' };
export const PIECE_VALUE = { q: 9, r: 5, b: 3, n: 3, p: 1, k: 0 };
export const UNICODE = {
  w: { k: '\u2654', q: '\u2655', r: '\u2656', b: '\u2657', n: '\u2658', p: '\u2659' },
  b: { k: '\u265A', q: '\u265B', r: '\u265C', b: '\u265D', n: '\u265E', p: '\u265F' },
};
export const other = (c) => (c === 'w' ? 'b' : 'w');

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------
// A piece: { id, type, color, squares: [sq] | [sq1, sq2], primary: 0 }
// A superposed piece has two squares, each with probability 0.5 (amplitude
// 1/sqrt(2)). The reference board used for chess.js move generation places a
// superposed piece on its primary branch (squares[primary]).
// State: { pieces: Map, turn, castling: {K,Q,k,q}, ep: null|{square,pawnId},
//          capturedBy: {w:[], b:[]}, log: [], over, halfmove, fullmove }

export function createInitialState() {
  const pieces = new Map();
  const back = ['r', 'n', 'b', 'q', 'k', 'b', 'n', 'r'];
  for (const color of ['w', 'b']) {
    const home = color === 'w' ? '1' : '8';
    const pawnRank = color === 'w' ? '2' : '7';
    back.forEach((type, i) => {
      const id = color + (type === 'k' ? 'K' : type === 'q' ? 'Q' : type.toUpperCase() + i);
      pieces.set(id, { id, type, color, squares: [FILES[i] + home], primary: 0 });
    });
    for (let i = 0; i < 8; i++) {
      const id = color + 'P' + i;
      pieces.set(id, { id, type: 'p', color, squares: [FILES[i] + pawnRank], primary: 0 });
    }
  }
  return {
    pieces, turn: 'w',
    castling: { K: true, Q: true, k: true, q: true },
    ep: null, capturedBy: { w: [], b: [] }, log: [],
    over: null, halfmove: 0, fullmove: 1,
  };
}

export function cloneState(s) {
  const pieces = new Map();
  for (const [id, p] of s.pieces) pieces.set(id, { ...p, squares: [...p.squares] });
  return {
    pieces, turn: s.turn, castling: { ...s.castling },
    ep: s.ep ? { ...s.ep } : null,
    capturedBy: { w: [...s.capturedBy.w], b: [...s.capturedBy.b] },
    log: [...s.log], over: s.over ? { ...s.over } : null,
    halfmove: s.halfmove, fullmove: s.fullmove,
  };
}

// Occupancy: every branch of every piece counts as occupying its square.
export function occupancy(state) {
  const occ = new Map(); // square -> { id, type, color }
  for (const p of state.pieces.values()) {
    for (const sq of p.squares) occ.set(sq, { id: p.id, type: p.type, color: p.color });
  }
  return occ;
}

export function pieceAt(state, sq) {
  for (const p of state.pieces.values()) if (p.squares.includes(sq)) return p;
  return null;
}
export function kingOf(state, color) {
  for (const p of state.pieces.values()) if (p.type === 'k' && p.color === color) return p;
  return null;
}
export function isSuperposed(p) { return p.squares.length === 2; }

// FEN for the reference board: superposed pieces sit on their primary branch.
// `overrides` maps pieceId -> square, to place a piece on a chosen branch.
export function stateToFen(state, overrides = {}) {
  const board = Array.from({ length: 8 }, () => Array(8).fill(null));
  for (const p of state.pieces.values()) {
    const sq = overrides[p.id] || p.squares[p.primary];
    const { f, r } = sqCoords(sq);
    board[r][f] = p.color === 'w' ? p.type.toUpperCase() : p.type;
  }
  let placement = '';
  for (let r = 7; r >= 0; r--) {
    let empty = 0;
    for (let f = 0; f < 8; f++) {
      if (board[r][f]) { if (empty) { placement += empty; empty = 0; } placement += board[r][f]; }
      else empty++;
    }
    if (empty) placement += empty;
    if (r > 0) placement += '/';
  }
  // Castling rights: only when king and rook are definite and unmoved.
  const wk = kingOf(state, 'w'), bk = kingOf(state, 'b');
  const rookOn = (sq, color) => {
    const p = pieceAt(state, sq);
    return p && p.type === 'r' && p.color === color && !isSuperposed(p);
  };
  let castling = '';
  if (state.castling.K && wk && !isSuperposed(wk) && wk.squares[0] === 'e1' && rookOn('h1', 'w')) castling += 'K';
  if (state.castling.Q && wk && !isSuperposed(wk) && wk.squares[0] === 'e1' && rookOn('a1', 'w')) castling += 'Q';
  if (state.castling.k && bk && !isSuperposed(bk) && bk.squares[0] === 'e8' && rookOn('h8', 'b')) castling += 'k';
  if (state.castling.q && bk && !isSuperposed(bk) && bk.squares[0] === 'e8' && rookOn('a8', 'b')) castling += 'q';
  if (!castling) castling = '-';
  // En passant square: only when a pawn of the side to move could capture it.
  let ep = '-';
  if (state.ep) {
    const { f, r } = sqCoords(state.ep.square);
    const dir = state.turn === 'w' ? 1 : -1;
    for (const df of [-1, 1]) {
      const adj = coordsToSq(f + df, r - dir);
      if (!adj) continue;
      const p = pieceAt(state, adj);
      if (p && p.type === 'p' && p.color === state.turn) { ep = state.ep.square; break; }
    }
  }
  return `${placement} ${state.turn} ${castling} ${ep} ${state.halfmove} ${state.fullmove}`;
}

// ---------------------------------------------------------------------------
// Attack detection (branch aware: every branch attacks and blocks)
// ---------------------------------------------------------------------------
const KNIGHT_JUMPS = [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]];
const KING_STEPS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
const ROOK_DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const BISHOP_DIRS = [[1, 1], [1, -1], [-1, 1], [-1, -1]];

export function attackedSquares(state, byColor) {
  const occ = occupancy(state);
  const attacked = new Set();
  for (const p of state.pieces.values()) {
    if (p.color !== byColor) continue;
    for (const sq of p.squares) {
      const { f, r } = sqCoords(sq);
      if (p.type === 'p') {
        const dir = p.color === 'w' ? 1 : -1;
        for (const df of [-1, 1]) { const t = coordsToSq(f + df, r + dir); if (t) attacked.add(t); }
      } else if (p.type === 'n') {
        for (const [df, dr] of KNIGHT_JUMPS) { const t = coordsToSq(f + df, r + dr); if (t) attacked.add(t); }
      } else if (p.type === 'k') {
        for (const [df, dr] of KING_STEPS) { const t = coordsToSq(f + df, r + dr); if (t) attacked.add(t); }
      } else {
        const dirs = [];
        if (p.type === 'r' || p.type === 'q') dirs.push(...ROOK_DIRS);
        if (p.type === 'b' || p.type === 'q') dirs.push(...BISHOP_DIRS);
        for (const [df, dr] of dirs) {
          let nf = f + df, nr = r + dr;
          while (true) {
            const t = coordsToSq(nf, nr);
            if (!t) break;
            attacked.add(t);
            if (occ.has(t)) break;
            nf += df; nr += dr;
          }
        }
      }
    }
  }
  return attacked;
}

export function kingInCheck(state, color) {
  const king = kingOf(state, color);
  if (!king) return { inCheck: false, attackedBranches: [] };
  const attacked = attackedSquares(state, other(color));
  const attackedBranches = king.squares.filter((sq) => attacked.has(sq));
  return { inCheck: attackedBranches.length > 0, attackedBranches };
}

// ---------------------------------------------------------------------------
// Move generation
// ---------------------------------------------------------------------------
// Squares strictly between from and to (sliding moves only).
function squaresBetween(from, to) {
  const a = sqCoords(from), b = sqCoords(to);
  const df = Math.sign(b.f - a.f), dr = Math.sign(b.r - a.r);
  if (df !== 0 && dr !== 0 && Math.abs(b.f - a.f) !== Math.abs(b.r - a.r)) return [];
  if (df === 0 && dr === 0) return [];
  const out = [];
  let f = a.f + df, r = a.r + dr;
  while (f !== b.f || r !== b.r) { out.push(coordsToSq(f, r)); f += df; r += dr; }
  return out;
}

// Classical candidate moves for a piece standing on `from` (one branch).
// Returns [{ to, isCapture, measureVictimId|null, isCastle, isEp, isPromotion }].
// `selfBlocks`: when true, the piece's own other branch blocks sliding moves
// (used for merge targets, where the piece stays on both branches).
export function classicalCandidates(state, piece, from, selfBlocks = false) {
  const occ = occupancy(state);
  const overrides = { [piece.id]: from };
  const fen = stateToFen(state, overrides);
  const game = new Chess(fen);
  const verbose = game.moves({ square: from, verbose: true });
  const out = [];
  const seenTo = new Set();
  for (const m of verbose) {
    const to = m.to;
    if (m.flags.includes('k') || m.flags.includes('q')) {
      // Castling: only when king and rook are definite.
      if (isSuperposed(piece)) continue;
      const rookSq = m.flags.includes('k') ? (piece.color === 'w' ? 'h1' : 'h8') : (piece.color === 'w' ? 'a1' : 'a8');
      const rook = pieceAt(state, rookSq);
      if (!rook || isSuperposed(rook)) continue;
    }
    if (m.flags.includes('e')) {
      // En passant: the captured pawn is always definite (pawns never split).
      const capSq = to[0] + from[1];
      const cap = pieceAt(state, capSq);
      if (!cap || isSuperposed(cap)) continue;
    }
    // Path must not cross a secondary-branch square (not on the reference board).
    const between = squaresBetween(from, to);
    let blocked = false;
    for (const sq of between) {
      const o = occ.get(sq);
      if (o && o.id !== piece.id) { blocked = true; break; }
      if (selfBlocks && o && o.id === piece.id) { blocked = true; break; }
    }
    if (blocked) continue;
    // Landing square: no friendly branch there.
    const target = occ.get(to);
    if (target && target.color === piece.color) continue;
    const isCapture = !!target && target.color !== piece.color;
    const measureVictimId = isCapture && isSuperposed(state.pieces.get(target.id)) ? target.id : null;
    const isPromotion = m.flags.includes('p');
    if (isPromotion && seenTo.has(to)) continue; // one entry per destination; choice at execution
    seenTo.add(to);
    out.push({
      to, isCapture, measureVictimId,
      isCastle: m.flags.includes('k') || m.flags.includes('q'),
      isEp: m.flags.includes('e'), isPromotion,
    });
  }
  return out;
}

// A move is legal only if, after it, the mover's king is safe in every branch.
// For measurement captures, both outcomes must be safe.
export function moveLeavesKingSafe(state, move) {
  if (move.kind === 'classical' && move.measureVictimId) {
    for (const outcome of ['success', 'failure']) {
      const { state: ns } = applyMove(state, move, outcome);
      if (kingInCheck(ns, move.color).inCheck) return false;
    }
    return true;
  }
  const { state: ns } = applyMove(state, move);
  return !kingInCheck(ns, move.color).inCheck;
}

export function legalClassicalMoves(state, piece, from, selfBlocks = false) {
  return classicalCandidates(state, piece, from, selfBlocks).filter((c) => {
    const move = { kind: 'classical', pieceId: piece.id, color: piece.color, from, to: c.to, isCapture: c.isCapture, measureVictimId: c.measureVictimId, isCastle: c.isCastle, isEp: c.isEp, isPromotion: c.isPromotion };
    return moveLeavesKingSafe(state, move);
  });
}

// Split: definite non-pawn piece to two empty, legal destinations at once.
export function splitDestinations(state, piece) {
  if (isSuperposed(piece) || piece.type === 'p') return [];
  const dests = legalClassicalMoves(state, piece, piece.squares[0])
    .filter((c) => !c.isCapture);
  // A destination is a split target only if it is empty of every branch.
  const occ = occupancy(state);
  return dests.filter((c) => !occ.has(c.to)).map((c) => c.to);
}

export function splitIsLegal(state, piece, to1, to2) {
  if (to1 === to2) return false;
  const dests = splitDestinations(state, piece);
  if (!dests.includes(to1) || !dests.includes(to2)) return false;
  const move = { kind: 'split', pieceId: piece.id, color: piece.color, from: piece.squares[0], to1, to2 };
  return moveLeavesKingSafe(state, move);
}

// Merge: superposed piece to a square reachable from both branches.
export function mergeDestinations(state, piece) {
  if (!isSuperposed(piece)) return [];
  const [b1, b2] = piece.squares;
  const fromB1 = legalClassicalMoves(state, piece, b1, true).filter((c) => !c.isCapture).map((c) => c.to);
  const fromB2 = legalClassicalMoves(state, piece, b2, true).filter((c) => !c.isCapture).map((c) => c.to);
  const occ = occupancy(state);
  return fromB1.filter((sq) => fromB2.includes(sq) && !occ.has(sq) && sq !== b1 && sq !== b2)
    .filter((sq) => {
      const move = { kind: 'merge', pieceId: piece.id, color: piece.color, from1: b1, from2: b2, to: sq };
      return moveLeavesKingSafe(state, move);
    });
}

// Does the side have any legal move (classical, split or merge)?
export function hasAnyLegalMove(state, color) {
  for (const p of state.pieces.values()) {
    if (p.color !== color) continue;
    for (const branch of p.squares) {
      if (legalClassicalMoves(state, p, branch).length > 0) return true;
    }
    if (!isSuperposed(p) && p.type !== 'p') {
      const dests = splitDestinations(state, p);
      for (let i = 0; i < dests.length; i++) {
        for (let j = i + 1; j < dests.length; j++) {
          if (splitIsLegal(state, p, dests[i], dests[j])) return true;
        }
      }
    }
    if (isSuperposed(p)) {
      if (mergeDestinations(state, p).length > 0) return true;
    }
  }
  return false;
}

export function gameStatus(state) {
  const check = kingInCheck(state, state.turn);
  if (check.inCheck) {
    if (!hasAnyLegalMove(state, state.turn)) {
      return { over: true, winner: other(state.turn), reason: 'checkmate', inCheck: true };
    }
    return { over: false, inCheck: true };
  }
  if (!hasAnyLegalMove(state, state.turn)) {
    return { over: true, winner: null, reason: 'stalemate', inCheck: false };
  }
  return { over: false, inCheck: false };
}

// ---------------------------------------------------------------------------
// Applying moves (pure: returns a new state plus log events)
// ---------------------------------------------------------------------------
// Events: { text, cls } with cls '' | 'q-event' | 'q-collapse'.
function sanFor(state, move) {
  // Build a FEN with the moving piece on `from` and, for a measurement
  // capture, the victim on the target square, so chess.js gives correct SAN.
  const overrides = { [move.pieceId]: move.from };
  if (move.measureVictimId) overrides[move.measureVictimId] = move.to;
  const game = new Chess(stateToFen(state, overrides));
  // A promotion move needs a promotion piece; default to queen for SAN
  // purposes (legality simulation has no chosen piece yet).
  const m = game.move({ from: move.from, to: move.to, ...(move.isPromotion ? { promotion: move.promotion || 'q' } : {}) });
  return m ? m.san : `${PIECE_LETTER[state.pieces.get(move.pieceId).type]}${move.from}-${move.to}`;
}

export function applyMove(state, move, forcedOutcome = null) {
  const ns = cloneState(state);
  const events = [];
  const piece = ns.pieces.get(move.pieceId);
  const mover = move.color;
  const prefix = mover === 'w' ? `${state.fullmove}. ` : `${state.fullmove}... `;

  if (move.kind === 'classical') {
    const from = move.from, to = move.to;
    const wasSuperposed = isSuperposed(piece);
    if (wasSuperposed) {
      piece.squares = [from];
      piece.primary = 0;
      events.push({ text: `${mover === 'w' ? 'White' : 'Black'} ${PIECE_NAMES[piece.type]} collapsed to ${from} (selected branch)`, cls: 'q-collapse' });
    }
    let san;
    if (move.measureVictimId) {
      const victim = ns.pieces.get(move.measureVictimId);
      const outcome = forcedOutcome || (Math.random() < 0.5 ? 'success' : 'failure');
      const otherSq = victim.squares.find((sq) => sq !== to);
      san = sanFor(state, move);
      if (outcome === 'success') {
        ns.pieces.delete(move.measureVictimId);
        ns.capturedBy[mover].push(victim.type);
        piece.squares = [to];
        events.push({ text: `Measurement: ${other(victim.color) === 'w' ? 'white' : 'black'} ${PIECE_NAMES[victim.type]} collapsed to ${to} (50%) — capture succeeded`, cls: 'q-event' });
      } else {
        victim.squares = [otherSq];
        victim.primary = 0;
        piece.squares = [to];
        events.push({ text: `Measurement: ${victim.color === 'w' ? 'white' : 'black'} ${PIECE_NAMES[victim.type]} collapsed to ${otherSq} (50%) — capture failed, ${PIECE_NAMES[victim.type]} survives on ${otherSq}`, cls: 'q-event' });
      }
    } else if (move.isCapture) {
      const victim = pieceAt(ns, to);
      if (victim) { ns.pieces.delete(victim.id); ns.capturedBy[mover].push(victim.type); }
      piece.squares = [to];
      san = sanFor(state, move);
    } else {
      piece.squares = [to];
      san = sanFor(state, move);
    }
    // Castling: move the rook too.
    if (move.isCastle) {
      const home = mover === 'w' ? '1' : '8';
      if (to === 'g' + home) { const rook = pieceAt(ns, 'h' + home); if (rook) rook.squares = ['f' + home]; }
      if (to === 'c' + home) { const rook = pieceAt(ns, 'a' + home); if (rook) rook.squares = ['d' + home]; }
    }
    // En passant: remove the captured pawn.
    if (move.isEp) {
      const capSq = to[0] + from[1];
      const cap = pieceAt(ns, capSq);
      if (cap) { ns.pieces.delete(cap.id); ns.capturedBy[mover].push(cap.type); }
    }
    // Promotion.
    if (move.isPromotion && move.promotion) piece.type = move.promotion;
    // Castling rights.
    if (piece.type === 'k') { ns.castling[mover === 'w' ? 'K' : 'k'] = false; ns.castling[mover === 'w' ? 'Q' : 'q'] = false; }
    if (from === 'a1') ns.castling.Q = false;
    if (from === 'h1') ns.castling.K = false;
    if (from === 'a8') ns.castling.q = false;
    if (from === 'h8') ns.castling.k = false;
    if (to === 'a1') ns.castling.Q = false;
    if (to === 'h1') ns.castling.K = false;
    if (to === 'a8') ns.castling.q = false;
    if (to === 'h8') ns.castling.k = false;
    // En passant square: set on a two-square pawn move, cleared otherwise.
    if (piece.type === 'p' && Math.abs(sqCoords(to).r - sqCoords(from).r) === 2) {
      ns.ep = { square: from[0] + String((sqCoords(from).r + sqCoords(to).r) / 2 + 1), pawnId: piece.id };
    } else ns.ep = null;
    ns.halfmove = (piece.type === 'p' || move.isCapture) ? 0 : ns.halfmove + 1;
    if (mover === 'b') ns.fullmove += 1;
    events.push({ text: prefix + san, cls: '' });
    ns.turn = other(mover);
    return { state: ns, events };
  }

  if (move.kind === 'split') {
    piece.squares = [move.to1, move.to2];
    piece.primary = 0;
    if (piece.type === 'k') { ns.castling[mover === 'w' ? 'K' : 'k'] = false; ns.castling[mover === 'w' ? 'Q' : 'q'] = false; }
    if (move.from === 'a1') ns.castling.Q = false;
    if (move.from === 'h1') ns.castling.K = false;
    if (move.from === 'a8') ns.castling.q = false;
    if (move.from === 'h8') ns.castling.k = false;
    ns.ep = null;
    ns.halfmove += 1;
    if (mover === 'b') ns.fullmove += 1;
    const label = `${PIECE_LETTER[piece.type]}${move.from}^${move.to1}${move.to2}`;
    events.push({ text: `${prefix}${label} — split into superposition (50/50)`, cls: 'q-event' });
    ns.turn = other(mover);
    return { state: ns, events };
  }

  if (move.kind === 'merge') {
    piece.squares = [move.to];
    piece.primary = 0;
    if (piece.type === 'k') { ns.castling[mover === 'w' ? 'K' : 'k'] = false; ns.castling[mover === 'w' ? 'Q' : 'q'] = false; }
    for (const sq of [move.from1, move.from2]) {
      if (sq === 'a1') ns.castling.Q = false;
      if (sq === 'h1') ns.castling.K = false;
      if (sq === 'a8') ns.castling.q = false;
      if (sq === 'h8') ns.castling.k = false;
    }
    ns.ep = null;
    ns.halfmove += 1;
    if (mover === 'b') ns.fullmove += 1;
    const label = `${PIECE_LETTER[piece.type]}${move.from1}${move.from2}^${move.to}`;
    events.push({ text: `${prefix}${label} — merge to a definite square`, cls: 'q-event' });
    ns.turn = other(mover);
    return { state: ns, events };
  }

  throw new Error('unknown move kind: ' + move.kind);
}

// Load a position from a FEN (test hook and future use). All pieces definite.
export function stateFromFen(fen) {
  const game = new Chess(fen);
  const board = game.board();
  const pieces = new Map();
  const counts = {};
  for (let r = 0; r < 8; r++) {
    for (let f = 0; f < 8; f++) {
      const cell = board[r][f];
      if (!cell) continue;
      const color = cell.color;
      const key = color + cell.type;
      counts[key] = (counts[key] || 0) + 1;
      const id = color + cell.type.toUpperCase() + counts[key];
      pieces.set(id, { id, type: cell.type, color, squares: [cell.square], primary: 0 });
    }
  }
  const parts = fen.split(' ');
  const castlingStr = parts[2] || '-';
  return {
    pieces, turn: game.turn(),
    castling: { K: castlingStr.includes('K'), Q: castlingStr.includes('Q'), k: castlingStr.includes('k'), q: castlingStr.includes('q') },
    ep: null, capturedBy: { w: [], b: [] }, log: [],
    over: null, halfmove: parseInt(parts[4] || '0', 10), fullmove: parseInt(parts[5] || '1', 10),
  };
}

// ---------------------------------------------------------------------------
// Three.js scene
// ---------------------------------------------------------------------------
const container = document.getElementById('scene-container');
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
container.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0e1015);
const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
camera.position.set(0, 10, 10.5);

const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(0, 0, 0);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.minDistance = 6;
controls.maxDistance = 24;
controls.maxPolarAngle = Math.PI / 2 - 0.04;

scene.add(new THREE.AmbientLight(0xffffff, 0.55));
const hemi = new THREE.HemisphereLight(0x8899bb, 0x332211, 0.5);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xffffff, 1.4);
sun.position.set(6, 12, 7);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.left = -7; sun.shadow.camera.right = 7;
sun.shadow.camera.top = 7; sun.shadow.camera.bottom = -7;
scene.add(sun);

const boardGroup = new THREE.Group();
const piecesGroup = new THREE.Group();
const highlightGroup = new THREE.Group();
scene.add(boardGroup, piecesGroup, highlightGroup);

const LIGHT_SQ = 0xf0d9b5, DARK_SQ = 0xb58863;
const squareMeshes = new Map();
{
  const base = new THREE.Mesh(
    new THREE.BoxGeometry(9.6, 0.3, 9.6),
    new THREE.MeshStandardMaterial({ color: 0x3a2f28, roughness: 0.8 })
  );
  base.position.y = -0.16;
  base.receiveShadow = true;
  boardGroup.add(base);
  const sqGeo = new THREE.BoxGeometry(0.96, 0.12, 0.96);
  for (let f = 0; f < 8; f++) {
    for (let r = 0; r < 8; r++) {
      const sq = coordsToSq(f, r);
      const mesh = new THREE.Mesh(sqGeo, new THREE.MeshStandardMaterial({
        color: (f + r) % 2 === 0 ? DARK_SQ : LIGHT_SQ, roughness: 0.7,
      }));
      const { x, z } = squareToWorld(sq);
      mesh.position.set(x, 0.06, z);
      mesh.receiveShadow = true;
      mesh.userData.square = sq;
      boardGroup.add(mesh);
      squareMeshes.set(sq, mesh);
    }
  }
}

// ---------------------------------------------------------------------------
// Piece meshes (built from primitives, distinct silhouettes)
// ---------------------------------------------------------------------------
function matFor(color, ghost) {
  return new THREE.MeshStandardMaterial({
    color: color === 'w' ? 0xf5f0e6 : 0x2a2a30,
    roughness: 0.35, metalness: 0.15,
    transparent: !!ghost, opacity: ghost ? 0.45 : 1, depthWrite: !ghost,
  });
}
function part(geo, mat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.rotation.set(rx, ry, rz);
  m.castShadow = true;
  return m;
}
function buildPieceMesh(type, color, ghost) {
  const mat = matFor(color, ghost);
  const g = new THREE.Group();
  const cyl = (rt, rb, h) => new THREE.CylinderGeometry(rt, rb, h, 24);
  if (type === 'p') {
    g.add(part(cyl(0.26, 0.3, 0.1), mat, 0, 0.05, 0));
    g.add(part(cyl(0.13, 0.17, 0.22), mat, 0, 0.2, 0));
    g.add(part(new THREE.SphereGeometry(0.17, 20, 16), mat, 0, 0.42, 0));
  } else if (type === 'r') {
    g.add(part(cyl(0.28, 0.32, 0.1), mat, 0, 0.05, 0));
    g.add(part(cyl(0.21, 0.25, 0.38), mat, 0, 0.29, 0));
    g.add(part(new THREE.BoxGeometry(0.5, 0.1, 0.5), mat, 0, 0.53, 0));
    for (const [cx, cz] of [[-0.19, -0.19], [-0.19, 0.19], [0.19, -0.19], [0.19, 0.19]]) {
      g.add(part(new THREE.BoxGeometry(0.13, 0.1, 0.13), mat, cx, 0.62, cz));
    }
  } else if (type === 'n') {
    g.add(part(cyl(0.28, 0.32, 0.1), mat, 0, 0.05, 0));
    g.add(part(new THREE.BoxGeometry(0.42, 0.3, 0.5), mat, 0, 0.25, 0));
    g.add(part(new THREE.BoxGeometry(0.26, 0.5, 0.3), mat, 0, 0.55, -0.08, -0.45, 0, 0));
    g.add(part(new THREE.BoxGeometry(0.2, 0.16, 0.32), mat, 0, 0.62, -0.28, -0.45, 0, 0));
    g.add(part(new THREE.BoxGeometry(0.07, 0.16, 0.07), mat, -0.09, 0.85, -0.18, -0.45, 0, 0));
    g.add(part(new THREE.BoxGeometry(0.07, 0.16, 0.07), mat, 0.09, 0.85, -0.18, -0.45, 0, 0));
    if (color === 'b') g.rotation.y = Math.PI; // knights face the enemy
  } else if (type === 'b') {
    g.add(part(cyl(0.28, 0.32, 0.1), mat, 0, 0.05, 0));
    g.add(part(cyl(0.2, 0.24, 0.32), mat, 0, 0.26, 0));
    g.add(part(new THREE.ConeGeometry(0.24, 0.38, 24), mat, 0, 0.6, 0));
    g.add(part(new THREE.SphereGeometry(0.08, 16, 12), mat, 0, 0.84, 0));
  } else if (type === 'q') {
    g.add(part(cyl(0.3, 0.34, 0.1), mat, 0, 0.05, 0));
    g.add(part(cyl(0.24, 0.28, 0.42), mat, 0, 0.31, 0));
    g.add(part(new THREE.ConeGeometry(0.3, 0.28, 24), mat, 0, 0.66, 0));
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      g.add(part(new THREE.SphereGeometry(0.06, 12, 10), mat, Math.cos(a) * 0.24, 0.78, Math.sin(a) * 0.24));
    }
    g.add(part(new THREE.SphereGeometry(0.09, 16, 12), mat, 0, 0.82, 0));
  } else if (type === 'k') {
    g.add(part(cyl(0.3, 0.34, 0.1), mat, 0, 0.05, 0));
    g.add(part(cyl(0.25, 0.29, 0.5), mat, 0, 0.35, 0));
    g.add(part(cyl(0.28, 0.28, 0.08, 24), mat, 0, 0.62, 0));
    g.add(part(new THREE.BoxGeometry(0.1, 0.32, 0.1), mat, 0, 0.82, 0));
    g.add(part(new THREE.BoxGeometry(0.26, 0.1, 0.1), mat, 0, 0.84, 0));
  }
  return g;
}

function makeLabelSprite(text) {
  const canvas = document.createElement('canvas');
  canvas.width = 128; canvas.height = 64;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = 'rgba(10,14,20,0.8)';
  ctx.beginPath(); ctx.roundRect(6, 6, 116, 52, 12); ctx.fill();
  ctx.fillStyle = '#6fc3d8';
  ctx.font = 'bold 32px sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(text, 64, 34);
  const tex = new THREE.CanvasTexture(canvas);
  const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
  spr.scale.set(0.9, 0.45, 1);
  return spr;
}

function flatDisc(radius, color, opacity = 0.85) {
  const m = new THREE.Mesh(
    new THREE.CylinderGeometry(radius, radius, 0.04, 28),
    new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.7, transparent: true, opacity })
  );
  return m;
}
function flatRing(inner, outer, color, opacity = 0.9) {
  const m = new THREE.Mesh(
    new THREE.TorusGeometry((inner + outer) / 2, (outer - inner) / 2, 8, 36),
    new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.7, transparent: true, opacity })
  );
  m.rotation.x = -Math.PI / 2;
  return m;
}

// ---------------------------------------------------------------------------
// Game state + UI state
// ---------------------------------------------------------------------------
let state = createInitialState();
const ui = {
  selected: null, // { pieceId, branch }
  mode: 'move', // 'move' | 'split' | 'merge'
  destinations: [], // classical candidates for the selected branch
  splitTargets: [],
  mergeTargets: [],
  splitFirst: null,
  pendingPromotion: null,
  lastMoveSquares: [],
};

const $ = (id) => document.getElementById(id);
const statusEl = $('status'), turnDot = $('turn-dot'), turnText = $('turn-text'),
  checkBadge = $('check-badge'), selectionInfo = $('selection-info'),
  modeButtons = $('mode-buttons'), btnMove = $('btn-move'), btnSplit = $('btn-split'),
  btnMerge = $('btn-merge'), capturedByWhite = $('captured-by-white'),
  capturedByBlack = $('captured-by-black'), probList = $('prob-list'),
  moveLogEl = $('move-log'), promoDialog = $('promotion-dialog');

function setStatus(text) { statusEl.textContent = text; }

function buildPieces() {
  piecesGroup.clear();
  for (const p of state.pieces.values()) {
    for (const sq of p.squares) {
      const ghost = isSuperposed(p);
      const mesh = buildPieceMesh(p.type, p.color, ghost);
      const { x, z } = squareToWorld(sq);
      mesh.position.set(x, 0.12, z);
      mesh.userData.square = sq;
      mesh.userData.pieceId = p.id;
      piecesGroup.add(mesh);
      if (ghost) {
        const ring = flatRing(0.4, 0.48, 0x6fc3d8, 0.9);
        ring.position.set(x, 0.15, z);
        ring.userData.square = sq;
        piecesGroup.add(ring);
        const label = makeLabelSprite('50%');
        label.position.set(x, 1.55, z);
        label.userData.square = sq;
        piecesGroup.add(label);
      }
    }
  }
}

function buildHighlights() {
  highlightGroup.clear();
  for (const sq of ui.lastMoveSquares) {
    const { x, z } = squareToWorld(sq);
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(0.96, 0.96),
      new THREE.MeshStandardMaterial({ color: 0x6fa8dc, transparent: true, opacity: 0.22, depthWrite: false })
    );
    m.rotation.x = -Math.PI / 2;
    m.position.set(x, 0.13, z);
    m.userData.square = sq;
    highlightGroup.add(m);
  }
  if (ui.selected) {
    const { x, z } = squareToWorld(ui.selected.branch);
    const ring = flatRing(0.38, 0.48, 0xe0a458, 0.95);
    ring.position.set(x, 0.15, z);
    ring.userData.square = ui.selected.branch;
    highlightGroup.add(ring);
    if (ui.mode === 'move') {
      for (const d of ui.destinations) {
        const { x: dx, z: dz } = squareToWorld(d.to);
        const marker = d.isCapture || d.measureVictimId
          ? flatRing(0.3, 0.44, 0xe06c5b, 0.95)
          : flatDisc(0.28, 0x7fc97f, 0.85);
        marker.position.set(dx, 0.15, dz);
        marker.userData.square = d.to;
        highlightGroup.add(marker);
      }
    } else if (ui.mode === 'split') {
      for (const to of ui.splitTargets) {
        const { x: dx, z: dz } = squareToWorld(to);
        const marker = flatDisc(to === ui.splitFirst ? 0.36 : 0.28, 0x6fc3d8, 0.9);
        marker.position.set(dx, 0.15, dz);
        marker.userData.square = to;
        highlightGroup.add(marker);
      }
    } else if (ui.mode === 'merge') {
      for (const to of ui.mergeTargets) {
        const { x: dx, z: dz } = squareToWorld(to);
        const marker = flatDisc(0.28, 0x6fc3d8, 0.9);
        marker.position.set(dx, 0.15, dz);
        marker.userData.square = to;
        highlightGroup.add(marker);
      }
    }
  }
}

// ---------------------------------------------------------------------------
// UI panels
// ---------------------------------------------------------------------------
function updateTurnIndicator(inCheck) {
  const over = state.over;
  if (over) {
    turnText.textContent = over.reason === 'checkmate'
      ? `Checkmate — ${over.winner === 'w' ? 'White' : 'Black'} wins`
      : 'Stalemate — draw';
    checkBadge.classList.add('hidden');
    turnDot.className = 'dot ' + (over.winner === 'b' ? 'black' : 'white');
    return;
  }
  const white = state.turn === 'w';
  turnDot.className = 'dot ' + (white ? 'white' : 'black');
  turnText.textContent = white ? 'White to move' : 'Black to move';
  checkBadge.classList.toggle('hidden', !inCheck);
}

function updateCaptured() {
  // Captured by White are black pieces; captured by Black are white pieces.
  capturedByWhite.textContent = state.capturedBy.w.length
    ? [...state.capturedBy.w].sort((a, b) => PIECE_VALUE[b] - PIECE_VALUE[a]).map((t) => UNICODE.b[t]).join(' ')
    : 'none yet';
  capturedByBlack.textContent = state.capturedBy.b.length
    ? [...state.capturedBy.b].sort((a, b) => PIECE_VALUE[b] - PIECE_VALUE[a]).map((t) => UNICODE.w[t]).join(' ')
    : 'none yet';
}

function updateProbabilities() {
  const sup = [...state.pieces.values()].filter(isSuperposed);
  if (!sup.length) { probList.textContent = 'No piece is in superposition.'; return; }
  probList.innerHTML = sup.map((p) =>
    `<div class="prob-item"><b>${p.color === 'w' ? 'White' : 'Black'} ${PIECE_NAMES[p.type]}</b>: ${p.squares[0]} 50% &middot; ${p.squares[1]} 50%</div>`
  ).join('');
}

function updateSelectionInfo() {
  if (!ui.selected) { selectionInfo.textContent = 'No piece selected.'; return; }
  const p = state.pieces.get(ui.selected.pieceId);
  if (!p) { selectionInfo.textContent = 'No piece selected.'; return; }
  const who = p.color === 'w' ? 'White' : 'Black';
  if (isSuperposed(p)) {
    selectionInfo.textContent = `${who} ${PIECE_NAMES[p.type]} in superposition: ${p.squares[0]} 50% / ${p.squares[1]} 50%. Selected branch ${ui.selected.branch}.`;
  } else {
    selectionInfo.textContent = `${who} ${PIECE_NAMES[p.type]} on ${p.squares[0]}.`;
  }
}

function renderLog() {
  moveLogEl.innerHTML = state.log.map((e) =>
    `<li class="${e.cls}">${e.text}</li>`).join('');
  moveLogEl.scrollTop = moveLogEl.scrollHeight;
}

function updateAll() {
  buildPieces();
  buildHighlights();
  updateTurnIndicator(kingInCheck(state, state.turn).inCheck);
  updateCaptured();
  updateProbabilities();
  updateSelectionInfo();
  renderLog();
}

// ---------------------------------------------------------------------------
// Interaction
// ---------------------------------------------------------------------------
function computeDestinations() {
  const sel = ui.selected;
  if (!sel) return;
  const p = state.pieces.get(sel.pieceId);
  if (!p) return;
  if (ui.mode === 'move') {
    ui.destinations = legalClassicalMoves(state, p, sel.branch);
  } else if (ui.mode === 'split') {
    ui.splitTargets = splitDestinations(state, p);
  } else if (ui.mode === 'merge') {
    ui.mergeTargets = mergeDestinations(state, p);
  }
}

function refreshModeButtons() {
  const sel = ui.selected;
  if (!sel) { modeButtons.classList.add('hidden'); return; }
  const p = state.pieces.get(sel.pieceId);
  if (!p) { modeButtons.classList.add('hidden'); return; }
  modeButtons.classList.remove('hidden');
  const canSplit = !isSuperposed(p) && p.type !== 'p' && splitDestinations(state, p).length >= 2;
  const canMerge = isSuperposed(p) && mergeDestinations(state, p).length >= 1;
  btnSplit.disabled = !canSplit;
  btnMerge.disabled = !canMerge;
  btnMove.disabled = false;
  btnMove.classList.toggle('active', ui.mode === 'move');
  btnSplit.classList.toggle('active', ui.mode === 'split');
  btnMerge.classList.toggle('active', ui.mode === 'merge');
}

function setMode(mode) {
  const sel = ui.selected;
  if (!sel) return;
  ui.mode = mode;
  ui.splitFirst = null;
  computeDestinations();
  refreshModeButtons();
  buildHighlights();
  updateSelectionInfo();
  const p = state.pieces.get(sel.pieceId);
  if (mode === 'split') setStatus(`Split ${PIECE_NAMES[p.type]}: pick two target squares.`);
  else if (mode === 'merge') setStatus(`Merge ${PIECE_NAMES[p.type]}: pick a square reachable from both branches.`);
  else setStatus(`Move ${PIECE_NAMES[p.type]}: pick a highlighted destination.`);
}

function selectPiece(p, branch) {
  ui.selected = { pieceId: p.id, branch };
  ui.mode = 'move';
  ui.splitFirst = null;
  computeDestinations();
  refreshModeButtons();
  buildHighlights();
  updateSelectionInfo();
  const destCount = ui.destinations.length;
  setStatus(isSuperposed(p)
    ? `${p.color === 'w' ? 'White' : 'Black'} ${PIECE_NAMES[p.type]} on ${branch} (superposed). Moving collapses it to this branch first. ${destCount} destination${destCount === 1 ? '' : 's'}.`
    : `${p.color === 'w' ? 'White' : 'Black'} ${PIECE_NAMES[p.type]} on ${branch}. ${destCount} destination${destCount === 1 ? '' : 's'}.`);
}

function clearSelection() {
  ui.selected = null;
  ui.mode = 'move';
  ui.splitFirst = null;
  ui.destinations = [];
  ui.splitTargets = [];
  ui.mergeTargets = [];
  refreshModeButtons();
  buildHighlights();
  updateSelectionInfo();
}

function applyAndRender(move) {
  const { state: ns, events } = applyMove(state, move);
  state = ns;
  for (const e of events) state.log.push(e);
  if (move.kind === 'classical') ui.lastMoveSquares = [move.from, move.to];
  else if (move.kind === 'split') ui.lastMoveSquares = [move.from, move.to1, move.to2];
  else ui.lastMoveSquares = [move.from1, move.from2, move.to];
  clearSelection();
  const status = gameStatus(state);
  if (status.over) {
    state.over = status;
    updateAll();
    setStatus(status.reason === 'checkmate'
      ? `Checkmate — ${status.winner === 'w' ? 'White' : 'Black'} wins.`
      : 'Stalemate — draw.');
  } else {
    updateAll();
    setStatus(status.inCheck
      ? `${state.turn === 'w' ? 'White' : 'Black'} to move — in check.`
      : `${state.turn === 'w' ? 'White' : 'Black'} to move.`);
  }
}

function doClassicalMove(piece, from, to, dest, promotion = null) {
  const move = {
    kind: 'classical', pieceId: piece.id, color: piece.color, from, to,
    isCapture: dest.isCapture, measureVictimId: dest.measureVictimId,
    isCastle: dest.isCastle, isEp: dest.isEp, isPromotion: dest.isPromotion, promotion,
  };
  applyAndRender(move);
}

function doSplitMove(piece, to1, to2) {
  applyAndRender({ kind: 'split', pieceId: piece.id, color: piece.color, from: piece.squares[0], to1, to2 });
}

function doMergeMove(piece, to) {
  applyAndRender({ kind: 'merge', pieceId: piece.id, color: piece.color, from1: piece.squares[0], from2: piece.squares[1], to });
}

function onSquareClick(sq) {
  if (state.over) { setStatus('Game over. Start a new game.'); return; }
  if (ui.pendingPromotion) return;
  const sel = ui.selected;
  if (!sel) {
    const p = pieceAt(state, sq);
    if (!p || p.color !== state.turn) { setStatus('Select one of your pieces.'); return; }
    selectPiece(p, sq);
    return;
  }
  const selPiece = state.pieces.get(sel.pieceId);
  if (!selPiece) { clearSelection(); return; }
  // Clicked the selected piece itself.
  if (selPiece.squares.includes(sq)) {
    if (isSuperposed(selPiece) && sq !== sel.branch) { selectPiece(selPiece, sq); return; }
    clearSelection();
    setStatus(`${state.turn === 'w' ? 'White' : 'Black'} to move. Select a piece.`);
    return;
  }
  // Clicked another own piece: select it instead.
  const clicked = pieceAt(state, sq);
  if (clicked && clicked.color === state.turn) { selectPiece(clicked, sq); return; }
  if (ui.mode === 'move') {
    const dest = ui.destinations.find((d) => d.to === sq);
    if (!dest) { setStatus('That square is not a legal destination.'); return; }
    if (dest.isPromotion) { openPromotionDialog(selPiece, sel.branch, sq, dest); return; }
    doClassicalMove(selPiece, sel.branch, sq, dest);
  } else if (ui.mode === 'split') {
    if (!ui.splitTargets.includes(sq)) { setStatus('Pick a highlighted square for the split.'); return; }
    if (!ui.splitFirst) {
      ui.splitFirst = sq;
      buildHighlights();
      setStatus(`Split: first target ${sq}. Pick a second target square.`);
      return;
    }
    if (sq === ui.splitFirst) { ui.splitFirst = null; buildHighlights(); return; }
    if (!splitIsLegal(state, selPiece, ui.splitFirst, sq)) { setStatus('That pair of targets is not a legal split.'); return; }
    doSplitMove(selPiece, ui.splitFirst, sq);
  } else if (ui.mode === 'merge') {
    if (!ui.mergeTargets.includes(sq)) { setStatus('Pick a highlighted square for the merge.'); return; }
    doMergeMove(selPiece, sq);
  }
}

function openPromotionDialog(piece, from, to, dest) {
  ui.pendingPromotion = { pieceId: piece.id, from, to, dest };
  promoDialog.classList.remove('hidden');
}
function closePromotionDialog() {
  ui.pendingPromotion = null;
  promoDialog.classList.add('hidden');
}
promoDialog.querySelectorAll('[data-promo]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const pending = ui.pendingPromotion;
    if (!pending) return;
    closePromotionDialog();
    const piece = state.pieces.get(pending.pieceId);
    if (!piece) return;
    doClassicalMove(piece, pending.from, pending.to, pending.dest, btn.dataset.promo);
  });
});
promoDialog.addEventListener('click', (e) => { if (e.target === promoDialog) closePromotionDialog(); });

btnMove.addEventListener('click', () => setMode('move'));
btnSplit.addEventListener('click', () => setMode('split'));
btnMerge.addEventListener('click', () => setMode('merge'));

$('btn-new-game').addEventListener('click', () => {
  state = createInitialState();
  ui.selected = null; ui.mode = 'move'; ui.splitFirst = null;
  ui.destinations = []; ui.splitTargets = []; ui.mergeTargets = [];
  ui.pendingPromotion = null; ui.lastMoveSquares = [];
  closePromotionDialog();
  refreshModeButtons();
  updateAll();
  setStatus('New game. White to move. Select a piece.');
});

// ---------------------------------------------------------------------------
// Picking (click vs drag)
// ---------------------------------------------------------------------------
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
let downAt = null;

function pickSquare(e) {
  const rect = renderer.domElement.getBoundingClientRect();
  pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
  pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(pointer, camera);
  const hits = raycaster.intersectObjects(scene.children, true);
  for (const hit of hits) {
    let o = hit.object;
    while (o) {
      if (o.userData && o.userData.square) return o.userData.square;
      o = o.parent;
    }
  }
  return null;
}

renderer.domElement.addEventListener('pointerdown', (e) => {
  downAt = { x: e.clientX, y: e.clientY, t: Date.now() };
});
renderer.domElement.addEventListener('pointerup', (e) => {
  if (!downAt) return;
  const dx = e.clientX - downAt.x, dy = e.clientY - downAt.y;
  const dt = Date.now() - downAt.t;
  downAt = null;
  if (Math.hypot(dx, dy) > 6 || dt > 600) return; // it was a drag, not a click
  const sq = pickSquare(e);
  if (sq) onSquareClick(sq);
});

// ---------------------------------------------------------------------------
// Resize + render loop
// ---------------------------------------------------------------------------
function resize() {
  const w = container.clientWidth, h = container.clientHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(container);
resize();

function animate() {
  requestAnimationFrame(animate);
  controls.update();
  renderer.render(scene, camera);
}
animate();

// ---------------------------------------------------------------------------
// Test hook (used by the automated playtest; not part of the UI)
// ---------------------------------------------------------------------------
window.__qc = {
  version: '1.0.0',
  fen: () => stateToFen(state),
  state: () => ({
    turn: state.turn,
    over: state.over,
    check: kingInCheck(state, state.turn),
    pieces: [...state.pieces.values()].map((p) => ({ id: p.id, type: p.type, color: p.color, squares: [...p.squares] })),
    capturedBy: { w: [...state.capturedBy.w], b: [...state.capturedBy.b] },
    log: state.log.map((e) => e.text),
  }),
  squareScreen: (sq) => {
    const { x, z } = squareToWorld(sq);
    const v = new THREE.Vector3(x, 0.3, z).project(camera);
    const rect = renderer.domElement.getBoundingClientRect();
    return {
      x: (v.x * 0.5 + 0.5) * rect.width + rect.left,
      y: (-v.y * 0.5 + 0.5) * rect.height + rect.top,
    };
  },
  selectSquare: (sq) => onSquareClick(sq),
  setMode: (m) => setMode(m),
  loadFen: (fen) => {
    state = stateFromFen(fen);
    ui.selected = null; ui.mode = 'move'; ui.splitFirst = null;
    ui.destinations = []; ui.splitTargets = []; ui.mergeTargets = [];
    ui.pendingPromotion = null; ui.lastMoveSquares = [];
    refreshModeButtons();
    updateAll();
    setStatus('Position loaded. ' + (state.turn === 'w' ? 'White' : 'Black') + ' to move.');
  },
};

// ---------------------------------------------------------------------------
// Init
// ---------------------------------------------------------------------------
updateAll();
setStatus('White to move. Select a piece.');
