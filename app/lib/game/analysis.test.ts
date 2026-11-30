import { describe, expect, it } from 'vitest';
import { newGame } from './__checks__/fixtures';
import { pick, seededRandom } from './__checks__/random';
import { WIN_SCORE, chooseMove } from './ai';
import { analyzeGame, judge, nextMistake, verdictOf } from './analysis';
import { applyMove } from './engine';
import type { GameMode, GameState, Player, Settings } from './types';
import { cellName } from './notation';

const source = (mode: GameMode, patch: Partial<Settings> = {}) => {
  const settings = newGame(mode, patch).settings;
  return {
    mode,
    size: settings.size,
    winLength: settings.winLength,
    opponent: 'human' as const,
    difficulty: null,
    players: { X: 'X', O: 'O' },
  };
};

describe('verdictOf', () => {
  it('reads forced wins and losses from the score and calls the rest by exactness', () => {
    expect(verdictOf(WIN_SCORE - 3, true)).toBe('win');
    expect(verdictOf(-WIN_SCORE + 4, true)).toBe('loss');
    expect(verdictOf(0, true)).toBe('draw');
    expect(verdictOf(120, false)).toBe('unclear');
  });
});

describe('judge', () => {
  it('grades by what happened to the result, not by the raw score gap', () => {
    // Exact mode (Classic): win / draw / loss.
    expect(judge(WIN_SCORE - 1, WIN_SCORE - 1, true)).toBe('best');
    expect(judge(WIN_SCORE - 1, WIN_SCORE - 5, true)).toBe('good'); // a slower win is still a win
    expect(judge(WIN_SCORE - 1, 0, true)).toBe('mistake'); // win -> draw
    expect(judge(0, -WIN_SCORE + 2, true)).toBe('blunder'); // draw -> loss
    expect(judge(WIN_SCORE - 1, -WIN_SCORE + 2, true)).toBe('blunder'); // win -> loss
    expect(judge(-WIN_SCORE + 2, -WIN_SCORE + 2, true)).toBe('best'); // lost anyway
    expect(judge(-WIN_SCORE + 6, -WIN_SCORE + 2, true)).toBe('good'); // lost anyway, only faster
  });

  it('calls a heuristic difference in an undecided position good, not a mistake', () => {
    expect(judge(300, 20, false)).toBe('good');
    expect(judge(WIN_SCORE - 2, 40, false)).toBe('mistake'); // forced win thrown away
    expect(judge(40, -WIN_SCORE + 3, false)).toBe('blunder');
  });
});

describe('analyzeGame in Classic', () => {
  it('knows that every opening is a draw, and that an edge reply to a corner loses', () => {
    // X: A1 (index 0). O answers on an edge (index 1) instead of the centre.
    // Then X wins by force: 4 (centre), 2 ..., so O's reply is a blunder.
    const analysis = analyzeGame(source('classic'), [0, 1])!;
    const [opening, reply] = analysis.moves;

    expect(analysis.exact).toBe(true);
    expect(opening.judgement).toBe('best'); // all openings draw
    expect(opening.verdictBefore).toBe('draw');
    expect(reply.player).toBe('O');
    expect(reply.verdictBefore).toBe('draw'); // O could still draw...
    expect(reply.verdictAfter).toBe('loss'); // ...but the edge reply loses
    expect(reply.judgement).toBe('blunder');
    expect(reply.best).toBe(4); // the centre is the only drawing reply to a corner
    expect(reply.bestCells).toEqual([4]);
  });

  it('gives a perfect game 100 % accuracy for both players', () => {
    // Hard vs hard always ends in a draw; every move is the best one.
    let game: GameState = newGame('classic', { opponent: 'human', difficulty: 'hard' });
    const moves: number[] = [];
    while (game.outcome.type === 'playing') {
      const cell = chooseMove(game);
      moves.push(cell);
      game = applyMove(game, cell);
    }
    const analysis = analyzeGame(source('classic'), moves)!;
    expect(analysis.moves.every((move) => move.judgement === 'best')).toBe(true);
    expect(analysis.accuracy).toEqual({ X: 100, O: 100 });
  });

  it('shows where a game was lost: the winner of a lost game made fewer errors', () => {
    // O blunders on move 2 and X converts: X 0, O 1, X 4, O 3?, X 8 wins on the diagonal.
    const analysis = analyzeGame(source('classic'), [0, 1, 4, 3, 8])!;
    const blunders = analysis.moves.filter((move) => move.judgement === 'blunder');
    expect(blunders.map((move) => move.number)).toContain(2);
    expect(analysis.accuracy.X).toBe(100);
    expect(analysis.accuracy.O).toBeLessThan(100);
  });
});

