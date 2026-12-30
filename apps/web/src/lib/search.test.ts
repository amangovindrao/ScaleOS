import { describe, expect, it } from 'vitest';
import type { Client, InvoiceRow } from './flow-types';
import { recordSearchItems, scoreItem, searchItems, type SearchItem } from './search';

const items: SearchItem[] = [
  { id: 'today', label: 'Today', group: 'Pages', href: '/today', keywords: ['home'] },
  { id: 'clients', label: 'Clients', group: 'Pages', href: '/clients' },
  {
    id: 'money',
    label: 'Money',
    group: 'Pages',
    href: '/money',
    keywords: ['invoices'],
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

  it('finds pages by keyword', () => {
    expect(searchItems(items, 'invoices').map((item) => item.id)).toEqual(['money']);
  });

  it('respects the limit', () => {
    expect(searchItems(items, 'o', 2)).toHaveLength(2);
  });
});

describe('recordSearchItems', () => {
  it('links API records to their pages and skips missing fields', () => {
    const found = recordSearchItems({
      clients: [
        {
          id: 'c9',
          name: 'Acme',
          contactName: null,
          email: 'a@acme.test',
          industry: null,
        } as Client,
      ],
      invoices: [{ id: 'i9', invoiceNumber: 'INV-0042' } as InvoiceRow],
    });
    expect(found[0]).toMatchObject({
      href: '/clients/c9',
      hint: 'a@acme.test',
      keywords: ['a@acme.test'],
    });
    expect(searchItems(found, '0042')[0]?.href).toBe('/money/i9');
  });
});
