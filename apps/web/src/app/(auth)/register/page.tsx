'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import { Alert, Button, Input } from '@scaleos/ui';
import { api, ApiClientError, describeError } from '@/lib/api';
import { useSession } from '@/components/SessionProvider';

function passwordProblems(password: string): string[] {
  const problems: string[] = [];
  if (password.length < 10) problems.push('at least 10 characters');
  if (!/[A-Z]/.test(password)) problems.push('an uppercase letter');
  if (!/[a-z]/.test(password)) problems.push('a lowercase letter');
  if (!/[0-9]/.test(password)) problems.push('a number');
  return problems;
}

export default function RegisterPage() {
  const router = useRouter();
  const { refresh } = useSession();
  const [form, setForm] = useState({
    firstName: '',
    lastName: '',
    email: '',
    phone: '',
    password: '',
  });
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const problems = useMemo(() => passwordProblems(form.password), [form.password]);

  const update = (key: keyof typeof form) => (event: ChangeEvent<HTMLInputElement>) =>
    setForm((prev) => ({ ...prev, [key]: event.target.value }));

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setTouched(true);
    setError(null);
    setFieldErrors({});
    if (!form.firstName.trim() || !form.lastName.trim()) {
      setFieldErrors({
        firstName: !form.firstName.trim() ? 'First name is required' : '',
        lastName: !form.lastName.trim() ? 'Last name is required' : '',
      });
      return;
    }
    if (problems.length > 0) return;
    setBusy(true);
    try {
      await api('/auth/register', {
        method: 'POST',
        body: {
          firstName: form.firstName.trim(),
          lastName: form.lastName.trim(),
          email: form.email.trim(),
          phone: form.phone.trim() || null,
          password: form.password,
        },
      });
      await refresh();
      router.replace('/welcome');
    } catch (err) {
      if (err instanceof ApiClientError) {
        setFieldErrors(err.fieldErrors());
      }
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">Create your account</h1>
      <p className="mt-1 text-sm text-text-muted">
        Set up your profile, then create or join an organization workspace.
      </p>
      {error ? (
        <div className="mt-4">
          <Alert variant="danger">{error}</Alert>
        </div>
      ) : null}
      <form
        onSubmit={(event) => {
          void onSubmit(event);
        }}
        className="mt-6 space-y-4"
        noValidate
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Input
            label="First name"
            autoComplete="given-name"
            required
            value={form.firstName}
            onChange={update('firstName')}
            error={
              touched && form.firstName.trim() === ''
                ? 'First name is required'
                : fieldErrors.firstName
            }
          />
          <Input
            label="Last name"
            autoComplete="family-name"
            required
            value={form.lastName}
            onChange={update('lastName')}
            error={
              touched && form.lastName.trim() === ''
                ? 'Last name is required'
                : fieldErrors.lastName
            }
          />
        </div>
        <Input
          label="Work email"
          type="email"
          autoComplete="email"
          required
          value={form.email}
          onChange={update('email')}
          placeholder="you@agency.com"
          error={fieldErrors.email}
        />
        <Input
          label="Phone (optional)"
          type="tel"
          autoComplete="tel"
          value={form.phone}
          onChange={update('phone')}
          error={fieldErrors.phone}
        />
        <Input
          label="Password"
          type="password"
          autoComplete="new-password"
          required
          value={form.password}
          onChange={update('password')}
          hint={
            touched && problems.length > 0
              ? `Use ${problems.join(', ')}.`
              : 'At least 10 characters with upper and lower case letters and a number.'
          }
          error={
            touched && problems.length > 0 ? `Password needs ${problems[0]}.` : fieldErrors.password
          }
        />
        <Button type="submit" loading={busy} className="w-full">
          Create account
        </Button>
      </form>
      <p className="mt-6 text-center text-sm text-text-muted">
        Already have an account?{' '}
        <Link
          href="/login"
          className="font-medium text-primary underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring"
        >
          Sign in
        </Link>
      </p>
    </>
  );
}
