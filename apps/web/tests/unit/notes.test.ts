import { describe, expect, it } from 'vitest';

import { buildNoteFormSchema } from '@/app/(protected)/notes/notes-form-schema';
import type { Note } from '@/lib/api/notes';
import { NOTE_BODY_MAX } from '@/lib/constants/api-constants';
import {
  groupNotesByDay,
  noteFirstLine,
  notePreview,
  notesPath,
  resolveNotesTab,
} from '@/lib/notes';

const note = (id: number, createdAt: string, doneAt: string | null = null): Note => ({
  id,
  body: `note ${id}`,
  createdAt,
  doneAt,
});

describe('the tab and page in the URL', () => {
  it.each([
    [undefined, 'list'],
    ['done', 'done'],
    ['list', 'list'],
    ['DONE', 'list'],
    ['x', 'list'],
  ] as const)('?tab=%s is %s', (raw, tab) => {
    expect(resolveNotesTab(raw)).toBe(tab);
  });

  it('leaves the defaults out', () => {
    expect([
      notesPath('list'),
      notesPath('list', 3),
      notesPath('done'),
      notesPath('done', 2),
    ]).toEqual(['/notes', '/notes?page=3', '/notes?tab=done', '/notes?tab=done&page=2']);
  });
});

describe('groupNotesByDay', () => {
  // Either side of midnight in Buenos Aires (UTC-3), all on the same day in UTC.
  const rows = [
    note(3, '2026-12-28T15:00:00Z'),
    note(2, '2026-12-28T03:00:00Z'),
    note(1, '2026-12-28T02:59:59Z'),
  ];
  const ZONE = 'America/Argentina/Buenos_Aires';
  const shape = (today: string, timeZone: string) =>
    groupNotesByDay(rows, 'list', today, timeZone).map(({ key, name, notes }) => [
      key,
      name,
      notes.map(({ id }) => id),
    ]);

  it("puts each note under the reader's day, not UTC's, and names today and yesterday", () => {
    expect(shape('2026-12-28', ZONE)).toEqual([
      ['2026-12-28', 'today', [3, 2]],
      ['2026-12-27', 'yesterday', [1]],
    ]);
    expect(shape('2026-12-28', 'UTC')).toEqual([['2026-12-28', 'today', [3, 2, 1]]]);
  });

  it('goes by the day it is now, and names no older day', () => {
    expect(shape('2026-12-29', ZONE)).toEqual([
      ['2026-12-28', 'yesterday', [3, 2]],
      ['2026-12-27', null, [1]],
    ]);
  });

  it('goes by the day it was done on the Done tab only', () => {
    const done = [note(1, '2026-12-01T12:00:00Z', '2026-12-20T12:00:00Z')];
    const day = (tab: 'list' | 'done') => groupNotesByDay(done, tab, '2026-12-21', 'UTC')[0];
    expect(day('done')).toMatchObject({ key: '2026-12-20', name: 'yesterday' });
    expect(day('list')).toMatchObject({ key: '2026-12-01', name: null });
  });

  it('has no days without notes', () => {
    expect(groupNotesByDay([], 'list', '2026-12-28')).toEqual([]);
  });
});

describe('notePreview', () => {
  it.each([
    ['a short note', 'Buy milk'],
    ['420 characters', 'x'.repeat(420)],
    ['nine lines', Array(9).fill('line').join('\n')],
  ])('shows %s whole', (_, body) => {
    expect(notePreview(body)).toBeNull();
  });

  it('cuts a long paragraph at a word', () => {
    const preview = notePreview('seven c '.repeat(100));
    expect(preview).toMatch(/(seven|c)…$/);
    expect(preview!.length).toBeLessThanOrEqual(301);
    expect(preview!.length).toBeGreaterThan(260);
  });

  it('cuts one unbroken word where it has to', () => {
    expect(notePreview('x'.repeat(10_000))).toBe(`${'x'.repeat(300)}…`);
  });

  it('cuts many short lines by line', () => {
    const lines = Array.from({ length: 10 }, (_, i) => `line ${i + 1}`);
    expect(notePreview(lines.join('\n'))).toBe(`${lines.slice(0, 6).join('\n')}…`);
  });

  it('never leaves half an emoji', () => {
    // The 300th unit falls in the middle of one.
    expect(notePreview(`x${'😀'.repeat(300)}`)).toBe(`x${'😀'.repeat(149)}…`);
  });
});

describe('the edit form', () => {
  const schema = buildNoteFormSchema('required', 'too long');

  it('trims the text and refuses a blank one', () => {
    expect(schema.parse({ body: '  a\n\nb \n' })).toEqual({ body: 'a\n\nb' });
    expect(schema.safeParse({ body: ' \n ' }).error?.issues[0]?.message).toBe('required');
  });

  it('counts characters as the API does, an emoji as one', () => {
    expect(schema.safeParse({ body: '😀'.repeat(NOTE_BODY_MAX) }).success).toBe(true);
    const over = schema.safeParse({ body: 'x'.repeat(NOTE_BODY_MAX + 1) });
    expect(over.error?.issues[0]?.message).toBe('too long');
  });
});

describe('noteFirstLine', () => {
  it('names a note by its first line with something on it', () => {
    expect(noteFirstLine('milk')).toBe('milk');
    expect(noteFirstLine('\n  \n  milk \r\neggs')).toBe('milk');
  });

  it('shortens a long one at a word, or inside one that is too long itself', () => {
    expect(noteFirstLine('x'.repeat(60))).toBe('x'.repeat(60));
    expect(noteFirstLine('x'.repeat(61))).toBe(`${'x'.repeat(60)}…`);
    expect(noteFirstLine(`${'word '.repeat(11)}another one`)).toBe(`${'word '.repeat(11).trim()}…`);
    expect(noteFirstLine(`${'x'.repeat(59)}😀😀`)).toBe(`${'x'.repeat(59)}…`);
  });
});
