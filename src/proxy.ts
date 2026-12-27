import { NextResponse, type NextRequest } from "next/server";
import { LOGIN_PATH, decideProxy } from "@/lib/route-access";
import { SESSION_COOKIE_NAME } from "@/lib/session-cookie";

// A quick, database-free first check: a visitor with no session cookie is sent
// to the login page before any page code runs. The pages still check the
// session properly on the server; this only saves work.
export function proxy(request: NextRequest) {
  const decision = decideProxy(
    request.nextUrl.pathname,
    request.cookies.has(SESSION_COOKIE_NAME),
  );

  if (decision === "redirect-to-login") {
    return NextResponse.redirect(new URL(LOGIN_PATH, request.url));
  }
  return NextResponse.next();
}

export const config = {
  // Everything except Next.js internals and the site icon.
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
