import { splitName } from "@/lib/school/validation";
import { cookies, headers } from "next/headers";
import { io } from "next/cache";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { saveEvaluationAction, voidEvaluationAction } from "@/app/teacher/actions";
import { createSession } from "@/lib/auth/session";
import { prisma } from "@/lib/prisma";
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
async function signInAs(user: { id: number }) {
  sendCookie((await createSession(user.id, new Date())).token);
}
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);

beforeEach(async () => {
  await resetDatabase();
  vi.clearAllMocks();
  vi.mocked(io).mockResolvedValue(undefined);
  vi.mocked(headers).mockResolvedValue(new Headers() as never);
  delete process.env.TRUST_PROXY_HEADERS;
  sendCookie(undefined);
});
afterAll(disconnect);

async function world() {
  const teacher = await createTestUser({ role: "TEACHER", email: "t@example.invalid" });
  const other = await createTestUser({ role: "TEACHER", email: "other@example.invalid" });
  const c = await prisma.class.create({ data: { name: "Hifz A" } });
  await prisma.classTeacher.create({ data: { classId: c.id, teacherId: teacher.id, role: "MAIN" } });
  const s = await prisma.student.create({ data: { fullName: "Amina Yusuf", ...splitName("Amina Yusuf"), dateOfBirth: day("2014-03-09"), joinedOn: day("2020-01-01"), classId: c.id } });
  const entry = await prisma.studentEvaluation.create({ data: { studentId: s.id, authorId: teacher.id, period: "DAY", periodStart: day(yesterday), behaviorRating: 3, performanceRating: 3 } });
  return { teacher, other, s, entry };
}

const fields = (studentId: number, over: Record<string, string> = {}) => ({ studentId: String(studentId), period: "WEEK", date: yesterday, behavior: "4", performance: "5", note: "", ...over });

describe("every rating action checks for a teacher itself, before doing anything", () => {
  async function everyAction() {
    const { s, entry } = await world();
    return [() => saveEvaluationAction({}, form(fields(s.id, { period: "DAY", note: "x" }))), () => voidEvaluationAction({}, form({ evaluationId: String(entry.id) }))];
  }
  const nothingChanged = async () => {
    expect(await prisma.studentEvaluation.count()).toBe(1);
    expect((await prisma.studentEvaluation.findFirstOrThrow()).voidedAt).toBeNull();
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
    await signInAs(await prisma.user.findFirstOrThrow({ where: { email: "other@example.invalid" } }));
    for (const run of actions) expect((await run()).message).toBeTruthy();
    await nothingChanged();
  });
});

describe("what a teacher can do through the actions", () => {
  it("saves a private rating, then goes back to the student's page", async () => {
    const { teacher, s } = await world();
    await signInAs(teacher);
    await expect(saveEvaluationAction({}, form(fields(s.id, { note: "A private note" })))).rejects.toThrow(`NEXT_REDIRECT:/students/${s.id}?done=ratingSaved`);
    const saved = await prisma.studentEvaluation.findFirstOrThrow({ where: { period: "WEEK" } });
    expect(saved).toMatchObject({ authorId: teacher.id, behaviorRating: 4, performanceRating: 5, note: "A private note", shareWithParent: false });
  });

  it("a ticked box shares it; the same period again changes the entry and says so", async () => {
    const { teacher, s } = await world();
    await signInAs(teacher);
    await expect(saveEvaluationAction({}, form({ ...fields(s.id), share: "on" }))).rejects.toThrow("done=ratingSaved");
    expect((await prisma.studentEvaluation.findFirstOrThrow({ where: { period: "WEEK" } })).shareWithParent).toBe(true);
    await expect(saveEvaluationAction({}, form(fields(s.id, { behavior: "2" })))).rejects.toThrow("done=ratingUpdated");
    expect(await prisma.studentEvaluation.findFirstOrThrow({ where: { period: "WEEK" } })).toMatchObject({ behaviorRating: 2, shareWithParent: false });
    expect(await prisma.studentEvaluation.count({ where: { period: "WEEK" } })).toBe(1);
  });

  it("a refused rating is shown on the form, and everything typed comes back, the tick box included", async () => {
    const { teacher, s } = await world();
    await signInAs(teacher);
    const state = await saveEvaluationAction({}, form({ ...fields(s.id, { performance: "9", note: "Kept note" }), share: "on" }));
    expect(state.fieldErrors?.performance).toBeTruthy();
    expect(state.values).toMatchObject({ period: "WEEK", behavior: "4", performance: "9", note: "Kept note", share: "on" });
    expect(await prisma.studentEvaluation.count()).toBe(1);
  });

  it("voids the teacher's own rating and goes to the student's page", async () => {
    const { teacher, s, entry } = await world();
    await signInAs(teacher);
    await expect(voidEvaluationAction({}, form({ evaluationId: String(entry.id) }))).rejects.toThrow(`NEXT_REDIRECT:/students/${s.id}?done=ratingVoided`);
    expect((await prisma.studentEvaluation.findUniqueOrThrow({ where: { id: entry.id } })).voidedById).toBe(teacher.id);
  });

  it("the author is the signed-in teacher, never something sent in the form", async () => {
    const { teacher, s } = await world();
    await signInAs(teacher);
    await expect(saveEvaluationAction({}, form({ ...fields(s.id), authorId: "99999" }))).rejects.toThrow("done=ratingSaved");
    expect((await prisma.studentEvaluation.findFirstOrThrow({ where: { period: "WEEK" } })).authorId).toBe(teacher.id);
  });
});
