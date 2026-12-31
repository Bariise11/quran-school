import { afterAll, beforeEach, describe, expect, it } from "vitest";
import type { Role, UserStatus } from "@/generated/prisma/enums";
import { prisma } from "@/lib/prisma";
import { verifyPassword } from "@/lib/auth/password";
import { createSession, getSessionUser } from "@/lib/auth/session";
import {
  STATUS_RULES,
  changeUserStatus,
  countUsersByStatus,
  createUserByAdmin,
  getUserForAdmin,
  listUsers,
  updateUserDetails,
  type StatusAction,
} from "@/lib/users/admin-users";
import { createTestUser, disconnect, resetDatabase } from "./helpers/db";

const T0 = new Date("2026-01-01T08:00:00.000Z");
const PASSWORD = "correct horse battery";

const newUser = (over: Record<string, unknown> = {}) => ({
  name: "Bilal Hassan",
  email: "bilal@example.com",
  phone: "",
  role: "TEACHER",
  password: PASSWORD,
  confirmPassword: PASSWORD,
  ...over,
});

beforeEach(resetDatabase);
afterAll(disconnect);

const admin = () => createTestUser({ role: "ADMIN" });
const statusOf = async (id: number) => (await prisma.user.findUniqueOrThrow({ where: { id } })).status;
const auditActions = async () => (await prisma.auditLog.findMany({ orderBy: { id: "asc" } })).map((e) => e.action);

describe("only an active administrator can do anything", () => {
  it.each<[string, Role, UserStatus]>([
    ["a teacher", "TEACHER", "ACTIVE"],
    ["a parent", "PARENT", "ACTIVE"],
    ["a suspended admin", "ADMIN", "SUSPENDED"],
    ["a removed admin", "ADMIN", "REMOVED"],
  ])("refuses %s, for every operation, and changes nothing", async (_name, role, status) => {
    const actor = await createTestUser({ role, status });
    const target = await createTestUser({ role: "PARENT", status: "PENDING", email: "target@example.com" });

    const results = [
      await createUserByAdmin(actor.id, newUser()),
      await updateUserDetails(actor.id, target.id, { name: "Changed Name", email: "x@example.com", phone: "" }),
      await changeUserStatus(actor.id, target.id, "approve", ""),
    ];

    for (const result of results) expect(result).toMatchObject({ ok: false, reason: "not_allowed" });
    expect(await statusOf(target.id)).toBe("PENDING");
    expect(await prisma.user.count()).toBe(2);
    expect(await prisma.auditLog.count()).toBe(0);
  });

  it("refuses an actor id that does not exist", async () => {
    expect(await createUserByAdmin(99999, newUser())).toMatchObject({ ok: false, reason: "not_allowed" });
  });
});

