import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

// A safety net for the day somebody adds a page or an action and forgets its
// role check. It reads the SOURCE files, so it is a reminder, not a proof: the
// real proof is the access tests and the real-browser checks.
//
//   pages under src/app/admin    must call requireRole("ADMIN")
//   pages under src/app/teacher  must call requireRole("TEACHER")
//   pages under src/app/parent   must call requireRole("PARENT")
//   shared pages (students, account) must call requireUser()
//   every exported Server Action must check who is calling, once per action

const APP = join(process.cwd(), "src", "app");

function filesUnder(dir: string, name: RegExp): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) return filesUnder(path, name);
    return name.test(entry) ? [path] : [];
  });
}
const rel = (path: string) => relative(process.cwd(), path).replaceAll("\\", "/");
const read = (path: string) => readFileSync(path, "utf8");

const PAGE_RULES = [
  { folder: "admin", check: /requireRole\("ADMIN"\)/ },
  { folder: "teacher", check: /requireRole\("TEACHER"\)/ },
  { folder: "parent", check: /requireRole\("PARENT"\)/ },
  { folder: "students", check: /requireUser\(\)/ },
  { folder: "account", check: /requireUser\(\)/ },
];

describe("every page checks who is signed in on the server", () => {
  for (const { folder, check } of PAGE_RULES) {
    const pages = filesUnder(join(APP, folder), /^page\.tsx$/);

    it(`finds pages under ${folder}`, () => {
      expect(pages.length).toBeGreaterThan(0);
    });

    it.each(pages.map((page) => [rel(page), page]))("%s", (_name, page) => {
      expect(read(page)).toMatch(check);
    });
  }
});

describe("every Server Action checks who is calling, first", () => {
  const actionFiles = filesUnder(APP, /^actions\.ts$/).filter((file) => read(file).startsWith('"use server"'));
  // sign-up, login and logout are public or only end a session: they have no role check by design.
  const PUBLIC = ["src/app/signup/actions.ts", "src/app/login/actions.ts", "src/app/dashboard/actions.ts"];
  const guarded = actionFiles.filter((file) => !PUBLIC.includes(rel(file)));

  it("finds the action files", () => {
    expect(guarded.length).toBeGreaterThanOrEqual(4);
  });

  it.each(guarded.map((file) => [rel(file), file]))("%s", (_name, file) => {
    const source = read(file);
    const exported = [...source.matchAll(/export async function (\w+)\(([^)]*)\)[^{]*\{\r?\n([^\r\n]*)/g)];
    expect(exported.length).toBeGreaterThan(0);
    // The first statement of every exported action asks who is calling.
    for (const [, name, , firstLine] of exported) {
      expect(firstLine, `${name} must start with a role check`).toMatch(/await (requireRole|requireUser)\(/);
    }
  });
});
