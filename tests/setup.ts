import "dotenv/config";
import { assertTestDatabaseUrl } from "./helpers/test-database";

// Runs before every test file. If the guard throws, no test runs at all.
const testUrl = assertTestDatabaseUrl(
  process.env.TEST_DATABASE_URL,
  process.env.DATABASE_URL,
);

// From here on, any code that reads DATABASE_URL (such as src/lib/prisma.ts)
// talks to the test database, never to the development one.
process.env.DATABASE_URL = testUrl;

// Tests must never spend money. The AI agent is tested with a fake API; whatever
// key is in .env is removed here, so even a mistake in a test can not reach the real one.
delete process.env.ANTHROPIC_API_KEY;
