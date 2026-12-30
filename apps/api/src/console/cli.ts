import 'reflect-metadata';
import '../load-env';
import { parseArgs } from 'node:util';
import { isAppError } from '@scaleos/shared';
import { emailSchema } from '@scaleos/validation';
import { EmailService } from '../auth/email.service';
import { getConsoleConfig, REQUIRED_OWNER_KEYS } from './console-config';
import { ConsoleDatabase } from './console-db';
import { OwnerAuditService } from './owner-audit.service';
import { OwnerAuthService } from './owner-auth.service';

const USAGE = [
  'Usage:',
  '  pnpm owner:create -- --email owner@example.com --name "Owner Name"',
  '  pnpm owner:reset-keys',
].join('\n');

class UsageError extends Error {}

/** The token travels in the fragment, which browsers never send to a server or in Referer. */
export function enrollmentLink(webOrigin: string, token: string): string {
  return `${webOrigin}/enroll#token=${token}`;
}

function out(lines: string[]): void {
  process.stdout.write(`${lines.join('\n')}\n`);
}

function linkLines(webOrigin: string, token: string, expiresAt: Date): string[] {
  return [
    `Open this one-time link before ${expiresAt.toISOString()} and register ${REQUIRED_OWNER_KEYS} security keys:`,
    '',
    `  ${enrollmentLink(webOrigin, token)}`,
    '',
  ];
}

async function main(argv: string[]): Promise<void> {
  const args = argv.filter((arg) => arg !== '--');
  const command = args[0];
  if (command !== 'create' && command !== 'reset-keys') throw new UsageError(USAGE);

  let values: { email?: string; name?: string };
  try {
    ({ values } = parseArgs({
      args: args.slice(1),
      options: command === 'create' ? { email: { type: 'string' }, name: { type: 'string' } } : {},
      strict: true,
    }));
  } catch (error) {
    throw new UsageError(
      `${error instanceof Error ? error.message : 'Invalid arguments'}\n${USAGE}`,
    );
  }

  let owner: { email: string; displayName: string } | null = null;
  if (command === 'create') {
    const email = emailSchema.safeParse(values.email?.trim());
    const name = values.name?.trim() ?? '';
    if (!email.success) throw new UsageError(`--email must be a valid email address\n${USAGE}`);
    if (name.length < 1 || name.length > 120) {
      throw new UsageError(`--name is required (up to 120 characters)\n${USAGE}`);
    }
    owner = { email: email.data, displayName: name };
  }

  // Operators on the database host may only have the migration login.
  if (!process.env.DATABASE_URL_CONSOLE && process.env.DATABASE_URL) {
    process.env.DATABASE_URL_CONSOLE = process.env.DATABASE_URL;
  }
  const config = getConsoleConfig();
  const db = new ConsoleDatabase();
  try {
    const audit = new OwnerAuditService(db);
    audit.useStream(process.stderr);
    const auth = new OwnerAuthService(db, audit, new EmailService());
    if (owner) {
      const created = await auth.createOwner(owner);
      out([
        '',
        'Owner account created.',
        ...linkLines(config.webOrigin, created.enrollmentToken, created.enrollmentExpiresAt),
        'Recovery codes (shown once; store them offline):',
        '',
        ...created.recoveryCodes.map((code) => `  ${code}`),
        '',
      ]);
    } else {
      const reset = await auth.resetKeysFromServer();
      out([
        '',
        'Every security key and session was revoked. Unused recovery codes still work.',
        ...linkLines(config.webOrigin, reset.enrollmentToken, reset.enrollmentExpiresAt),
      ]);
    }
  } finally {
    await db.onModuleDestroy();
  }
}

if (require.main === module) {
  main(process.argv.slice(2)).catch((error: unknown) => {
    // Database errors can quote query values, so only known messages are printed.
    const safe =
      isAppError(error) ||
      error instanceof UsageError ||
      (error instanceof Error && /^(CONSOLE_|DATABASE_URL_CONSOLE)/.test(error.message));
    process.stderr.write(
      `${safe && error instanceof Error ? error.message : 'The owner command failed. Check the database connection and migrations.'}\n`,
    );
    process.exitCode = 1;
  });
}
