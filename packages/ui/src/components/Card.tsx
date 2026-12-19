import type { HTMLAttributes, ReactNode } from 'react';
import { cn } from '../cn';

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  header?: ReactNode;
  footer?: ReactNode;
}

export function Card({ header, footer, className, children, ...rest }: CardProps) {
  return (
    <div
      className={cn('rounded-lg border border-border bg-surface shadow-sm', className)}
      {...rest}
    >
      {header ? <div className="border-b border-border px-5 py-4">{header}</div> : null}
      <div className="px-5 py-4">{children}</div>
      {footer ? (
        <div className="border-t border-border px-5 py-3 text-sm text-text-muted">{footer}</div>
      ) : null}
    </div>
  );
}
