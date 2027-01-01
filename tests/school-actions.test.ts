import { splitName } from "@/lib/school/validation";
import { cookies, headers } from "next/headers";
import { io } from "next/cache";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { assignTeacherAction, classActiveAction, createClassAction, renameClassAction, unassignTeacherAction } from "@/app/admin/classes/actions";
import { addNewParentAction, createStudentAction, leaveStudentAction, linkGuardianAction, moveStudentAction, reactivateStudentAction, unlinkGuardianAction, updateStudentAction } from "@/app/admin/students/actions";
import { createSession } from "@/lib/auth/session";
import { prisma } from "@/lib/prisma";
import type { Role } from "@/generated/prisma/enums";
import { createTestUser, disconnect, resetDatabase } from "./helpers/db";

// Only the Next.js pieces are replaced. The database and all our code are real.
vi.mock("server-only", () => ({}));
vi.mock("react", async (importOriginal) => ({ ...(await importOriginal<typeof import("react")>()), cache: <T,>(fn: T) => fn }));
vi.mock("next/headers", () => ({ cookies: vi.fn(), headers: vi.fn() }));
vi.mock("next/cache", () => ({ io: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  }),
  notFound: vi.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
}));

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
};

function sendCookie(token: string | undefined) {
  vi.mocked(cookies).mockResolvedValue({ get: (name: string) => (token && name === "session" ? { name, value: token } : undefined) } as never);
}
async function signInAs(role: Role) {
  const user = await createTestUser({ role, email: `${role.toLowerCase()}@example.com` });
  sendCookie((await createSession(user.id, new Date())).token);
  return user;
}

beforeEach(async () => {
  await resetDatabase();
  vi.clearAllMocks();
  vi.mocked(io).mockResolvedValue(undefined);
  vi.mocked(headers).mockResolvedValue(new Headers() as never);
  delete process.env.TRUST_PROXY_HEADERS;
  sendCookie(undefined);
});
afterAll(disconnect);

const studentFields = { firstName: "Amina", lastName: "Yusuf", gender: "FEMALE", program: "HIFZ", dateOfBirth: "2014-03-09", joinedOn: "2025-09-01" };

async function world() {
  const c = await prisma.class.create({ data: { name: "Hifz A" } });
  const spare = await prisma.class.create({ data: { name: "Hifz B" } });
  const t = await createTestUser({ role: "TEACHER", email: "t@example.invalid" });
  const p = await createTestUser({ role: "PARENT", email: "p@example.invalid" });
  const s = await prisma.student.create({ data: { fullName: "Amina Yusuf", ...splitName("Amina Yusuf"), dateOfBirth: new Date("2014-03-09"), joinedOn: new Date("2025-09-01"), classId: c.id } });
  return { c, spare, t, p, s };
}

describe("every class and student action checks for an administrator itself, before doing anything", () => {
  async function everyAction() {
    const { c, spare, t, p, s } = await world();
    const ids = { classId: String(c.id), studentId: String(s.id), teacherId: String(t.id), parentId: String(p.id) };
    return [
      () => createClassAction({}, form({ name: "New class" })),
      () => renameClassAction({}, form({ classId: ids.classId, name: "Renamed" })),
      () => classActiveAction({}, form({ classId: String(spare.id), active: "false" })),
      () => assignTeacherAction({}, form({ classId: ids.classId, teacherId: ids.teacherId, role: "MAIN" })),
      () => unassignTeacherAction({}, form({ classId: ids.classId, teacherId: ids.teacherId })),
      () => createStudentAction({}, form({ ...studentFields, classId: ids.classId })),
      () => updateStudentAction({}, form({ studentId: ids.studentId, ...studentFields, firstName: "Changed" })),
      () => moveStudentAction({}, form({ studentId: ids.studentId, classId: String(spare.id) })),
      () => leaveStudentAction({}, form({ studentId: ids.studentId, reason: "moved away", leftOn: "" })),
      () => reactivateStudentAction({}, form({ studentId: ids.studentId })),
      () => linkGuardianAction({}, form({ studentId: ids.studentId, parentId: ids.parentId, relationship: "MOTHER", isPrimary: "on" })),
      () => unlinkGuardianAction({}, form({ studentId: ids.studentId, parentId: ids.parentId })),
    ];
  }
  const nothingChanged = async () => {
    expect(await prisma.class.findMany({ orderBy: { id: "asc" } })).toMatchObject([{ name: "Hifz A", isActive: true }, { name: "Hifz B", isActive: true }]);
    expect(await prisma.student.findMany()).toMatchObject([{ fullName: "Amina Yusuf", isActive: true }]);
    expect(await prisma.classTeacher.count()).toBe(0);
    expect(await prisma.studentGuardian.count()).toBe(0);
    expect(await prisma.auditLog.count()).toBe(0);
  };

  it("sends someone who is not signed in to the login page", async () => {
    for (const run of await everyAction()) await expect(run()).rejects.toThrow("NEXT_REDIRECT:/login");
    await nothingChanged();
  });

  it.each(["TEACHER", "PARENT"] as const)("shows a %s 'not found', as if the action did not exist", async (role) => {
    await signInAs(role);
    const actions = await everyAction();
    for (const run of actions) await expect(run()).rejects.toThrow("NEXT_NOT_FOUND");
    await nothingChanged();
  });

  it("treats a suspended administrator as signed out", async () => {
    const admin = await signInAs("ADMIN");
    await prisma.user.update({ where: { id: admin.id }, data: { status: "SUSPENDED", statusReason: "test", statusChangedAt: new Date() } });
    for (const run of await everyAction()) await expect(run()).rejects.toThrow("NEXT_REDIRECT:/login");
    await nothingChanged();
  });
});

