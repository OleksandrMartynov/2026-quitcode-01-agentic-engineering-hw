import { describe, expect, it } from 'vitest';
import { WIN_SCORE, rootScores } from './ai';
import { applyMove, createGame } from './engine';
import {
  PUZZLE_COUNT,
  PUZZLE_TIERS,
  canonicalKey,
  defendingCells,
  generateTier,
  nextSolutionMove,
  playAttempt,
  puzzleStart,
  solutionOf,
  startAttempt,
  tierPuzzles,
  winDepth,
  winningCells,
} from './puzzles';
import type { Attempt, Puzzle } from './puzzles';
import { DEFAULT_SETTINGS } from './types';
import type { GameMode, GameState } from './types';

const position = (mode: GameMode, size: number, winLength: number, setup: number[]): GameState =>
  puzzleStart({ mode, size, winLength, setup });

const classic = (...setup: number[]) => position('classic', 3, 3, setup);

const empties = (state: GameState): number[] =>
  state.board.flatMap((cell, index) => (cell === null ? [index] : []));

/*
 * An independent oracle: the same "forced line within n moves" question,
 * answered with nothing but the engine's applyMove — no search mirror, no
 * do/undo. If the puzzle solver and this disagree, one of them is wrong.
 */
const engineWinsWith = (state: GameState, cell: number, moves: number): boolean => {
  const me = state.current;
  const next = applyMove(state, cell);
  if (next.outcome.type === 'win') return next.outcome.winner === me;
  if (moves <= 1 || next.outcome.type !== 'playing') return false;
  return empties(next).every((reply) => {
    const after = applyMove(next, reply);
    if (after.outcome.type !== 'playing') return false;
    return empties(after).some((own) => engineWinsWith(after, own, moves - 1));
  });
};

const engineForces = (state: GameState, moves: number): boolean =>
  empties(state).some((cell) => engineWinsWith(state, cell, moves));

const solveFully = (puzzle: Puzzle): Attempt => {
  let attempt = startAttempt(puzzle);
  for (let guard = 0; attempt.status === 'solving' && guard < 10; guard++) {
    attempt = playAttempt(attempt, nextSolutionMove(attempt)!);
  }
  return attempt;
};

const every = PUZZLE_TIERS.flatMap((tier) => tierPuzzles(tier.id));
const ofTier = (id: string) => tierPuzzles(id);
const smallBoard = every.filter((puzzle) => puzzle.size === 3);

describe('puzzle solver on hand-made positions', () => {
  // X: A1 B1, O: A2 B2 — X to move completes the top row at C1.
  const immediate = classic(0, 3, 1, 4);

  it('finds an immediate win and its depth', () => {
    expect(winningCells(immediate, 1)).toEqual([2]);
    expect(winDepth(immediate, 3)).toBe(1);
  });

  it('finds the fork that also blocks', () => {
    // X: B1 C2, O: A3 B2. O threatens C1-B2-A3, so X must take C1 — which
    // also makes two lines (top row and right column): a win in 2.
    const fork = classic(1, 6, 5, 4);
    expect(winDepth(fork, 1)).toBeNull();
    expect(winningCells(fork, 2)).toEqual([2]);
    expect(solutionOf(fork, 'win', 2)).toBe(2);
    // Not a "win in 3" puzzle: the fastest win is in 2.
    expect(solutionOf(fork, 'win', 3)).toBeNull();
  });

  it('knows the textbook defence: a corner opening is answered in the centre', () => {
    const corner = classic(8);
    expect(defendingCells(corner, 3)).toEqual([4]);
    expect(solutionOf(corner, 'defend', 3)).toBe(4);
  });

  it('does not call "block the open three" a defend puzzle', () => {
    // X: A1 B1 threatens C1 right now — that is a block, not a puzzle.
    const block = classic(0, 4, 1);
    expect(defendingCells(block, 1)).toEqual([2]);
    expect(solutionOf(block, 'defend', 2)).toBeNull();
  });

  it('does not call "win right now" a defend puzzle', () => {
    // X: A1 C2 B3, O: C1 A3 — O to move. X threatens a forced line, and the
    // only move that stops it is O's own winning B2 (C1-B2-A3). That is a
    // win in 1, not a defence.
    const ownWin = classic(0, 2, 5, 6, 7);
    expect(winningCells(ownWin, 1)).toEqual([4]);
    expect(defendingCells(ownWin, 3)).toEqual([4]);
    expect(solutionOf(ownWin, 'defend', 3)).toBeNull();
  });

  it('returns nothing for a finished game', () => {
    const won = classic(0, 3, 1, 4, 2);
    expect(winningCells(won, 2)).toEqual([]);
    expect(winDepth(won, 2)).toBeNull();
    expect(defendingCells(won, 2)).toEqual([]);
    expect(solutionOf(won, 'win', 1)).toBeNull();
  });

  it('applies the vanishing rule while searching', () => {
    // X: A1 B1 C3 (A1 is oldest), O: A2 B2 A3. X to move: C1 would complete the
    // top row — but placing a fourth mark removes A1 first, so it does not win.
    const vanishing = position('vanishing', 3, 3, [0, 3, 1, 4, 8, 6]);
    expect(winningCells(vanishing, 1)).toEqual([]);
    expect(engineForces(vanishing, 1)).toBe(false);
  });
});

