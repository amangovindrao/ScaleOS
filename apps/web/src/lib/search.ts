export type SearchGroup = 'Pages' | 'Create' | 'Clients';

export interface SearchItem {
  id: string;
  label: string;
  group: SearchGroup;
  href?: string;
  hint?: string;
  keywords?: string[];
  /** Not built yet: listed, but cannot be opened. */
  disabled?: boolean;
}

const GROUP_ORDER: Record<SearchGroup, number> = { Clients: 0, Pages: 1, Create: 2 };

function normalise(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

/** 0 means no match. Higher is better. */
export function scoreItem(item: SearchItem, query: string): number {
  const q = normalise(query);
  if (!q) return 1;
  const label = normalise(item.label);
  if (label === q) return 100;
  if (label.startsWith(q)) return 80;
  if (label.split(/[\s&/-]+/).some((word) => word.startsWith(q))) return 60;
  if (label.includes(q)) return 40;
  const keywords = (item.keywords ?? []).map(normalise);
  if (keywords.some((word) => word.startsWith(q))) return 30;
  if (keywords.some((word) => word.includes(q))) return 20;
  if (item.hint && normalise(item.hint).includes(q)) return 10;
  return 0;
}

/**
 * Ranks items for the search dialog. An empty query lists pages first as suggestions.
 * Disabled items rank below enabled items with the same score.
 */
export function searchItems(items: SearchItem[], query: string, limit = 12): SearchItem[] {
  const q = normalise(query);
  return items
    .map((item, index) => ({ item, index, score: scoreItem(item, q) - (item.disabled ? 5 : 0) }))
    .filter((entry) => entry.score > 0 || (!q && entry.item.group === 'Pages'))
    .filter((entry) => q || entry.item.group === 'Pages')
    .sort((a, b) => {
      if (!q) return a.index - b.index;
      if (b.score !== a.score) return b.score - a.score;
      if (GROUP_ORDER[a.item.group] !== GROUP_ORDER[b.item.group]) {
        return GROUP_ORDER[a.item.group] - GROUP_ORDER[b.item.group];
      }
      return a.item.label.localeCompare(b.item.label);
    })
    .slice(0, limit)
    .map((entry) => entry.item);
}
