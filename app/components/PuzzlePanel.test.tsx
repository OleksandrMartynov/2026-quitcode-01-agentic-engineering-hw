// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { PorscheDesignSystemProvider } from '@porsche-design-system/components-react/ssr';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PuzzlePanel } from './PuzzlePanel';
import { PUZZLE_COUNT, nextSolutionMove, playAttempt, startAttempt, tierPuzzles } from '@/lib/game/puzzles';
import type { Puzzle } from '@/lib/game/puzzles';

/*
 * The puzzle panel with the real generator, solver and localStorage. Cells
 * are clicked the way a user would; the PDS wrappers keep handlers and
 * slotted text in the light DOM, which is what is asserted on.
 */

const lightText = (element: Element): string =>
  Array.from(element.childNodes)
    .filter((node) => node.nodeType === Node.TEXT_NODE)
    .map((node) => node.textContent)
    .join('');

const cells = () => Array.from(document.querySelectorAll<HTMLElement>('p-button.board__cell'));
const marks = () => Array.from(document.querySelectorAll('.board__mark'), (mark) => mark.textContent);
const tags = () => Array.from(document.querySelectorAll('p-tag'), lightText);
const button = (text: string | RegExp) =>
  screen.getByText(text).closest('p-button, p-button-pure') as HTMLElement;
const announcement = () => document.querySelector('p.visually-hidden[role="status"]')!.textContent;
const notification = () => document.querySelector('p-inline-notification');
// The PDS wrapper sets `heading` as a property of the element, not an attribute.
const heading = () => (notification() as (Element & { heading?: string }) | null)?.heading;
const hintCell = () =>
  cells().findIndex((cell) => cell.querySelector('.board__mark')?.getAttribute('data-hint') === 'true');
const stored = () => JSON.parse(window.localStorage.getItem('ttt-lab:puzzles') ?? '{}') as Record<string, string>;

const mount = () =>
  render(
    <PorscheDesignSystemProvider>
      <PuzzlePanel />
    </PorscheDesignSystemProvider>
  );

const chooseSet = (id: string) => {
  const select = document.querySelector('p-select')!;
  act(() => {
    select.dispatchEvent(new CustomEvent('change', { detail: { value: id } }));
  });
};

beforeEach(() => window.localStorage.clear());
afterEach(cleanup);

