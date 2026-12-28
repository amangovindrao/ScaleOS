'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { cn } from '@scaleon/ui';
import { searchItems, type SearchGroup, type SearchItem } from '@/lib/search';
import { Icon } from '../icons';

const GROUP_LABELS: Record<SearchGroup, string> = {
  Clients: 'Clients',
  Pages: 'Pages',
  Create: 'Create new',
};

/**
 * Global search: a modal <dialog> with a combobox input and a listbox of results.
 * Arrow keys move, Enter opens, Escape closes and focus returns to where it was.
 */
export function SearchDialog({
  open,
  onClose,
  items,
}: {
  open: boolean;
  onClose: () => void;
  items: SearchItem[];
}) {
  const router = useRouter();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const baseId = useId();
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const results = useMemo(() => searchItems(items, query), [items, query]);
  const active = results[Math.min(activeIndex, results.length - 1)];

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      returnFocusRef.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      dialog.showModal();
      inputRef.current?.focus();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  const handleClosed = () => {
    setQuery('');
    setActiveIndex(0);
    onClose();
    returnFocusRef.current?.focus();
  };

  const go = (item: SearchItem | undefined) => {
    if (!item || item.disabled || !item.href) return;
    const href = item.href;
    dialogRef.current?.close();
    router.push(href);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (results.length === 0) return;
    if (event.key === 'ArrowDown') setActiveIndex((index) => (index + 1) % results.length);
    else if (event.key === 'ArrowUp')
      setActiveIndex((index) => (index - 1 + results.length) % results.length);
    else if (event.key === 'Enter') go(active);
    else return;
    event.preventDefault();
  };

  const optionId = (item: SearchItem) => `${baseId}-opt-${item.id}`;
  const grouped = (['Clients', 'Pages', 'Create'] as SearchGroup[])
    .map((group) => ({ group, entries: results.filter((item) => item.group === group) }))
    .filter((entry) => entry.entries.length > 0);

  return (
    <dialog
      ref={dialogRef}
      onClose={handleClosed}
      onClick={(event) => {
        if (event.target === dialogRef.current) dialogRef.current?.close();
      }}
      aria-labelledby={`${baseId}-title`}
      className="m-0 mx-auto mt-3 w-[calc(100%-1.5rem)] max-w-xl bg-transparent p-0 backdrop:bg-overlay sm:mt-[12vh]"
    >
      <div className="overflow-hidden rounded-xl border border-border bg-surface shadow-e3">
        <h2 id={`${baseId}-title`} className="sr-only">
          Search
        </h2>
        <div className="flex items-center gap-3 border-b border-border px-4">
          <Icon name="search" className="h-5 w-5 shrink-0 text-text-subtle" />
          <input
            ref={inputRef}
            type="text"
            role="combobox"
            aria-expanded={results.length > 0}
            aria-controls={`${baseId}-list`}
            aria-activedescendant={active ? optionId(active) : undefined}
            aria-autocomplete="list"
            aria-label="Search clients and pages"
            placeholder="Search clients and pages"
            autoComplete="off"
            spellCheck={false}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={onKeyDown}
            className="h-14 min-w-0 flex-1 bg-transparent text-base text-text placeholder:text-text-subtle focus:outline-none"
          />
          <button
            type="button"
            onClick={() => dialogRef.current?.close()}
            className="inline-flex h-10 items-center rounded-md px-2 text-xs font-semibold text-text-muted hover:bg-surface-subtle"
          >
            Close
          </button>
        </div>

        <div
          id={`${baseId}-list`}
          role="listbox"
          aria-label="Results"
          className="max-h-[60vh] overflow-y-auto p-2"
        >
          {grouped.map(({ group, entries }) => (
            <div
              key={group}
              role="group"
              aria-labelledby={`${baseId}-group-${group}`}
              className="pb-1"
            >
              <div
                id={`${baseId}-group-${group}`}
                role="presentation"
                className="px-3 pb-1 pt-2 text-xs font-semibold uppercase tracking-wider text-text-subtle"
              >
                {query ? GROUP_LABELS[group] : 'Go to'}
              </div>
              {entries.map((item) => {
                const selected = item === active;
                return (
                  <div
                    key={item.id}
                    id={optionId(item)}
                    role="option"
                    aria-selected={selected}
                    aria-disabled={item.disabled || undefined}
                    onMouseMove={() => setActiveIndex(results.indexOf(item))}
                    onClick={() => go(item)}
                    className={cn(
                      'flex min-h-11 cursor-pointer items-center gap-3 rounded-md px-3 text-sm',
                      selected ? 'bg-primary-soft text-primary' : 'text-text',
                      item.disabled && 'cursor-not-allowed',
                    )}
                  >
                    <span className="min-w-0 flex-1 truncate font-semibold">{item.label}</span>
                    {item.hint ? (
                      <span className="hidden truncate text-xs text-text-muted sm:inline">
                        {item.hint}
                      </span>
                    ) : null}
                    {item.disabled ? (
                      <span className="rounded-full bg-surface-subtle px-2 py-0.5 text-[11px] font-semibold text-text-muted">
                        Soon
                      </span>
                    ) : null}
                  </div>
                );
              })}
            </div>
          ))}
          {results.length === 0 ? (
            <p className="px-3 py-8 text-center text-sm text-text-muted">
              Nothing matches “{query}”. Try a client name, or a page like “Clients”.
            </p>
          ) : null}
        </div>
        <p className="sr-only" aria-live="polite">
          {results.length === 0 ? 'No results' : `${results.length} results`}
        </p>
        <div className="hidden items-center gap-4 border-t border-border bg-surface-subtle px-4 py-2 text-xs text-text-muted sm:flex">
          <span>↑ ↓ to move</span>
          <span>Enter to open</span>
          <span>Esc to close</span>
        </div>
      </div>
    </dialog>
  );
}
