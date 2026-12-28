import { describe, expect, it } from 'vitest';
import { canonicalTimeZone, guessCurrency, isEmail, pickInviteRole } from './onboarding';

describe('canonicalTimeZone', () => {
  it('maps legacy browser names to current ones', () => {
    expect(canonicalTimeZone('Asia/Calcutta')).toBe('Asia/Kolkata');
    expect(canonicalTimeZone('Europe/Kiev')).toBe('Europe/Kyiv');
    expect(canonicalTimeZone('Europe/London')).toBe('Europe/London');
  });
});

describe('guessCurrency', () => {
  it('uses the locale region', () => {
    expect(guessCurrency('en-IN')).toBe('INR');
    expect(guessCurrency('en-US')).toBe('USD');
    expect(guessCurrency('en_GB')).toBe('GBP');
    expect(guessCurrency('de-DE')).toBe('EUR');
  });

  it('defaults to INR', () => {
    expect(guessCurrency('en')).toBe('INR');
    expect(guessCurrency(undefined)).toBe('INR');
    expect(guessCurrency('xx-ZZ')).toBe('INR');
  });
});

describe('isEmail', () => {
  it('accepts simple addresses and rejects obvious mistakes', () => {
    expect(isEmail('sam@studio.example')).toBe(true);
    expect(isEmail(' sam@studio.example ')).toBe(true);
    expect(isEmail('sam@studio')).toBe(false);
    expect(isEmail('sam studio@x.example')).toBe(false);
  });
});

describe('pickInviteRole', () => {
  it('prefers Team Member', () => {
    const roles = [
      { id: '1', key: 'org_owner', isAssignable: true },
      { id: '2', key: 'agency_admin', isAssignable: true },
      { id: '3', key: 'employee', isAssignable: true },
    ];
    expect(pickInviteRole(roles)?.id).toBe('3');
  });

  it('falls back to the first assignable non-owner role', () => {
    expect(
      pickInviteRole([
        { id: '1', key: 'org_owner', isAssignable: true },
        { id: '2', key: 'custom', isAssignable: false },
        { id: '3', key: 'project_manager', isAssignable: true },
      ])?.id,
    ).toBe('3');
  });

  it('returns null when nothing can be assigned', () => {
    expect(pickInviteRole([{ id: '1', key: 'org_owner', isAssignable: true }])).toBeNull();
  });
});
