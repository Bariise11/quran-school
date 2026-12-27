// Creates the first admin account. Run it with:  npm run db:seed
//
// It reads ADMIN_NAME, ADMIN_EMAIL and ADMIN_PASSWORD from .env, and talks to
// the database named in DATABASE_URL. It prints which database it used, and
// never prints the password.
import "dotenv/config";
import { prisma } from "../src/lib/prisma";
import { seedAdmin } from "../src/lib/auth/seed-admin";

async function main(): Promise<number> {
  const [{ name: database }] = await prisma.$queryRaw<{ name: string }[]>`SELECT current_database() AS name`;
  console.log(`Target database: ${database}`);

  const result = await seedAdmin({
    name: process.env.ADMIN_NAME,
    email: process.env.ADMIN_EMAIL,
    password: process.env.ADMIN_PASSWORD,
  });

  switch (result.status) {
    case "created":
      console.log(`Created the admin account for ${result.email}.`);
      return 0;
    case "already_exists":
      console.log("An admin account already exists. Nothing was changed.");
      return 0;
    case "refused":
      console.error("The admin account was NOT created:");
      for (const problem of result.problems) {
        console.error(`  - ${problem}`);
      }
      return 1;
  }
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error) => {
    console.error("Seed failed:", error instanceof Error ? error.message : "unknown error");
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
