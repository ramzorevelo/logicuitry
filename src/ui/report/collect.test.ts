import { describe, expect, it } from 'vitest';
import {
  BOARD_TOO_LARGE,
  MAX_BOARD_CHARS,
  MAX_PREFILL_URL_CHARS,
  buildPrefillLink,
  buildReport,
  formAnswers,
  reportToFormData,
  reportToText,
  truncateBoard,
} from './collect';

const base = {
  description: '  it crashed  ',
  workbench: 'numbers',
  version: 'v0.1.0',
  build: 'abc1234',
  userAgent: 'Chrome/1',
  screen: '1920x1080',
};

describe('buildReport', () => {
  it('names where the problem is, so a Numbers report is not read as a circuit bug', () => {
    expect(buildReport({ ...base }).workbench).toBe('numbers');
    expect(reportToText(buildReport({ ...base }))).toContain('Where: numbers');
  });

  it('trims the description and marks an omitted board rather than sending empty', () => {
    const p = buildReport({ ...base });
    expect(p.description).toBe('it crashed');
    expect(p.board).toBe('(not included)');
    expect(p.errors).toBe('(none)');
    expect(p.trail).toBe('(none)');
  });

  it('lists every logged error, oldest first, each with its stack', () => {
    const p = buildReport({
      ...base,
      errors: [
        { at: 0, message: 'first', stack: 'at a\nat b' },
        { at: 1000, message: 'second' },
      ],
    });
    expect(p.errors.indexOf('first')).toBeLessThan(p.errors.indexOf('second'));
    expect(p.errors).toContain('  at a\n  at b');
  });

  it('lists the trail oldest first, with each detail', () => {
    const p = buildReport({
      ...base,
      trail: [
        { at: 0, event: 'workbench', detail: 'circuit' },
        { at: 61_000, event: 'power', detail: 'on' },
        { at: 62_000, event: 'undo' },
      ],
    });
    expect(p.trail.split('\n')).toEqual([
      '00:00:00 workbench circuit',
      '00:01:01 power on',
      '00:01:02 undo',
    ]);
    expect(reportToText(p)).toContain(`Trail:\n${p.trail}`);
  });
});

describe('truncateBoard', () => {
  it('passes a small board through untouched', () => {
    expect(truncateBoard('{"a":1}')).toBe('{"a":1}');
  });

  it('marks the truncation instead of silently cutting', () => {
    const big = 'x'.repeat(MAX_BOARD_CHARS + 500);
    const out = truncateBoard(big);
    expect(out.length).toBeLessThan(big.length);
    expect(out).toContain('truncated 500 chars');
  });
});

describe('reportToText / reportToFormData', () => {
  it('the preview text mentions every field that gets sent', () => {
    const p = buildReport({ ...base, boardJson: '{}' });
    const text = reportToText(p);
    for (const value of Object.values(p)) expect(text).toContain(value);
  });

  it('maps every payload field onto its form entry id', () => {
    const p = buildReport({ ...base });
    const fields = {
      description: 'entry.1',
      workbench: 'entry.8',
      version: 'entry.2',
      build: 'entry.3',
      browser: 'entry.4',
      screen: 'entry.5',
      lastError: 'entry.6',
      board: 'entry.7',
    };
    const body = reportToFormData(p, fields);
    expect(body.get('entry.1')).toBe('it crashed');
    expect(body.get('entry.4')).toBe('Chrome/1');
    expect([...body.keys()].sort()).toEqual(Object.values(fields).sort());
  });

  it('folds the errors and the trail into the one-line Last error answer', () => {
    const p = buildReport({
      ...base,
      errors: [{ at: 0, message: 'boom', stack: 'at x\nat y' }],
      trail: [{ at: 0, event: 'power', detail: 'on' }],
    });
    const answer = formAnswers(p).lastError;
    expect(answer).not.toContain('\n');
    expect(answer).toContain('boom | at x | at y');
    expect(answer).toContain('|| trail: 00:00:00 power on');
  });
});

describe('buildPrefillLink', () => {
  const fields = {
    description: 'entry.1',
    workbench: 'entry.2',
    version: 'entry.3',
    build: 'entry.4',
    browser: 'entry.5',
    screen: 'entry.6',
    lastError: 'entry.7',
    board: 'entry.8',
  };
  const view = 'https://docs.google.com/forms/d/e/FORMID/viewform';

  it('carries every answer, so the reporter retypes nothing', () => {
    const p = buildReport({ ...base, boardJson: '{"a":1}' });
    const { url, boardIncluded } = buildPrefillLink(view, p, fields);
    const q = new URL(url).searchParams;
    expect(q.get('usp')).toBe('pp_url');
    expect(q.get('entry.1')).toBe('it crashed');
    expect(q.get('entry.2')).toBe('numbers');
    expect(q.get('entry.8')).toBe('{"a":1}');
    expect(boardIncluded).toBe(true);
  });

  it('drops a board too big for a URL rather than truncating it to unparseable JSON', () => {
    const p = buildReport({ ...base, boardJson: `{"x":"${'w'.repeat(MAX_PREFILL_URL_CHARS)}"}` });
    const { url, boardIncluded } = buildPrefillLink(view, p, fields);
    expect(boardIncluded).toBe(false);
    expect(new URL(url).searchParams.get('entry.8')).toBe(BOARD_TOO_LARGE);
    expect(url.length).toBeLessThanOrEqual(MAX_PREFILL_URL_CHARS);
  });

  const longTrail = Array.from({ length: 40 }, (_, i) => ({
    at: i * 1000,
    event: 'layer open',
    detail: `depth ${i} ${'x'.repeat(250)}`,
  }));

  it('drops the trail before the board when the link is too long, and says so', () => {
    const p = buildReport({ ...base, boardJson: '{"a":1}', trail: longTrail });
    expect(formAnswers(p).lastError.length).toBeGreaterThan(MAX_PREFILL_URL_CHARS);
    const link = buildPrefillLink(view, p, fields);
    expect(link).toMatchObject({ trailIncluded: false, boardIncluded: true });
    expect(new URL(link.url).searchParams.get('entry.8')).toBe('{"a":1}');
    expect(new URL(link.url).searchParams.get('entry.7')).not.toContain('trail:');
  });

  it('keeps the trail when it fits', () => {
    const p = buildReport({ ...base, trail: longTrail.slice(0, 3) });
    expect(buildPrefillLink(view, p, fields).trailIncluded).toBe(true);
  });

  it('cuts the errors down rather than send a link too long to open', () => {
    const errors = Array.from({ length: 10 }, (_, i) => ({
      at: i,
      message: `e${i}`,
      stack: 'at frame\n'.repeat(200),
    }));
    const link = buildPrefillLink(
      view,
      buildReport({ ...base, boardJson: '{"a":1}', errors }),
      fields,
    );
    expect(link.url.length).toBeLessThanOrEqual(MAX_PREFILL_URL_CHARS);
    // The errors give way before a board that fits.
    expect(link).toMatchObject({ errorsCut: true, boardIncluded: true });
    expect(new URL(link.url).searchParams.get('entry.8')).toBe('{"a":1}');
  });

  it('keeps a board that was already truncated for the POST out of the link too', () => {
    // truncateBoard caps at MAX_BOARD_CHARS, which is far past what a URL takes:
    // the two limits are independent and the link must apply its own.
    const p = buildReport({ ...base, boardJson: 'z'.repeat(MAX_BOARD_CHARS * 2) });
    expect(p.board.length).toBeGreaterThan(MAX_PREFILL_URL_CHARS);
    expect(buildPrefillLink(view, p, fields).boardIncluded).toBe(false);
  });
});
