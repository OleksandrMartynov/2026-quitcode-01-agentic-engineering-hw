import { applyMove, createGame } from './engine';
import { otherPlayer } from './rules';
import { EMPTY, code, createSearch, doMove, isFull, undoMove, wonAt } from './search';
import type { Search } from './search';
import { pick, seededRandom } from './random';
import { DEFAULT_SETTINGS, MODES } from './types';
import type { GameMode, GameState, Player } from './types';

/*
 * Puzzles: positions the engine finds and proves, not ones written by hand.
 *
 * - "win":    the player on turn can force a line within N of their own moves,
 *             whatever the rival does — and only one first move does it.
 * - "defend": the rival threatens to force a line within N moves, and exactly
 *             one move stops it.
 *
 * Both claims are checked by an exhaustive AND-OR search (every attacker move,
 * every reply), so they are proofs in every mode, including Vanishing and
 * Grand, where the hard AI's own search is depth-limited. The search runs on
 * the mutable rules mirror in `search.ts`, which `search.test.ts` pins to the
 * engine.
 */

type Side = 1 | 2;
const rivalOf = (side: Side): Side => (side === 1 ? 2 : 1);

const emptyCells = (search: Search): number[] => {
  const cells: number[] = [];
  for (let i = 0; i < search.board.length; i++) if (search.board[i] === EMPTY) cells.push(i);
  return cells;
};

/** Does `me`, on turn, force a line within `moves` of its own moves? */
const forcesWin = (search: Search, me: Side, moves: number): boolean =>
  emptyCells(search).some((cell) => winsWith(search, cell, me, moves));

/** Does playing `cell` force a line within `moves` own moves, this one included? */
const winsWith = (search: Search, cell: number, me: Side, moves: number): boolean => {
  const removed = doMove(search, cell, me);
  let result: boolean;
  if (wonAt(search, cell, me)) result = true;
  else if (moves <= 1 || isFull(search)) result = false;
  else result = everyReplyLoses(search, me, moves - 1);
  undoMove(search, cell, me, removed);
  return result;
};

/** After the attacker's move: does every reply still leave a forced line? */
const everyReplyLoses = (search: Search, me: Side, moves: number): boolean => {
  const rival = rivalOf(me);
  return emptyCells(search).every((cell) => {
    const removed = doMove(search, cell, rival);
    // A reply that fills the board needs no check of its own: with no cell
    // left, forcesWin finds no line and the reply counts as a defence.
    const lost = !wonAt(search, cell, rival) && forcesWin(search, me, moves);
    undoMove(search, cell, rival, removed);
    return lost;
  });
};

const empties = (state: GameState): number[] =>
  state.board.flatMap((cell, index) => (cell === null ? [index] : []));

/** Cells with which the player on turn forces a line within `moves` own moves. */
export const winningCells = (state: GameState, moves: number): number[] => {
  if (state.outcome.type !== 'playing') return [];
  const search = createSearch(state);
  const me = code(state.current);
  return empties(state).filter((cell) => winsWith(search, cell, me, moves));
};

/** The fewest own moves (up to `max`) in which the player on turn forces a line, or null. */
export const winDepth = (state: GameState, max: number): number | null => {
  if (state.outcome.type !== 'playing') return null;
  const search = createSearch(state);
  const me = code(state.current);
  for (let moves = 1; moves <= max; moves++) if (forcesWin(search, me, moves)) return moves;
  return null;
};

/** True when the player on turn can force a line within `moves` own moves. */
const threatens = (state: GameState, moves: number): boolean =>
  state.outcome.type === 'playing' && winDepth(state, moves) !== null;

/**
 * Cells after which the rival can NOT force a line within `moves` own moves.
 * A move that wins outright, or fills the board, is safe by definition.
 */
export const defendingCells = (state: GameState, moves: number): number[] =>
  state.outcome.type !== 'playing'
    ? []
    : empties(state).filter((cell) => !threatens(applyMove(state, cell), moves));

// ── Puzzle sets ──────────────────────────────────────────────────────────────

export type PuzzleKind = 'win' | 'defend';

export type PuzzleTier = {
  id: string;
  label: string;
  kind: PuzzleKind;
  mode: GameMode;
  size: number;
  winLength: number;
  /** Own moves to force the line (win), or the rival's threat horizon (defend). */
  depth: number;
  /** How many random moves lead into a candidate position. */
  setupLengths: readonly number[];
  count: number;
  seed: number;
};

export type Puzzle = {
  /** Stable while the position is the same: a hash of its canonical form. */
  id: string;
  tier: string;
  kind: PuzzleKind;
  mode: GameMode;
  size: number;
  winLength: number;
  depth: number;
  /** The moves that lead to the puzzle position, as cells in playing order. */
  setup: number[];
  /** The only first move that solves the puzzle. */
  solution: number;
};

