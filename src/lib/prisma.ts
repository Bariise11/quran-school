import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/client";

function createPrismaClient() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error(
      "DATABASE_URL is not set. Copy .env.example to .env and fill it in.",
    );
  }

  // The Prisma adapter assumes every connection runs in UTC: it writes times
  // as UTC and reads them back ignoring the time zone PostgreSQL reports. If a
  // connection used the server's own zone (for example Africa/Nairobi, +3),
  // every stored time would be hours off, and sessions would expire at the
  // wrong moment on a server with a different setting. So every connection is
  // opened in UTC, using a startup option.
  //
  // If the hosting puts a connection pooler in front of PostgreSQL that
  // rejects startup options, the connection fails loudly. Then the zone must
  // be set another way (see tests/database-time.test.ts, which checks it).
  //
  // The adapter is given plain settings, not a pool made here, so that it owns
  // the pool and closes it on $disconnect(). Otherwise scripts such as the seed
  // would hang for about 10 seconds before they could exit.
  // It connects Prisma to PostgreSQL through the `pg` driver.
  const adapter = new PrismaPg({ connectionString, options: "-c timezone=UTC" });
  return new PrismaClient({ adapter });
}

// In development Next.js reloads modules often. Keeping the client on
// `globalThis` stops every reload from opening a new set of connections.
const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

export const prisma = globalForPrisma.prisma ?? createPrismaClient();

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
}
