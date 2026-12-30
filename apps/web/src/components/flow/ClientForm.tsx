'use client';

import { isEmail } from '@/lib/onboarding';
import {
  CheckField,
  Grid,
  SelectField,
  TextAreaField,
  TextField,
  statusOptions,
  type Errors,
} from './kit';

export interface ClientValues extends Record<string, string> {
  name: string;
  contactName: string;
  email: string;
  phone: string;
  website: string;
  industry: string;
  address: string;
  notes: string;
  status: string;
  gstin: string;
  stateCode: string;
}

export const EMPTY_CLIENT: ClientValues = {
  name: '',
  contactName: '',
  email: '',
  phone: '',
  website: '',
  industry: '',
  address: '',
  notes: '',
  status: 'active',
  gstin: '',
  stateCode: '',
};

export function validateClient(values: ClientValues): Errors {
  const errors: Errors = {};
  if (values.name.trim().length < 2)
    errors.name = 'Enter the client’s name (at least 2 characters).';
  if (values.email.trim() && !isEmail(values.email))
    errors.email = 'Enter a full email address, like priya@company.com.';
  if (values.gstin.trim() && !/^[0-9A-Z]{15}$/.test(values.gstin.trim().toUpperCase())) {
    errors.gstin = 'A GSTIN has 15 letters and digits.';
  }
  if (values.stateCode.trim() && !/^\d{2}$/.test(values.stateCode.trim()))
    errors.stateCode = 'Use the 2-digit state code.';
  return errors;
}

export function ClientFields({
  bind,
  isExport,
  onExport,
  withStatus,
}: {
  bind: (key: keyof ClientValues & string) => {
    value: string;
    error?: string;
    onChange: (event: { target: { value: string } }) => void;
  };
  isExport: boolean;
  onExport: (value: boolean) => void;
  withStatus?: boolean;
}) {
  return (
    <>
      <TextField
        label="Client or company name"
        required
        maxLength={200}
        autoComplete="organization"
        {...bind('name')}
      />
      <Grid>
        <TextField
          label="Main contact (optional)"
          maxLength={160}
          autoComplete="name"
          hint="The person you talk to most."
          {...bind('contactName')}
        />
        <TextField
          label="Email (optional)"
          type="email"
          maxLength={320}
          autoComplete="email"
          hint="Needed to send proposals and invoices."
          {...bind('email')}
        />
        <TextField
          label="Phone (optional)"
          type="tel"
          maxLength={40}
          autoComplete="tel"
          {...bind('phone')}
        />
        <TextField label="Website (optional)" maxLength={300} {...bind('website')} />
        <TextField label="Industry (optional)" maxLength={120} {...bind('industry')} />
        {withStatus ? (
          <SelectField
            label="Status"
            options={statusOptions(['onboarding', 'active', 'inactive', 'paused', 'completed'])}
            {...bind('status')}
          />
        ) : null}
      </Grid>
      <TextAreaField label="Billing address (optional)" maxLength={500} {...bind('address')} />
      <Grid>
        <TextField label="GSTIN (optional)" maxLength={15} {...bind('gstin')} />
        <TextField
          label="State code (optional)"
          inputMode="numeric"
          maxLength={2}
          hint="Two digits, e.g. 27 for Maharashtra."
          {...bind('stateCode')}
        />
      </Grid>
      <CheckField
        label="This client is outside India (export)"
        checked={isExport}
        onChange={(event) => onExport(event.target.checked)}
      />
      <TextAreaField label="Notes (optional)" maxLength={5000} {...bind('notes')} />
    </>
  );
}
