import { splitName } from "@/lib/school/validation";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import type { Role, UserStatus } from "@/generated/prisma/enums";
import { verifyPassword } from "@/lib/auth/password";
import {
  addNewParent,
  assignTeacher,
  createClass,
  createStudent,
  linkGuardian,
  markStudentLeft,
  moveStudent,
  reactivateStudent,
  renameClass,
  setClassActive,
  unassignTeacher,
  unlinkGuardian,
  updateStudent,
} from "@/lib/school/admin-school";
import { prisma } from "@/lib/prisma";
import { createTestUser, disconnect, resetDatabase } from "./helpers/db";

const NOW = new Date("2026-06-15T10:00:00.000Z");

beforeEach(resetDatabase);
afterAll(disconnect);

const admin = () => createTestUser({ role: "ADMIN" });
const teacher = (email = "teacher@example.invalid") => createTestUser({ role: "TEACHER", email });
const parent = (email = "parent@example.invalid") => createTestUser({ role: "PARENT", email });
const makeClass = (name = "Hifz A", isActive = true) => prisma.class.create({ data: { name, isActive } });
const studentData = { firstName: "Amina", lastName: "Yusuf", gender: "FEMALE", program: "HIFZ", dateOfBirth: "2014-03-09", joinedOn: "2025-09-01" };
const makeStudent = async (classId: number, over: Record<string, unknown> = {}) =>
  prisma.student.create({ data: { fullName: "Amina Yusuf", ...splitName("Amina Yusuf"), gender: "FEMALE", program: "HIFZ", dateOfBirth: new Date("2014-03-09T00:00:00Z"), joinedOn: new Date("2025-09-01T00:00:00Z"), classId, ...over } });
const audit = async () => (await prisma.auditLog.findMany({ orderBy: { id: "asc" } })).map((e) => e.action);

describe("only an active administrator can change anything", () => {
  it.each<[string, Role, UserStatus]>([
    ["a teacher", "TEACHER", "ACTIVE"],
    ["a parent", "PARENT", "ACTIVE"],
    ["a suspended admin", "ADMIN", "SUSPENDED"],
    ["a removed admin", "ADMIN", "REMOVED"],
  ])("refuses %s for every operation and changes nothing", async (_name, role, status) => {
    const actor = await createTestUser({ role, status });
    const t = await teacher();
    const p = await parent();
    const c = await makeClass();
    const s = await makeStudent(c.id);
    const before = JSON.stringify([await prisma.class.findMany(), await prisma.student.findMany()]);

    const results = [
      await createClass(actor.id, { name: "New class" }),
      await renameClass(actor.id, c.id, { name: "Renamed" }),
      await setClassActive(actor.id, c.id, false),
      await assignTeacher(actor.id, c.id, t.id, "MAIN"),
      await unassignTeacher(actor.id, c.id, t.id),
      await createStudent(actor.id, { ...studentData, classId: c.id }, null, NOW),
      await updateStudent(actor.id, s.id, studentData, null, NOW),
      await moveStudent(actor.id, s.id, c.id),
      await markStudentLeft(actor.id, s.id, { reason: "moved away", leftOn: "" }, null, NOW),
      await reactivateStudent(actor.id, s.id),
      await linkGuardian(actor.id, s.id, p.id, { relationship: "MOTHER", isPrimary: true }),
      await unlinkGuardian(actor.id, s.id, p.id),
    ];

    for (const result of results) expect(result).toMatchObject({ ok: false, reason: "not_allowed" });
    expect(JSON.stringify([await prisma.class.findMany(), await prisma.student.findMany()])).toBe(before);
    expect(await prisma.classTeacher.count()).toBe(0);
    expect(await prisma.studentGuardian.count()).toBe(0);
    expect(await audit()).toEqual([]);
  });
});

