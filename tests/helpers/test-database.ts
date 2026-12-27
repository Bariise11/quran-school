// Safety guard for the test suite. Tests delete data, so they must only ever
// run against a database whose name ends in "_test".
//
// Error messages show only the database name, never the full URL, because the
// URL contains the password.

function parseDatabase(url: string): { name: string; host: string } | null {
  try {
    const parsed = new URL(url);
    const name = decodeURIComponent(parsed.pathname.replace(/^\//, ""));
    return { name, host: parsed.host };
  } catch {
    return null;
  }
}

export function assertTestDatabaseUrl(
  testUrl: string | undefined,
  devUrl?: string,
): string {
  if (!testUrl) {
    throw new Error(
      "TEST_DATABASE_URL is not set. Add it to .env (see .env.example). " +
        "Its database name must end in _test.",
    );
  }

  const test = parseDatabase(testUrl);
  if (!test) {
    throw new Error(
      "TEST_DATABASE_URL is not a valid URL. If the password has special " +
        "characters (@ : / # ? %), URL-encode them.",
    );
  }

  if (!/^.+_test$/.test(test.name)) {
    throw new Error(
      `Refusing to run tests: the database name "${test.name}" must end in "_test".`,
    );
  }

  // Never let the test database be the development database.
  const dev = devUrl ? parseDatabase(devUrl) : null;
  if (dev && dev.name === test.name && dev.host === test.host) {
    throw new Error(
      `Refusing to run tests: TEST_DATABASE_URL points at the same database ("${test.name}") as DATABASE_URL.`,
    );
  }

  return testUrl;
}
