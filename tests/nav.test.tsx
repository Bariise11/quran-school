import { existsSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Role } from "@/generated/prisma/enums";
import { NAV } from "@/app/_components/nav-items";
import { Sidebar } from "@/app/_components/sidebar";

// The side menu. No link in it may lead nowhere, and each kind of person gets their own menu.

const ROLES: Role[] = ["ADMIN", "TEACHER", "PARENT"];
const pageFor = (href: string) => join(process.cwd(), "src", "app", ...href.split("/").filter(Boolean), "page.tsx");

describe("every menu link leads to a real page", () => {
  for (const role of ROLES) {
    it.each(NAV[role].map((item) => [item.label, item.href]))(`${role}: %s (%s)`, (_label, href) => {
      expect(existsSync(pageFor(href)), `${href} has no page`).toBe(true);
    });
  }

  it("every kind of person has the Dashboard first", () => {
    for (const role of ROLES) expect(NAV[role][0]).toMatchObject({ label: "Dashboard", href: "/dashboard" });
  });

  it("no menu lists the same page twice", () => {
    for (const role of ROLES) expect(new Set(NAV[role].map((item) => item.href)).size).toBe(NAV[role].length);
  });
});

describe("the menu a person sees", () => {
  const html = (role: Role, current?: string) => renderToStaticMarkup(<Sidebar role={role} current={current} />);
  const labelsIn = (markup: string) => [...markup.matchAll(/<a [^>]*>(?:<span[^>]*><\/span>)?<svg[^>]*>.*?<\/svg>([^<]+)<\/a>/g)].map((m) => m[1]);

  it.each(ROLES)("%s sees their own links, each with an icon, and no one else's", (role) => {
    const markup = html(role);
    expect(labelsIn(markup)).toEqual(NAV[role].map((item) => item.label));
    for (const other of ROLES.filter((r) => r !== role)) {
      for (const item of NAV[other]) if (!NAV[role].some((mine) => mine.href === item.href)) expect(markup).not.toContain(`href="${item.href}"`);
    }
  });

  it("an administrator's menu has no teacher or parent page, and a teacher's none of the administrator's", () => {
    expect(html("ADMIN")).not.toMatch(/href="\/(teacher|parent)\//);
    expect(html("TEACHER")).not.toContain('href="/admin/');
    expect(html("PARENT")).not.toMatch(/href="\/(admin|teacher)\//);
  });

  it("marks only the current page, for screen readers too", () => {
    const markup = html("ADMIN", "/admin/classes");
    expect(markup.match(/aria-current="page"/g)).toHaveLength(1);
    expect(markup).toMatch(/<a [^>]*href="\/admin\/classes"[^>]*aria-current="page"|<a [^>]*aria-current="page"[^>]*href="\/admin\/classes"/);
    expect(html("ADMIN")).not.toContain("aria-current");
  });

  it("the icons are decoration: hidden from screen readers", () => {
    const markup = html("ADMIN");
    expect(markup.match(/<svg/g)?.length).toBeGreaterThanOrEqual(NAV.ADMIN.length);
    expect([...markup.matchAll(/<svg[^>]*>/g)].every((m) => m[0].includes('aria-hidden="true"'))).toBe(true);
  });

  it("names the kind of account at the bottom of the menu", () => {
    expect(html("TEACHER")).toContain("Teacher account");
  });
});
