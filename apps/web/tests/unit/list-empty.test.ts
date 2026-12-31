import { describe, expect, it } from 'vitest';

import {
  hasActiveListFilters,
  isListBlank,
  LIST_FILTER_PARAMS,
  resolveListEmptyKind,
} from '@/lib/list-empty';

describe('resolveListEmptyKind', () => {
  it('is "none" only when nothing narrows or widens an empty list', () => {
    expect(resolveListEmptyKind({ total: 0, hasActiveFilters: false })).toBe('none');
  });

  it('is "filtered" when a filter is on, in the archived view too', () => {
    expect(resolveListEmptyKind({ total: 0, hasActiveFilters: true })).toBe('filtered');
    expect(resolveListEmptyKind({ total: 0, hasActiveFilters: true, showArchived: true })).toBe(
      'filtered',
    );
  });

  it('is "archived" when archived rows are shown and there are none', () => {
    expect(resolveListEmptyKind({ total: 0, hasActiveFilters: false, showArchived: true })).toBe(
      'archived',
    );
  });

  // The rows exist, so neither "nothing yet" nor "nothing matches" would be true.
  it.each([
    { hasActiveFilters: false, showArchived: false },
    { hasActiveFilters: true, showArchived: false },
    { hasActiveFilters: false, showArchived: true },
  ])('is "pastEnd" when the list has rows on other pages (%o)', (flags) => {
    expect(resolveListEmptyKind({ total: 27, ...flags })).toBe('pastEnd');
  });
});

describe('isListBlank', () => {
  it('is true only when the list holds nothing at all', () => {
    expect(isListBlank('none')).toBe(true);
    expect(isListBlank('archived')).toBe(true);
  });

  // The search box and the filters are the way back from both.
  it('is false while a filter is on or the rows are on another page', () => {
    expect(isListBlank('filtered')).toBe(false);
    expect(isListBlank('pastEnd')).toBe(false);
  });
});

describe('hasActiveListFilters', () => {
  it.each(LIST_FILTER_PARAMS.filter((key) => key !== 'scope'))('counts %s', (key) => {
    expect(hasActiveListFilters({ [key]: 'x' })).toBe(true);
    expect(hasActiveListFilters({ [key]: '' })).toBe(false);
    expect(hasActiveListFilters({ [key]: undefined })).toBe(false);
  });

  it('counts a repeated param, and not an empty one', () => {
    expect(hasActiveListFilters({ collection_ids: ['1', '2'] })).toBe(true);
    expect(hasActiveListFilters({ collection_ids: [] })).toBe(false);
  });

  it('counts a scope only when it narrows the list', () => {
    expect(hasActiveListFilters({ scope: 'shared' })).toBe(true);
    expect(hasActiveListFilters({ scope: 'private' })).toBe(true);
    expect(hasActiveListFilters({ scope: 'all' })).toBe(false);
    expect(hasActiveListFilters({ scope: 'nonsense' })).toBe(false);
  });

  it('ignores the params that sort, page or widen a list', () => {
    const params = { sort_by: 'name', sort_order: 'asc', page: '3', show_archived: 'true' };
    expect(hasActiveListFilters({ ...params, search: undefined })).toBe(false);
  });
});
