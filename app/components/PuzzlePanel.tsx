'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  PButton,
  PButtonPure,
  PHeading,
  PInlineNotification,
  PSelect,
  PSelectOption,
  PTag,
  PText,
} from '@porsche-design-system/components-react/ssr';
import { Board } from './Board';
import { cellName } from '@/lib/game/notation';
import {
  PUZZLE_COUNT,
  PUZZLE_TIERS,
  nextSolutionMove,
  playAttempt,
  startAttempt,
  tierPuzzles,
} from '@/lib/game/puzzles';
import type { Attempt, Puzzle } from '@/lib/game/puzzles';
import { otherPlayer } from '@/lib/game/rules';
import {
  STORAGE_KEYS,
  betterResult,
  clearPuzzleProgress,
  loadPuzzleProgress,
  mergePuzzleProgress,
  recordPuzzleResult,
} from '@/lib/game/storage';
import type { PuzzleProgress, PuzzleResult } from '@/lib/game/storage';
import { MODES } from '@/lib/game/types';

const RESULT_TEXT: Record<PuzzleResult, string> = {
  'first-try': 'Solved on the first try',
  solved: 'Solved',
  shown: 'Solved with the solution shown',
};

const plural = (count: number, word: string): string => `${count} ${word}${count === 1 ? '' : 's'}`;

const task = (puzzle: Puzzle, attempt: Attempt): string => {
  const rival = otherPlayer(attempt.solver);
  return puzzle.kind === 'win'
    ? `${attempt.solver} to move. Force ${puzzle.winLength} in a row within ${plural(puzzle.depth, 'move')}, whatever ${rival} plays.`
    : `${attempt.solver} to move. ${rival} threatens to force ${puzzle.winLength} in a row within ${plural(puzzle.depth, 'move')}. Only one move stops it — find it.`;
};

/** What the last few moves did, in words — shown and announced after every move. */
const progressText = (attempt: Attempt): string => {
  const { game, puzzle, solver, status, refutation } = attempt;
  const name = (cell: number) => cellName(cell, puzzle.size);
  const rival = otherPlayer(solver);
  const reply = game.moves.length > puzzle.setup.length + 1 ? game.moves.at(-1) : undefined;

  if (status === 'solved') {
    return puzzle.kind === 'win'
      ? `${solver} completes the line. Solved!`
      : `${name(puzzle.solution)} was the only move. ${rival} has no forced line any more. Solved!`;
  }
  if (status === 'failed' && refutation !== null) {
    if (game.outcome.type === 'win') return `${rival} answers ${name(refutation)} and wins. Not this one.`;
    return puzzle.kind === 'win'
      ? `${rival} answers ${name(refutation)}, and the forced line is gone. Not this one.`
      : `${rival} answers ${name(refutation)} and now forces a line. Not this one.`;
  }
  if (reply !== undefined) {
    return `${rival} defends with ${name(reply.index)}. ${plural(attempt.movesLeft, 'move')} left to finish.`;
  }
  return 'Your move.';
};

type SolverProps = {
  puzzle: Puzzle;
  result: PuzzleResult | undefined;
  onSolved: (result: PuzzleResult) => void;
  onNext: () => void;
};

/** One attempt at one puzzle. Remounted (by key) whenever the puzzle changes. */
const PuzzleSolver = ({ puzzle, result, onSolved, onNext }: SolverProps) => {
  const [attempt, setAttempt] = useState<Attempt>(() => startAttempt(puzzle));
  const [mistakes, setMistakes] = useState(0);
  const [shown, setShown] = useState(false);

  const play = (cell: number) => {
    const next = playAttempt(attempt, cell);
    if (next === attempt) return;
    setAttempt(next);
    if (next.status === 'failed') setMistakes((count) => count + 1);
    if (next.status === 'solved') onSolved(shown ? 'shown' : mistakes === 0 ? 'first-try' : 'solved');
  };

  const hint = shown ? nextSolutionMove(attempt) : null;
  const message = progressText(attempt);

  return (
    <div className="stack stack--gap">
      <div className="row">
        <PTag variant="info">{MODES[puzzle.mode].label}</PTag>
        <PTag>{`${puzzle.size} x ${puzzle.size} · ${puzzle.winLength} in a row`}</PTag>
        <PTag variant={result === undefined ? 'secondary' : 'success'} icon={result === undefined ? 'question' : 'success'}>
          {result === undefined ? 'Not solved yet' : RESULT_TEXT[result]}
        </PTag>
      </div>

      <PText>{task(puzzle, attempt)}</PText>

      {Number.isFinite(MODES[puzzle.mode].maxMarks) && (
        <PText size="xs" color="contrast-medium">
          Vanishing rule: each side keeps three marks; a faded mark disappears when its owner moves next.
        </PText>
      )}

      <Board
        game={attempt.game}
        // Once the attempt is over the board is display-only, like a replay:
        // static cells keep full contrast, where disabled buttons would fade
        // the very move that explains the result.
        onPlay={attempt.status === 'solving' ? play : undefined}
        hint={hint}
        label={`Puzzle board, ${puzzle.size} by ${puzzle.size}`}
      />

      <p className="visually-hidden" role="status" aria-live="polite">
        {`${message}${hint === null ? '' : ` Solution: ${cellName(hint, puzzle.size)}.`}`}
      </p>

      {attempt.status === 'solving' ? (
        <PText size="xs" color="contrast-medium">
          {message}
        </PText>
      ) : (
        <PInlineNotification
          state={attempt.status === 'solved' ? 'success' : 'error'}
          heading={attempt.status === 'solved' ? 'Solved' : 'Not this one'}
          description={message}
          dismissButton={false}
          headingTag="h3"
        />
      )}

      <div className="row">
        {attempt.status !== 'solved' && (
          <PButton
            type="button"
            variant="secondary"
            icon="reset"
            compact
            disabled={attempt.game.moves.length === puzzle.setup.length}
            onClick={() => setAttempt(startAttempt(puzzle))}
          >
            Try again
          </PButton>
        )}
        {attempt.status === 'solving' && (
          <PButton type="button" variant="secondary" icon="light" compact disabled={shown} onClick={() => setShown(true)}>
            Show solution
          </PButton>
        )}
        {attempt.status === 'solved' && (
          <PButton type="button" icon="arrow-right" compact onClick={onNext}>
            Next puzzle
          </PButton>
        )}
      </div>
    </div>
  );
};

