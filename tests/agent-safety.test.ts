import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// The agent may only READ (through its tools) and save a PENDING draft. This reads
// the SOURCE of src/lib/agent and fails if it ever gains a way to approve, send,
// change people, touch money or delete. It is a reminder, not a proof: the proof
// is the behaviour tests in agent-run.test.ts and plans.test.ts.

const DIR = join(process.cwd(), "src", "lib", "agent");
const files = readdirSync(DIR).filter((f) => f.endsWith(".ts"));
const all = files.map((file) => ({ file, text: readFileSync(join(DIR, file), "utf8") }));

describe("the agent code can not reach anything that approves, sends or deletes", () => {
  it("finds the agent files", () => {
    expect(files).toEqual(expect.arrayContaining(["config.ts", "core.ts", "facts.ts", "flag-run.ts", "flags.ts", "message-run.ts", "run.ts", "tools.ts"]));
  });

  it.each(all.map((f) => [f.file, f.text]))("%s does not import approval, admin, login or message code", (_file, text) => {
    const imports = [...text.matchAll(/from "([^"]+)"/g)].map((m) => m[1]);
    for (const path of imports) {
      expect(path, `forbidden import ${path}`).not.toMatch(/school\/plans$|teacher-records|admin-school|admin-users|admin-tx|auth\/|dal$|users\/|messages/);
    }
  });

  it.each(all.map((f) => [f.file, f.text]))("%s never deletes, and never writes an approval or touches people, classes or lessons", (_file, text) => {
    expect(text).not.toMatch(/\.(delete|deleteMany)\(/);
    expect(text).not.toMatch(/\$executeRawUnsafe|\$queryRawUnsafe/);
    // Reading approved plans or "not REJECTED" is fine; WRITING a decision (inside data: { ... }) is not.
    expect(text).not.toMatch(/data: \{[^}]*status: "(APPROVED|REJECTED)"|decidedById|decidedAt/);
    expect(text).not.toMatch(/\.(user|student|class|lesson|attendance|mistake|studentGuardian|classTeacher|session)\.(create|update|upsert|delete)/);
  });

  it("the only plan the agent creates is PENDING", () => {
    const creates = all.flatMap((f) => [...f.text.matchAll(/plan\.create\(\{ data: \{([^}]*)\}/g)].map((m) => m[1]));
    expect(creates).toHaveLength(1);
    expect(creates[0]).toContain('status: "PENDING"');
  });

  it("the only message the agent creates is PENDING, and the only flags it creates are OPEN", () => {
    const messages = all.flatMap((f) => [...f.text.matchAll(/message\.create\(\{ data: \{([^}]*)\}/g)].map((m) => m[1]));
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain('status: "PENDING"');
    const flags = all.flatMap((f) => [...f.text.matchAll(/studentFlag\.createMany\(\{ data: [^]*?\}\)\), skipDuplicates/g)]);
    expect(flags).toHaveLength(1);
    expect(flags[0][0]).toContain('status: "OPEN"');
  });

  it("the agent never updates a message, a plan or a flag (it only creates drafts)", () => {
    for (const { file, text } of all) expect(text, file).not.toMatch(/\.(message|plan|planItem|studentFlag)\.(update|updateMany|upsert)\(/);
  });

  it("the agent reads ratings as numbers only: it selects no note and no sharing choice", () => {
    const users = all.filter((f) => /studentEvaluation/.test(f.text));
    expect(users.map((f) => f.file)).toEqual(["facts.ts"]);
    expect(users[0].text).toContain("select: { period: true, periodStart: true, behaviorRating: true, performanceRating: true }");
    for (const { file, text } of all) {
      const code = text.replace(/\/\/.*$/gm, ""); // comments may talk about notes; code may not use them
      // A field called note: `.note`, `note:` or a shorthand `{ note }`. (The English word in a prompt is fine.)
      expect(code, file).not.toMatch(/\.note\b|\bnote\s*[:,}]|shareWithParent|share_with_parent/);
    }
  });

  it("the API key is read only in config.ts, and never logged", () => {
    for (const { file, text } of all) {
      if (file !== "config.ts") expect(text, file).not.toMatch(/ANTHROPIC_API_KEY/);
      expect(text, file).not.toMatch(/console\.(log|error|warn)/);
    }
  });
});