export const PUZZLE_TIERS: readonly PuzzleTier[] = [
  {
    id: 'classic-win',
    label: 'Classic · win in 2',
    kind: 'win',
    mode: 'classic',
    size: 3,
    winLength: 3,
    depth: 2,
    setupLengths: [2, 3, 4],
    count: 6,
    seed: 101,
  },
  {
    id: 'classic-defend',
    label: 'Classic · only move',
    kind: 'defend',
    mode: 'classic',
    size: 3,
    winLength: 3,
    // Three moves see to the end of almost any 3x3 game, so "stops the forced
    // line" here means "the only move that does not lose".
    depth: 3,
    setupLengths: [1, 2, 3, 4, 5],
    count: 6,
    seed: 202,
  },
  {
    id: 'vanishing-win',
    label: 'Vanishing · win in 3',
    kind: 'win',
    mode: 'vanishing',
    size: 3,
    winLength: 3,
    depth: 3,
    setupLengths: [4, 5, 6, 7],
    count: 6,
    seed: 303,
  },
  {
    id: 'vanishing-defend',
    label: 'Vanishing · only move',
    kind: 'defend',
    mode: 'vanishing',
    size: 3,
    winLength: 3,
    depth: 2,
    setupLengths: [3, 4, 5, 6, 7],
    count: 6,
    seed: 404,
  },
  {
    id: 'grand-win',
    label: 'Grand 5x5 · win in 3',
    kind: 'win',
    mode: 'grand',
    size: 5,
    winLength: 4,
    depth: 3,
    setupLengths: [6, 7, 8],
    count: 6,
    seed: 505,
  },
];

/** Total number of puzzles across the tiers. */
export const PUZZLE_COUNT = PUZZLE_TIERS.reduce((total, tier) => total + tier.count, 0);

export const puzzleStart = (puzzle: Pick<Puzzle, 'mode' | 'size' | 'winLength' | 'setup'>): GameState =>
  puzzle.setup.reduce(
    (game, cell) => applyMove(game, cell),
    createGame({
      ...DEFAULT_SETTINGS,
      mode: puzzle.mode,
      size: puzzle.size,
      winLength: puzzle.winLength,
      opponent: 'human',
    })
  );

/** The eight symmetries of a square board, as index maps. */
const symmetries = (size: number): number[][] => {
  const at = (row: number, col: number) => row * size + col;
  const last = size - 1;
  const transforms: ((row: number, col: number) => number)[] = [
    (r, c) => at(r, c),
    (r, c) => at(c, last - r),
    (r, c) => at(last - r, last - c),
    (r, c) => at(last - c, r),
    (r, c) => at(r, last - c),
    (r, c) => at(last - r, c),
    (r, c) => at(c, r),
    (r, c) => at(last - c, last - r),
  ];
  return transforms.map((transform) =>
    Array.from({ length: size * size }, (_, index) => transform(Math.floor(index / size), index % size))
  );
};

/**
 * The same position up to rotation and reflection gives the same key, so a
 * set never holds one puzzle twice in a mirror. In Vanishing the order in
 * which the marks were placed is part of the position: it decides which one
 * vanishes next.
 */
export const canonicalKey = (state: GameState): string => {
  const { size } = state.settings;
  const keys = symmetries(size).map((map) => {
    const board = Array<string>(size * size).fill('.');
    state.board.forEach((cell, index) => {
      if (cell !== null) board[map[index]] = cell;
    });
    const queues = Number.isFinite(MODES[state.settings.mode].maxMarks)
      ? `|${state.queues.X.map((cell) => map[cell]).join(',')}|${state.queues.O.map((cell) => map[cell]).join(',')}`
      : '';
    return `${board.join('')}${state.current}${queues}`;
  });
  return keys.sort()[0];
};

/** FNV-1a, base 36: a short, stable id for a canonical key. */
const hash = (text: string): string => {
  let value = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    value ^= text.charCodeAt(i);
    value = Math.imul(value, 0x01000193) >>> 0;
  }
  return value.toString(36);
};

/** The single solving move if `state` is a puzzle of this kind and depth, else null. */
export const solutionOf = (state: GameState, kind: PuzzleKind, depth: number): number | null => {
  if (state.outcome.type !== 'playing') return null;

  if (kind === 'win') {
    // Exactly `depth`: a faster win would be a different, easier puzzle.
    if (winDepth(state, depth) !== depth) return null;
    const cells = winningCells(state, depth);
    return cells.length === 1 ? cells[0] : null;
  }

  // Defend: the rival really threatens a forced line, but not an immediate
  // one (that would just be "block the three"), and the player on turn has no
  // win of their own to play instead.
  const rivalTurn: GameState = { ...state, current: otherPlayer(state.current) };
  if (winDepth(rivalTurn, 1) !== null || !threatens(rivalTurn, depth)) return null;
  if (winDepth(state, 1) !== null) return null;
  const cells = defendingCells(state, depth);
  return cells.length === 1 ? cells[0] : null;
};

/** Tries at most this many random positions per puzzle wanted. */
const ATTEMPTS_PER_PUZZLE = 4000;

/**
 * Finds a tier's puzzles from its fixed seed: random legal games of the given
 * lengths, kept when the position is a puzzle and not a mirror of one already
 * found. Deterministic, so every player gets the same set.
 */