describe('canonical positions', () => {
  it('gives every rotation and reflection the same key', () => {
    // X in a corner, O on the adjacent edge — all eight mirrors of it.
    const keys = [
      [0, 1],
      [2, 5],
      [8, 7],
      [6, 3],
      [2, 1],
      [0, 3],
      [6, 7],
      [8, 5],
    ].map((setup) => canonicalKey(classic(...setup)));
    expect(new Set(keys).size).toBe(1);
    expect(canonicalKey(classic(0, 4))).not.toBe(keys[0]);
  });

  it('tells Vanishing positions apart by the order of the marks', () => {
    // Same marks on the board, but X's oldest mark (the next to vanish)
    // differs. O's marks (B2, A2) break the left-right mirror — with O on
    // B2 and B3 the two games WOULD be mirrors of each other.
    const a = position('vanishing', 3, 3, [0, 4, 2, 3]);
    const b = position('vanishing', 3, 3, [2, 4, 0, 3]);
    expect(a.board).toEqual(b.board);
    expect(canonicalKey(a)).not.toBe(canonicalKey(b));
    // In Classic the same two games are one position.
    expect(canonicalKey(classic(0, 4, 2, 3))).toBe(canonicalKey(classic(2, 4, 0, 3)));
  });
});

describe('generated puzzle sets', () => {
  it('fills every tier, and the total matches PUZZLE_COUNT', () => {
    for (const tier of PUZZLE_TIERS) expect(ofTier(tier.id)).toHaveLength(tier.count);
    expect(every).toHaveLength(PUZZLE_COUNT);
    expect(tierPuzzles('no-such-tier')).toEqual([]);
  });

  it('is deterministic, so every player gets the same puzzles', () => {
    for (const tier of PUZZLE_TIERS) expect(generateTier(tier)).toEqual(ofTier(tier.id));
  });

  it('has unique ids and no two puzzles that are mirrors of each other', () => {
    expect(new Set(every.map((puzzle) => puzzle.id)).size).toBe(every.length);
    const keys = every.map((puzzle) => canonicalKey(puzzleStart(puzzle)));
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('starts each puzzle from a legal, unfinished game', () => {
    for (const puzzle of every) {
      const start = puzzleStart(puzzle);
      expect(start.moves).toHaveLength(puzzle.setup.length);
      expect(start.outcome.type).toBe('playing');
    }
  });

  it('proves each puzzle again from its stored position', () => {
    for (const puzzle of every) {
      expect(solutionOf(puzzleStart(puzzle), puzzle.kind, puzzle.depth)).toBe(puzzle.solution);
    }
  });

  it('includes the corner opening among the Classic defences', () => {
    const openings = ofTier('classic-defend').filter((puzzle) => puzzle.setup.length === 1);
    expect(openings.length).toBeGreaterThan(0);
    for (const puzzle of openings) expect(puzzle.solution).toBe(4);
  });
});

describe('every 3x3 puzzle against the engine-only oracle', () => {
  it('win puzzles: only the solution forces the line, and no faster win exists', () => {
    for (const puzzle of smallBoard.filter((candidate) => candidate.kind === 'win')) {
      const start = puzzleStart(puzzle);
      expect(engineForces(start, puzzle.depth - 1)).toBe(false);
      for (const cell of empties(start)) {
        expect(engineWinsWith(start, cell, puzzle.depth)).toBe(cell === puzzle.solution);
      }
    }
  });

  it('defend puzzles: only the solution leaves the rival without a forced line', () => {
    for (const puzzle of smallBoard.filter((candidate) => candidate.kind === 'defend')) {
      const start = puzzleStart(puzzle);
      for (const cell of empties(start)) {
        const after = applyMove(start, cell);
        const stopped = after.outcome.type !== 'playing' || !engineForces(after, puzzle.depth);
        expect(stopped).toBe(cell === puzzle.solution);
      }
    }
  });
});

describe('Grand puzzles against the engine-only oracle', () => {
  it('only the solution forces the line in 3, and there is no win in 2', () => {
    for (const puzzle of ofTier('grand-win')) {
      const start = puzzleStart(puzzle);
      expect(engineForces(start, 2)).toBe(false);
      for (const cell of empties(start)) {
        expect(engineWinsWith(start, cell, 3)).toBe(cell === puzzle.solution);
      }
    }
  });
});

describe('Classic puzzles agree with the hard AI', () => {
  // In Classic the hard AI searches to the end, so its scores are exact.
  it('win in 2: the solution is the only move scored as a win in two', () => {
    for (const puzzle of ofTier('classic-win')) {
      const scores = rootScores(puzzleStart(puzzle));
      const fastest = scores.filter((entry) => entry.score === WIN_SCORE - 2).map((entry) => entry.cell);
      expect(fastest).toEqual([puzzle.solution]);
    }
  });

  it('only move: the solution is the only move the AI does not score as lost', () => {
    for (const puzzle of ofTier('classic-defend')) {
      const scores = rootScores(puzzleStart(puzzle));
      const safe = scores.filter((entry) => entry.score > -WIN_SCORE / 2).map((entry) => entry.cell);
      expect(safe).toEqual([puzzle.solution]);
    }
  });
});

describe('solving a puzzle', () => {
  it('solves every puzzle by following the solution, within its depth', () => {
    for (const puzzle of every) {
      const attempt = solveFully(puzzle);
      expect(attempt.status).toBe('solved');
      if (puzzle.kind === 'win') {
        expect(attempt.game.outcome).toMatchObject({ type: 'win', winner: attempt.solver });
        const ownMoves = attempt.game.moves.length - puzzle.setup.length;
        // The solver's moves plus the rival's replies in between.
        expect(ownMoves).toBeLessThanOrEqual(puzzle.depth * 2 - 1);
      } else {
        expect(attempt.game.moves).toHaveLength(puzzle.setup.length + 1);
      }
    }
  });

  it('defends stubbornly: the solver needs every move the puzzle promised', () => {
    for (const puzzle of every.filter((candidate) => candidate.kind === 'win')) {
      const attempt = solveFully(puzzle);
      const ownMoves = Math.ceil((attempt.game.moves.length - puzzle.setup.length) / 2);
      expect(ownMoves).toBe(puzzle.depth);
    }
  });

  it('fails a wrong first move and shows the reply that refutes it', () => {
    for (const puzzle of smallBoard) {
      const start = startAttempt(puzzle);
      const wrong = empties(start.game).find((cell) => cell !== puzzle.solution)!;
      const failed = playAttempt(start, wrong);
      expect(failed.status).toBe('failed');
      expect(failed.refutation).not.toBeNull();
      // The board shows the wrong move and the refutation after it.
      expect(failed.game.moves.map((move) => move.index).slice(-2)).toEqual([wrong, failed.refutation]);

      const afterWrong = applyMove(start.game, wrong);
      if (puzzle.kind === 'win') {
        // The refutation escapes: no forced line in the moves that were left.
        const afterReply = applyMove(afterWrong, failed.refutation!);
        const escaped =
          afterReply.outcome.type !== 'playing' || !engineForces(afterReply, puzzle.depth - 1);
        expect(escaped).toBe(true);
      } else {
        // The refutation starts the rival's forced line.
        expect(engineWinsWith(afterWrong, failed.refutation!, puzzle.depth)).toBe(true);
      }
    }
  });

  it('fails a wrong move later in the puzzle too', () => {
    const puzzle = ofTier('vanishing-win')[0];
    let attempt = playAttempt(startAttempt(puzzle), puzzle.solution);
    expect(attempt.status).toBe('solving');
    expect(attempt.movesLeft).toBe(puzzle.depth - 1);
    const right = winningCells(attempt.game, attempt.movesLeft);
    const wrong = empties(attempt.game).find((cell) => !right.includes(cell))!;
    attempt = playAttempt(attempt, wrong);
    expect(attempt.status).toBe('failed');
  });

  it('ignores moves once the attempt is over, and taken cells while solving', () => {
    const puzzle = ofTier('classic-win')[0];
    const start = startAttempt(puzzle);
    expect(playAttempt(start, puzzle.setup[0])).toBe(start);

    const solved = solveFully(puzzle);
    expect(playAttempt(solved, empties(solved.game)[0] ?? 0)).toBe(solved);
    expect(nextSolutionMove(solved)).toBeNull();
  });

  it('lets the solver play the side on turn, whichever it is', () => {
    const sides = new Set(every.map((puzzle) => startAttempt(puzzle).solver));
    expect(sides).toEqual(new Set(['X', 'O']));
  });

  it('builds the start position as a two-player game, so no AI moves on its own', () => {
    expect(puzzleStart({ mode: 'classic', size: 3, winLength: 3, setup: [] }).settings).toMatchObject({
      opponent: 'human',
    });
    expect(createGame(DEFAULT_SETTINGS).settings.opponent).toBe('ai');
  });
});