describe("adding a user", () => {
  it("creates an ACTIVE account with a working password, and records who made it", async () => {
    const actor = await admin();

    const result = await createUserByAdmin(actor.id, newUser({ role: "PARENT", phone: "+254 711 222333" }), "203.0.113.9", T0);

    expect(result).toMatchObject({ ok: true });
    const user = await prisma.user.findUniqueOrThrow({ where: { email: "bilal@example.com" } });
    expect(user).toMatchObject({ fullName: "Bilal Hassan", role: "PARENT", status: "ACTIVE", phone: "+254 711 222333", statusChangedById: actor.id });
    expect(await verifyPassword(PASSWORD, user.passwordHash)).toBe(true);
  });

  it("can create another administrator", async () => {
    const actor = await admin();
    await createUserByAdmin(actor.id, newUser({ role: "ADMIN" }));
    expect(await prisma.user.count({ where: { role: "ADMIN", status: "ACTIVE" } })).toBe(2);
  });

  it("writes the audit entry with the actor, the new id and the IP, and no personal data", async () => {
    const actor = await admin();
    const result = await createUserByAdmin(actor.id, newUser({ name: "Distinctive Name", email: "distinctive@example.com" }), "203.0.113.9");

    const entries = await prisma.auditLog.findMany();
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ actorId: actor.id, action: "USER_CREATED", entityType: "user", entityId: String(result.ok && result.userId), ipAddress: "203.0.113.9" });
    const text = JSON.stringify(entries);
    for (const secret of ["Distinctive Name", "distinctive@example.com", PASSWORD]) expect(text).not.toContain(secret);
  });

  it("refuses an email that is already used (in any spelling) and creates nothing", async () => {
    const actor = await admin();
    await createUserByAdmin(actor.id, newUser());

    const again = await createUserByAdmin(actor.id, newUser({ email: "  BILAL@example.com " }));

    expect(again).toMatchObject({ ok: false, reason: "email_taken" });
    expect(await prisma.user.count()).toBe(2);
    expect(await auditActions()).toEqual(["USER_CREATED"]);
  });

  it.each([
    ["a role that does not exist", { role: "OWNER" }, "role"],
    ["a short password", { password: "short", confirmPassword: "short" }, "password"],
    ["passwords that differ", { confirmPassword: "different password here" }, "confirmPassword"],
    ["a bad email", { email: "nope" }, "email"],
    ["no name", { name: "" }, "name"],
  ])("refuses %s", async (_name, overrides, field) => {
    const actor = await admin();
    const result = await createUserByAdmin(actor.id, newUser(overrides));
    expect(result.ok === false && result.reason === "invalid_input" && result.fieldErrors[field]).toBeTruthy();
    expect(await prisma.user.count()).toBe(1);
  });
});

describe("editing details", () => {
  it("saves name, email and phone, and the audit entry lists the FIELD NAMES only", async () => {
    const actor = await admin();
    const target = await createTestUser({ email: "old@example.com", fullName: "Old Name" });

    const result = await updateUserDetails(actor.id, target.id, { name: "Brand New Name", email: "Brand.New@Example.com", phone: "0700 111 222" }, "203.0.113.9");

    expect(result).toEqual({ ok: true, changed: ["name", "email", "phone"] });
    expect(await prisma.user.findUniqueOrThrow({ where: { id: target.id } })).toMatchObject({ fullName: "Brand New Name", email: "brand.new@example.com", phone: "0700 111 222" });
    const [entry] = await prisma.auditLog.findMany();
    expect(entry).toMatchObject({ actorId: actor.id, action: "USER_UPDATED", entityId: String(target.id), details: { fields: ["name", "email", "phone"] } });
    for (const secret of ["Brand New Name", "brand.new@example.com", "0700 111 222"]) expect(JSON.stringify(entry)).not.toContain(secret);
  });

  it("saving without a change writes no audit entry", async () => {
    const actor = await admin();
    const target = await createTestUser({ email: "same@example.com", fullName: "Same Name" });
    const result = await updateUserDetails(actor.id, target.id, { name: "Same Name", email: "same@example.com", phone: "" });
    expect(result).toEqual({ ok: true, changed: [] });
    expect(await prisma.auditLog.count()).toBe(0);
  });

  it("refuses an email another account uses, and keeps the old details", async () => {
    const actor = await admin();
    await createTestUser({ email: "taken@example.com" });
    const target = await createTestUser({ email: "mine@example.com", fullName: "My Name" });

    const result = await updateUserDetails(actor.id, target.id, { name: "Other Name", email: "taken@example.com", phone: "" });

    expect(result).toMatchObject({ ok: false, reason: "email_taken" });
    expect(await prisma.user.findUniqueOrThrow({ where: { id: target.id } })).toMatchObject({ email: "mine@example.com", fullName: "My Name" });
  });

  it("can not change the role, even if a role is sent", async () => {
    const actor = await admin();
    const target = await createTestUser({ role: "PARENT", email: "p@example.com" });
    await updateUserDetails(actor.id, target.id, { name: "Parent Person", email: "p@example.com", phone: "", role: "ADMIN" } as never);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: target.id } })).role).toBe("PARENT");
  });

  it("reports an account that does not exist, and bad input", async () => {
    const actor = await admin();
    expect(await updateUserDetails(actor.id, 99999, { name: "Valid Name", email: "v@example.com", phone: "" })).toMatchObject({ ok: false, reason: "not_found" });
    expect(await updateUserDetails(actor.id, actor.id, { name: "", email: "bad", phone: "x" })).toMatchObject({ ok: false, reason: "invalid_input" });
  });

  it("an admin may edit their own details", async () => {
    const actor = await admin();
    expect(await updateUserDetails(actor.id, actor.id, { name: "Renamed Admin", email: actor.email, phone: "" })).toMatchObject({ ok: true });
  });
});

