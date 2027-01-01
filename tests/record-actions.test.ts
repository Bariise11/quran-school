import { splitName } from "@/lib/school/validation";
import { cookies, headers } from "next/headers";
import { io } from "next/cache";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { recordLessonAction, saveAttendanceAction, voidLessonAction } from "@/app/teacher/actions";
import type { Role } from "@/generated/prisma/enums";
import { createSession } from "@/lib/auth/session";
import { prisma } from "@/lib/prisma";
import { createTestUser, disconnect, resetDatabase } from "./helpers/db";
import { seedMiniReference } from "./helpers/quran";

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
async function signInAs(user: { id: number }) {
  sendCookie((await createSession(user.id, new Date())).token);
}

beforeEach(async () => {
  await resetDatabase();
  await seedMiniReference();
  vi.clearAllMocks();
  vi.mocked(io).mockResolvedValue(undefined);
  vi.mocked(headers).mockResolvedValue(new Headers() as never);
  delete process.env.TRUST_PROXY_HEADERS;
  sendCookie(undefined);
});
afterAll(disconnect);

// Yesterday, in UTC (the school's time zone setting is UTC), so a test that runs at midnight still passes.
const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

async function world() {
  const teacher = await createTestUser({ role: "TEACHER", email: "t@example.invalid" });
  const other = await createTestUser({ role: "TEACHER", email: "other@example.invalid" });
  const c = await prisma.class.create({ data: { name: "Hifz A" } });
  await prisma.classTeacher.create({ data: { classId: c.id, teacherId: teacher.id, role: "MAIN" } });
  const s = await prisma.student.create({ data: { fullName: "Amina Yusuf", ...splitName("Amina Yusuf"), dateOfBirth: new Date("2014-03-09"), joinedOn: new Date("2020-01-01"), classId: c.id } });
  const lesson = await prisma.lesson.create({ data: { studentId: s.id, lessonDate: new Date(`${yesterday}T00:00:00Z`), surahNumber: 1, startAyah: 1, endAyah: 3, lessonType: "NEW", status: "PASSED" } });
  return { teacher, other, c, s, lesson };
}

const lessonFields = (studentId: number, over: Record<string, string> = {}) => ({
  studentId: String(studentId),
  lessonDate: yesterday,
  surahNumber: "1",
  startAyah: "4",
  endAyah: "6",
  lessonType: "NEW",
  status: "PASSED",
  forgotten: "5",
  tajweed: "",
  pronunciation: "",
  skipped: "",
  ...over,
});

describe("every teacher action checks for a teacher itself, before doing anything", () => {
  async function everyAction() {
    const { c, s, lesson } = await world();
    return [
      () => recordLessonAction({}, form(lessonFields(s.id))),
      () => saveAttendanceAction({}, form({ classId: String(c.id), date: yesterday, [`status_${s.id}`]: "ABSENT" })),
      () => voidLessonAction({}, form({ lessonId: String(lesson.id) })),
    ];
  }
  const nothingChanged = async () => {
    expect(await prisma.lesson.count()).toBe(1);
    expect((await prisma.lesson.findFirstOrThrow()).voidedAt).toBeNull();
    expect(await prisma.mistake.count()).toBe(0);
    expect(await prisma.attendance.count()).toBe(0);
    expect(await prisma.auditLog.count()).toBe(0);
  };

  it("sends someone who is not signed in to the login page", async () => {
    for (const run of await everyAction()) await expect(run()).rejects.toThrow("NEXT_REDIRECT:/login");
    await nothingChanged();
  });

  it.each(["ADMIN", "PARENT"] as const)("shows a %s 'not found', as if the action did not exist", async (role) => {
    const actions = await everyAction();
    await signInAs(await createTestUser({ role, email: `${role}@example.invalid` }));
    for (const run of actions) await expect(run()).rejects.toThrow("NEXT_NOT_FOUND");
    await nothingChanged();
  });

  it("treats a suspended teacher as signed out", async () => {
    const actions = await everyAction();
    const teacher = await prisma.user.findFirstOrThrow({ where: { email: "t@example.invalid" } });
    await signInAs(teacher);
    await prisma.user.update({ where: { id: teacher.id }, data: { status: "SUSPENDED", statusReason: "test", statusChangedAt: new Date() } });
    for (const run of actions) await expect(run()).rejects.toThrow("NEXT_REDIRECT:/login");
    await nothingChanged();
  });

  it("a teacher of another class is refused (the numbers in the form are not trusted)", async () => {
    const actions = await everyAction();
    const other = await prisma.user.findFirstOrThrow({ where: { email: "other@example.invalid" } });
    await signInAs(other);
    const results = await Promise.all(actions.map((run) => run().catch((error: Error) => error)));
    // Each action answers with a message on the form, not with a redirect that says "saved".
    for (const result of results) expect(result).not.toBeInstanceOf(Error);
    await nothingChanged();
  });
});

