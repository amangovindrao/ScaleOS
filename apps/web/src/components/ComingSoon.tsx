import type { IconName } from './icons';
import { Icon } from './icons';
import { LinkButton, PageHeader } from './ui';

/** Honest placeholder for a menu item whose screen is not built yet. */
export function ComingSoon({
  title,
  icon,
  summary,
  points,
  next,
}: {
  title: string;
  icon: IconName;
  summary: string;
  points: string[];
  next: { href: string; label: string };
}) {
  return (
    <div className="space-y-6">
      <PageHeader
        title={title}
        meta={
          <span className="rounded-full bg-surface-subtle px-2.5 py-0.5 text-xs font-semibold text-text-muted">
            Soon
          </span>
        }
        description={summary}
      />
      <section
        aria-labelledby="soon-heading"
        className="rounded-xl border border-border bg-surface p-6 shadow-e1 sm:p-8"
      >
        <div className="flex flex-col gap-6 sm:flex-row sm:items-start">
          <span
            aria-hidden="true"
            className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl bg-primary-soft text-primary shadow-e2 [transform:perspective(300px)_rotateX(14deg)]"
          >
            <Icon name={icon} className="h-8 w-8" />
          </span>
          <div className="min-w-0">
            <h2 id="soon-heading" className="text-xl font-semibold text-text">
              This part isn’t ready yet
            </h2>
            <p className="mt-1 text-sm text-text-muted">When it is, you’ll be able to:</p>
            <ul className="mt-3 space-y-2">
              {points.map((point) => (
                <li key={point} className="flex items-start gap-2 text-sm text-text">
                  <Icon name="check" className="mt-0.5 h-4 w-4 shrink-0 text-paid" />
                  {point}
                </li>
              ))}
            </ul>
            <div className="mt-6">
              <LinkButton href={next.href} icon="arrowRight">
                {next.label}
              </LinkButton>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
