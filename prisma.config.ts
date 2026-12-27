import "dotenv/config";
import { defineConfig, env } from "prisma/config";

// Configuration for the Prisma command line (migrate, generate, validate...).
// The database address comes from the DATABASE_URL variable in .env.
export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
  },
  datasource: {
    url: env("DATABASE_URL"),
  },
});
