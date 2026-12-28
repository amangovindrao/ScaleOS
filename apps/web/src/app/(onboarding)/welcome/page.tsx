'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Alert, Button, Input, cn } from '@scaleon/ui';
import { Icon, type IconName } from '@/components/icons';
import { useSession } from '@/components/SessionProvider';
import { Field, selectClass } from '@/components/ui';
import { Brand } from '@/components/shell/Brand';
import { api, ApiClientError, describeError } from '@/lib/api';
import {
  CURRENCIES,
  detectTimeZone,
  guessCurrency,
  isEmail,
  pickInviteRole,
  timeZoneOptions,
  type RoleOption,
} from '@/lib/onboarding';
import { businessTypeForMode, homePathForMode, type PanelMode } from '@/lib/panel';

type Step = 'type' | 'details' | 'invite';

const CHOICES: Array<{ mode: PanelMode; title: string; body: string; icon: IconName }> = [
  {
    mode: 'freelancer',
    title: 'Solo freelancer',
    body: 'Just me. I work directly with my clients.',
    icon: 'user',
  },
  {
    mode: 'agency',
    title: 'Agency or team',
    body: 'I work with a team and need roles for people.',
    icon: 'teams',
  },
];

function StepHeading({
  step,
  total,
  title,
  intro,
}: {
  step: number;
  total: number;
  title: string;
  intro: string;
}) {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    ref.current?.focus();
  }, [title]);
  return (
    <div>
      <p className="text-sm font-semibold text-primary">
        Step {step} of {total}
      </p>
      <div aria-hidden="true" className="mt-2 flex gap-1.5">
        {Array.from({ length: total }).map((_, index) => (
          <span
            key={index}
            className={cn(
              'h-1.5 flex-1 rounded-full',
              index < step ? 'bg-primary' : 'bg-surface-sunken',
            )}
          />
        ))}
      </div>
      <h1
        ref={ref}
        tabIndex={-1}
        className="mt-6 font-display text-3xl font-bold tracking-tight text-text focus:outline-none sm:text-4xl"
      >
        {title}
      </h1>
      <p className="mt-2 text-base text-text-muted">{intro}</p>
    </div>
  );
}

