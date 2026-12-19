import type { HTMLAttributes, ReactNode } from 'react';
import { cn } from '../cn';

export type AlertVariant = 'info' | 'success' | 'warning' | 'danger';

export interface AlertProps extends Omit<HTMLAttributes<HTMLDivElement>, 'title'> {
  variant?: AlertVariant;
  title?: ReactNode;
}

const VARIANT_CLASSES: Record<AlertVariant, string> = {
  info: 'border-info/30 bg-info-soft text-text',
  success: 'border-success/30 bg-success-soft text-text',
  warning: 'border-warning/30 bg-warning-soft text-text',
  danger: 'border-danger/30 bg-danger-soft text-text',
};

export function Alert({ variant = 'info', title, className, children, ...rest }: AlertProps) {
  const role = variant === 'warning' || variant === 'danger' ? 'alert' : 'status';
  return (
    <div
      role={role}
      className={cn('rounded-md border px-4 py-3 text-sm', VARIANT_CLASSES[variant], className)}
      {...rest}
    >
      {title ? <p className="font-medium">{title}</p> : null}
      {children ? (
        <div className={title ? 'mt-1 text-text-muted' : undefined}>{children}</div>
      ) : null}
    </div>
  );
}
