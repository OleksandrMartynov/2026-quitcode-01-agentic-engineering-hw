import {
  DEFAULT_SETTINGS,
  DIFFICULTY_LEVELS,
  GAME_MODES,
  MODES,
  OPPONENTS,
  cleanName,
  normalizeSettings,
} from './types';
import { PUZZLE_TIERS } from './puzzles';
import { MAX_STORED_MOVES, movesMatchResult } from './replay';
import type { MatchRecord, Player, Scoreboard, Settings } from './types';

export const STORAGE_KEYS = {
  settings: 'ttt-lab:settings',
  /**
   * History, score and the clear generation in ONE value, so a single
   * setItem stores all of them or none — there is no half-written state (a
   * game in the history but not in the score) for a retry to count twice.
   */
  stats: 'ttt-lab:stats',
  /** Before `stats`: history and score in separate keys. Read once to migrate. */
  legacyHistory: 'ttt-lab:history',
  legacyScoreboard: 'ttt-lab:scoreboard',
  /** Solved puzzles: how each one was solved. Independent of the game stats. */
  puzzles: 'ttt-lab:puzzles',
} as const;
const KEYS = STORAGE_KEYS;

export const EMPTY_SCOREBOARD: Scoreboard = { X: 0, O: 0, draws: 0 };

/** Keeps the stored history from growing without bound. */
export const HISTORY_LIMIT = 25;

/*
 * Everything read from localStorage is untrusted: another version of the app,
 * a browser extension or a user in DevTools may have written it. Each value is
 * therefore parsed field by field into a known shape, and anything that does
 * not fit is dropped or replaced by a default. A single bad entry must never
 * reach a render path — the app writes its state back after mounting, so a
 * crash on a stored value would otherwise repeat on every reload.
 */

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isOneOf = <T extends string>(values: readonly T[], value: unknown): value is T =>
  typeof value === 'string' && (values as readonly string[]).includes(value);

const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

const RESULTS = ['X', 'O', 'draw'] as const;
const REASONS = ['line', 'draw', 'timeout'] as const;

export const parseSettings = (raw: unknown): Settings => {
  const stored = isObject(raw) ? raw : {};
  const pick = <K extends keyof Settings>(key: K, valid: (value: unknown) => boolean): Settings[K] =>
    valid(stored[key]) ? (stored[key] as Settings[K]) : DEFAULT_SETTINGS[key];

  return normalizeSettings({
    mode: pick('mode', (value) => isOneOf(GAME_MODES, value)),
    size: pick('size', isCount),
    winLength: pick('winLength', isCount),
    opponent: pick('opponent', (value) => isOneOf(OPPONENTS, value)),
    difficulty: pick('difficulty', (value) => isOneOf(DIFFICULTY_LEVELS, value)),
    turnSeconds: pick('turnSeconds', isCount),
    playerXName: cleanName(stored.playerXName, DEFAULT_SETTINGS.playerXName),
    playerOName: cleanName(stored.playerOName, DEFAULT_SETTINGS.playerOName),
  });
};

/**
 * Rules every finished game obeys, whether or not its moves were stored:
 * X moves on odd turns, so a line win's parity names its winner; a timeout is
 * lost by the player on turn and only exists in timed modes; a draw needs a
 * full board, so Vanishing — whose board never fills — cannot have one.
 */
export const isPlausibleOutcome = (
  record: Pick<MatchRecord, 'mode' | 'size' | 'winLength' | 'result' | 'reason' | 'moveCount'>
): boolean => {
  const config = MODES[record.mode];
  const cells = record.size * record.size;
  const boardCanFill = !Number.isFinite(config.maxMarks);
  const lastMover: Player = record.moveCount % 2 === 1 ? 'X' : 'O';

  if (record.moveCount < 1) return false;
  if (boardCanFill && record.moveCount > cells) return false;

  switch (record.reason) {
    case 'line':
      return record.moveCount >= 2 * record.winLength - 1 && record.result === lastMover;
    case 'draw':
      return boardCanFill && record.moveCount === cells;
    case 'timeout':
      // The player on turn ran out of time, so the last mover is the winner.
      return config.timed && record.result === lastMover && record.moveCount < cells;
  }
};