describe("classes", () => {
  it("creates a class and records it", async () => {
    const a = await admin();
    const result = await createClass(a.id, { name: "  Hifz   A  " }, "203.0.113.9");
    expect(result.ok).toBe(true);
    expect((await prisma.class.findMany()).map((c) => [c.name, c.isActive])).toEqual([["Hifz A", true]]);
    const entry = (await prisma.auditLog.findMany())[0];
    expect(entry).toMatchObject({ actorId: a.id, action: "CLASS_CREATED", entityType: "class", ipAddress: "203.0.113.9" });
    expect(JSON.stringify(entry)).not.toContain("Hifz");
  });

  it.each([["", "Enter the class name."], ["A", "Enter the class name."], ["x".repeat(61), "too long"]])("refuses the name %j", async (name, message) => {
    const a = await admin();
    const result = await createClass(a.id, { name });
    expect(result).toMatchObject({ ok: false, reason: "invalid_input" });
    expect(JSON.stringify(result)).toContain(message);
    expect(await prisma.class.count()).toBe(0);
  });

  it("refuses a name that is already used, ignoring capital letters, and when renaming too", async () => {
    const a = await admin();
    await createClass(a.id, { name: "Hifz A" });
    expect(await createClass(a.id, { name: "hifz a" })).toMatchObject({ ok: false, reason: "duplicate" });

    const other = await makeClass("Hifz B");
    expect(await renameClass(a.id, other.id, { name: "HIFZ A" })).toMatchObject({ ok: false, reason: "duplicate" });
    expect(await prisma.class.count()).toBe(2);
  });

  it("renames a class, and keeping the same name changes and records nothing", async () => {
    const a = await admin();
    const c = await makeClass("Hifz A");
    expect(await renameClass(a.id, c.id, { name: "Hifz A" })).toEqual({ ok: true, changed: false });
    expect(await audit()).toEqual([]);

    expect(await renameClass(a.id, c.id, { name: "Hifz Alpha" })).toEqual({ ok: true, changed: true });
    expect((await prisma.class.findUniqueOrThrow({ where: { id: c.id } })).name).toBe("Hifz Alpha");
    expect(await audit()).toEqual(["CLASS_RENAMED"]);
    expect(await renameClass(a.id, 999999, { name: "Nothing" })).toMatchObject({ ok: false, reason: "not_found" });
  });

  it("deactivates an empty class, reactivates it, and refuses repeating either", async () => {
    const a = await admin();
    const c = await makeClass();
    expect(await setClassActive(a.id, c.id, true)).toMatchObject({ ok: false, reason: "invalid_transition" });
    expect((await setClassActive(a.id, c.id, false)).ok).toBe(true);
    expect((await prisma.class.findUniqueOrThrow({ where: { id: c.id } })).isActive).toBe(false);
    expect(await setClassActive(a.id, c.id, false)).toMatchObject({ ok: false, reason: "invalid_transition" });
    expect((await setClassActive(a.id, c.id, true)).ok).toBe(true);
    expect(await audit()).toEqual(["CLASS_DEACTIVATED", "CLASS_REACTIVATED"]);
  });

  it("will not deactivate a class that still has students, but does once they have left", async () => {
    const a = await admin();
    const c = await makeClass();
    const s = await makeStudent(c.id);

    const refused = await setClassActive(a.id, c.id, false);
    expect(refused).toMatchObject({ ok: false, reason: "invalid_transition" });
    expect(JSON.stringify(refused)).toContain("1 student");
    expect((await prisma.class.findUniqueOrThrow({ where: { id: c.id } })).isActive).toBe(true);

    await markStudentLeft(a.id, s.id, { reason: "moved away", leftOn: "" }, null, NOW);
    expect((await setClassActive(a.id, c.id, false)).ok).toBe(true);
  });
});