export const generateTier = (tier: PuzzleTier): Puzzle[] => {
  const random = seededRandom(tier.seed);
  const seen = new Set<string>();
  const puzzles: Puzzle[] = [];

  for (let attempt = 0; attempt < tier.count * ATTEMPTS_PER_PUZZLE && puzzles.length < tier.count; attempt++) {
    const length = pick(tier.setupLengths, random);
    let state = puzzleStart({ ...tier, setup: [] });
    for (let move = 0; move < length && state.outcome.type === 'playing'; move++) {
      state = applyMove(state, pick(empties(state), random));
    }
    if (state.outcome.type !== 'playing') continue;

    const key = canonicalKey(state);
    if (seen.has(key)) continue;
    seen.add(key);

    const solution = solutionOf(state, tier.kind, tier.depth);
    if (solution === null) continue;

    puzzles.push({
      id: `${tier.id}-${hash(key)}`,
      tier: tier.id,
      kind: tier.kind,
      mode: tier.mode,
      size: tier.size,
      winLength: tier.winLength,
      depth: tier.depth,
      setup: state.moves.map((move) => move.index),
      solution,
    });
  }

  return puzzles;
};

const cache = new Map<string, Puzzle[]>();

/**
 * A tier's puzzles, generated on first use and then kept: the 5x5 tier takes
 * a noticeable fraction of a second, so it is not built until it is opened.
 */
export const tierPuzzles = (tierId: string): Puzzle[] => {
  const tier = PUZZLE_TIERS.find((candidate) => candidate.id === tierId);
  if (tier === undefined) return [];
  let puzzles = cache.get(tier.id);
  if (puzzles === undefined) {
    puzzles = generateTier(tier);
    cache.set(tier.id, puzzles);
  }
  return puzzles;
};

// ── Solving a puzzle ─────────────────────────────────────────────────────────

export type AttemptStatus = 'solving' | 'solved' | 'failed';

export type Attempt = {
  puzzle: Puzzle;
  game: GameState;
  /** The side the solver plays: whoever is on turn in the puzzle position. */
  solver: Player;
  status: AttemptStatus;
  /** Own moves the solver still has to force the line (win puzzles). */
  movesLeft: number;
  /** The rival's answer to a wrong move — the reason it failed. */
  refutation: number | null;
};

export const startAttempt = (puzzle: Puzzle): Attempt => {
  const game = puzzleStart(puzzle);
  return {
    puzzle,
    game,
    solver: game.current,
    status: 'solving',
    movesLeft: puzzle.depth,
    refutation: null,
  };
};

/**
 * The rival's most stubborn reply: the one after which the solver needs the
 * most moves to finish. Every reply still loses — that is what the puzzle
 * proved — but the defence makes the solver show the whole idea.
 */
const stubbornReply = (game: GameState, movesLeft: number): number => {
  let best = -1;
  let bestDepth = 0;
  for (const cell of empties(game)) {
    const depth = winDepth(applyMove(game, cell), movesLeft) ?? Number.POSITIVE_INFINITY;
    if (depth > bestDepth) {
      best = cell;
      bestDepth = depth;
    }
  }
  return best;
};

/**
 * The rival's answer to a wrong move: a winning line if there is one,
 * otherwise a move that escapes the forced line (win puzzles) or starts the
 * rival's own forced line (defend puzzles).
 */
const refute = (attempt: Attempt, game: GameState): number => {
  const immediate = winningCells(game, 1);
  if (immediate.length > 0) return immediate[0];
  if (attempt.puzzle.kind === 'defend') return winningCells(game, attempt.puzzle.depth)[0];
  const escapes = defendingCells(game, attempt.movesLeft - 1);
  return escapes[0];
};

/** Plays the solver's move and, while the puzzle goes on, the rival's reply. */
export const playAttempt = (attempt: Attempt, cell: number): Attempt => {
  if (attempt.status !== 'solving') return attempt;
  const game = applyMove(attempt.game, cell);
  if (game === attempt.game) return attempt;

  const { puzzle } = attempt;
  const solved =
    puzzle.kind === 'defend'
      ? cell === puzzle.solution
      : winningCells(attempt.game, attempt.movesLeft).includes(cell);

  if (!solved) {
    const refutation = refute(attempt, game);
    return { ...attempt, game: applyMove(game, refutation), status: 'failed', refutation };
  }

  if (puzzle.kind === 'defend' || game.outcome.type === 'win') {
    return { ...attempt, game, status: 'solved' };
  }

  const movesLeft = attempt.movesLeft - 1;
  return { ...attempt, game: applyMove(game, stubbornReply(game, movesLeft)), movesLeft };
};

/** The move that keeps the puzzle on track from the current position, for "Show solution". */
export const nextSolutionMove = (attempt: Attempt): number | null => {
  if (attempt.status !== 'solving') return null;
  if (attempt.puzzle.kind === 'defend') return attempt.puzzle.solution;
  return winningCells(attempt.game, attempt.movesLeft)[0] ?? null;
};
