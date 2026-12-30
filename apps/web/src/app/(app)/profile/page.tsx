'use client';

import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { Alert, Badge, Button, Card } from '@scaleos/ui';
import { api, describeError } from '@/lib/api';
import { useSession } from '@/components/SessionProvider';
import { MfaSettings } from '@/components/security/MfaSettings';
import {
  EmptyState,
  ErrorBanner,
  Field,
  PageHeader,
  TableSkeleton,
  formatDateTime,
  inputClass,
  selectClass,
} from '@/components/ui';

interface ProfileResponse {
  profile: {
    userId: string;
    email: string;
    firstName: string;
    lastName: string;
    phone: string | null;
    jobTitle: string | null;
    timezone: string;
    locale: string;
    avatarUrl: string | null;
    preferences: Record<string, unknown>;
    status: string;
  };
}

interface SessionRow {
  id: string;
  ipAddress: string | null;
  userAgent: string | null;
  createdAt: string;
  lastUsedAt: string;
  expiresAt: string;
  current: boolean;
}

export default function ProfilePage() {
  const { refresh } = useSession();
  const fileInput = useRef<HTMLInputElement | null>(null);
  const [profile, setProfile] = useState<ProfileResponse['profile'] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    firstName: '',
    lastName: '',
    phone: '',
    jobTitle: '',
    timezone: '',
    locale: '',
  });
  const [passwordForm, setPasswordForm] = useState({ currentPassword: '', newPassword: '' });
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [sessions, setSessions] = useState<SessionRow[] | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await api<ProfileResponse>('/users/me');
      setProfile(response.profile);
      setForm({
        firstName: response.profile.firstName,
        lastName: response.profile.lastName,
        phone: response.profile.phone ?? '',
        jobTitle: response.profile.jobTitle ?? '',
        timezone: response.profile.timezone,
        locale: response.profile.locale,
      });
    } catch (err) {
      setError(describeError(err));
    } finally {
      setLoading(false);
    }
  }, []);

  const loadSessions = useCallback(async () => {
    try {
      const response = await api<SessionRow[] | { items?: SessionRow[] }>('/auth/sessions');
      setSessions(Array.isArray(response) ? response : (response.items ?? []));
    } catch {
      setSessions([]);
    }
  }, []);

  useEffect(() => {
    const handle = setTimeout(() => {
      void load();
      void loadSessions();
    }, 0);
    return () => clearTimeout(handle);
  }, [load, loadSessions]);

  const saveProfile = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setNotice(null);
    setError(null);
    try {
      const response = await api<ProfileResponse>('/users/me', {
        method: 'PATCH',
        body: {
          firstName: form.firstName.trim(),
          lastName: form.lastName.trim(),
          phone: form.phone.trim() || null,
          jobTitle: form.jobTitle.trim() || null,
          timezone: form.timezone.trim(),
          locale: form.locale.trim(),
        },
      });
      setProfile(response.profile);
      setNotice('Profile updated.');
      await refresh();
    } catch (err) {
      setError(describeError(err));
    } finally {
      setSaving(false);
    }
  };

  const onFilePicked = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setError('Upload a PNG, JPEG or WebP image.');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setError('Profile photos must be 2 MB or smaller.');
      return;
    }
    const reader = new FileReader();
    reader.onload = async () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      setSaving(true);
      setError(null);
      try {
        const response = await api<ProfileResponse>('/users/me/avatar', {
          method: 'POST',
          body: { dataUrl },
        });
        setProfile(response.profile);
        setNotice('Profile photo updated.');
        await refresh();
      } catch (err) {
        setError(describeError(err));
      } finally {
        setSaving(false);
      }
    };
    reader.readAsDataURL(file);
  };

  const removeAvatar = async () => {
    setSaving(true);
    try {
      const response = await api<ProfileResponse>('/users/me/avatar', { method: 'DELETE' });
      setProfile(response.profile);
      setNotice('Profile photo removed.');
      await refresh();
    } catch (err) {
      setError(describeError(err));
    } finally {
      setSaving(false);
    }
  };

  const changePassword = async (event: FormEvent) => {
    event.preventDefault();
    setPasswordError(null);
    setPasswordBusy(true);
    try {
      await api('/auth/change-password', { method: 'POST', body: passwordForm });
      setPasswordForm({ currentPassword: '', newPassword: '' });
      setNotice('Password changed. Other sessions were revoked.');
      await loadSessions();
    } catch (err) {
      setPasswordError(describeError(err));
    } finally {
      setPasswordBusy(false);
    }
  };

  const revokeSession = async (sessionId: string) => {
    try {
      await api(`/auth/sessions/${sessionId}`, { method: 'DELETE' });
      await loadSessions();
    } catch (err) {
      setError(describeError(err));
    }
  };

  if (loading && !profile) {
    return (
      <div className="space-y-4">
        <PageHeader title="My profile" />
        <TableSkeleton rows={5} />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="My profile"
        description="Manage your contact details, photo, language, time zone and password."
      />
      {notice ? <Alert variant="success">{notice}</Alert> : null}
      {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}

      {profile ? (
        <div className="grid gap-6 lg:grid-cols-3">
          <Card>
            <div className="flex flex-col items-center text-center">
              {profile.avatarUrl ? (
                <img
                  src={`/api/v1${profile.avatarUrl.replace(/^\/api\/v1/, '')}`}
                  alt="Your profile photo"
                  className="h-24 w-24 rounded-full border border-border object-cover"
                />
              ) : (
                <span className="flex h-24 w-24 items-center justify-center rounded-full bg-primary-soft text-2xl font-semibold text-primary">
                  {(profile.firstName[0] ?? profile.email[0] ?? '?').toUpperCase()}
                </span>
              )}
              <p className="mt-3 font-medium text-text">
                {profile.firstName} {profile.lastName}
              </p>
              <p className="text-sm text-text-muted">{profile.email}</p>
              <Badge variant={profile.status === 'active' ? 'success' : 'warning'}>
                {profile.status}
              </Badge>
              <input
                ref={fileInput}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={onFilePicked}
              />
              <div className="mt-4 flex flex-wrap justify-center gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  loading={saving}
                  onClick={() => fileInput.current?.click()}
                >
                  Upload photo
                </Button>
                {profile.avatarUrl ? (
                  <Button variant="ghost" size="sm" onClick={() => void removeAvatar()}>
                    Remove
                  </Button>
                ) : null}
              </div>
              <p className="mt-2 text-xs text-text-subtle">PNG, JPEG or WebP up to 2 MB.</p>
            </div>
          </Card>

          <Card className="lg:col-span-2">
            <form
              onSubmit={(event) => {
                void saveProfile(event);
              }}
              className="space-y-4"
            >
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="First name">
                  <input
                    required
                    className={inputClass}
                    value={form.firstName}
                    onChange={(event) =>
                      setForm((prev) => ({ ...prev, firstName: event.target.value }))
                    }
                  />
                </Field>
                <Field label="Last name">
                  <input
                    required
                    className={inputClass}
                    value={form.lastName}
                    onChange={(event) =>
                      setForm((prev) => ({ ...prev, lastName: event.target.value }))
                    }
                  />
                </Field>
                <Field
                  label="Email"
                  hint="Contact a platform administrator to change your sign-in email."
                >
                  <input className={inputClass} value={profile.email} disabled />
                </Field>
                <Field label="Phone">
                  <input
                    className={inputClass}
                    value={form.phone}
                    onChange={(event) =>
                      setForm((prev) => ({ ...prev, phone: event.target.value }))
                    }
                    placeholder="+91 98765 43210"
                  />
                </Field>
                <Field label="Job title">
                  <input
                    className={inputClass}
                    value={form.jobTitle}
                    onChange={(event) =>
                      setForm((prev) => ({ ...prev, jobTitle: event.target.value }))
                    }
                  />
                </Field>
                <Field label="Time zone">
                  <input
                    className={inputClass}
                    value={form.timezone}
                    onChange={(event) =>
                      setForm((prev) => ({ ...prev, timezone: event.target.value }))
                    }
                    placeholder="Asia/Kolkata"
                  />
                </Field>
                <Field label="Language preference">
                  <select
                    className={selectClass}
                    value={form.locale}
                    onChange={(event) =>
                      setForm((prev) => ({ ...prev, locale: event.target.value }))
                    }
                  >
                    <option value="en-IN">English (India)</option>
                    <option value="en-US">English (United States)</option>
                    <option value="en-GB">English (United Kingdom)</option>
                    <option value="hi-IN">हिन्दी (India)</option>
                  </select>
                </Field>
              </div>
              <Button type="submit" loading={saving}>
                Save profile
              </Button>
            </form>
          </Card>
        </div>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-2">
        <Card header={<h2 className="text-base font-semibold text-text">Change password</h2>}>
          {passwordError ? (
            <div className="mb-3">
              <Alert variant="danger">{passwordError}</Alert>
            </div>
          ) : null}
          <form
            onSubmit={(event) => {
              void changePassword(event);
            }}
            className="space-y-4"
          >
            <Field label="Current password">
              <input
                type="password"
                required
                autoComplete="current-password"
                className={inputClass}
                value={passwordForm.currentPassword}
                onChange={(event) =>
                  setPasswordForm((prev) => ({ ...prev, currentPassword: event.target.value }))
                }
              />
            </Field>
            <Field
              label="New password"
              hint="At least 10 characters with upper and lower case letters and a number."
            >
              <input
                type="password"
                required
                autoComplete="new-password"
                className={inputClass}
                value={passwordForm.newPassword}
                onChange={(event) =>
                  setPasswordForm((prev) => ({ ...prev, newPassword: event.target.value }))
                }
              />
            </Field>
            <Button type="submit" loading={passwordBusy}>
              Change password
            </Button>
          </form>
        </Card>

        <Card header={<h2 className="text-base font-semibold text-text">Active sessions</h2>}>
          {sessions === null ? (
            <TableSkeleton rows={2} />
          ) : sessions.length === 0 ? (
            <EmptyState
              title="No sessions listed"
              description="Your current session may have expired. Sign in again to manage sessions."
            />
          ) : (
            <ul className="divide-y divide-border">
              {sessions.map((session) => (
                <li
                  key={session.id}
                  className="flex items-center justify-between gap-3 py-3 text-sm"
                >
                  <div className="min-w-0">
                    <p className="truncate font-medium text-text">
                      {session.userAgent?.slice(0, 48) || 'Unknown device'}{' '}
                      {session.current ? <Badge variant="info">Current</Badge> : null}
                    </p>
                    <p className="text-xs text-text-muted">
                      {session.ipAddress ?? 'Unknown IP'} · last used{' '}
                      {formatDateTime(session.lastUsedAt)} · expires{' '}
                      {formatDateTime(session.expiresAt)}
                    </p>
                  </div>
                  {!session.current ? (
                    <button
                      type="button"
                      onClick={() => void revokeSession(session.id)}
                      className="h-9 shrink-0 rounded-md px-3 text-sm text-danger hover:bg-danger-soft focus-visible:outline-2 focus-visible:outline-focus-ring"
                    >
                      Revoke
                    </button>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <MfaSettings onSessionsChanged={() => void loadSessions()} />
    </div>
  );
}
