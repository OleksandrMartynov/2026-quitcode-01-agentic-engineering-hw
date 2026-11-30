'use client';

import {
  PButton,
  PButtonPure,
  PHeading,
  PTable,
  PTableBody,
  PTableCell,
  PTableHead,
  PTableHeadCell,
  PTableHeadRow,
  PTableRow,
  PTag,
  PText,
} from '@porsche-design-system/components-react/ssr';
import { nextMistake } from '@/lib/game/analysis';
import type { Analysis, Judgement, MoveAnalysis } from '@/lib/game/analysis';
import { cellName } from '@/lib/game/notation';
import type { MatchRecord } from '@/lib/game/types';

type Props = {
  record: MatchRecord;
  analysis: Analysis;
  /** The replay step: 0 is the empty board, n is the position after move n. */
  step: number;
  onGoTo: (step: number) => void;
};

const TAG_VARIANT = {
  best: 'success',
  good: 'info',
  mistake: 'warning',
  blunder: 'error',
} as const satisfies Record<Judgement, string>;

const TITLE: Record<Judgement, string> = {
  best: 'Best move',
  good: 'Good move',
  mistake: 'Mistake',
  blunder: 'Blunder',
};

/** "Blunder — B2 was better"; the words, not only the colour, carry the verdict. */
export const verdictText = (move: MoveAnalysis, size: number): string =>
  move.judgement === 'best' || move.judgement === 'good'
    ? TITLE[move.judgement]
    : `${TITLE[move.judgement]} — ${cellName(move.best, size)} was better`;

const percent = (value: number | null): string => (value === null ? '—' : `${value} %`);

/**
 * The engine's review of a stored game: a verdict for every move, each
 * player's accuracy, and a jump to the next mistake. It never changes the
 * game — it only reads the move list the replay already validated.
 */
export const AnalysisPanel = ({ record, analysis, step, onGoTo }: Props) => {
  const { moves, accuracy, exact } = analysis;
  const current = step === 0 ? null : moves[step - 1];
  const mistakeAhead = nextMistake(analysis, step);
  const errors = moves.filter((move) => move.judgement === 'mistake' || move.judgement === 'blunder');

  const tiles = [
    { label: `${record.players.X} (X) accuracy`, value: percent(accuracy.X) },
    { label: `${record.players.O} (O) accuracy`, value: percent(accuracy.O) },
    { label: 'Mistakes and blunders', value: String(errors.length) },
  ];

  return (
    <div className="stack" aria-label="Game analysis">
      <PHeading size="xs" tag="h3">
        Analysis
      </PHeading>

      <div className="scoreboard">
        {tiles.map(({ label, value }) => (
          <div key={label} className="scoreboard__entry">
            <PText size="xl" weight="bold" tag="span">
              {value}
            </PText>
            <PText size="xs" color="contrast-medium">
              {label}
            </PText>
          </div>
        ))}
      </div>

      <PText size="xs" color="contrast-medium">
        {exact
          ? 'The search reaches the end of the game in this mode, so every verdict is exact.'
          : 'This mode is searched to a limited depth: verdicts in undecided positions are a heuristic, and only forced wins and losses are certain.'}
      </PText>

      <div className="row">
        {current ? (
          <PTag variant={TAG_VARIANT[current.judgement]}>
            {`Move ${current.number} · ${verdictText(current, record.size)}`}
          </PTag>
        ) : (
          <PText size="xs" color="contrast-medium">
            Step to a move to see its verdict.
          </PText>
        )}
        <PButton
          type="button"
          variant="secondary"
          icon="arrow-right"
          compact
          disabled={mistakeAhead === null}
          onClick={() => mistakeAhead !== null && onGoTo(mistakeAhead)}
        >
          Next mistake
        </PButton>
      </div>

      <div className="analysis__table">
        <PTable caption="Verdict for every move" compact>
          <PTableHead>
            <PTableHeadRow>
              <PTableHeadCell>Move</PTableHeadCell>
              <PTableHeadCell>Player</PTableHeadCell>
              <PTableHeadCell>Played</PTableHeadCell>
              <PTableHeadCell>Verdict</PTableHeadCell>
            </PTableHeadRow>
          </PTableHead>
          <PTableBody>
            {moves.map((move) => (
              <PTableRow key={move.number}>
                <PTableCell>
                  <PButtonPure
                    type="button"
                    size="xs"
                    icon="none"
                    aria={{ 'aria-label': `Go to move ${move.number}` }}
                    onClick={() => onGoTo(move.number)}
                  >
                    {String(move.number)}
                  </PButtonPure>
                </PTableCell>
                <PTableCell>{record.players[move.player]}</PTableCell>
                <PTableCell>{cellName(move.played, record.size)}</PTableCell>
                <PTableCell>
                  <PTag compact variant={TAG_VARIANT[move.judgement]}>
                    {verdictText(move, record.size)}
                  </PTag>
                </PTableCell>
              </PTableRow>
            ))}
          </PTableBody>
        </PTable>
      </div>
    </div>
  );
};
