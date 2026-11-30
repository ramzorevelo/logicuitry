// Builds the report payload. Pure and tested: everything the app would send
// has to be inspectable before it leaves, and the dialog shows exactly this.

import type { LoggedError } from './errorLog';
import type { TrailEntry } from './trail';

export interface ReportInput {
  description: string;
  /** Where the reporter says the problem is, which is not necessarily the tab
   *  that happened to be open: a bug can be in the menus, or somewhere they
   *  cannot name. The dialog defaults it to the open tab and lets them change
   *  it. Kept under the old key so the form mapping does not move. */
  workbench: string;
  version: string;
  build: string;
  userAgent: string;
  screen: string;
  /** Oldest first. */
  errors?: readonly LoggedError[] | undefined;
  /** Oldest first. */
  trail?: readonly TrailEntry[] | undefined;
  /** Serialized board, or undefined when the reporter opted out. */
  boardJson?: string | undefined;
}

export interface ReportPayload {
  description: string;
  workbench: string;
  version: string;
  build: string;
  browser: string;
  screen: string;
  /** Every logged error, oldest first, one per line with its stack indented. */
  errors: string;
  /** What the app did before the report, oldest first, one per line. */
  trail: string;
  board: string;
}

/** The form's questions. Errors and the trail share the "Last error" answer, so no form needed a
 *  new question: Google sets no length limit on either answer type. */
export type FormAnswers = Record<
  'description' | 'workbench' | 'version' | 'build' | 'browser' | 'screen' | 'lastError' | 'board',
  string
>;

/** A Sheets cell holds 50,000 characters, and a big board is mostly noise
 *  anyway: the shape is what matters, not every wire. */
export const MAX_BOARD_CHARS = 50_000;

/** Errors plus trail share one answer, and so one Sheets cell. */
export const MAX_LAST_ERROR_CHARS = 30_000;

export function truncateBoard(json: string | undefined): string {
  if (!json) return '(not included)';
  if (json.length <= MAX_BOARD_CHARS) return json;
  return `${json.slice(0, MAX_BOARD_CHARS)}\n...[truncated ${json.length - MAX_BOARD_CHARS} chars of ${json.length}]`;
}

const clock = (at: number) => new Date(at).toISOString().slice(11, 19);

function formatErrors(errors: readonly LoggedError[]): string {
  if (errors.length === 0) return '(none)';
  return errors
    .map((e) => {
      const head = `${new Date(e.at).toISOString()} ${e.message}`;
      return e.stack ? `${head}\n  ${e.stack.trim().split('\n').join('\n  ')}` : head;
    })
    .join('\n');
}

function formatTrail(trail: readonly TrailEntry[]): string {
  if (trail.length === 0) return '(none)';
  return trail
    .map((t) => `${clock(t.at)} ${t.event}${t.detail !== undefined ? ` ${t.detail}` : ''}`)
    .join('\n');
}

export function buildReport(input: ReportInput): ReportPayload {
  return {
    description: input.description.trim(),
    workbench: input.workbench,
    version: input.version,
    build: input.build,
    browser: input.userAgent,
    screen: input.screen,
    errors: formatErrors(input.errors ?? []),
    trail: formatTrail(input.trail ?? []),
    board: truncateBoard(input.boardJson),
  };
}

/** Human-readable form of exactly what would be sent, for the dialog's
 *  preview and for Copy report. */
export function reportToText(p: ReportPayload): string {
  return [
    `Description: ${p.description}`,
    `Where: ${p.workbench}`,
    `Version: ${p.version} (${p.build})`,
    `Browser: ${p.browser}`,
    `Screen: ${p.screen}`,
    `Errors:\n${p.errors}`,
    `Trail:\n${p.trail}`,
    `Board: ${p.board}`,
  ].join('\n\n');
}

/** One line, because "Last error" is a short-answer question: a prefilled one-line field drops
 *  line breaks, which would run entries together. */
const oneLine = (text: string) =>
  text
    .split('\n')
    .map((l) => l.trim())
    .join(' | ');

