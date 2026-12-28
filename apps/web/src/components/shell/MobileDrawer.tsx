'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import { Icon } from '../icons';

/** Slide-over menu for small screens, built on a modal <dialog> (focus stays inside, Escape closes). */
export function MobileDrawer({
  open,
  onClose,
  id,
  children,
}: {
  open: boolean;
  onClose: () => void;
  id: string;
  children: ReactNode;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      returnFocusRef.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  return (
    <dialog
      ref={dialogRef}
      id={id}
      aria-label="Menu"
      onClose={() => {
        onClose();
        returnFocusRef.current?.focus();
      }}
      onClick={(event) => {
        if (event.target === dialogRef.current) dialogRef.current?.close();
      }}
      className="m-0 h-dvh max-h-none w-[min(20rem,86vw)] max-w-none bg-transparent p-0 backdrop:bg-overlay lg:hidden"
    >
      <div className="flex h-full flex-col overflow-y-auto border-r border-border bg-surface shadow-e3">
        <div className="flex items-center justify-end px-3 pt-3">
          <button
            type="button"
            onClick={() => dialogRef.current?.close()}
            className="inline-flex h-11 w-11 items-center justify-center rounded-md text-text-muted hover:bg-surface-subtle hover:text-text"
            aria-label="Close menu"
          >
            <Icon name="close" className="h-5 w-5" />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}
