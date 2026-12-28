import Link from 'next/link';

/** Raised "S" tile plus wordmark. The tile is decorative; the link text names the product. */
export function Brand({ href }: { href: string }) {
  return (
    <Link href={href} className="flex min-h-11 items-center gap-2.5 rounded-md">
      <span
        aria-hidden="true"
        className="flex h-9 w-9 items-center justify-center rounded-[10px] bg-primary font-display text-base font-bold text-primary-text shadow-button [transform:perspective(200px)_rotateX(12deg)]"
      >
        S
      </span>
      <span className="font-display text-lg font-bold tracking-tight text-text">ScaleOn</span>
    </Link>
  );
}