describe("what an administrator can do through the actions", () => {
  it("adds a class and goes to its page", async () => {
    const admin = await signInAs("ADMIN");
    await expect(createClassAction({}, form({ name: "Hifz A" }))).rejects.toThrow(/NEXT_REDIRECT:\/admin\/classes\/\d+\?done=classCreated/);
    expect((await prisma.auditLog.findFirstOrThrow()).actorId).toBe(admin.id);
  });

  it("a refused class name is shown on the form, and what was typed is kept", async () => {
    await signInAs("ADMIN");
    const state = await createClassAction({}, form({ name: "A" }));
    expect(state.fieldErrors?.name).toBeTruthy();
    expect(state.values).toEqual({ name: "A" });
    await prisma.class.create({ data: { name: "Hifz A" } });
    expect((await createClassAction({}, form({ name: "hifz a" }))).message).toMatch(/already exists/);
  });

  it("assigns a teacher, then a new main teacher replaces the old one", async () => {
    await signInAs("ADMIN");
    const { c, t } = await world();
    const t2 = await createTestUser({ role: "TEACHER", email: "t2@example.invalid" });
    await expect(assignTeacherAction({}, form({ classId: String(c.id), teacherId: String(t.id), role: "MAIN" }))).rejects.toThrow(`NEXT_REDIRECT:/admin/classes/${c.id}?done=teacherAssigned`);
    await expect(assignTeacherAction({}, form({ classId: String(c.id), teacherId: String(t2.id), role: "MAIN" }))).rejects.toThrow("done=teacherAssigned");
    expect((await prisma.classTeacher.findMany({ orderBy: { teacherId: "asc" } })).map((l) => l.role)).toEqual(["ASSISTANT", "MAIN"]);
  });

  it("asks for a teacher when none is chosen", async () => {
    await signInAs("ADMIN");
    const { c } = await world();
    const state = await assignTeacherAction({}, form({ classId: String(c.id), teacherId: "", role: "MAIN" }));
    expect(state.fieldErrors?.teacherId).toEqual(["Choose a teacher."]);
  });

  it("adds a student, keeps what was typed after a mistake, and links a parent", async () => {
    await signInAs("ADMIN");
    const { c, p } = await world();

    const wrong = await createStudentAction({}, form({ ...studentFields, dateOfBirth: "2030-01-01", classId: String(c.id) }));
    expect(wrong.fieldErrors?.dateOfBirth).toBeTruthy();
    expect(wrong.values).toMatchObject({ ...studentFields, dateOfBirth: "2030-01-01", classId: String(c.id) });

    await expect(createStudentAction({}, form({ ...studentFields, firstName: "Bilal", classId: String(c.id) }))).rejects.toThrow(/NEXT_REDIRECT:\/admin\/students\/\d+\?done=studentCreated/);
    const bilal = await prisma.student.findFirstOrThrow({ where: { fullName: "Bilal Yusuf" } });

    await expect(linkGuardianAction({}, form({ studentId: String(bilal.id), parentId: String(p.id), relationship: "FATHER" }))).rejects.toThrow(`NEXT_REDIRECT:/admin/students/${bilal.id}?done=parentLinked`);
    expect(await prisma.studentGuardian.findMany()).toMatchObject([{ studentId: bilal.id, parentId: p.id, relationship: "FATHER", isPrimary: true }]);
  });

  it("adds a student with a new parent typed in, and never sends a password back to the form", async () => {
    await signInAs("ADMIN");
    const { c } = await world();
    const parent = { parentName: "Fatima Yusuf", parentEmail: "fatima@example.invalid", parentPhone: "+252 61 555 0100", relationship: "MOTHER", parentPassword: "a long password 123", parentConfirmPassword: "a long password 123" };

    const wrong = await createStudentAction({}, form({ ...studentFields, firstName: "Bilal", classId: String(c.id), ...parent, parentConfirmPassword: "different 1234567" }));
    expect(wrong.fieldErrors?.parentConfirmPassword).toBeTruthy();
    expect(wrong.values).toMatchObject({ parentName: "Fatima Yusuf", parentEmail: "fatima@example.invalid" });
    expect(JSON.stringify(wrong)).not.toContain("password 123");
    expect(JSON.stringify(wrong)).not.toContain("different");
    expect(await prisma.student.count({ where: { fullName: "Bilal Yusuf" } })).toBe(0);

    await expect(createStudentAction({}, form({ ...studentFields, firstName: "Bilal", classId: String(c.id), ...parent }))).rejects.toThrow(/NEXT_REDIRECT:\/admin\/students\/\d+\?done=studentCreated/);
    const bilal = await prisma.student.findFirstOrThrow({ where: { fullName: "Bilal Yusuf" }, include: { guardians: { include: { parent: true } } } });
    expect(bilal.guardians).toMatchObject([{ relationship: "MOTHER", isPrimary: true, parent: { fullName: "Fatima Yusuf", email: "fatima@example.invalid", role: "PARENT", status: "ACTIVE" } }]);
  });

  it("adds a parent without an email as a contact: no account, no password asked, and a plain message", async () => {
    await signInAs("ADMIN");
    const { c } = await world();
    const contact = { parentName: "Fatima Yusuf", parentPhone: "+252 61 555 0100", parentEmail: "", relationship: "MOTHER" };

    await expect(createStudentAction({}, form({ ...studentFields, firstName: "Bilal", classId: String(c.id), ...contact }))).rejects.toThrow(/\?done=studentCreatedWithContact$/);
    const bilal = await prisma.student.findFirstOrThrow({ where: { fullName: "Bilal Yusuf" }, include: { guardians: true, guardianContacts: true } });
    expect(bilal.guardians).toEqual([]);
    expect(bilal.guardianContacts).toMatchObject([{ fullName: "Fatima Yusuf", phone: "+252 61 555 0100", relationship: "MOTHER", isPrimary: true }]);
    expect(await prisma.user.count({ where: { role: "PARENT" } })).toBe(1); // only the one made by world()
  });

  it("asks for the parent's phone when a name is typed, and for a password only when an email is typed", async () => {
    await signInAs("ADMIN");
    const { c } = await world();
    const base = { ...studentFields, firstName: "Bilal", classId: String(c.id) };

    const noPhone = await createStudentAction({}, form({ ...base, parentName: "Fatima Yusuf", relationship: "MOTHER" }));
    expect(noPhone.fieldErrors?.parentPhone).toBeTruthy();
    const noPassword = await createStudentAction({}, form({ ...base, parentName: "Fatima Yusuf", parentPhone: "+252 61 555 0100", parentEmail: "fatima@example.invalid", relationship: "MOTHER" }));
    expect(noPassword.fieldErrors?.parentPassword).toBeTruthy();
    expect(await prisma.student.count({ where: { fullName: "Bilal Yusuf" } })).toBe(0);
  });

  it("adds a student without a parent when the parent's name, phone and email are all empty, and with no class", async () => {
    await signInAs("ADMIN");
    await world();
    await expect(createStudentAction({}, form({ ...studentFields, firstName: "Bilal", classId: "", dateOfBirth: "", relationship: "FATHER" }))).rejects.toThrow(/\?done=studentCreated$/);
    expect(await prisma.student.findFirstOrThrow({ where: { fullName: "Bilal Yusuf" }, include: { guardians: true, guardianContacts: true } })).toMatchObject({ classId: null, dateOfBirth: null, guardians: [], guardianContacts: [] });
  });

  it("links the parent account that was chosen from the list", async () => {
    await signInAs("ADMIN");
    const { c, p } = await world();
    await expect(createStudentAction({}, form({ ...studentFields, firstName: "Bilal", classId: String(c.id), parentId: String(p.id), relationship: "FATHER" }))).rejects.toThrow(/\?done=studentCreated$/);
    const bilal = await prisma.student.findFirstOrThrow({ where: { fullName: "Bilal Yusuf" }, include: { guardians: true } });
    expect(bilal.guardians).toMatchObject([{ parentId: p.id, relationship: "FATHER", isPrimary: true }]);
  });

  it("adds a new parent from the student's page, and only an administrator can", async () => {
    const { s } = await world();
    const fields = { studentId: String(s.id), parentName: "Fatima Yusuf", parentEmail: "fatima@example.invalid", parentPhone: "+252 61 555 0100", relationship: "MOTHER", parentPassword: "a long password 123", parentConfirmPassword: "a long password 123" };

    await signInAs("TEACHER");
    await expect(addNewParentAction({}, form(fields))).rejects.toThrow();
    expect(await prisma.studentGuardian.count()).toBe(0);

    await signInAs("ADMIN");
    const wrong = await addNewParentAction({}, form({ ...fields, parentEmail: "nope" }));
    expect(wrong.fieldErrors?.parentEmail).toBeTruthy();
    await expect(addNewParentAction({}, form(fields))).rejects.toThrow(`NEXT_REDIRECT:/admin/students/${s.id}?done=parentCreated`);
    expect(await prisma.studentGuardian.count()).toBe(1);
  });

  it("marks a student as left and reactivates them, and a missing reason is a field error", async () => {
    await signInAs("ADMIN");
    const { s } = await world();
    const missing = await leaveStudentAction({}, form({ studentId: String(s.id), reason: "", leftOn: "" }));
    expect(missing.fieldErrors?.reason).toBeTruthy();
    expect((await prisma.student.findUniqueOrThrow({ where: { id: s.id } })).isActive).toBe(true);

    await expect(leaveStudentAction({}, form({ studentId: String(s.id), reason: "moved away", leftOn: "" }))).rejects.toThrow("done=studentLeft");
    await expect(reactivateStudentAction({}, form({ studentId: String(s.id) }))).rejects.toThrow("done=studentReactivated");
    expect((await prisma.student.findUniqueOrThrow({ where: { id: s.id } })).isActive).toBe(true);
  });

  it("deactivates an empty class and refuses one that still has students, with a message", async () => {
    await signInAs("ADMIN");
    const { c, spare } = await world();
    expect((await classActiveAction({}, form({ classId: String(c.id), active: "false" }))).message).toMatch(/still has 1 student/);
    await expect(classActiveAction({}, form({ classId: String(spare.id), active: "false" }))).rejects.toThrow("done=classDeactivated");
  });

  it("removes a teacher link and a parent link (the people stay)", async () => {
    await signInAs("ADMIN");
    const { c, t, p, s } = await world();
    await prisma.classTeacher.create({ data: { classId: c.id, teacherId: t.id, role: "MAIN" } });
    await prisma.studentGuardian.create({ data: { studentId: s.id, parentId: p.id, relationship: "MOTHER", isPrimary: true } });

    await expect(unassignTeacherAction({}, form({ classId: String(c.id), teacherId: String(t.id) }))).rejects.toThrow("done=teacherRemoved");
    await expect(unlinkGuardianAction({}, form({ studentId: String(s.id), parentId: String(p.id) }))).rejects.toThrow("done=parentUnlinked");
    expect(await prisma.classTeacher.count()).toBe(0);
    expect(await prisma.studentGuardian.count()).toBe(0);
    expect(await prisma.user.count({ where: { id: { in: [t.id, p.id] } } })).toBe(2);
  });

  it.each(["", "abc", "0", "-1", "1.5", "1e3", " 1", "12345678901", "[object Object]"])("refuses the record number %j without touching anything", async (id) => {
    await signInAs("ADMIN");
    const { s } = await world();
    const states = [
      await renameClassAction({}, form({ classId: id, name: "Renamed" })),
      await classActiveAction({}, form({ classId: id, active: "false" })),
      await unassignTeacherAction({}, form({ classId: id, teacherId: id })),
      await updateStudentAction({}, form({ studentId: id, ...studentFields })),
      await moveStudentAction({}, form({ studentId: id, classId: "1" })),
      await leaveStudentAction({}, form({ studentId: id, reason: "moved away", leftOn: "" })),
      await reactivateStudentAction({}, form({ studentId: id })),
      await unlinkGuardianAction({}, form({ studentId: id, parentId: id })),
    ];
    for (const state of states) expect(state.message).toBe("This request is not valid.");
    expect(await prisma.auditLog.count()).toBe(0);
    expect((await prisma.student.findUniqueOrThrow({ where: { id: s.id } })).fullName).toBe("Amina Yusuf");
  });

  it.each(["", "yes", "TRUE", "1"])("refuses the active value %j for a class", async (active) => {
    await signInAs("ADMIN");
    const { spare } = await world();
    expect((await classActiveAction({}, form({ classId: String(spare.id), active }))).message).toBe("This request is not valid.");
    expect((await prisma.class.findUniqueOrThrow({ where: { id: spare.id } })).isActive).toBe(true);
  });

  it("a forged hidden field can not link a teacher account as a parent, or a parent as a teacher", async () => {
    await signInAs("ADMIN");
    const { c, t, p, s } = await world();
    expect((await linkGuardianAction({}, form({ studentId: String(s.id), parentId: String(t.id), relationship: "MOTHER" }))).message).toMatch(/active parent/);
    expect((await assignTeacherAction({}, form({ classId: String(c.id), teacherId: String(p.id), role: "MAIN" }))).message).toMatch(/active teacher/);
    expect(await prisma.studentGuardian.count()).toBe(0);
    expect(await prisma.classTeacher.count()).toBe(0);
  });
});