/** Returns null for anything that is not a complete, internally consistent record. */
export const parseRecord = (raw: unknown): MatchRecord | null => {
  if (!isObject(raw)) return null;
  const { id, playedAt, mode, opponent, difficulty, size, winLength, result, reason } = raw;

  if (typeof id !== 'string' || id === '') return null;
  if (typeof playedAt !== 'string' || Number.isNaN(Date.parse(playedAt))) return null;
  if (!isOneOf(GAME_MODES, mode) || !isOneOf(OPPONENTS, opponent)) return null;
  if (!isCount(size) || !MODES[mode].sizes.includes(size)) return null;
  if (!isCount(winLength) || !MODES[mode].winLengths(size).includes(winLength)) return null;
  if (!isOneOf(RESULTS, result) || !isOneOf(REASONS, reason)) return null;
  // A draw is the only result without a winner, and the only one with reason 'draw'.
  if ((result === 'draw') !== (reason === 'draw')) return null;
  if (!isCount(raw.moveCount) || !isCount(raw.durationMs)) return null;

  let parsedDifficulty: MatchRecord['difficulty'] = null;
  if (opponent === 'ai') {
    if (!isOneOf(DIFFICULTY_LEVELS, difficulty)) return null;
    parsedDifficulty = difficulty;
  }

  // Records written before player names were stored fall back to the marks.
  const players = isObject(raw.players) ? raw.players : {};
  const names: Record<Player, string> = {
    X: cleanName(players.X, 'X'),
    O: cleanName(players.O, 'O'),
  };

  const record: MatchRecord = {
    id,
    playedAt,
    mode,
    opponent,
    difficulty: parsedDifficulty,
    size,
    winLength,
    players: names,
    result,
    reason,
    moveCount: raw.moveCount,
    durationMs: raw.durationMs,
    moves: null,
    // Records written before assists were tracked count as unassisted.
    rewound: raw.rewound === true,
    hinted: raw.hinted === true,
  };

  if (!isPlausibleOutcome(record)) return null;

  // Records written before moves were stored stay valid, just without a replay.
  if (raw.moves === undefined || raw.moves === null) return record;

  // A stored move list must be legal AND reproduce the stored result when it
  // is played through the engine — the record is checked by simulation, not
  // only by shape. A list that contradicts its own record means the entry was
  // tampered with or corrupted, so the whole record is dropped.
  const { moves } = raw;
  if (!Array.isArray(moves) || moves.length > MAX_STORED_MOVES) return null;
  if (!moves.every(isCount) || moves.length !== record.moveCount) return null;
  if (!movesMatchResult(record, moves)) return null;
  return { ...record, moves: [...moves] };
};

export const parseHistory = (raw: unknown): MatchRecord[] => {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const history: MatchRecord[] = [];
  for (const entry of raw) {
    const record = parseRecord(entry);
    // Ids are React keys and the identity of a match — keep the newest copy only.
    if (record === null || seen.has(record.id)) continue;
    seen.add(record.id);
    history.push(record);
    if (history.length === HISTORY_LIMIT) break;
  }
  return history;
};

export const parseScoreboard = (raw: unknown): Scoreboard => {
  const stored = isObject(raw) ? raw : {};
  const count = (value: unknown) => (isCount(value) ? value : 0);
  return { X: count(stored.X), O: count(stored.O), draws: count(stored.draws) };
};

/**
 * How a puzzle was solved, from best to worst: on the first try, after one or
 * more wrong moves, or with the solution shown.
 */
export const PUZZLE_RESULTS = ['first-try', 'solved', 'shown'] as const;
export type PuzzleResult = (typeof PUZZLE_RESULTS)[number];
export type PuzzleProgress = Record<string, PuzzleResult>;

/** More puzzle ids than this cannot come from the app; the rest is ignored. */
export const PUZZLE_PROGRESS_LIMIT = 500;

/** A puzzle id is a known tier plus a base-36 hash of the position. */
const PUZZLE_ID = new RegExp(`^(${PUZZLE_TIERS.map((tier) => tier.id).join('|')})-[0-9a-z]{1,7}$`);

export const parsePuzzleProgress = (raw: unknown): PuzzleProgress => {
  const progress: PuzzleProgress = {};
  if (!isObject(raw)) return progress;
  for (const [id, result] of Object.entries(raw).slice(0, PUZZLE_PROGRESS_LIMIT)) {
    if (PUZZLE_ID.test(id) && isOneOf(PUZZLE_RESULTS, result)) progress[id] = result;
  }
  return progress;
};