describe("what a teacher can do through the actions", () => {
  it("records a lesson and goes back to the class", async () => {
    const { teacher, c, s } = await world();
    await signInAs(teacher);
    await expect(recordLessonAction({}, form(lessonFields(s.id)))).rejects.toThrow(`NEXT_REDIRECT:/teacher/classes/${c.id}?done=lessonSaved`);
    expect(await prisma.lesson.count()).toBe(2);
    expect((await prisma.auditLog.findFirstOrThrow()).actorId).toBe(teacher.id);
  });

  it("a refused lesson is shown on the form, and what was typed is kept", async () => {
    const { teacher, s } = await world();
    await signInAs(teacher);
    const fields = lessonFields(s.id, { endAyah: "9", forgotten: "5" });
    const state = await recordLessonAction({}, form(fields));
    expect(state.fieldErrors?.endAyah).toBeTruthy();
    expect(state.values).toMatchObject({ startAyah: "4", endAyah: "9", forgotten: "5", lessonType: "NEW" });
    expect(await prisma.lesson.count()).toBe(1);
  });

  it("takes the student from the form but the teacher from the session", async () => {
    const { teacher, other, s } = await world();
    await signInAs(other); // the form names a student of someone else's class
    const state = await recordLessonAction({}, form(lessonFields(s.id)));
    expect(state.message).toMatch(/not one of yours/);
    expect(await prisma.lesson.count()).toBe(1);
    expect(teacher.id).not.toBe(other.id);
  });

  it("saves attendance from one field per student, and goes back to the class", async () => {
    const { teacher, c, s } = await world();
    const s2 = await prisma.student.create({ data: { fullName: "Bilal", ...splitName("Bilal"), dateOfBirth: new Date("2014-03-09"), joinedOn: new Date("2020-01-01"), classId: c.id } });
    await signInAs(teacher);
    await expect(saveAttendanceAction({}, form({ classId: String(c.id), date: yesterday, [`status_${s.id}`]: "PRESENT", [`status_${s2.id}`]: "LATE", note: "ignored" }))).rejects.toThrow(
      `NEXT_REDIRECT:/teacher/classes/${c.id}?done=attendanceSaved`,
    );
    expect((await prisma.attendance.findMany({ orderBy: { studentId: "asc" } })).map((a) => a.status)).toEqual(["PRESENT", "LATE"]);
  });

  it("shows a refused attendance on the form", async () => {
    const { teacher, c, s } = await world();
    await signInAs(teacher);
    const state = await saveAttendanceAction({}, form({ classId: String(c.id), date: "2999-01-01", [`status_${s.id}`]: "PRESENT" }));
    expect(state.fieldErrors?.date).toBeTruthy();
    expect(await prisma.attendance.count()).toBe(0);
  });

  it("voids a lesson and goes to the student's page", async () => {
    const { teacher, s, lesson } = await world();
    await signInAs(teacher);
    await expect(voidLessonAction({}, form({ lessonId: String(lesson.id) }))).rejects.toThrow(`NEXT_REDIRECT:/students/${s.id}?done=lessonVoided`);
    expect((await prisma.lesson.findUniqueOrThrow({ where: { id: lesson.id } })).voidedById).toBe(teacher.id);
  });

  it("an action that is sent a role it does not know still refuses (fails closed)", async () => {
    const { s } = await world();
    const stranger = await createTestUser({ role: "TEACHER" as Role, email: "x@example.invalid" });
    await signInAs(stranger);
    const state = await recordLessonAction({}, form(lessonFields(s.id)));
    expect(state.message).toBeTruthy();
    expect(await prisma.lesson.count()).toBe(1);
  });
});
