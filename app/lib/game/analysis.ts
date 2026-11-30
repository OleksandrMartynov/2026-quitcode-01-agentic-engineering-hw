import { WIN_SCORE, rootScores } from './ai';
import { replayFrames } from './replay';
import { MODES } from './types';
import type { GameMode, MatchRecord, Player } from './types';

/*
 * Post-game analysis. Every position of a finished game is searched by the
 * same engine the hard computer uses, and the move that was actually played
 * is graded against the best one — like the engine review of a chess game.
 */

export type Judgement = 'best' | 'good' | 'mistake' | 'blunder';

/** What a search score means for the player it is scored for. */
export type Verdict = 'win' | 'draw' | 'loss' | 'unclear';

export type MoveAnalysis = {
  /** 1-based move number. */
  number: number;
  player: Player;
  /** The cell that was played, and the best cell the search found. */
  played: number;
  best: number;
  /** All cells with the best score (the played one is `best` if it is among them). */
  bestCells: number[];
  playedScore: number;
  bestScore: number;
  /** What the player could have forced before the move, and what the move allowed. */
  verdictBefore: Verdict;
  verdictAfter: Verdict;
  judgement: Judgement;
};

export type Analysis = {
  moves: MoveAnalysis[];
  /** Share of a player's moves judged best or good, 0–100; null without moves. */
  accuracy: Record<Player, number | null>;
  /**
   * True when the search reaches the end of the game (Classic, Blitz): a
   * verdict is then a proof, and a "win", "draw" or "loss" is exact. False for
   * depth-limited modes, where "unclear" positions are judged by a heuristic.
   */
  exact: boolean;
};

/** Scores at or beyond this are forced wins or losses; the rest are not decided. */
const DECIDED = WIN_SCORE / 2;

export const verdictOf = (score: number, exact: boolean): Verdict => {
  if (score >= DECIDED) return 'win';
  if (score <= -DECIDED) return 'loss';
  return exact ? 'draw' : 'unclear';
};

/** loss < draw / unclear < win */
const RANK: Record<Verdict, number> = { loss: 0, draw: 1, unclear: 1, win: 2 };

/**
 * best:    no move scored higher.
 * good:    a lower score, but the same result is still on the board (a slower
 *          win, a quicker loss that was unavoidable anyway).
 * mistake: the result got worse (a win became a draw, a draw became unclear…).
 * blunder: a result that was not lost became a loss.
 */
export const judge = (
  bestScore: number,
  playedScore: number,
  exact: boolean
): Judgement => {
  if (playedScore >= bestScore) return 'best';
  const before = verdictOf(bestScore, exact);
  const after = verdictOf(playedScore, exact);
  if (after === 'loss' && before !== 'loss') return 'blunder';
  if (RANK[after] < RANK[before]) return 'mistake';
  return 'good';
};

type Source = Pick<MatchRecord, 'mode' | 'size' | 'winLength' | 'players' | 'difficulty' | 'opponent'>;

const percent = (part: number, whole: number): number | null =>
  whole === 0 ? null : Math.round((part / whole) * 100);

/**
 * Analyzes a game from its move list. Returns null if the moves are not a
 * legal game — the same check the replay uses, so a tampered list is never
 * analyzed as if it had been played.
 */
export const analyzeGame = (source: Source, moves: readonly number[]): Analysis | null => {
  const frames = replayFrames(source, moves);
  if (frames === null) return null;

  const exact = MODES[source.mode as GameMode].exhaustiveSearch;
  const analyzed: MoveAnalysis[] = moves.map((played, position) => {
    const before = frames[position];
    const scores = rootScores(before);
    const bestScore = Math.max(...scores.map((entry) => entry.score));
    const bestCells = scores.filter((entry) => entry.score === bestScore).map((entry) => entry.cell);
    const playedScore = scores.find((entry) => entry.cell === played)?.score ?? bestScore;

    return {
      number: position + 1,
      player: before.current,
      played,
      best: bestCells[0],
      bestCells,
      playedScore,
      bestScore,
      verdictBefore: verdictOf(bestScore, exact),
      verdictAfter: verdictOf(playedScore, exact),
      judgement: judge(bestScore, playedScore, exact),
    };
  });

  const accuracyOf = (player: Player): number | null => {
    const own = analyzed.filter((move) => move.player === player);
    return percent(
      own.filter((move) => move.judgement === 'best' || move.judgement === 'good').length,
      own.length
    );
  };

  return { moves: analyzed, accuracy: { X: accuracyOf('X'), O: accuracyOf('O') }, exact };
};

/** The 1-based number of the first mistake or blunder after `afterMove`, or null. */
export const nextMistake = (analysis: Analysis, afterMove: number): number | null =>
  analysis.moves.find(
    (move) => move.number > afterMove && (move.judgement === 'mistake' || move.judgement === 'blunder')
  )?.number ?? null;
