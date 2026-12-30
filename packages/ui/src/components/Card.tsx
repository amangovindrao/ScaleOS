import type { HTMLAttributes, ReactNode } from 'react';
import { cn } from '../cn';

/** 0 flat, 1 resting card, 2 raised, 3 floating (dialogs). */
export type Elevation = 0 | 1 | 2 | 3;

const ELEVATION_CLASSES: Record<Elevation, string> = {
  0: '',
  1: 'shadow-e1',
  2: 'shadow-e2',
  3: 'shadow-e3',
};

export function elevationClassName(elevation: Elevation = 1): string {
  return ELEVATION_CLASSES[elevation];
}

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  header?: ReactNode;
  footer?: ReactNode;
  elevation?: Elevation;
  /** Remove the body padding, e.g. for flush tables and lists. */
  flush?: boolean;
}

export function Card({
  header,
  footer,
  elevation = 1,
  flush = false,
  className,
  children,
  ...rest
}: CardProps) {
  return (
    <div
      className={cn(
        'card-3d rounded-xl border border-border bg-surface',
        ELEVATION_CLASSES[elevation],
        className,
      )}
      {...rest}
    >
      {header ? <div className="border-b border-border px-5 py-4">{header}</div> : null}
      <div className={flush ? undefined : 'px-5 py-4'}>{children}</div>
      {footer ? (
        <div className="border-t border-border px-5 py-3 text-sm text-text-muted">{footer}</div>
      ) : null}
    </div>
  );
}
