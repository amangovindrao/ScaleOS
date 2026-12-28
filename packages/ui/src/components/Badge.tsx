import type { HTMLAttributes } from 'react';
import { cn } from '../cn';

export type BadgeVariant =
  | 'neutral'
  | 'primary'
  | 'info'
  | 'paid'
  | 'due'
  | 'overdue'
  /** Aliases kept for existing screens. */
  | 'success'
  | 'warning'
  | 'danger';

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  variant?: BadgeVariant;
}

const VARIANT_CLASSES: Record<BadgeVariant, string> = {
  neutral: 'bg-surface-subtle text-text-muted',
  primary: 'bg-primary-soft text-primary',
  info: 'bg-info-soft text-info',
  paid: 'bg-paid-soft text-paid',
  due: 'bg-due-soft text-due',
  overdue: 'bg-overdue-soft text-overdue',
  success: 'bg-paid-soft text-paid',
  warning: 'bg-due-soft text-due',
  danger: 'bg-overdue-soft text-overdue',
};

/** Status label. Always pass words as children: colour is never the only signal. */
export function Badge({ variant = 'neutral', className, children, ...rest }: BadgeProps) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold',
        VARIANT_CLASSES[variant],
        className,
      )}
      {...rest}
    >
      {children}
    </span>
  );
}
