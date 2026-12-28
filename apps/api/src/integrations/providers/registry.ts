import type { ProviderAdapter } from './types';
import { genericWebhookProvider } from './generic';
import { googleCalendarProvider, gmailProvider } from './google';
import { metaProvider } from './meta';
import { whatsappBusinessProvider } from './whatsapp';

export const PROVIDERS: Record<string, ProviderAdapter> = {
  gmail: gmailProvider,
  google_calendar: googleCalendarProvider,
  whatsapp_business: whatsappBusinessProvider,
  meta: metaProvider,
  generic_webhook: genericWebhookProvider,
};

export function getProvider(key: string): ProviderAdapter | null {
  return Object.prototype.hasOwnProperty.call(PROVIDERS, key) ? PROVIDERS[key] ?? null : null;
}

export function listProviders(): ProviderAdapter[] {
  return Object.values(PROVIDERS);
}
