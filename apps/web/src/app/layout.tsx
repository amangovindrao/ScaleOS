import type { Metadata, Viewport } from 'next';
import { connection } from 'next/server';
import type { ReactNode } from 'react';
import { SessionProvider } from '@/components/SessionProvider';
import './globals.css';

export const metadata: Metadata = {
  title: 'ScaleOn OS',
  description:
    'ScaleOn OS runs your client work in one place: clients, proposals, projects, time and money, for solo freelancers and agencies.',
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  colorScheme: 'light',
  themeColor: '#f4f7fc',
};

/** Rendered per request so Next.js can apply the CSP nonce from src/proxy.ts to its scripts. */
export default async function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  await connection();
  return (
    <html lang="en">
      <head>
        <link
          rel="preload"
          href="/fonts/figtree/figtree-latin-wght-normal.woff2"
          as="font"
          type="font/woff2"
          crossOrigin="anonymous"
        />
        <link
          rel="preload"
          href="/fonts/bricolage-grotesque/bricolage-grotesque-latin-wght-normal.woff2"
          as="font"
          type="font/woff2"
          crossOrigin="anonymous"
        />
      </head>
      <body className="min-h-screen bg-background font-sans text-text antialiased">
        <SessionProvider>{children}</SessionProvider>
      </body>
    </html>
  );
}
