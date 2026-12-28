'use client';

import Link from 'next/link';
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { buttonClassName, cn } from '@scaleon/ui';
import type { NewAction } from '@/lib/navigation';
import { Icon } from '../icons';

/**
 * The global "New" button: a WAI-ARIA menu button. Arrow keys, Home and End move between items,
 * Escape closes and returns focus to the button, Tab closes the menu.
 */
export function NewMenu({ actions }: { actions: NewAction[] }) {
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<Array<HTMLElement | null>>([]);
  const pendingFocus = useRef<number | null>(null);
  const baseId = useId();

  useEffect(() => {
    if (!open) return;
    if (pendingFocus.current !== null) {
      itemRefs.current[pendingFocus.current]?.focus();
      pendingFocus.current = null;
    }
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!menuRef.current?.contains(target) && !buttonRef.current?.contains(target))
        setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [open]);

  if (actions.length === 0) return null;

  const openAt = (index: number) => {
    pendingFocus.current = index;
    setOpen(true);
  };

  const focusItem = (index: number) => {
    const next = (index + actions.length) % actions.length;
    itemRefs.current[next]?.focus();
  };

  const close = (returnFocus: boolean) => {
    setOpen(false);
    if (returnFocus) buttonRef.current?.focus();
  };

  const onButtonKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === 'ArrowDown') openAt(0);
    else if (event.key === 'ArrowUp') openAt(actions.length - 1);
    else return;
    event.preventDefault();
  };

  const onMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const current = itemRefs.current.findIndex((node) => node === document.activeElement);
    switch (event.key) {
      case 'ArrowDown':
        focusItem(current + 1);
        break;
      case 'ArrowUp':
        focusItem(current - 1);
        break;
      case 'Home':
        focusItem(0);
        break;
      case 'End':
        focusItem(actions.length - 1);
        break;
      case 'Escape':
        close(true);
        break;
      case 'Tab':
        setOpen(false);
        return;
      case ' ':
        (document.activeElement as HTMLElement | null)?.click();
        break;
      default:
        return;
    }
    event.preventDefault();
  };

  return (
    <div className="relative">
      <button
        ref={buttonRef}
        id={`${baseId}-button`}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? `${baseId}-menu` : undefined}
        onClick={() => (open ? close(false) : openAt(0))}
        onKeyDown={onButtonKeyDown}
        className={buttonClassName({ className: 'px-3 sm:px-4' })}
      >
        <Icon name="plus" className="h-4 w-4" />
        New
        <Icon name="chevronDown" className="hidden h-4 w-4 sm:block" />
      </button>
      {open ? (
        <div
          ref={menuRef}
          id={`${baseId}-menu`}
          role="menu"
          aria-labelledby={`${baseId}-button`}
          onKeyDown={onMenuKeyDown}
          className="absolute right-0 top-full z-40 mt-2 w-[min(18rem,calc(100vw-1.5rem))] rounded-xl border border-border bg-surface p-1.5 shadow-e3"
        >
          {actions.map((action, index) => {
            const content = (
              <>
                <span
                  aria-hidden="true"
                  className={cn(
                    'flex h-9 w-9 shrink-0 items-center justify-center rounded-lg shadow-e1',
                    action.soon
                      ? 'bg-surface-subtle text-text-subtle'
                      : 'bg-primary-soft text-primary',
                  )}
                >
                  <Icon name={action.icon} className="h-5 w-5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold">{action.label}</span>
                  <span className="block text-xs text-text-muted">{action.description}</span>
                </span>
                {action.soon ? (
                  <span className="rounded-full bg-surface-subtle px-2 py-0.5 text-[11px] font-semibold text-text-muted">
                    Soon
                  </span>
                ) : null}
              </>
            );
            const className = cn(
              'flex min-h-12 w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left text-text focus:bg-primary-soft focus:outline-none',
              action.soon ? 'cursor-not-allowed opacity-80' : 'hover:bg-surface-subtle',
            );
            const setRef = (node: HTMLElement | null) => {
              itemRefs.current[index] = node;
            };
            return action.href && !action.soon ? (
              <Link
                key={action.id}
                ref={setRef}
                href={action.href}
                role="menuitem"
                tabIndex={-1}
                className={className}
                onClick={() => setOpen(false)}
              >
                {content}
              </Link>
            ) : (
              <div
                key={action.id}
                ref={setRef}
                role="menuitem"
                aria-disabled="true"
                tabIndex={-1}
                className={className}
              >
                {content}
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