/** A later, worse result never overwrites a better one. */
export const betterResult = (a: PuzzleResult | undefined, b: PuzzleResult): PuzzleResult =>
  a === undefined || PUZZLE_RESULTS.indexOf(b) < PUZZLE_RESULTS.indexOf(a) ? b : a;

/**
 * localStorage is unavailable during SSR and can throw in private browsing, so
 * every read falls back to `undefined` (and then to defaults) instead of
 * taking the app down.
 */
type Stored = { state: 'missing' } | { state: 'corrupt' } | { state: 'ok'; value: unknown };

/** Like `read`, but tells a missing key from one that exists and cannot be parsed. */
const readValue = (key: string): Stored => {
  if (typeof window === 'undefined') return { state: 'missing' };
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === null) return { state: 'missing' };
    try {
      return { state: 'ok', value: JSON.parse(raw) as unknown };
    } catch {
      return { state: 'corrupt' };
    }
  } catch {
    // Storage itself is unavailable: nothing is there to migrate from either.
    return { state: 'missing' };
  }
};

const read = (key: string): unknown => {
  if (typeof window === 'undefined') return undefined;
  try {
    const raw = window.localStorage.getItem(key);
    return raw === null ? undefined : (JSON.parse(raw) as unknown);
  } catch {
    return undefined;
  }
};

/** Returns whether the value is now in storage (written, or already there). */
const write = (key: string, value: unknown): boolean => {
  if (typeof window === 'undefined') return false;
  try {
    const serialized = JSON.stringify(value);
    // Skipping identical writes keeps open tabs from echoing each other's
    // updates back and forth through the storage event.
    if (window.localStorage.getItem(key) === serialized) return true;
    window.localStorage.setItem(key, serialized);
    return true;
  } catch {
    // Storage full or blocked — the game stays playable, it just won't persist.
    return false;
  }
};

/**
 * History and score, plus the generation they belong to. Every clear starts a
 * new generation in the same atomic write; a change remembered from an older
 * generation was made before that clear and no longer applies.
 */
export type StoredStats = { history: MatchRecord[]; scoreboard: Scoreboard; generation: string };

/** Generation of stats that have never been cleared (and of migrated data). */
export const FIRST_GENERATION = 'g0';

