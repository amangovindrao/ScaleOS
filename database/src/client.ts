import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/prisma/client';

export type DatabaseClient = PrismaClient;

export interface CreatePrismaClientOptions {
  connectionString: string;
}

export function createPrismaClient({
  connectionString,
}: CreatePrismaClientOptions): DatabaseClient {
  const adapter = new PrismaPg({ connectionString });
  return new PrismaClient({ adapter });
}