describe("assigning teachers", () => {
  it("assigns a teacher and records it", async () => {
    const a = await admin();
    const t = await teacher();
    const c = await makeClass();
    expect((await assignTeacher(a.id, c.id, t.id, "MAIN")).ok).toBe(true);
    expect((await prisma.classTeacher.findMany()).map((l) => [l.classId, l.teacherId, l.role])).toEqual([[c.id, t.id, "MAIN"]]);
    expect(await audit()).toEqual(["CLASS_TEACHER_ASSIGNED"]);
  });

  it("only accepts an active teacher account, and only for an active class", async () => {
    const a = await admin();
    const c = await makeClass();
    const inactive = await makeClass("Closed", false);
    const t = await teacher();
    const cases = [
      await assignTeacher(a.id, c.id, (await parent()).id, "MAIN"), // a parent
      await assignTeacher(a.id, c.id, (await createTestUser({ role: "ADMIN", email: "a2@example.invalid" })).id, "MAIN"), // an admin
      await assignTeacher(a.id, c.id, (await createTestUser({ role: "TEACHER", status: "SUSPENDED", email: "s@example.invalid" })).id, "MAIN"),
      await assignTeacher(a.id, c.id, (await createTestUser({ role: "TEACHER", status: "PENDING", email: "p@example.invalid" })).id, "MAIN"),
      await assignTeacher(a.id, c.id, 999999, "MAIN"),
      await assignTeacher(a.id, inactive.id, t.id, "MAIN"),
    ];
    for (const result of cases) expect(result).toMatchObject({ ok: false, reason: "invalid_target" });
    expect(await assignTeacher(a.id, 999999, t.id, "MAIN")).toMatchObject({ ok: false, reason: "not_found" });
    expect(await assignTeacher(a.id, c.id, t.id, "BOSS")).toMatchObject({ ok: false, reason: "invalid_input" });
    expect(await prisma.classTeacher.count()).toBe(0);
  });

  it("a class has one main teacher: a new main teacher turns the old one into an assistant", async () => {
    const a = await admin();
    const t1 = await teacher("t1@example.invalid");
    const t2 = await teacher("t2@example.invalid");
    const c = await makeClass();
    await assignTeacher(a.id, c.id, t1.id, "MAIN");
    await assignTeacher(a.id, c.id, t2.id, "MAIN");

    const roles = Object.fromEntries((await prisma.classTeacher.findMany()).map((l) => [l.teacherId, l.role]));
    expect(roles).toEqual({ [t1.id]: "ASSISTANT", [t2.id]: "MAIN" });
    expect((await prisma.auditLog.findMany({ orderBy: { id: "desc" }, take: 1 }))[0].details).toMatchObject({ replacedMainTeacher: true });
  });

  it("assigning someone who is already assigned changes their role instead of adding a second row", async () => {
    const a = await admin();
    const t = await teacher();
    const c = await makeClass();
    await assignTeacher(a.id, c.id, t.id, "MAIN");
    await assignTeacher(a.id, c.id, t.id, "ASSISTANT");
    expect((await prisma.classTeacher.findMany()).map((l) => l.role)).toEqual(["ASSISTANT"]);
  });

  it("unassigns a teacher, and refuses someone who is not assigned", async () => {
    const a = await admin();
    const t = await teacher();
    const c = await makeClass();
    expect(await unassignTeacher(a.id, c.id, t.id)).toMatchObject({ ok: false, reason: "not_found" });
    await assignTeacher(a.id, c.id, t.id, "MAIN");
    expect((await unassignTeacher(a.id, c.id, t.id)).ok).toBe(true);
    expect(await prisma.classTeacher.count()).toBe(0);
    expect(await audit()).toEqual(["CLASS_TEACHER_ASSIGNED", "CLASS_TEACHER_UNASSIGNED"]);
  });

  it("two admins making different teachers main at the same moment still leave exactly one main teacher", async () => {
    const a1 = await admin();
    const a2 = await createTestUser({ role: "ADMIN", email: "a2@example.invalid" });
    const t1 = await teacher("t1@example.invalid");
    const t2 = await teacher("t2@example.invalid");
    const c = await makeClass();

    const results = await Promise.all([assignTeacher(a1.id, c.id, t1.id, "MAIN"), assignTeacher(a2.id, c.id, t2.id, "MAIN")]);

    expect(results.every((r) => r.ok)).toBe(true);
    expect(await prisma.classTeacher.count({ where: { classId: c.id, role: "MAIN" } })).toBe(1);
    expect(await prisma.classTeacher.count({ where: { classId: c.id } })).toBe(2);
  });
});

