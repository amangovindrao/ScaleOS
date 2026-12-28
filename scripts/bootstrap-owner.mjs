#!/usr/bin/env node
// Creates the first Platform Super Admin through an explicit, operator-run procedure.
// Never exposed over HTTP. Credentials come from CLI flags or environment variables,
// never from source code.
//
// Usage:
//   node scripts/bootstrap-owner.mjs --email owner@example.com --password '<strong>' \
//     --firstName Ada --lastName Lovelace
// Or set BOOTSTRAP_EMAIL / BOOTSTRAP_PASSWORD / BOOTSTRAP_FIRST_NAME / BOOTSTRAP_LAST_NAME.
import { createRequire } from 'node:module';
import { randomBytes, scrypt as scryptCallback } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(resolve(root, 'package.json'));

function parseArgs(argv) {
  const args = {};
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (!token.startsWith('--')) continue;
    const key = token.slice(2);
    if (key === 'force' || key === 'help') {
      args[key] = true;
      continue;
    }
    const value = argv[index + 1];
    if (value !== undefined && !value.startsWith('--')) {
      args[key] = value;
      index += 1;
    }
  }
  return args;
}

function hashPassword(password) {
  return new Promise((resolvePromise, reject) => {
    const salt = randomBytes(16);
    scryptCallback(password, salt, 64, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }, (error, derived) => {
      if (error) reject(error);
      else
        resolvePromise(
          ['scrypt', '16384', '8', '1', salt.toString('base64url'), derived.toString('base64url')].join('$'),
        );
    });
  });
}

function validatePassword(password) {
  const problems = [];
  if (password.length < 10) problems.push('at least 10 characters');
  if (!/[A-Z]/.test(password)) problems.push('an uppercase letter');
  if (!/[a-z]/.test(password)) problems.push('a lowercase letter');
  if (!/[0-9]/.test(password)) problems.push('a number');
  return problems;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    process.stdout.write(
      'Usage: node scripts/bootstrap-owner.mjs --email <email> --password <password> [--firstName <name>] [--lastName <name>] [--force]\n',
    );
    return;
  }
  const email = String(args.email ?? process.env.BOOTSTRAP_EMAIL ?? '').trim().toLowerCase();
  const password = String(args.password ?? process.env.BOOTSTRAP_PASSWORD ?? '');
  const firstName = String(args.firstName ?? process.env.BOOTSTRAP_FIRST_NAME ?? 'Platform').trim();
  const lastName = String(args.lastName ?? process.env.BOOTSTRAP_LAST_NAME ?? 'Owner').trim();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    process.stderr.write('A valid --email (or BOOTSTRAP_EMAIL) is required.\n');
    process.exitCode = 1;
    return;
  }
  const problems = validatePassword(password);
  if (problems.length > 0) {
    process.stderr.write(`Password must contain ${problems.join(', ')}.\n`);
    process.exitCode = 1;
    return;
  }
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    process.stderr.write('DATABASE_URL is not set.\n');
    process.exitCode = 1;
    return;
  }

  const database = require(resolve(root, 'database/dist/index.js'));
  const client = database.createPrismaClient({ connectionString });
  try {
    await database.seedDatabase(client);

    const outcome = await database.withPlatformAccess(client, async (tx) => {
      const role = await tx.role.findFirst({
        where: { organizationId: null, scope: 'platform', key: 'platform_super_admin', deletedAt: null },
        select: { id: true },
      });
      if (!role) {
        throw new Error('Platform Super Admin role is missing. Run the seed first.');
      }
      const existingAdmins = await tx.userRoleAssignment.findMany({
        where: { roleId: role.id },
        include: { user: { select: { id: true, email: true } } },
      });
      const otherAdmin = existingAdmins.find((assignment) => assignment.user.email !== email);
      if (otherAdmin && !args.force) {
        throw new Error(
          `A Platform Super Admin already exists (${otherAdmin.user.email}). Re-run with --force to add another.`,
        );
      }
      const passwordHash = await hashPassword(password);
      const existingUser = await tx.user.findUnique({ where: { email } });
      const user = existingUser
        ? await tx.user.update({
            where: { id: existingUser.id },
            data: { passwordHash, status: 'active', emailVerifiedAt: existingUser.emailVerifiedAt ?? new Date(), deletedAt: null },
          })
        : await tx.user.create({
            data: { email, passwordHash, status: 'active', emailVerifiedAt: new Date() },
          });
      await tx.userProfile.upsert({
        where: { userId: user.id },
        create: { userId: user.id, firstName, lastName, timezone: 'Asia/Kolkata', locale: 'en-IN' },
        update: { firstName, lastName },
      });
      const existingAssignment = existingAdmins.find((assignment) => assignment.userId === user.id);
      if (!existingAssignment) {
        await tx.userRoleAssignment.create({
          data: { userId: user.id, roleId: role.id, organizationId: null, scopeType: 'organization', scopeId: null, assignedBy: null },
        });
      }
      await tx.auditEvent.create({
        data: {
          organizationId: null,
          actorType: 'platform_admin',
          actorUserId: user.id,
          action: 'platform.bootstrap.completed',
          resourceType: 'user',
          resourceId: user.id,
          afterState: { email, roleKey: 'platform_super_admin' },
          metadata: { source: 'scripts/bootstrap-owner.mjs' },
        },
      });
      return { userId: user.id, created: !existingUser };
    });

    process.stdout.write(
      `Platform Super Admin ready: ${email} (${outcome.created ? 'new account' : 'updated existing account'}).\n`,
    );
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  } finally {
    await client.$disconnect();
  }
}

await main();
