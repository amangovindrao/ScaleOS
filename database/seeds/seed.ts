import 'dotenv/config';
import { createPrismaClient } from '../src/client';
import { seedDatabase } from '../src/seed';

async function main(): Promise<void> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    process.stderr.write('DATABASE_URL is required to run the seed.\n');
    process.exitCode = 1;
    return;
  }

  const client = createPrismaClient({ connectionString });
  try {
    const summary = await seedDatabase(client);
    process.stdout.write(`${JSON.stringify({ seeded: summary })}\n`);
  } finally {
    await client.$disconnect();
  }
}

void main().catch((error: unknown) => {
  const message = error instanceof Error ? (error.stack ?? error.message) : 'Seed failed';
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
});