describe("students", () => {
  it("adds a student to an active class and records it without personal data", async () => {
    const a = await admin();
    const c = await makeClass();
    const result = await createStudent(a.id, { ...studentData, classId: String(c.id) }, null, NOW);
    expect(result.ok).toBe(true);

    const student = await prisma.student.findFirstOrThrow();
    expect(student).toMatchObject({ fullName: "Amina Yusuf", classId: c.id, isActive: true, leftOn: null });
    expect(student.dateOfBirth?.toISOString()).toBe("2014-03-09T00:00:00.000Z");
    expect(student.joinedOn.toISOString()).toBe("2025-09-01T00:00:00.000Z");
    const entry = (await prisma.auditLog.findMany())[0];
    expect(entry).toMatchObject({ action: "STUDENT_CREATED", entityType: "student" });
    expect(JSON.stringify(entry)).not.toContain("Amina");
    expect(JSON.stringify(entry)).not.toContain("2014");
  });

  it("adds a student with no class, no date of birth and no parent, and keeps the new fields", async () => {
    const a = await admin();
    const result = await createStudent(a.id, { ...studentData, dateOfBirth: "", classId: "" }, null, NOW);
    expect(result.ok).toBe(true);
    const student = await prisma.student.findFirstOrThrow();
    expect(student).toMatchObject({ fullName: "Amina Yusuf", firstName: "Amina", lastName: "Yusuf", gender: "FEMALE", program: "HIFZ", dateOfBirth: null, classId: null });
    expect(student.admissionNo).toMatch(/^QSA-\d{4}-\d{3,}$/);
    expect(await prisma.studentGuardian.count()).toBe(0);
    expect(await prisma.guardianContact.count()).toBe(0);
  });

  it("accepts an Arabic name", async () => {
    const a = await admin();
    const c = await makeClass();
    expect((await createStudent(a.id, { ...studentData, firstName: "أمينة", lastName: "يوسف", classId: c.id }, null, NOW)).ok).toBe(true);
    expect((await prisma.student.findFirstOrThrow()).fullName).toBe("أمينة يوسف");
  });

  it.each([
    ["no first name", { firstName: "" }, "firstName"],
    ["a one-letter first name", { firstName: "A" }, "firstName"],
    ["no last name", { lastName: "" }, "lastName"],
    ["no gender", { gender: "" }, "gender"],
    ["a gender that is not on the list", { gender: "OTHER" }, "gender"],
    ["no program", { program: "" }, "program"],
    ["a program that does not exist", { program: "KARATE" }, "program"],
    ["a birth date that is not a date", { dateOfBirth: "tomorrow" }, "dateOfBirth"],
    ["a day that does not exist", { dateOfBirth: "2014-02-30" }, "dateOfBirth"],
    ["a birth date in the future", { dateOfBirth: "2030-01-01" }, "dateOfBirth"],
    ["a birth date before 1900", { dateOfBirth: "1899-12-31" }, "dateOfBirth"],
    ["a joining date in the future", { joinedOn: "2030-01-01" }, "joinedOn"],
    ["a joining date before the birth date", { dateOfBirth: "2014-03-09", joinedOn: "2014-03-08" }, "joinedOn"],
    ["a class that is not a number", { classId: "abc" }, "classId"],
  ])("refuses %s and saves nothing", async (_name, over, field) => {
    const a = await admin();
    const c = await makeClass();
    const result = await createStudent(a.id, { ...studentData, classId: c.id, ...over }, null, NOW);
    expect(result).toMatchObject({ ok: false, reason: "invalid_input" });
    if (!result.ok && result.reason === "invalid_input") expect(Object.keys(result.fieldErrors)).toContain(field);
    expect(await prisma.student.count()).toBe(0);
  });

  it("refuses a class that does not exist or is not active", async () => {
    const a = await admin();
    const closed = await makeClass("Closed", false);
    expect(await createStudent(a.id, { ...studentData, classId: closed.id }, null, NOW)).toMatchObject({ ok: false, reason: "invalid_target" });
    expect(await createStudent(a.id, { ...studentData, classId: 999999 }, null, NOW)).toMatchObject({ ok: false, reason: "invalid_target" });
    expect(await prisma.student.count()).toBe(0);
  });

  it("edits details, recording only which fields changed, and nothing when nothing changed", async () => {
    const a = await admin();
    const c = await makeClass();
    const s = await makeStudent(c.id);

    expect(await updateStudent(a.id, s.id, studentData, null, NOW)).toEqual({ ok: true, changed: [] });
    expect(await audit()).toEqual([]);

    const result = await updateStudent(a.id, s.id, { ...studentData, lastName: "Y. Hassan", joinedOn: "2025-10-01" }, null, NOW);
    expect(result).toEqual({ ok: true, changed: ["name", "enrolment date"] });
    const entry = (await prisma.auditLog.findMany())[0];
    expect(entry.details).toEqual({ fields: ["name", "enrolment date"] });
    expect(JSON.stringify(entry)).not.toContain("Hassan");
    expect(await updateStudent(a.id, 999999, studentData, null, NOW)).toMatchObject({ ok: false, reason: "not_found" });
  });

  it("will not set a joining date after the date the student left", async () => {
    const a = await admin();
    const c = await makeClass();
    const s = await makeStudent(c.id);
    await markStudentLeft(a.id, s.id, { reason: "moved away", leftOn: "2026-01-10" }, null, NOW);
    expect(await updateStudent(a.id, s.id, { ...studentData, joinedOn: "2026-02-01" }, null, NOW)).toMatchObject({ ok: false, reason: "invalid_target" });
  });

  it("moves a student to another active class, and refuses the same class, a closed class or a student who has left", async () => {
    const a = await admin();
    const c1 = await makeClass("Hifz A");
    const c2 = await makeClass("Hifz B");
    const closed = await makeClass("Closed", false);
    const s = await makeStudent(c1.id);

    expect(await moveStudent(a.id, s.id, c1.id)).toMatchObject({ ok: false, reason: "invalid_transition" });
    expect(await moveStudent(a.id, s.id, closed.id)).toMatchObject({ ok: false, reason: "invalid_target" });
    expect(await moveStudent(a.id, s.id, "")).toMatchObject({ ok: false, reason: "invalid_input" });
    expect((await moveStudent(a.id, s.id, c2.id)).ok).toBe(true);
    expect((await prisma.student.findUniqueOrThrow({ where: { id: s.id } })).classId).toBe(c2.id);
    expect((await prisma.auditLog.findMany())[0].details).toEqual({ fromClassId: c1.id, toClassId: c2.id });

    await markStudentLeft(a.id, s.id, { reason: "moved away", leftOn: "" }, null, NOW);
    expect(await moveStudent(a.id, s.id, c1.id)).toMatchObject({ ok: false, reason: "invalid_transition" });
  });

  it("marks a student as left with a reason and a date; the record and links stay", async () => {
    const a = await admin();
    const c = await makeClass();
    const p = await parent();
    const s = await makeStudent(c.id);
    await linkGuardian(a.id, s.id, p.id, { relationship: "MOTHER", isPrimary: true });

    expect((await markStudentLeft(a.id, s.id, { reason: "  family moved abroad ", leftOn: "2026-03-01" }, null, NOW)).ok).toBe(true);

    expect(await prisma.student.findUniqueOrThrow({ where: { id: s.id } })).toMatchObject({ isActive: false, leftReason: "family moved abroad" });
    expect((await prisma.student.findUniqueOrThrow({ where: { id: s.id } })).leftOn?.toISOString()).toBe("2026-03-01T00:00:00.000Z");
    expect(await prisma.studentGuardian.count()).toBe(1);
    const entry = (await prisma.auditLog.findMany({ orderBy: { id: "desc" }, take: 1 }))[0];
    expect(entry.action).toBe("STUDENT_LEFT");
    expect(JSON.stringify(entry)).not.toContain("abroad");
  });

  it("uses today when the leaving date is empty", async () => {
    const a = await admin();
    const c = await makeClass();
    const s = await makeStudent(c.id);
    await markStudentLeft(a.id, s.id, { reason: "moved away", leftOn: "" }, null, NOW);
    expect((await prisma.student.findUniqueOrThrow({ where: { id: s.id } })).leftOn?.toISOString()).toBe("2026-06-15T00:00:00.000Z");
  });

  it.each([
    ["no reason", { reason: "", leftOn: "" }, "reason"],
    ["a one-word reason that is too short", { reason: "ab", leftOn: "" }, "reason"],
    ["a leaving date in the future", { reason: "moved away", leftOn: "2030-01-01" }, "leftOn"],
    ["a leaving date that does not exist", { reason: "moved away", leftOn: "2026-13-01" }, "leftOn"],
  ])("refuses %s", async (_name, input, field) => {
    const a = await admin();
    const s = await makeStudent((await makeClass()).id);
    const result = await markStudentLeft(a.id, s.id, input, null, NOW);
    expect(result).toMatchObject({ ok: false, reason: "invalid_input" });
    if (!result.ok && result.reason === "invalid_input") expect(Object.keys(result.fieldErrors)).toContain(field);
    expect((await prisma.student.findUniqueOrThrow({ where: { id: s.id } })).isActive).toBe(true);
  });

  it("refuses a leaving date before the joining date, and leaving twice", async () => {
    const a = await admin();
    const s = await makeStudent((await makeClass()).id);
    expect(await markStudentLeft(a.id, s.id, { reason: "moved away", leftOn: "2025-08-31" }, null, NOW)).toMatchObject({ ok: false, reason: "invalid_target" });
    expect((await markStudentLeft(a.id, s.id, { reason: "moved away", leftOn: "" }, null, NOW)).ok).toBe(true);
    expect(await markStudentLeft(a.id, s.id, { reason: "moved away", leftOn: "" }, null, NOW)).toMatchObject({ ok: false, reason: "invalid_transition" });
    expect(await markStudentLeft(a.id, 999999, { reason: "moved away", leftOn: "" }, null, NOW)).toMatchObject({ ok: false, reason: "not_found" });
  });

  it("reactivates a student, clearing the leaving date and reason, only if the class is active", async () => {
    const a = await admin();
    const c = await makeClass();
    const s = await makeStudent(c.id);
    expect(await reactivateStudent(a.id, s.id)).toMatchObject({ ok: false, reason: "invalid_transition" });

    await markStudentLeft(a.id, s.id, { reason: "moved away", leftOn: "" }, null, NOW);
    await setClassActive(a.id, c.id, false);
    expect(await reactivateStudent(a.id, s.id)).toMatchObject({ ok: false, reason: "invalid_target" });

    await setClassActive(a.id, c.id, true);
    expect((await reactivateStudent(a.id, s.id)).ok).toBe(true);
    expect(await prisma.student.findUniqueOrThrow({ where: { id: s.id } })).toMatchObject({ isActive: true, leftOn: null, leftReason: null });
  });
});

