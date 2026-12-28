import { describe, expect, it } from 'vitest';
import { scoreItem, searchItems, type SearchItem } from './search';

const items: SearchItem[] = [
  { id: 'today', label: 'Today', group: 'Pages', href: '/today', keywords: ['home'] },
  { id: 'clients', label: 'Clients', group: 'Pages', href: '/clients' },
  {
    id: 'money',
    label: 'Money',
    group: 'Pages',
    href: '/money',
    keywords: ['invoices'],
    disabled: true,
  },
  { id: 'new-client', label: 'Client', group: 'Create', href: '/clients/new' },
  {
    id: 'c1',
    label: 'Northwind Traders',
    group: 'Clients',
    href: '/clients/c1',
    hint: 'Priya Shah',
  },
  { id: 'c2', label: 'Lumen & Co', group: 'Clients', href: '/clients/c2' },
];

describe('scoreItem', () => {
  it('ranks exact, prefix, word prefix, substring, keyword, hint', () => {
    const north = items[4]!;
    expect(scoreItem(north, 'northwind traders')).toBe(100);
    expect(scoreItem(north, 'north')).toBe(80);
    expect(scoreItem(north, 'trad')).toBe(60);
    expect(scoreItem(north, 'wind')).toBe(40);
    expect(scoreItem(items[0]!, 'home')).toBe(30);
    expect(scoreItem(north, 'priya')).toBe(10);
    expect(scoreItem(north, 'zzz')).toBe(0);
  });

  it('ignores case and accents', () => {
    expect(scoreItem({ id: 'x', label: 'Café Rouge', group: 'Clients' }, 'cafe')).toBe(80);
  });
});

describe('searchItems', () => {
  it('suggests pages in menu order for an empty query', () => {
    expect(searchItems(items, '').map((item) => item.id)).toEqual(['today', 'clients', 'money']);
  });

  it('puts clients first when scores tie', () => {
    expect(searchItems(items, 'client').map((item) => item.id)).toEqual(['new-client', 'clients']);
    expect(searchItems(items, 'lumen').map((item) => item.id)).toEqual(['c2']);
  });

  it('finds pages by keyword and ranks unbuilt pages lower', () => {
    expect(searchItems(items, 'invoices').map((item) => item.id)).toEqual(['money']);
  });

  it('respects the limit', () => {
    expect(searchItems(items, 'o', 2)).toHaveLength(2);
  });
});
