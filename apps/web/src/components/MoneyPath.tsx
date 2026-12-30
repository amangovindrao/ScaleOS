'use client';

import Link from 'next/link';
import { useId, useState, type CSSProperties } from 'react';
import { cn } from '@scaleos/ui';
import { formatMoney, plural } from '@/lib/format';
import { blockHeights, type Stage, type StageId, type StageItem } from '@/lib/money-path';
import { Icon } from './icons';
import { Money } from './ui';
import styles from './MoneyPath.module.css';

const STAGE_COLORS: Record<StageId, string> = {
  proposed: 'var(--s-color-proposed-fill)',
  signed: 'var(--s-color-primary)',
  invoiced: 'var(--s-color-due-fill)',
  paid: 'var(--s-color-paid-fill)',
};

const TONE_CLASSES: Record<StageItem['tone'], string> = {
  neutral: 'text-text-muted',
  due: 'text-due',
  overdue: 'text-overdue font-semibold',
  paid: 'text-paid',
};

/** Max block height in px for small and large screens (see MoneyPath.module.css --stage-h). */
const SIZES = { sm: { max: 92, min: 10 }, lg: { max: 160, min: 14 } };

/**
 * The signature element of the Today screen. Block height is linear to the amount; the exact
 * amount is always printed, so height is never the only cue. Clicking a block lists its items.
 */
export function MoneyPath({
  stages,
  currency,
  locale,
}: {
  stages: Stage[];
  currency: string;
  locale?: string;
}) {
  const baseId = useId();
  const [selected, setSelected] = useState<StageId | null>(null);
  const amounts = stages.map((stage) => stage.amount);
  const small = blockHeights(amounts, SIZES.sm.max, SIZES.sm.min);
  const large = blockHeights(amounts, SIZES.lg.max, SIZES.lg.min);
  const listId = `${baseId}-items`;
  const headingId = `${baseId}-heading`;
  const open = stages.find((stage) => stage.id === selected) ?? null;

  return (
    <div>
      <ul className={styles.row} aria-label="Money path stages">
        {stages.map((stage, index) => {
          const expanded = selected === stage.id;
          const full = stage.available ? formatMoney(stage.amount, { currency, locale }) : '—';
          const style = {
            '--h-sm': `${small[index]}px`,
            '--h-lg': `${large[index]}px`,
            '--c': STAGE_COLORS[stage.id],
            '--i': index,
          } as CSSProperties;
          return (
            <li key={stage.id} className={styles.cell}>
              <button
                type="button"
                className={cn(styles.block, stage.amount <= 0n && styles.empty)}
                aria-expanded={expanded}
                aria-controls={listId}
                onClick={() => setSelected(expanded ? null : stage.id)}
                data-stage={stage.id}
              >
                <span className={styles.stage} aria-hidden="true">
                  <span className={styles.floorShadow} />
                  <span className={styles.box} style={style}>
                    <span className={cn(styles.face, styles.front)} />
                    <span className={cn(styles.face, styles.top)} />
                    <span className={cn(styles.face, styles.side)} />
                  </span>
                </span>
                <span className={styles.label}>{stage.label}</span>{' '}
                <span className={styles.amount}>
                  <span className="sm:hidden" aria-hidden="true">
                    {stage.available
                      ? formatMoney(stage.amount, { currency, locale, compact: true })
                      : full}
                  </span>
                  <span className="sr-only sm:not-sr-only">{full}</span>
                </span>{' '}
                <span className={styles.count}>
                  {stage.available ? plural(stage.items.length, 'item') : 'Hidden'}
                </span>{' '}
                <span className={styles.meaning}>{stage.meaning}</span>
              </button>
            </li>
          );
        })}
      </ul>

      <div
        id={listId}
        role="region"
        aria-labelledby={open ? headingId : undefined}
        aria-label={open ? undefined : 'Stage details'}
        className="mt-4"
      >
        {open ? (
          <div className="rounded-lg border border-border bg-surface">
            <div className="flex items-start justify-between gap-3 border-b border-border px-4 py-3">
              <div className="min-w-0">
                <h3 id={headingId} className="text-base font-semibold text-text">
                  {open.available ? (
                    <>
                      {open.label}: {plural(open.items.length, 'item')},{' '}
                      <Money amount={open.amount} currency={currency} locale={locale} />
                    </>
                  ) : (
                    open.label
                  )}
                </h3>
                <p className="text-sm text-text-muted">{open.meaning}</p>
              </div>
              <button
                type="button"
                onClick={() => setSelected(null)}
                className="inline-flex min-h-10 shrink-0 items-center gap-1 rounded-md px-2 text-sm font-semibold text-text-muted hover:bg-surface-subtle hover:text-text"
              >
                <Icon name="close" className="h-4 w-4" />
                Hide list
              </button>
            </div>
            {open.items.length === 0 ? (
              <p className="px-4 py-6 text-center text-sm text-text-muted">
                {open.available
                  ? 'Nothing here right now.'
                  : 'Your role or plan doesn’t include these records.'}
              </p>
            ) : (
              <ul className="divide-y divide-border">
                {open.items.map((item) => (
                  <li key={item.id}>
                    <Link
                      href={item.href}
                      className="flex items-center gap-3 px-4 py-3 hover:bg-surface-subtle focus-visible:outline-offset-[-2px]"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold text-text">
                          {item.title}
                        </span>
                        <span className="block text-xs text-text-muted">
                          {item.clientName} ·{' '}
                          <span className={TONE_CLASSES[item.tone]}>{item.detail}</span>
                        </span>
                      </span>
                      <Money
                        amount={item.amount}
                        currency={currency}
                        locale={locale}
                        className="text-sm font-semibold text-text"
                      />
                      <Icon name="chevronRight" className="h-4 w-4 shrink-0 text-text-subtle" />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : (
          <p className="flex items-center gap-2 text-sm text-text-muted">
            <Icon name="info" className="h-4 w-4 shrink-0" />
            Pick a block to see what’s in it.
          </p>
        )}
      </div>
    </div>
  );
}