export default function WelcomePage() {
  const router = useRouter();
  const { me, loading, refresh, switchOrganization } = useSession();
  const [step, setStep] = useState<Step>('type');
  const [mode, setMode] = useState<PanelMode | null>(null);
  const [choiceError, setChoiceError] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [currency, setCurrency] = useState(() =>
    guessCurrency(typeof navigator === 'undefined' ? undefined : navigator.language),
  );
  const [timeZone, setTimeZone] = useState(detectTimeZone);
  const [changingZone, setChangingZone] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const zones = useMemo(
    () => (changingZone ? timeZoneOptions(timeZone) : []),
    [changingZone, timeZone],
  );

  useEffect(() => {
    if (!loading && !me) router.replace('/login?next=%2Fwelcome');
  }, [loading, me, router]);

  if (loading || !me) {
    return (
      <p role="status" className="py-24 text-center text-sm text-text-muted">
        Loading…
      </p>
    );
  }

  const existing = me.organizations;
  const firstName = me.user.firstName || 'there';

  const continueFromType = () => {
    if (!mode) {
      setChoiceError('Choose one to continue.');
      return;
    }
    setChoiceError(null);
    setStep('details');
  };

  const sendInvite = async (email: string) => {
    const roles = await api<{ items: RoleOption[] }>('/roles');
    const role = pickInviteRole(roles.items);
    if (!role)
      throw new Error(
        'No role is available for teammates yet. You can invite people later from Members.',
      );
    await api('/organizations/current/invitations', {
      method: 'POST',
      body: { email: email.trim(), roleId: role.id },
    });
  };

  const finish = (chosen: PanelMode) => router.replace(homePathForMode(chosen));

  const onCreate = async (event: FormEvent) => {
    event.preventDefault();
    if (!mode) return;
    const errors: Record<string, string> = {};
    if (name.trim().length < 2) errors.name = 'Enter a name with at least 2 characters.';
    if (mode === 'agency' && inviteEmail.trim() && !isEmail(inviteEmail))
      errors.inviteEmail = 'Enter a full email address, like sam@studio.com.';
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) return;

    setBusy(true);
    setError(null);
    try {
      await api('/organizations', {
        method: 'POST',
        body: {
          name: name.trim(),
          businessType: businessTypeForMode(mode),
          currency,
          timezone: timeZone,
        },
      });
      await refresh();
    } catch (err) {
      if (err instanceof ApiClientError) setFieldErrors(err.fieldErrors());
      setError(describeError(err));
      setBusy(false);
      return;
    }

    if (mode === 'agency' && inviteEmail.trim()) {
      try {
        await sendInvite(inviteEmail);
      } catch (err) {
        setError(describeError(err));
        setStep('invite');
        setBusy(false);
        return;
      }
    }
    finish(mode);
  };

  const retryInvite = async () => {
    setBusy(true);
    setError(null);
    try {
      await sendInvite(inviteEmail);
      finish('agency');
    } catch (err) {
      setError(describeError(err));
      setBusy(false);
    }
  };

  const openExisting = async (organizationId: string) => {
    setBusy(true);
    setError(null);
    try {
      await switchOrganization(organizationId);
      router.replace('/');
    } catch (err) {
      setError(describeError(err));
      setBusy(false);
    }
  };

  return (
    <>
      <div className="mb-8 flex items-center justify-between">
        <Brand href="/welcome" />
        <span className="text-sm text-text-muted">Takes about a minute</span>
      </div>

      <div className="rounded-2xl border border-border bg-surface p-6 shadow-e2 sm:p-10">
        {step === 'type' ? (
          <>
            <StepHeading
              step={1}
              total={2}
              title={`Hi ${firstName}. How will you use ScaleOn?`}
              intro="This sets up the right menu for you. You can change it later in Settings."
            />
            <fieldset className="mt-8" aria-describedby={choiceError ? 'choice-error' : undefined}>
              <legend className="sr-only">Workspace type</legend>
              <div className="grid gap-4 sm:grid-cols-2">
                {CHOICES.map((choice) => {
                  const selected = mode === choice.mode;
                  return (
                    <label
                      key={choice.mode}
                      className={cn(
                        'relative flex cursor-pointer flex-col rounded-xl border-2 bg-surface p-5 transition-[transform,box-shadow,border-color] duration-200 ease-out',
                        'has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-focus-ring',
                        selected
                          ? '-translate-y-1 border-primary shadow-e2'
                          : 'border-border shadow-e1 hover:-translate-y-0.5 hover:shadow-e2',
                      )}
                    >
                      <input
                        type="radio"
                        name="mode"
                        value={choice.mode}
                        checked={selected}
                        onChange={() => {
                          setMode(choice.mode);
                          setChoiceError(null);
                        }}
                        className="sr-only"
                      />
                      <span
                        aria-hidden="true"
                        className={cn(
                          'flex h-12 w-12 items-center justify-center rounded-xl shadow-e1 [transform:perspective(240px)_rotateX(12deg)]',
                          selected
                            ? 'bg-primary text-primary-text'
                            : 'bg-primary-soft text-primary',
                        )}
                      >
                        <Icon name={choice.icon} className="h-6 w-6" />
                      </span>
                      <span className="mt-4 font-display text-xl font-semibold text-text">
                        {choice.title}
                      </span>
                      <span className="mt-1 text-sm text-text-muted">{choice.body}</span>
                      <span
                        aria-hidden="true"
                        className={cn(
                          'absolute right-4 top-4 flex h-6 w-6 items-center justify-center rounded-full border-2',
                          selected
                            ? 'border-primary bg-primary text-primary-text'
                            : 'border-border-strong',
                        )}
                      >
                        {selected ? <Icon name="check" className="h-4 w-4" /> : null}
                      </span>
                    </label>
                  );
                })}
              </div>
              {choiceError ? (
                <p id="choice-error" role="alert" className="mt-3 text-sm font-medium text-danger">
                  {choiceError}
                </p>
              ) : null}
            </fieldset>
            <div className="mt-8 flex justify-end">
              <Button size="lg" onClick={continueFromType} className="w-full sm:w-auto">
                Continue
                <Icon name="arrowRight" className="h-4 w-4" />
              </Button>
            </div>
            {existing.length > 0 ? (
              <div className="mt-8 border-t border-border pt-6">
                <p className="text-sm font-semibold text-text">
                  Or open a workspace you already belong to
                </p>
                <ul className="mt-3 space-y-2">
                  {existing.map((org) => (
                    <li
                      key={org.organizationId}
                      className="flex items-center justify-between gap-3 rounded-lg border border-border px-4 py-2"
                    >
                      <span className="truncate text-sm font-medium text-text">{org.name}</span>
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={busy}
                        onClick={() => void openExisting(org.organizationId)}
                      >
                        Open
                      </Button>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </>
        ) : null}

        {step === 'details' && mode ? (
          <form onSubmit={(event) => void onCreate(event)} noValidate>
            <StepHeading
              step={2}
              total={2}
              title={mode === 'freelancer' ? 'Name your business' : 'Name your agency'}
              intro="Clients see this name on proposals and invoices."
            />
            {error ? (
              <div className="mt-6">
                <Alert variant="danger">{error}</Alert>
              </div>
            ) : null}
            <div className="mt-8 space-y-5">
              <Input
                label={mode === 'freelancer' ? 'Business name' : 'Agency name'}
                hint={
                  mode === 'freelancer'
                    ? 'Your own name works too, like “Asha Kapoor Design”.'
                    : undefined
                }
                autoComplete="organization"
                required
                value={name}
                onChange={(event) => setName(event.target.value)}
                error={fieldErrors.name}
              />
              <Field
                label="Currency"
                hint="Used for proposals and invoices."
                error={fieldErrors.currency}
              >
                <select
                  className={selectClass}
                  value={currency}
                  onChange={(event) => setCurrency(event.target.value)}
                >
                  {CURRENCIES.map((option) => (
                    <option key={option.code} value={option.code}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </Field>
              {changingZone ? (
                <Field label="Time zone" error={fieldErrors.timezone}>
                  <select
                    className={selectClass}
                    value={timeZone}
                    onChange={(event) => setTimeZone(event.target.value)}
                  >
                    {zones.map((zone) => (
                      <option key={zone} value={zone}>
                        {zone.replaceAll('_', ' ')}
                      </option>
                    ))}
                  </select>
                </Field>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-surface-subtle px-4 py-3">
                  <p className="text-sm text-text">
                    <span className="font-semibold">Time zone:</span>{' '}
                    {timeZone.replaceAll('_', ' ')}{' '}
                    <span className="text-text-muted">(from this device)</span>
                  </p>
                  <Button size="sm" variant="ghost" onClick={() => setChangingZone(true)}>
                    Change
                  </Button>
                </div>
              )}
              {mode === 'agency' ? (
                <Input
                  label="Invite a teammate (optional)"
                  type="email"
                  autoComplete="off"
                  placeholder="sam@studio.com"
                  hint="We’ll send them a link to join as a team member. You can skip this."
                  value={inviteEmail}
                  onChange={(event) => setInviteEmail(event.target.value)}
                  error={fieldErrors.inviteEmail}
                />
              ) : null}
            </div>
            <div className="mt-8 flex flex-col-reverse gap-3 sm:flex-row sm:justify-between">
              <Button variant="secondary" size="lg" disabled={busy} onClick={() => setStep('type')}>
                Back
              </Button>
              <Button type="submit" size="lg" loading={busy}>
                Create my workspace
              </Button>
            </div>
          </form>
        ) : null}

        {step === 'invite' ? (
          <div>
            <StepHeading
              step={2}
              total={2}
              title="Your workspace is ready"
              intro="We couldn’t send the invitation, but nothing else was lost."
            />
            <div className="mt-6">
              <Alert variant="warning" title="Invitation not sent">
                {error}
              </Alert>
            </div>
            <div className="mt-8 flex flex-col-reverse gap-3 sm:flex-row sm:justify-between">
              <Button
                variant="secondary"
                size="lg"
                disabled={busy}
                onClick={() => finish('agency')}
              >
                Skip for now
              </Button>
              <Button size="lg" loading={busy} onClick={() => void retryInvite()}>
                Try again
              </Button>
            </div>
          </div>
        ) : null}
      </div>
    </>
  );
}