describe("approve, reject, suspend, remove, reactivate", () => {
  const ALL: UserStatus[] = ["PENDING", "ACTIVE", "SUSPENDED", "REMOVED"];
  const cases = (Object.keys(STATUS_RULES) as StatusAction[]).flatMap((action) => ALL.map((from) => [action, from] as const));

  it.each(cases)("%s on a %s account", async (action, from) => {
    const actor = await admin();
    const target = await createTestUser({ role: "PARENT", status: from, email: "t@example.com" });
    const rule = STATUS_RULES[action];
    const allowed = (rule.from as readonly UserStatus[]).includes(from);

    const result = await changeUserStatus(actor.id, target.id, action, "a good reason", null, T0);

    if (allowed) {
      expect(result).toEqual({ ok: true, status: rule.to });
      expect(await statusOf(target.id)).toBe(rule.to);
    } else {
      expect(result).toMatchObject({ ok: false, reason: "invalid_transition" });
      expect(await statusOf(target.id)).toBe(from);
      expect(await prisma.auditLog.count()).toBe(0);
    }
  });

  it("records who, when and why, and the audit entry says what changed", async () => {
    const actor = await admin();
    const target = await createTestUser({ role: "TEACHER" });

    await changeUserStatus(actor.id, target.id, "suspend", "  Leave of absence  ", "203.0.113.9", T0);

    expect(await prisma.user.findUniqueOrThrow({ where: { id: target.id } })).toMatchObject({
      status: "SUSPENDED",
      statusReason: "Leave of absence",
      statusChangedAt: T0,
      statusChangedById: actor.id,
    });
    const [entry] = await prisma.auditLog.findMany();
    expect(entry).toMatchObject({
      actorId: actor.id,
      action: "USER_SUSPENDED",
      entityType: "user",
      entityId: String(target.id),
      ipAddress: "203.0.113.9",
      details: { from: "ACTIVE", to: "SUSPENDED", reason: "Leave of absence" },
    });
  });

  it("writes one audit entry per action, named after it", async () => {
    const actor = await admin();
    const a = await createTestUser({ status: "PENDING", role: "PARENT", email: "a@example.com" });
    const b = await createTestUser({ status: "PENDING", role: "PARENT", email: "b@example.com" });
    await changeUserStatus(actor.id, a.id, "approve", "");
    await changeUserStatus(actor.id, b.id, "reject", "not a parent here");
    await changeUserStatus(actor.id, a.id, "suspend", "reason one");
    await changeUserStatus(actor.id, a.id, "reactivate", "");
    await changeUserStatus(actor.id, a.id, "remove", "reason two");

    expect(await auditActions()).toEqual(["USER_APPROVED", "USER_REJECTED", "USER_SUSPENDED", "USER_REACTIVATED", "USER_REMOVED"]);
  });

  it.each(["suspend", "remove", "reject"] as const)("%s needs a reason of at least 3 characters", async (action) => {
    const actor = await admin();
    const target = await createTestUser({ status: action === "reject" ? "PENDING" : "ACTIVE" });

    for (const reason of ["", "  ", "ab", undefined, null, 42]) {
      const result = await changeUserStatus(actor.id, target.id, action, reason);
      expect(result).toMatchObject({ ok: false, reason: "invalid_input" });
      expect(result.ok === false && result.reason === "invalid_input" && result.fieldErrors.reason).toBeTruthy();
    }
    expect(await statusOf(target.id)).toBe(action === "reject" ? "PENDING" : "ACTIVE");
    expect(await prisma.auditLog.count()).toBe(0);
  });

  it("a reason longer than 500 characters is refused", async () => {
    const actor = await admin();
    const target = await createTestUser();
    expect(await changeUserStatus(actor.id, target.id, "suspend", "x".repeat(501))).toMatchObject({ ok: false, reason: "invalid_input" });
  });

  it("approve and reactivate need no reason, and reactivating clears the old reason", async () => {
    const actor = await admin();
    const target = await createTestUser({ status: "SUSPENDED" });
    expect(await changeUserStatus(actor.id, target.id, "reactivate", undefined)).toMatchObject({ ok: true });
    expect((await prisma.user.findUniqueOrThrow({ where: { id: target.id } })).statusReason).toBeNull();
  });

  it("reports an account that does not exist", async () => {
    const actor = await admin();
    expect(await changeUserStatus(actor.id, 99999, "approve", "")).toMatchObject({ ok: false, reason: "not_found" });
  });

  it("removing keeps the account and its history (nothing is deleted)", async () => {
    const actor = await admin();
    const target = await createTestUser({ email: "keep@example.com", fullName: "Keep Me" });
    await changeUserStatus(actor.id, target.id, "remove", "left the school");
    expect(await prisma.user.findUniqueOrThrow({ where: { id: target.id } })).toMatchObject({ email: "keep@example.com", fullName: "Keep Me", status: "REMOVED" });
  });
});

