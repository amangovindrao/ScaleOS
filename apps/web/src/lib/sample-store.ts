'use client';

import { useSyncExternalStore } from 'react';
import {
  buildSampleWorld,
  type ClientStatus,
  type SampleClient,
  type SampleWorld,
} from './sample-data';

/*
 * In-memory sample store. Clients added in "sample mode" live only in this browser tab and are
 * gone after a reload. Nothing is written to localStorage, sessionStorage or cookies.
 */

let world: SampleWorld | null = null;
let createdAt: Date | null = null;
let counter = 0;
const listeners = new Set<() => void>();

function current(): SampleWorld {
  if (!world) {
    createdAt = new Date();
    world = buildSampleWorld(createdAt);
  }
  return world;
}

function emit() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The moment the sample data was generated; use it as "now" so dates stay consistent. */
export function sampleNow(): Date {
  current();
  return createdAt!;
}

export function useSampleWorld(): SampleWorld {
  return useSyncExternalStore(subscribe, current, current);
}

export function useSampleClients(): SampleClient[] {
  return useSampleWorld().clients;
}

export interface NewClientInput {
  name: string;
  contactName?: string;
  email?: string;
  phone?: string;
  status?: ClientStatus;
}

export function addSampleClient(input: NewClientInput): SampleClient {
  const base = current();
  counter += 1;
  const id = `new-${counter}`;
  const client: SampleClient = {
    id,
    name: input.name.trim(),
    status: input.status ?? 'onboarding',
    industry: '—',
    city: '—',
    since: new Date().toISOString(),
    openProjects: 0,
    contacts: input.contactName?.trim()
      ? [
          {
            id: `${id}-1`,
            name: input.contactName.trim(),
            email: input.email?.trim() ?? '',
            phone: input.phone?.trim() || undefined,
            role: 'Main contact',
          },
        ]
      : [],
  };
  world = { ...base, clients: [client, ...base.clients] };
  emit();
  return client;
}