describe('a lost position: "good" moves count towards accuracy', () => {
  // X centre, O edge (blunder: O must take a corner), X 5 threatens 3, O 6 does
  // not stop it — but after the blunder nothing would have, so the move is
  // only "good" (the loss was already forced), not a second blunder.
  const analysis = analyzeGame(source('classic'), [4, 7, 5, 6, 3])!;

  it('grades each move by what it did to the result', () => {
    expect(analysis.moves.map((move) => move.judgement)).toEqual([
      'best',
      'blunder',
      'best',
      'good',
      'best',
    ]);
    expect(analysis.moves[3].verdictBefore).toBe('loss');
    expect(analysis.moves[3].verdictAfter).toBe('loss');
  });

  it('counts best and good moves as accurate, blunders and mistakes as not', () => {
    expect(analysis.accuracy).toEqual({ X: 100, O: 50 });
  });
});

describe('analyzeGame bookkeeping', () => {
  it('has one entry per move, alternating players, numbered from 1', () => {
    const analysis = analyzeGame(source('classic'), [4, 0, 8, 2, 6])!;
    expect(analysis.moves.map((move) => move.number)).toEqual([1, 2, 3, 4, 5]);
    expect(analysis.moves.map((move) => move.player)).toEqual(['X', 'O', 'X', 'O', 'X']);
    expect(analysis.moves.map((move) => move.played)).toEqual([4, 0, 8, 2, 6]);
  });

  it('returns null accuracy for a player without moves', () => {
    expect(analyzeGame(source('classic'), [4])!.accuracy).toEqual({ X: 100, O: null });
    expect(analyzeGame(source('classic'), [])!.accuracy).toEqual({ X: null, O: null });
  });

  it('refuses a move list that is not a legal game', () => {
    expect(analyzeGame(source('classic'), [0, 0])).toBeNull();
    expect(analyzeGame(source('classic'), [0, 3, 1, 4, 2, 5])).toBeNull(); // a move after the win
    expect(analyzeGame(source('classic'), [9])).toBeNull();
  });

  it('marks depth-limited modes as not exact', () => {
    expect(analyzeGame(source('vanishing'), [4, 0, 8])!.exact).toBe(false);
    expect(analyzeGame(source('grand', { size: 4, winLength: 4 }), [5, 0, 10])!.exact).toBe(false);
    expect(analyzeGame(source('blitz'), [4, 0])!.exact).toBe(true);
  });
});

describe('analysis and the hard computer agree (the same search)', () => {
  it('never grades the hard computer below "best", on either side, in Classic', () => {
    const random = seededRandom(11);
    for (let round = 0; round < 40; round++) {
      const hard: Player = round % 2 === 0 ? 'X' : 'O';
      let game: GameState = newGame('classic', { opponent: 'human' });
      const moves: number[] = [];
      while (game.outcome.type === 'playing') {
        const empty = game.board.flatMap((cell, index) => (cell === null ? [index] : []));
        const cell =
          game.current === hard
            ? chooseMove({ ...game, settings: { ...game.settings, difficulty: 'hard' } })
            : pick(empty, random);
        moves.push(cell);
        game = applyMove(game, cell);
      }
      const own = analyzeGame(source('classic'), moves)!.moves.filter((move) => move.player === hard);
      expect(own.every((move) => move.judgement === 'best')).toBe(true);
    }
  });

  it('is internally consistent on random games in every mode', () => {
    const random = seededRandom(5);
    const variants: [GameMode, Partial<Settings>][] = [
      ['classic', {}],
      ['vanishing', {}],
      ['blitz', {}],
      ['grand', { size: 4, winLength: 4 }],
    ];
    for (const [mode, patch] of variants) {
      for (let round = 0; round < 6; round++) {
        let game: GameState = newGame(mode, { ...patch, opponent: 'human' });
        const moves: number[] = [];
        for (let ply = 0; ply < 16 && game.outcome.type === 'playing'; ply++) {
          const empty = game.board.flatMap((cell, index) => (cell === null ? [index] : []));
          const cell = pick(empty, random);
          moves.push(cell);
          game = applyMove(game, cell);
        }
        const analysis = analyzeGame(source(mode, patch), moves)!;
        for (const move of analysis.moves) {
          expect(move.playedScore).toBeLessThanOrEqual(move.bestScore);
          expect(move.bestCells).toContain(move.best);
          // "best" exactly when the played cell is among the best ones...
          expect(move.judgement === 'best').toBe(move.bestCells.includes(move.played));
          // ...and a blunder only ever ends in a lost position.
          if (move.judgement === 'blunder') expect(move.verdictAfter).toBe('loss');
        }
        for (const player of ['X', 'O'] as const) {
          const value = analysis.accuracy[player];
          expect(value === null || (value >= 0 && value <= 100)).toBe(true);
        }
      }
    }
  });
});

describe('nextMistake', () => {
  it('finds the first mistake or blunder after a move, then runs out', () => {
    const analysis = analyzeGame(source('classic'), [0, 1, 4, 3, 8])!;
    expect(nextMistake(analysis, 0)).toBe(2);
    const later = nextMistake(analysis, 2);
    expect(later === null || later > 2).toBe(true);
    expect(nextMistake(analysis, 5)).toBeNull();
  });

  it('is null for a flawless game', () => {
    const analysis = analyzeGame(source('classic'), [4])!;
    expect(nextMistake(analysis, 0)).toBeNull();
    expect(cellName(analysis.moves[0].best, 3)).toBeTruthy();
  });
});
