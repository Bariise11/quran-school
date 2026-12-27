export const LOGIN_PATH = "/login";
export const SIGNUP_PATH = "/signup";

// Pages anyone may open without a session cookie.
const PUBLIC_PATHS = [LOGIN_PATH, SIGNUP_PATH];

export type ProxyDecision = "continue" | "redirect-to-login";

// The quick first check done by the proxy: does the request carry a session
// cookie at all? It cannot check the cookie is still valid (that needs the
// database), so a stale cookie gets through and is rejected by the page itself
// (see src/lib/dal.ts). The proxy is only a shortcut, never the real check.
export function decideProxy(pathname: string, hasSessionCookie: boolean): ProxyDecision {
  if (PUBLIC_PATHS.includes(pathname) || hasSessionCookie) {
    return "continue";
  }
  return "redirect-to-login";
}
