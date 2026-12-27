// The rules for the login cookie, in one place. No Next.js imports here, so
// the proxy, the server code and the tests can all use it.

export const SESSION_COOKIE_NAME = "session";

// - httpOnly: JavaScript in the page cannot read the cookie.
// - secure: only sent over HTTPS. Off in development, because
//   http://localhost is not HTTPS. On in production.
// - sameSite "lax": the browser does not send it on cross-site POSTs.
// - path "/": the whole site.
// - expires: the same moment the session expires in the database.
export function sessionCookieOptions(expiresAt: Date, isProduction: boolean) {
  return {
    httpOnly: true,
    secure: isProduction,
    sameSite: "lax" as const,
    path: "/",
    expires: expiresAt,
  };
}

// Overwrites the cookie with an empty value that expired long ago, using the
// same attributes, so the browser removes it.
export function clearedSessionCookieOptions(isProduction: boolean) {
  return { ...sessionCookieOptions(new Date(0), isProduction), maxAge: 0 };
}
