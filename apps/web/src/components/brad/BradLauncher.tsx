'use client';

import dynamic from 'next/dynamic';
import { useWorkspace } from '../WorkspaceProvider';

// The Brad panel is downloaded only when the workspace has Brad switched on.
const BradDock = dynamic(() => import('./BradDock').then((m) => m.BradDock), { ssr: false });

export function BradLauncher() {
  const { hasFeature } = useWorkspace();
  return hasFeature('brad.assistant') ? <BradDock /> : null;
}