describe("suspended and removed users lose their sessions at once", () => {
  async function userWithSessions() {
    const user = await createTestUser({ role: "TEACHER" });
    const laptop = await createSession(user.id, T0);
    const phone = await createSession(user.id, T0);
    return { user, laptop, phone };
  }

  it.each([
    ["suspend", "ACTIVE"],
    ["remove", "ACTIVE"],
    ["remove", "SUSPENDED"],
  ] as const)("%s on a %s account ends every session of that person and nobody else's", async (action, from) => {
    const actor = await admin();
    const bystander = await createTestUser({ email: "bystander@example.com" });
    const bystanderSession = await createSession(bystander.id, T0);
    const { user, laptop, phone } = await userWithSessions();
    if (from === "SUSPENDED") await prisma.user.update({ where: { id: user.id }, data: { status: "SUSPENDED", statusReason: "x", statusChangedAt: T0 } });
    expect(await prisma.session.count({ where: { userId: user.id } })).toBe(2); // two signed-in browsers

    await changeUserStatus(actor.id, user.id, action, "reason given", null, T0);

    expect(await prisma.session.count({ where: { userId: user.id } })).toBe(0);
    expect(await getSessionUser(laptop.token, T0)).toBeNull();
    expect(await getSessionUser(phone.token, T0)).toBeNull();
    expect(await getSessionUser(bystanderSession.token, T0)).not.toBeNull();
  });

  it("rejecting a sign-up ends sessions too (there should be none, but none may survive)", async () => {
    const actor = await admin();
    const user = await createTestUser({ status: "PENDING", role: "PARENT" });
    await prisma.session.create({ data: { userId: user.id, tokenHash: "a".repeat(64), expiresAt: new Date("2030-01-01") } });
    await changeUserStatus(actor.id, user.id, "reject", "not known to us");
    expect(await prisma.session.count({ where: { userId: user.id } })).toBe(0);
  });

  it("approve and reactivate do not touch anyone's sessions", async () => {
    const actor = await admin();
    const mine = await createSession(actor.id, T0);
    const user = await createTestUser({ status: "SUSPENDED" });
    await changeUserStatus(actor.id, user.id, "reactivate", "");
    expect(await getSessionUser(mine.token, T0)).not.toBeNull();
  });

  it("if the audit entry can not be written, the change and the session removal are undone too", async () => {
    const actor = await admin();
    const { user, laptop } = await userWithSessions();
    await prisma.$executeRawUnsafe(`CREATE FUNCTION "test_refuse_audit"() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'refused on purpose'; END; $$ LANGUAGE plpgsql`);
    await prisma.$executeRawUnsafe(`CREATE TRIGGER "test_refuse_audit" BEFORE INSERT ON "audit_logs" FOR EACH ROW EXECUTE FUNCTION "test_refuse_audit"()`);
    try {
      await expect(changeUserStatus(actor.id, user.id, "suspend", "reason given")).rejects.toThrow();
      expect(await statusOf(user.id)).toBe("ACTIVE");
      expect(await getSessionUser(laptop.token, T0)).not.toBeNull();
    } finally {
      await prisma.$executeRawUnsafe(`DROP TRIGGER "test_refuse_audit" ON "audit_logs"`);
      await prisma.$executeRawUnsafe(`DROP FUNCTION "test_refuse_audit"()`);
    }
  });
});

