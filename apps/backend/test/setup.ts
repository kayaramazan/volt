// Runs before every test file. Guarantees a plain `pnpm test` can never reach
// a real database; DB-backed tests only run under `pnpm test:db`.
import { dbTestsEnabled, assertThrowawayDb } from './db-guard';

if (dbTestsEnabled()) {
  assertThrowawayDb();
} else {
  // Prisma connects lazily from DATABASE_URL; removing it makes any stray DB
  // access fail instead of touching a real database.
  delete process.env.DATABASE_URL;
}