/**
 * Puzzles found and proven by the engine. Progress is kept in this browser,
 * separately from the game history.
 */
export const PuzzlePanel = () => {
  const [tierId, setTierId] = useState(PUZZLE_TIERS[0].id);
  const [index, setIndex] = useState(0);
  // Empty on the server and in the first render; read from storage after mount.
  const [stored, setStored] = useState<PuzzleProgress>({});
  // Results storage refused to keep (full, blocked). They live for this
  // session only, and every refresh from storage is merged with them — so a
  // later solve or another tab's update never wipes them out.
  const [unsaved, setUnsaved] = useState<PuzzleProgress>({});
  const progress = useMemo(() => mergePuzzleProgress(stored, unsaved), [stored, unsaved]);

  useEffect(() => {
    const refresh = () => setStored(loadPuzzleProgress());
    refresh();
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === STORAGE_KEYS.puzzles) refresh();
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const puzzles = useMemo(() => tierPuzzles(tierId), [tierId]);
  const position = Math.min(index, puzzles.length - 1);
  const puzzle = puzzles[position];

  const results = Object.values(progress);
  const solvedCount = results.length;
  const firstTryCount = results.filter((result) => result === 'first-try').length;
  const solvedInTier = puzzles.filter((candidate) => progress[candidate.id] !== undefined).length;

  const solved = (result: PuzzleResult) => {
    const { id } = puzzle;
    const next = recordPuzzleResult(id, result);
    setStored(next);
    // The write did not happen if storage still lacks this result.
    if (betterResult(next[id], result) !== next[id]) {
      setUnsaved((current) => ({ ...current, [id]: betterResult(current[id], result) }));
    }
  };

  const goTo = (next: number) => setIndex((next + puzzles.length) % puzzles.length);

  return (
    <section className="panel" aria-label="Puzzles">
      <div className="app__header">
        <div className="stack">
          <PHeading size="sm" tag="h2">
            Puzzles
          </PHeading>
          <PText size="xs" color="contrast-medium">
            Positions found and proven by the engine: every move and every reply is searched, so
            each puzzle has exactly one solution — in every mode, not only in Classic.
          </PText>
        </div>
        {solvedCount > 0 && (
          <PButtonPure
            type="button"
            icon="delete"
            onClick={() => {
              clearPuzzleProgress();
              setStored({});
              setUnsaved({});
            }}
          >
            Reset progress
          </PButtonPure>
        )}
      </div>

      <div className="row">
        <PTag variant="success" icon="success">{`Solved ${solvedCount} of ${PUZZLE_COUNT}`}</PTag>
        <PTag>{`${firstTryCount} on the first try`}</PTag>
      </div>

      <PSelect
        name="puzzleTier"
        label="Puzzle set"
        value={tierId}
        onChange={(event) => {
          setTierId(String(event.detail.value));
          setIndex(0);
        }}
      >
        {PUZZLE_TIERS.map((tier) => (
          <PSelectOption key={tier.id} value={tier.id}>
            {tier.label}
          </PSelectOption>
        ))}
      </PSelect>

      {puzzle === undefined ? (
        <PText>No puzzles in this set.</PText>
      ) : (
        <>
          <div className="row">
            <PButton type="button" variant="secondary" icon="arrow-left" compact hideLabel onClick={() => goTo(position - 1)}>
              Previous puzzle
            </PButton>
            <PText size="xs" color="contrast-medium">
              {`Puzzle ${position + 1} of ${puzzles.length} · ${solvedInTier} solved in this set`}
            </PText>
            <PButton type="button" variant="secondary" icon="arrow-right" compact hideLabel onClick={() => goTo(position + 1)}>
              Next puzzle in the set
            </PButton>
          </div>

          <PuzzleSolver
            key={puzzle.id}
            puzzle={puzzle}
            result={progress[puzzle.id]}
            onSolved={solved}
            onNext={() => goTo(position + 1)}
          />
        </>
      )}
    </section>
  );
};