describe("an admin can not lock themselves out", () => {
  it.each(["suspend", "remove"] as const)("%s on their own account is refused, and nothing changes", async (action) => {
    const actor = await admin();
    const session = await createSession(actor.id, T0);

    const result = await changeUserStatus(actor.id, actor.id, action, "testing the rule");

    expect(result).toMatchObject({ ok: false, reason: "self_action" });
    expect(await statusOf(actor.id)).toBe("ACTIVE");
    expect(await getSessionUser(session.token, T0)).not.toBeNull();
    expect(await prisma.auditLog.count()).toBe(0);
  });

  it("is refused even when there are other admins", async () => {
    const actor = await admin();
    await admin();
    expect(await changeUserStatus(actor.id, actor.id, "suspend", "testing the rule")).toMatchObject({ ok: false, reason: "self_action" });
  });

  it("an admin can suspend ANOTHER admin when they are still active themselves", async () => {
    const actor = await admin();
    const other = await createTestUser({ role: "ADMIN", email: "second@example.com" });
    expect(await changeUserStatus(actor.id, other.id, "suspend", "left the school")).toMatchObject({ ok: true });
    expect(await statusOf(actor.id)).toBe("ACTIVE");
  });
});

// There must always be at least one active administrator. Two rules guarantee
// it: only an ACTIVE admin can act, and nobody can suspend or remove themselves.
describe("there is always at least one active administrator", () => {
  const activeAdmins = () => prisma.user.count({ where: { role: "ADMIN", status: "ACTIVE" } });

  it("two admins that suspend each other at the same moment: exactly one of them succeeds", async () => {
    // Without the lock in admin-users.ts both would pass the "actor is an active admin" check and both would
    // succeed, leaving nobody. Repeated, because a race does not show up every time.
    for (let round = 0; round < 8; round++) {
      await resetDatabase();
      const a = await admin();
      const b = await createTestUser({ role: "ADMIN", email: "b@example.com" });

      const [first, second] = await Promise.all([
        changeUserStatus(a.id, b.id, "suspend", "mutual suspension"),
        changeUserStatus(b.id, a.id, "suspend", "mutual suspension"),
      ]);

      expect([first.ok, second.ok].filter(Boolean)).toHaveLength(1);
      expect(await activeAdmins()).toBe(1);
      expect(await auditActions()).toEqual(["USER_SUSPENDED"]);
    }
  });

  it("holds through a long random series of actions by random actors on random admins", async () => {
    // A small seeded random generator, so a failure can be replayed.
    let seed = 20261227;
    const random = (n: number) => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed % n;
    };
    const people = [await admin(), await createTestUser({ role: "ADMIN", email: "a2@example.com" }), await createTestUser({ role: "ADMIN", email: "a3@example.com" }), await createTestUser({ role: "TEACHER", email: "t@example.com" })];
    const actions = Object.keys(STATUS_RULES) as StatusAction[];

    for (let step = 0; step < 80; step++) {
      const actor = people[random(people.length)];
      const target = people[random(people.length)];
      await changeUserStatus(actor.id, target.id, actions[random(actions.length)], "random test reason");
      expect(await activeAdmins(), `after step ${step}`).toBeGreaterThanOrEqual(1);
    }
  });

  it("a teacher can not remove the only admin", async () => {
    const only = await admin();
    const teacher = await createTestUser({ role: "TEACHER", email: "t@example.com" });
    expect(await changeUserStatus(teacher.id, only.id, "remove", "should not work")).toMatchObject({ ok: false, reason: "not_allowed" });
    expect(await activeAdmins()).toBe(1);
  });
});

