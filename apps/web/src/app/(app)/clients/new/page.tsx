'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { Alert, Button, Input } from '@scaleon/ui';
import { useSession } from '@/components/SessionProvider';
import { LinkButton, NoAccess, PageHeader } from '@/components/ui';
import { isEmail } from '@/lib/onboarding';
import { addSampleClient } from '@/lib/sample-store';

export default function NewClientPage() {
  const router = useRouter();
  const { can } = useSession();
  const [form, setForm] = useState({ name: '', contactName: '', email: '', phone: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const back = { href: '/clients', label: 'All clients' };

  if (!can('crm.companies.create')) {
    return (
      <div className="space-y-6">
        <PageHeader title="Add a client" back={back} />
        <NoAccess what="adding clients" role="Account & Client Manager" />
      </div>
    );
  }

  const set = (key: keyof typeof form) => (value: string) =>
    setForm((prev) => ({ ...prev, [key]: value }));

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    const next: Record<string, string> = {};
    if (form.name.trim().length < 2) next.name = 'Enter the client’s name (at least 2 characters).';
    if (form.email.trim() && !isEmail(form.email))
      next.email = 'Enter a full email address, like priya@company.com.';
    setErrors(next);
    if (Object.keys(next).length > 0) return;
    const client = addSampleClient(form);
    router.push(`/clients/${client.id}`);
  };

  return (
    <div className="max-w-2xl space-y-6">
      <PageHeader
        title="Add a client"
        back={back}
        description="Just the basics for now. You can add more later."
      />
      <Alert variant="info" title="Sample mode">
        Client records aren’t connected yet, so this client is kept only until you reload the page.
      </Alert>
      <form
        onSubmit={onSubmit}
        noValidate
        className="space-y-5 rounded-xl border border-border bg-surface p-5 shadow-e1 sm:p-6"
      >
        <Input
          label="Client or company name"
          required
          autoComplete="organization"
          value={form.name}
          onChange={(event) => set('name')(event.target.value)}
          error={errors.name}
        />
        <Input
          label="Main contact (optional)"
          autoComplete="name"
          value={form.contactName}
          onChange={(event) => set('contactName')(event.target.value)}
          hint="The person you talk to most."
        />
        <div className="grid gap-5 sm:grid-cols-2">
          <Input
            label="Email (optional)"
            type="email"
            autoComplete="email"
            value={form.email}
            onChange={(event) => set('email')(event.target.value)}
            error={errors.email}
          />
          <Input
            label="Phone (optional)"
            type="tel"
            autoComplete="tel"
            value={form.phone}
            onChange={(event) => set('phone')(event.target.value)}
          />
        </div>
        <div className="flex flex-col-reverse gap-3 border-t border-border pt-5 sm:flex-row sm:justify-end">
          <LinkButton href="/clients" variant="secondary">
            Cancel
          </LinkButton>
          <Button type="submit">Add client</Button>
        </div>
      </form>
    </div>
  );
}