export const newGeneration = (): string =>
  `g${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

export const parseStats = (raw: unknown): StoredStats => {
  const stored = isObject(raw) ? raw : {};
  return {
    history: parseHistory(stored.history),
    scoreboard: parseScoreboard(stored.scoreboard),
    generation:
      typeof stored.generation === 'string' && stored.generation !== ''
        ? stored.generation
        : FIRST_GENERATION,
  };
};

/**
 * Reads history and score. Data written by earlier versions — two separate
 * keys — is read when the combined key does not exist yet; the next save
 * moves it over.
 */
export const loadStats = (): StoredStats => {
  const combined = readValue(KEYS.stats);
  // Legacy data is for a MISSING combined key only. A key that exists but is
  // damaged is read as empty (parseStats copes with anything): falling back
  // to the old keys would bring back a stale score that was already replaced.
  if (combined.state !== 'missing') {
    return parseStats(combined.state === 'ok' ? combined.value : undefined);
  }
  return {
    history: parseHistory(read(KEYS.legacyHistory)),
    scoreboard: parseScoreboard(read(KEYS.legacyScoreboard)),
    generation: FIRST_GENERATION,
  };
};

/** One atomic write of history, score and generation; true if it is stored. */
const saveStats = (stats: StoredStats): boolean => {
  const saved = write(KEYS.stats, {
    history: stats.history.slice(0, HISTORY_LIMIT),
    scoreboard: stats.scoreboard,
    generation: stats.generation,
  });
  if (saved) {
    // Migrated: the legacy keys are no longer read, so drop them.
    try {
      window.localStorage.removeItem(KEYS.legacyHistory);
      window.localStorage.removeItem(KEYS.legacyScoreboard);
    } catch {
      // Harmless leftovers; loadStats prefers the combined key.
    }
  }
  return saved;
};

/** Name of the Web Lock that serializes stats updates across tabs. */
export const STATS_LOCK = 'ttt-lab:stats';

export type StatsChange = (stats: StoredStats) => StoredStats;

/** A change that could not be stored, with the generation it was made in. */
export type PendingChange = { change: StatsChange; generation: string };

/** Applies the pending changes that still belong to the generation of `stats`. */
export const applyPending = (stats: StoredStats, pending: readonly PendingChange[]): StoredStats =>
  pending
    .filter((entry) => entry.generation === stats.generation)
    .reduce((current, entry) => entry.change(current), stats);

/**
 * The only way the app changes the stored history and score: `change` is
 * applied to the stats as they are in storage at that moment — never to a
 * copy held in memory, which another tab may have outdated — and the result
 * is stored.
 *
 * Where the Web Locks API exists, the read–modify–write runs under one lock
 * shared by all tabs, so two tabs finishing a game at the same time are
 * applied one after the other instead of the later write winning. Without it
 * (old browsers, tests) the update runs synchronously in a single task.
 *
 * When storage refuses writes (quota, blocked), the changes that were not
 * stored are kept as `pending`, each with the generation it was made in. Every
 * update re-applies, in order, those that still belong to the generation now
 * in storage — so the session keeps every game it played, games land on top
 * of whatever other tabs stored meanwhile, and a change made before a clear is
 * dropped. The generation is read under the lock from the same atomic value,
 * so this does not depend on when (or whether) a storage event arrives.
 *
 * `done` receives the resulting stats and the pending list to keep: empty
 * after a successful save. An error thrown by `change` is logged and `done` is
 * not called. If the lock itself cannot be taken, the update runs without it
 * (once — never twice if the callback already ran).
 */
export const updateStoredStats = (
  change: StatsChange,
  done: (stats: StoredStats, pendingAfter: PendingChange[]) => void,
  pending: () => readonly PendingChange[] = () => []
): void => {
  let ran = false;
  const run = () => {
    ran = true;
    try {
      const base = loadStats();
      const kept = pending().filter((entry) => entry.generation === base.generation);
      const next = change(applyPending(base, kept));
      const saved = saveStats(next);
      done(next, saved ? [] : [...kept, { change, generation: base.generation }]);
    } catch (error) {
      // A failing change must not leave an unhandled rejection (under the
      // lock) or crash the caller (without it); the screen simply keeps the
      // stats it had, and the next update starts from storage again.
      console.error('stats update failed', error);
    }
  };

  /** The lock mechanism itself failed (e.g. SecurityError): update without it. */
  const withoutLock = (error: unknown) => {
    console.error('Web Locks unavailable, updating without it', error);
    if (!ran) run();
  };

  const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
  if (locks && typeof locks.request === 'function') {
    try {
      locks.request(STATS_LOCK, run).catch(withoutLock);
    } catch (error) {
      withoutLock(error);
    }
  } else {
    run();
  }
};

export const loadSettings = (): Settings => parseSettings(read(KEYS.settings));

export const saveSettings = (settings: Settings): void => {
  write(KEYS.settings, settings);
};

export const loadHistory = (): MatchRecord[] => loadStats().history;

export const loadScoreboard = (): Scoreboard => loadStats().scoreboard;

/** Both maps together, each puzzle with the better of its two results. */
export const mergePuzzleProgress = (a: PuzzleProgress, b: PuzzleProgress): PuzzleProgress => {
  const merged: PuzzleProgress = { ...a };
  for (const [id, result] of Object.entries(b)) merged[id] = betterResult(merged[id], result);
  return merged;
};

export const loadPuzzleProgress = (): PuzzleProgress => parsePuzzleProgress(read(KEYS.puzzles));

/**
 * Records a solved puzzle on top of what is stored right now — read fresh, so
 * a puzzle solved in another tab is kept. Unlike the game stats this takes no
 * Web Lock: two tabs that solve puzzles in the same instant could still lose
 * one entry, and the cost of that is solving one puzzle again, not a wrong
 * score. Returns the progress as stored (unchanged if storage is unavailable).
 */
export const recordPuzzleResult = (id: string, result: PuzzleResult): PuzzleProgress => {
  const progress = loadPuzzleProgress();
  const next = { ...progress, [id]: betterResult(progress[id], result) };
  return write(KEYS.puzzles, next) ? next : progress;
};

export const clearPuzzleProgress = (): void => {
  write(KEYS.puzzles, {});
};
