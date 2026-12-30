import type { Metadata } from 'next';
import type { ReactNode } from 'react';

export const metadata: Metadata = {
  title: 'Your document',
  referrer: 'no-referrer',
  robots: { index: false, follow: false },
};

export default function ClientLinkLayout({ children }: { children: ReactNode }) {
  return children;
}
