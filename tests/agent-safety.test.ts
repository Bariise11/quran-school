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
    expect(files).toEqual(expect.arrayContaining(["config.ts", "facts.ts", "run.ts", "tools.ts"]));
  });

  it.each(all.map((f) => [f.file, f.text]))("%s does not import approval, admin, login or message code", (_file, text) => {
    const imports = [...text.matchAll(/from "([^"]+)"/g)].map((m) => m[1]);
    for (const path of imports) {
      expect(path, `forbidden import ${path}`).not.toMatch(/school\/plans$|teacher-records|admin-school|admin-users|admin-tx|auth\/|dal$|users\/|messages/);
    }
  });

  it.each(all.map((f) => [f.file, f.text]))("%s never deletes, and never writes an approval or a message", (_file, text) => {
    expect(text).not.toMatch(/\.(delete|deleteMany)\(/);
    expect(text).not.toMatch(/\$executeRawUnsafe|\$queryRawUnsafe/);
    // Reading "not REJECTED" is fine; WRITING a decision is not.
    expect(text).not.toMatch(/status: "(APPROVED|REJECTED)"|decidedById|decidedAt/);
    expect(text).not.toMatch(/prisma\.message|tx\.message|\.(user|student|class|lesson|attendance|mistake|studentGuardian|classTeacher|session)\.(create|update|upsert|delete)/);
  });

  it("the only plan the agent creates is PENDING", () => {
    const creates = all.flatMap((f) => [...f.text.matchAll(/plan\.create\(\{ data: \{([^}]*)\}/g)].map((m) => m[1]));
    expect(creates).toHaveLength(1);
    expect(creates[0]).toContain('status: "PENDING"');
  });

  it("the API key is read only in config.ts, and never logged", () => {
    for (const { file, text } of all) {
      if (file !== "config.ts") expect(text, file).not.toMatch(/ANTHROPIC_API_KEY/);
      expect(text, file).not.toMatch(/console\.(log|error|warn)/);
    }
  });
});