describe("reading for the admin pages", () => {
  it("lists one status at a time, oldest request first for the waiting queue", async () => {
    const early = await createTestUser({ status: "PENDING", email: "early@example.com" });
    const late = await createTestUser({ status: "PENDING", email: "late@example.com" });
    await prisma.user.update({ where: { id: early.id }, data: { createdAt: new Date("2026-01-01") } });
    await prisma.user.update({ where: { id: late.id }, data: { createdAt: new Date("2026-02-01") } });
    await createTestUser({ status: "ACTIVE", email: "active@example.com" });

    expect((await listUsers("PENDING")).map((u) => u.email)).toEqual(["early@example.com", "late@example.com"]);
    expect((await listUsers("ACTIVE")).map((u) => u.email)).toEqual(["active@example.com"]);
  });

  it("searches the name and the email, ignoring capital letters, and can narrow to one role", async () => {
    await createTestUser({ status: "ACTIVE", role: "TEACHER", fullName: "Bilal Hassan", email: "bilal@example.com" });
    await createTestUser({ status: "ACTIVE", role: "PARENT", fullName: "Amina Noor", email: "amina.noor@example.com" });
    await createTestUser({ status: "ACTIVE", role: "PARENT", fullName: "Someone Else", email: "bilal.parent@example.com" });
    await createTestUser({ status: "SUSPENDED", role: "PARENT", fullName: "Amina Suspended", email: "susp@example.com" });

    expect((await listUsers("ACTIVE", { search: "AMINA" })).map((u) => u.email)).toEqual(["amina.noor@example.com"]); // the suspended Amina is in another tab
    expect((await listUsers("ACTIVE", { search: "bilal" })).map((u) => u.email).sort()).toEqual(["bilal.parent@example.com", "bilal@example.com"]); // found by name and by email
    expect((await listUsers("ACTIVE", { search: "bilal", role: "TEACHER" })).map((u) => u.email)).toEqual(["bilal@example.com"]);
    expect((await listUsers("ACTIVE", { role: "PARENT" })).map((u) => u.email).sort()).toEqual(["amina.noor@example.com", "bilal.parent@example.com"]);
    expect(await listUsers("ACTIVE", { search: "x'; DROP TABLE users; --" })).toEqual([]);
    expect(await prisma.user.count()).toBe(4);
  });

  it("never returns a password hash", async () => {
    await createTestUser({ status: "PENDING", passwordHash: "SECRET-HASH-VALUE" });
    const row = (await listUsers("PENDING"))[0];
    expect(JSON.stringify(row)).not.toContain("SECRET-HASH-VALUE");
    expect(Object.keys(row)).not.toContain("passwordHash");
    expect(JSON.stringify(await getUserForAdmin(row.id))).not.toContain("SECRET-HASH-VALUE");
  });

  it("counts every status, including those with nobody", async () => {
    await createTestUser({ status: "PENDING", email: "p@example.com" });
    await createTestUser({ status: "ACTIVE", email: "a@example.com" });
    await createTestUser({ status: "ACTIVE", email: "b@example.com" });
    expect(await countUsersByStatus()).toEqual({ PENDING: 1, ACTIVE: 2, SUSPENDED: 0, REMOVED: 0 });
  });

  it("gives the name of the admin who last changed the status", async () => {
    const actor = await createTestUser({ role: "ADMIN", fullName: "Head Admin" });
    const target = await createTestUser();
    await changeUserStatus(actor.id, target.id, "suspend", "a reason");
    expect((await getUserForAdmin(target.id))?.statusChangedBy?.fullName).toBe("Head Admin");
    expect(await getUserForAdmin(99999)).toBeNull();
  });
});