describe("adding a student together with a parent", () => {
  const newParent = {
    mode: "new" as const,
    parentName: "Fatima Yusuf",
    parentEmail: "Fatima@Example.invalid",
    parentPhone: "+252 61 555 0100",
    relationship: "MOTHER",
    parentPassword: "a long password 123",
    parentConfirmPassword: "a long password 123",
  };

  it("creates the student, a signed-in-ready parent account and the main-contact link together", async () => {
    const a = await admin();
    const c = await makeClass();
    const result = await createStudent(a.id, { ...studentData, classId: c.id, parent: newParent }, null, NOW);
    expect(result.ok).toBe(true);

    const account = await prisma.user.findFirstOrThrow({ where: { role: "PARENT" } });
    expect(account).toMatchObject({ fullName: "Fatima Yusuf", email: "fatima@example.invalid", phone: "+252 61 555 0100", status: "ACTIVE" });
    expect(await verifyPassword("a long password 123", account.passwordHash)).toBe(true);
    expect(account.passwordHash).not.toContain("long password");
    const link = await prisma.studentGuardian.findFirstOrThrow();
    expect(link).toMatchObject({ parentId: account.id, relationship: "MOTHER", isPrimary: true });
    expect(await audit()).toEqual(["STUDENT_CREATED", "USER_CREATED", "GUARDIAN_LINKED"]);
    expect(JSON.stringify(await prisma.auditLog.findMany())).not.toContain("Fatima");
    expect(JSON.stringify(await prisma.auditLog.findMany())).not.toContain("long password");
  });

  it("saves a parent without an email as a contact: no account is made, and the audit trail holds no personal data", async () => {
    const a = await admin();
    const c = await makeClass();
    const result = await createStudent(a.id, { ...studentData, classId: c.id, parent: { ...newParent, parentEmail: "  ", parentPassword: "", parentConfirmPassword: "" } }, null, NOW);
    expect(result.ok).toBe(true);

    expect(await prisma.user.count({ where: { role: "PARENT" } })).toBe(0);
    expect(await prisma.studentGuardian.count()).toBe(0);
    expect(await prisma.guardianContact.findFirstOrThrow()).toMatchObject({ fullName: "Fatima Yusuf", phone: "+252 61 555 0100", relationship: "MOTHER", isPrimary: true });
    expect(await audit()).toEqual(["STUDENT_CREATED", "GUARDIAN_CONTACT_ADDED"]);
    const trail = JSON.stringify(await prisma.auditLog.findMany());
    expect(trail).not.toContain("Fatima");
    expect(trail).not.toContain("555");
  });

  it("needs the phone for a parent, with or without an email", async () => {
    const a = await admin();
    const c = await makeClass();
    for (const parentEmail of ["", newParent.parentEmail]) {
      const result = await createStudent(a.id, { ...studentData, classId: c.id, parent: { ...newParent, parentEmail, parentPhone: "" } }, null, NOW);
      if (result.ok || result.reason !== "invalid_input") throw new Error("expected invalid input");
      expect(Object.keys(result.fieldErrors)).toContain("parentPhone");
    }
    expect(await prisma.student.count()).toBe(0);
  });

  it("makes only the first parent the main contact, whether they are an account or a contact", async () => {
    const a = await admin();
    const s = await makeStudent((await makeClass()).id);
    expect((await addNewParent(a.id, s.id, { ...newParent, parentEmail: "" }, null, NOW)).ok).toBe(true);
    expect((await addNewParent(a.id, s.id, { ...newParent, parentName: "Yusuf Ali", relationship: "FATHER" }, null, NOW)).ok).toBe(true);
    expect((await prisma.guardianContact.findMany()).map((g) => [g.relationship, g.isPrimary])).toEqual([["MOTHER", true]]);
    expect((await prisma.studentGuardian.findMany()).map((g) => [g.relationship, g.isPrimary])).toEqual([["FATHER", false]]);
  });

  it("links a parent account that already exists", async () => {
    const a = await admin();
    const p = await parent();
    const c = await makeClass();
    const result = await createStudent(a.id, { ...studentData, classId: c.id, parent: { mode: "existing", parentId: String(p.id), relationship: "FATHER" } }, null, NOW);
    expect(result.ok).toBe(true);
    expect(await prisma.studentGuardian.findFirstOrThrow()).toMatchObject({ parentId: p.id, relationship: "FATHER", isPrimary: true });
    expect(await prisma.user.count({ where: { role: "PARENT" } })).toBe(1);
  });

  it("adds only the student when no parent is given", async () => {
    const a = await admin();
    const c = await makeClass();
    expect((await createStudent(a.id, { ...studentData, classId: c.id, parent: { mode: "none" } }, null, NOW)).ok).toBe(true);
    expect(await prisma.studentGuardian.count()).toBe(0);
    expect(await prisma.user.count({ where: { role: "PARENT" } })).toBe(0);
  });

  it.each([
    ["no parent name", { parentName: "" }, "parentName"],
    ["an email that is not an email", { parentEmail: "not-an-email" }, "parentEmail"],
    ["a phone with letters", { parentPhone: "call me" }, "parentPhone"],
    ["a short password", { parentPassword: "short", parentConfirmPassword: "short" }, "parentPassword"],
    ["two different passwords", { parentConfirmPassword: "something else 123" }, "parentConfirmPassword"],
    ["no relationship", { relationship: "" }, "relationship"],
  ])("refuses %s and saves neither the student nor the parent", async (_name, over, field) => {
    const a = await admin();
    const c = await makeClass();
    const result = await createStudent(a.id, { ...studentData, classId: c.id, parent: { ...newParent, ...over } }, null, NOW);
    expect(result).toMatchObject({ ok: false, reason: "invalid_input" });
    if (!result.ok && result.reason === "invalid_input") expect(Object.keys(result.fieldErrors)).toContain(field);
    expect(await prisma.student.count()).toBe(0);
    expect(await prisma.user.count({ where: { role: "PARENT" } })).toBe(0);
  });

  it("shows the student's mistakes and the parent's mistakes together", async () => {
    const a = await admin();
    const c = await makeClass();
    const result = await createStudent(a.id, { ...studentData, firstName: "", classId: c.id, parent: { ...newParent, parentName: "" } }, null, NOW);
    if (result.ok || result.reason !== "invalid_input") throw new Error("expected invalid input");
    expect(Object.keys(result.fieldErrors).sort()).toEqual(["firstName", "parentName"]);
  });

  it("refuses an email another account uses, shows it under the email field, and saves nothing", async () => {
    const a = await admin();
    await parent("fatima@example.invalid");
    const c = await makeClass();
    const result = await createStudent(a.id, { ...studentData, classId: c.id, parent: newParent }, null, NOW);
    expect(result).toMatchObject({ ok: false, reason: "invalid_input", fieldErrors: { parentEmail: [expect.stringContaining("already uses")] } });
    expect(await prisma.student.count()).toBe(0);
  });

  it("refuses an existing account that is not an active parent, and saves nothing", async () => {
    const a = await admin();
    const t = await teacher();
    const c = await makeClass();
    const result = await createStudent(a.id, { ...studentData, classId: c.id, parent: { mode: "existing", parentId: t.id, relationship: "MOTHER" } }, null, NOW);
    expect(result).toMatchObject({ ok: false, reason: "invalid_input", fieldErrors: { parentId: expect.any(Array) } });
    expect(await prisma.student.count()).toBe(0);
    expect(await prisma.studentGuardian.count()).toBe(0);
  });

  it("adds a new parent to a student who already has one, without taking over the main contact", async () => {
    const a = await admin();
    const first = await parent();
    const s = await makeStudent((await makeClass()).id);
    await linkGuardian(a.id, s.id, first.id, { relationship: "MOTHER", isPrimary: true });
    const result = await addNewParent(a.id, s.id, { ...newParent, relationship: "FATHER", parentEmail: "father@example.invalid" }, null, NOW);
    expect(result.ok).toBe(true);
    const links = await prisma.studentGuardian.findMany({ orderBy: { createdAt: "asc" } });
    expect(links.map((l) => [l.relationship, l.isPrimary])).toEqual([["MOTHER", true], ["FATHER", false]]);
  });

  it("refuses to add a parent to a student that does not exist, and only for an administrator", async () => {
    const a = await admin();
    expect(await addNewParent(a.id, 999999, newParent, null, NOW)).toMatchObject({ ok: false, reason: "not_found" });
    const t = await teacher();
    const s = await makeStudent((await makeClass()).id);
    expect(await addNewParent(t.id, s.id, newParent, null, NOW)).toMatchObject({ ok: false, reason: "not_allowed" });
    expect(await prisma.user.count({ where: { role: "PARENT" } })).toBe(0);
  });
});

