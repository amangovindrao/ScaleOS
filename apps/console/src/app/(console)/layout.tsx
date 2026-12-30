import type { ReactNode } from 'react';
import { SessionProvider } from '@/components/SessionProvider';

export default function ConsoleLayout({ children }: { children: ReactNode }) {
  return <SessionProvider>{children}</SessionProvider>;
}
