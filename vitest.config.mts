import { defineConfig } from "vitest/config";

export default defineConfig({
  // Lets tests use the same "@/..." imports as the app (see tsconfig.json).
  resolve: { tsconfigPaths: true },
  test: {
    environment: "node",
    include: ["tests/**/*.test.{ts,tsx}"],
    // Refuses to start unless TEST_DATABASE_URL names a database ending in _test.
    setupFiles: ["./tests/setup.ts"],
    // Later tests share one database, so run test files one after another.
    fileParallelism: false,
    // bcrypt is slow on purpose, so allow more than the default 5 seconds.
    testTimeout: 20000,
  },
});
