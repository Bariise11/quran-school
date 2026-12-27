import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { proxy } from "@/proxy";
import { LOGIN_PATH, SIGNUP_PATH, decideProxy } from "@/lib/route-access";

const request = (path: string, cookie?: string) =>
  new NextRequest(`http://localhost:3000${path}`, cookie ? { headers: { cookie } } : undefined);

describe("decideProxy", () => {
  it("lets anyone open the login page", () => {
    expect(LOGIN_PATH).toBe("/login");
    expect(decideProxy("/login", false)).toBe("continue");
    expect(decideProxy("/login", true)).toBe("continue");
  });

  it("lets anyone open the sign-up page, and only that exact path", () => {
    expect(SIGNUP_PATH).toBe("/signup");
    expect(decideProxy("/signup", false)).toBe("continue");
    for (const path of ["/signup/extra", "/signupx", "/Signup", "/admin/signup"]) {
      expect(decideProxy(path, false), path).toBe("redirect-to-login");
    }
  });

  it("keeps every administrator page behind the login", () => {
    for (const path of ["/admin", "/admin/users", "/admin/users/new", "/admin/users/1", "/admin/users/1/suspend"]) {
      expect(decideProxy(path, false), path).toBe("redirect-to-login");
    }
  });

  it("sends a visitor without a session cookie to the login page, from any other page", () => {
    for (const path of ["/", "/dashboard", "/dashboard/anything", "/admin", "/students/1"]) {
      expect(decideProxy(path, false), path).toBe("redirect-to-login");
    }
  });

  it("lets a visitor with a session cookie through (the page checks it properly)", () => {
    for (const path of ["/", "/dashboard", "/admin"]) {
      expect(decideProxy(path, true), path).toBe("continue");
    }
  });

  it("does not treat look-alike paths as the login page", () => {
    expect(decideProxy("/login/extra", false)).toBe("redirect-to-login");
    expect(decideProxy("/loginx", false)).toBe("redirect-to-login");
    expect(decideProxy("/Login", false)).toBe("redirect-to-login");
  });
});

describe("proxy (on real requests)", () => {
  it("redirects /dashboard without a cookie to /login", () => {
    const response = proxy(request("/dashboard"));
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("http://localhost:3000/login");
  });

  it("redirects the start page without a cookie to /login", () => {
    const response = proxy(request("/"));
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("http://localhost:3000/login");
  });

  it("lets /dashboard through when a session cookie is present", () => {
    const response = proxy(request("/dashboard", "session=anything"));
    expect(response.headers.get("location")).toBeNull();
    expect(response.headers.get("x-middleware-next")).toBe("1");
  });

  it("lets /login through with or without a cookie", () => {
    for (const cookie of [undefined, "session=anything"]) {
      const response = proxy(request("/login", cookie));
      expect(response.headers.get("location")).toBeNull();
      expect(response.headers.get("x-middleware-next")).toBe("1");
    }
  });

  it("is not fooled by a cookie with a different name", () => {
    const response = proxy(request("/dashboard", "other=1; sessions=2; xsession=3"));
    expect(response.status).toBe(307);
  });

  it("does not use the proxy cookie check as the final word: an empty cookie still passes", () => {
    // The proxy only looks for the cookie. The page then rejects it if it is not a valid session.
    const response = proxy(request("/dashboard", "session=not-a-real-token"));
    expect(response.headers.get("location")).toBeNull();
  });
});