describe('PuzzlePanel', () => {
  const [first, second] = tierPuzzles('classic-win');

  it('shows the first Classic puzzle from its setup moves', () => {
    mount();
    expect(screen.getByText(/to move\. Force 3 in a row within 2 moves/)).toBeTruthy();
    expect(marks().filter((mark) => mark === 'X' || mark === 'O')).toHaveLength(first.setup.length);
    expect(tags()).toContain(`Solved 0 of ${PUZZLE_COUNT}`);
    expect(tags()).toContain('Not solved yet');
  });

  it('solves a puzzle on the first try and stores it', () => {
    mount();
    fireEvent.click(cells()[first.solution]);
    // Win in 2: the rival makes its most stubborn reply, and one move is left.
    expect(announcement()).toMatch(/defends with [A-C][1-3]\. 1 move left to finish\./);
    expect(notification()).toBeNull();
    cleanup();
    window.localStorage.clear();

    mount();
    solveFollowingTheEngine(first);
    expect(stored()).toEqual({ [first.id]: 'first-try' });
    expect(tags()).toContain(`Solved 1 of ${PUZZLE_COUNT}`);
    expect(tags()).toContain('Solved on the first try');
    expect(announcement()).toMatch(/completes the line\. Solved!/);
  });

  it('records a first-try solve, a solve after a mistake, and a shown solution', () => {
    mount();
    // A wrong first move fails and shows the refutation.
    const wrong = cells().findIndex(
      (_, index) => index !== first.solution && !first.setup.includes(index)
    );
    fireEvent.click(cells()[wrong]);
    expect(heading()).toBe('Not this one');
    expect(announcement()).toMatch(/answers [A-C][1-3]/);

    fireEvent.click(button('Try again'));
    expect(notification()).toBeNull();
    expect(marks().filter((mark) => mark === 'X' || mark === 'O')).toHaveLength(first.setup.length);

    // Now solve it with the solution shown step by step.
    fireEvent.click(button('Show solution'));
    for (let guard = 0; guard < 3 && notification() === null; guard++) {
      const cell = hintCell();
      expect(cell).toBeGreaterThanOrEqual(0);
      fireEvent.click(cells()[cell]);
    }
    expect(heading()).toBe('Solved');
    expect(stored()).toEqual({ [first.id]: 'shown' });
    expect(tags()).toContain(`Solved 1 of ${PUZZLE_COUNT}`);
    expect(tags()).toContain('Solved with the solution shown');

    // Next puzzle: solved first try by following the engine's line.
    fireEvent.click(button('Next puzzle'));
    expect(screen.getByText(/Puzzle 2 of 6/)).toBeTruthy();
    expect(tags()).toContain('Not solved yet');
    solveFollowingTheEngine(second);
    expect(stored()[second.id]).toBe('first-try');
    expect(tags()).toContain('1 on the first try');
  });

  it('shows the board read-only after a wrong move that leaves the game going', () => {
    mount();
    // Puzzle 2: a wrong A1 is refuted by a reply that does not end the game —
    // the board would otherwise still be playable.
    fireEvent.click(button('Next puzzle in the set'));
    expect(second.setup).not.toContain(0);
    fireEvent.click(cells()[0]);
    expect(heading()).toBe('Not this one');
    // No buttons left to press: every cell is a static square with its mark at
    // full contrast, and an empty one shows that the game itself is not over.
    expect(cells()).toHaveLength(0);
    expect(document.querySelectorAll('.board__cell--static')).toHaveLength(9);
    expect(marks()).toContain(' ');

    fireEvent.click(button('Try again'));
    expect(cells()).toHaveLength(9);
  });

  it('counts a solve after a mistake as solved, not first-try', () => {
    mount();
    const wrong = cells().findIndex(
      (_, index) => index !== first.solution && !first.setup.includes(index)
    );
    fireEvent.click(cells()[wrong]);
    fireEvent.click(button('Try again'));
    solveFollowingTheEngine(first);
    expect(stored()).toEqual({ [first.id]: 'solved' });
    expect(tags()).toContain('Solved');
  });

  it('plays a three-move Grand puzzle against the stubborn defence', () => {
    mount();
    chooseSet('grand-win');
    const grand = tierPuzzles('grand-win')[0];
    expect(screen.getByText(/Force 4 in a row within 3 moves/)).toBeTruthy();
    expect(cells()).toHaveLength(25);
    solveFollowingTheEngine(grand);
    expect(stored()).toEqual({ [grand.id]: 'first-try' });
    // Three own moves and two replies after the setup.
    expect(marks().filter((mark) => mark === 'X' || mark === 'O').length).toBe(grand.setup.length + 5);
  });

  it('explains the Vanishing rule in Vanishing sets', () => {
    mount();
    expect(screen.queryByText(/Vanishing rule/)).toBeNull();
    chooseSet('vanishing-defend');
    expect(screen.getByText(/Vanishing rule/)).toBeTruthy();
    expect(screen.getByText(/Only one move stops it/)).toBeTruthy();
  });

  it('solves a defend puzzle with its single move', () => {
    mount();
    chooseSet('classic-defend');
    const defend = tierPuzzles('classic-defend')[0];
    fireEvent.click(cells()[defend.solution]);
    expect(heading()).toBe('Solved');
    expect(announcement()).toMatch(/was the only move/);
  });

  it('cycles through a set with the arrows', () => {
    mount();
    fireEvent.click(button('Previous puzzle'));
    expect(screen.getByText(/Puzzle 6 of 6/)).toBeTruthy();
    fireEvent.click(button('Next puzzle in the set'));
    expect(screen.getByText(/Puzzle 1 of 6/)).toBeTruthy();
  });

  it('keeps every result storage refused, through later solves and refreshes', () => {
    mount();
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota');
    });
    try {
      solveFollowingTheEngine(first);
      fireEvent.click(button('Next puzzle'));
      solveFollowingTheEngine(second);
      // Neither write landed, and the second solve must not erase the first.
      expect(window.localStorage.getItem('ttt-lab:puzzles')).toBeNull();
      expect(tags()).toContain(`Solved 2 of ${PUZZLE_COUNT}`);
      expect(tags()).toContain('2 on the first try');
    } finally {
      setItem.mockRestore();
    }

    // Another tab manages to store a third puzzle: it is added, not swapped in.
    const third = tierPuzzles('classic-win')[2];
    window.localStorage.setItem('ttt-lab:puzzles', JSON.stringify({ [third.id]: 'shown' }));
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: 'ttt-lab:puzzles' }));
    });
    expect(tags()).toContain(`Solved 3 of ${PUZZLE_COUNT}`);

    // Reset clears the unsaved results too.
    fireEvent.click(button('Reset progress'));
    expect(tags()).toContain(`Solved 0 of ${PUZZLE_COUNT}`);
  });

  it('reads stored progress, follows other tabs and can be reset', () => {
    window.localStorage.setItem(
      'ttt-lab:puzzles',
      JSON.stringify({ [first.id]: 'first-try', 'bogus-id': 'solved' })
    );
    mount();
    expect(tags()).toContain(`Solved 1 of ${PUZZLE_COUNT}`);
    expect(tags()).toContain('Solved on the first try');

    // Another tab solves the second puzzle.
    window.localStorage.setItem(
      'ttt-lab:puzzles',
      JSON.stringify({ [first.id]: 'first-try', [second.id]: 'solved' })
    );
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: 'ttt-lab:puzzles' }));
    });
    expect(tags()).toContain(`Solved 2 of ${PUZZLE_COUNT}`);
    // Unrelated keys do not matter.
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: 'ttt-lab:settings' }));
    });

    fireEvent.click(button('Reset progress'));
    expect(tags()).toContain(`Solved 0 of ${PUZZLE_COUNT}`);
    expect(stored()).toEqual({});
    expect(screen.queryByText('Reset progress')).toBeNull();
  });
});

/**
 * Solves a puzzle the way a player who knows the answer would, without
 * "Show solution" (so the result still counts as unassisted). A shadow
 * attempt runs the same moves through the solver: the defence is
 * deterministic, so the shadow knows the next forcing move — and the board
 * on screen must match it after every move.
 */
function solveFollowingTheEngine(puzzle: Puzzle) {
  let shadow = startAttempt(puzzle);
  for (let guard = 0; guard < 4 && shadow.status === 'solving'; guard++) {
    const cell = nextSolutionMove(shadow)!;
    shadow = playAttempt(shadow, cell);
    fireEvent.click(cells()[cell]);
    expect(marks().map((mark) => (mark === 'X' || mark === 'O' ? mark : null))).toEqual(shadow.game.board);
  }
  expect(shadow.status).toBe('solved');
  expect(heading()).toBe('Solved');
}
