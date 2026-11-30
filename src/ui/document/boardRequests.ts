// Another workbench hands the board document a new board to open, through the same unsaved
// guard as New. The document layer registers the opener while it is mounted.

import type { Board } from '../../core/model/types';

type BoardOpener = (board: Board, action: string) => void;

let opener: BoardOpener | null = null;

export function registerBoardOpener(fn: BoardOpener): () => void {
  opener = fn;
  return () => {
    if (opener === fn) opener = null;
  };
}

/** False when no document layer is mounted to take it. */
export function openBoardDocument(board: Board, action: string): boolean {
  if (!opener) return false;
  opener(board, action);
  return true;
}