function lastErrorAnswer(p: ReportPayload, withTrail: boolean): string {
  const answer = `errors: ${oneLine(p.errors)}${withTrail ? ` || trail: ${oneLine(p.trail)}` : ''}`;
  return answer.length <= MAX_LAST_ERROR_CHARS
    ? answer
    : `${answer.slice(0, MAX_LAST_ERROR_CHARS)} ...[truncated]`;
}

export function formAnswers(p: ReportPayload, withTrail = true): FormAnswers {
  return {
    description: p.description,
    workbench: p.workbench,
    version: p.version,
    build: p.build,
    browser: p.browser,
    screen: p.screen,
    lastError: lastErrorAnswer(p, withTrail),
    board: p.board,
  };
}

export function reportToFormData(
  p: ReportPayload,
  fields: Record<keyof FormAnswers, string>,
): URLSearchParams {
  const body = new URLSearchParams();
  const answers = formAnswers(p);
  for (const key of Object.keys(answers) as (keyof FormAnswers)[])
    body.set(fields[key], answers[key]);
  return body;
}

/** Google's own prefill links run long, but a URL still has to survive the
 *  browser, Google's front end and whatever logs it on the way. 8000 keeps
 *  clear of the classic 8192-byte server limit. */
export const MAX_PREFILL_URL_CHARS = 8000;

/** Stands in for a board too big to ride in a URL. A truncated board would be
 *  JSON that no longer parses, which is worse than an honest absence. */
export const BOARD_TOO_LARGE = '(too large for this link: use Copy report instead)';

export interface PrefillLink {
  url: string;
  /** False when the board was left out for size, so the dialog can say so
   *  rather than letting the reporter assume it went along. */
  boardIncluded: boolean;
  /** False when the trail was left out for size; it goes before the board does. */
  trailIncluded: boolean;
  /** True when the error list was shortened to fit; that happens before the board goes. */
  errorsCut: boolean;
}

/** A prefilled `/viewform` link: the same answers the POST would carry, put in
 *  a URL so a reporter can finish the report by hand. Used for the screenshot
 *  route, where Google requires a sign-in the app cannot perform. */
export function buildPrefillLink(
  viewform: string,
  p: ReportPayload,
  fields: Record<keyof FormAnswers, string>,
): PrefillLink {
  const link = (withTrail: boolean, withBoard: boolean, lastErrorMax = Infinity): string => {
    const answers = formAnswers(p, withTrail);
    if (answers.lastError.length > lastErrorMax)
      answers.lastError = `${answers.lastError.slice(0, lastErrorMax)} ...[cut for the link]`;
    const q = new URLSearchParams({ usp: 'pp_url' });
    for (const key of Object.keys(answers) as (keyof FormAnswers)[])
      q.set(fields[key], key === 'board' && !withBoard ? BOARD_TOO_LARGE : answers[key]);
    return `${viewform}?${q.toString()}`;
  };
  const fits = (url: string) => url.length <= MAX_PREFILL_URL_CHARS;
  const full = link(true, true);
  if (fits(full)) return { url: full, boardIncluded: true, trailIncluded: true, errorsCut: false };
  const noTrail = link(false, true);
  if (fits(noTrail))
    return { url: noTrail, boardIncluded: true, trailIncluded: false, errorsCut: false };
  // The errors are cut down before the board goes: a board that fits is worth more than stacks.
  const cutErrors = (withBoard: boolean): string | null => {
    for (let max = MAX_PREFILL_URL_CHARS; max >= 0; max = max > 0 ? Math.floor(max / 2) : -1) {
      const url = link(false, withBoard, max);
      if (fits(url)) return url;
    }
    return null;
  };
  const withBoard = cutErrors(true);
  if (withBoard)
    return { url: withBoard, boardIncluded: true, trailIncluded: false, errorsCut: true };
  return {
    url: cutErrors(false) ?? link(false, false, 0),
    boardIncluded: false,
    trailIncluded: false,
    errorsCut: true,
  };
}