describe("parent-child links", () => {
  async function setup() {
    const a = await admin();
    const s = await makeStudent((await makeClass()).id);
    return { a, s };
  }
  const links = async () => (await prisma.studentGuardian.findMany({ orderBy: { parentId: "asc" } })).map((l) => ({ parent: l.parentId, relationship: l.relationship, primary: l.isPrimary }));

  it("links a parent, and the first parent becomes the primary contact", async () => {
    const { a, s } = await setup();
    const p = await parent();
    expect((await linkGuardian(a.id, s.id, p.id, { relationship: "FATHER", isPrimary: false })).ok).toBe(true);
    expect(await links()).toEqual([{ parent: p.id, relationship: "FATHER", primary: true }]);
    expect(await audit()).toEqual(["GUARDIAN_LINKED"]);
  });

  it("a second parent is not primary unless asked, and a new primary steps the old one down", async () => {
    const { a, s } = await setup();
    const p1 = await parent("p1@example.invalid");
    const p2 = await parent("p2@example.invalid");
    await linkGuardian(a.id, s.id, p1.id, { relationship: "MOTHER", isPrimary: false });
    await linkGuardian(a.id, s.id, p2.id, { relationship: "FATHER", isPrimary: false });
    expect(await links()).toEqual([
      { parent: p1.id, relationship: "MOTHER", primary: true },
      { parent: p2.id, relationship: "FATHER", primary: false },
    ]);

    await linkGuardian(a.id, s.id, p2.id, { relationship: "FATHER", isPrimary: true });
    expect(await links()).toEqual([
      { parent: p1.id, relationship: "MOTHER", primary: false },
      { parent: p2.id, relationship: "FATHER", primary: true },
    ]);
    expect(await audit()).toEqual(["GUARDIAN_LINKED", "GUARDIAN_LINKED", "GUARDIAN_LINK_CHANGED"]);
  });

  it("one parent can have several children", async () => {
    const { a, s } = await setup();
    const sibling = await makeStudent((await prisma.class.findFirstOrThrow()).id, { fullName: "Bilal Yusuf" });
    const p = await parent();
    await linkGuardian(a.id, s.id, p.id, { relationship: "MOTHER", isPrimary: false });
    await linkGuardian(a.id, sibling.id, p.id, { relationship: "MOTHER", isPrimary: false });
    expect(await prisma.studentGuardian.count({ where: { parentId: p.id } })).toBe(2);
  });

  it("only accepts an active parent account and a real student and relationship", async () => {
    const { a, s } = await setup();
    const results = [
      await linkGuardian(a.id, s.id, (await teacher()).id, { relationship: "MOTHER", isPrimary: false }),
      await linkGuardian(a.id, s.id, (await createTestUser({ role: "PARENT", status: "SUSPENDED", email: "s@example.invalid" })).id, { relationship: "MOTHER", isPrimary: false }),
      await linkGuardian(a.id, s.id, (await createTestUser({ role: "PARENT", status: "PENDING", email: "p@example.invalid" })).id, { relationship: "MOTHER", isPrimary: false }),
      await linkGuardian(a.id, s.id, 999999, { relationship: "MOTHER", isPrimary: false }),
    ];
    for (const result of results) expect(result).toMatchObject({ ok: false, reason: "invalid_target" });
    const p = await parent("ok@example.invalid");
    expect(await linkGuardian(a.id, 999999, p.id, { relationship: "MOTHER", isPrimary: false })).toMatchObject({ ok: false, reason: "not_found" });
    expect(await linkGuardian(a.id, s.id, p.id, { relationship: "COUSIN", isPrimary: false })).toMatchObject({ ok: false, reason: "invalid_input" });
    expect(await prisma.studentGuardian.count()).toBe(0);
  });

  it("unlinks a parent, and refuses a parent who is not linked", async () => {
    const { a, s } = await setup();
    const p = await parent();
    expect(await unlinkGuardian(a.id, s.id, p.id)).toMatchObject({ ok: false, reason: "not_found" });
    await linkGuardian(a.id, s.id, p.id, { relationship: "MOTHER", isPrimary: true });
    expect((await unlinkGuardian(a.id, s.id, p.id)).ok).toBe(true);
    expect(await prisma.studentGuardian.count()).toBe(0);
    expect(await prisma.user.count({ where: { id: p.id } })).toBe(1);
    expect(await audit()).toEqual(["GUARDIAN_LINKED", "GUARDIAN_UNLINKED"]);
  });

  it("two admins making different parents primary at the same moment still leave one primary contact", async () => {
    const { a, s } = await setup();
    const a2 = await createTestUser({ role: "ADMIN", email: "a2@example.invalid" });
    const p1 = await parent("p1@example.invalid");
    const p2 = await parent("p2@example.invalid");

    const results = await Promise.all([linkGuardian(a.id, s.id, p1.id, { relationship: "MOTHER", isPrimary: true }), linkGuardian(a2.id, s.id, p2.id, { relationship: "FATHER", isPrimary: true })]);

    expect(results.every((r) => r.ok)).toBe(true);
    expect(await prisma.studentGuardian.count({ where: { studentId: s.id, isPrimary: true } })).toBe(1);
  });
});
