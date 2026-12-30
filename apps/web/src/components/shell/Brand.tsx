import Link from 'next/link';

/** Raised "S" logo mark plus ScaleOs wordmark. The mark is decorative; the link text names the product. */
export function Brand({ href }: { href: string }) {
  return (
    <Link href={href} className="flex min-h-11 items-center gap-2.5 rounded-md">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="/brand/logo-mark.svg"
        alt=""
        width={36}
        height={36}
        aria-hidden="true"
        className="h-9 w-9 shrink-0 rounded-[10px] shadow-button"
      />
      <span className="font-display text-lg font-bold tracking-tight text-text">
        Scale<span className="text-primary">Os</span>
      </span>
    </Link>
  );
}
