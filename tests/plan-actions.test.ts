import { splitName } from "@/lib/school/validation";
import { cookies, headers } from "next/headers";
import { io } from "next/cache";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { approvePlanAction, editPlanItemAction, generatePlanAction, rejectPlanAction, removePlanItemAction } from "@/app/teacher/actions";
import type { Role } from "@/generated/prisma/enums";
import { draftWeeklyPlan } from "@/lib/agent/run";
import { createSession } from "@/lib/auth/session";
import { prisma } from "@/lib/prisma";
import { createTestUser, disconnect, resetDatabase } from "./helpers/db";
import { seedMiniReference } from "./helpers/quran";

// Only the Next.js pieces and the call to the AI are replaced. The database and all our other code are real.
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
vi.mock("@/lib/agent/run", () => ({ draftWeeklyPlan: vi.fn() }));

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
// The next Saturday (the school's week-start day) from today: a plan always starts on one.
function nextSaturday() {
  const date = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate()));
  while (date.getUTCDay() !== 6) date.setUTCDate(date.getUTCDate() + 1);
  return date;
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

async function world() {
  const teacher = await createTestUser({ role: "TEACHER", email: "t@example.invalid" });
  const other = await createTestUser({ role: "TEACHER", email: "other@example.invalid" });
  const c = await prisma.class.create({ data: { name: "Hifz A" } });
  await prisma.classTeacher.create({ data: { classId: c.id, teacherId: teacher.id, role: "MAIN" } });
  const s = await prisma.student.create({ data: { fullName: "Amina Yusuf", ...splitName("Amina Yusuf"), dateOfBirth: day("2014-03-09"), joinedOn: day("2020-01-01"), classId: c.id } });
  // A plan for the coming week, so approving it is still allowed.
  const weekStart = nextSaturday();
  const plan = await prisma.plan.create({
    data: { studentId: s.id, weekStart, items: { create: [{ planDate: weekStart, lessonType: "NEW", surahNumber: 2, startAyah: 1, endAyah: 3, reason: "NEXT_NEW" }] } },
    include: { items: true },
  });
  return { teacher, other, s, plan, item: plan.items[0], weekStart };
}

describe("every plan action checks for a teacher itself, before doing anything", () => {
  async function everyAction() {
    const { s, plan, item } = await world();
    return [
      () => generatePlanAction({}, form({ studentId: String(s.id) })),
      () => editPlanItemAction({}, form({ itemId: String(item.id), planDate: item.planDate.toISOString().slice(0, 10), lessonType: "NEW", surahNumber: "2", startAyah: "4", endAyah: "6", reason: "NEXT_NEW" })),
      () => removePlanItemAction({}, form({ itemId: String(item.id) })),
      () => approvePlanAction({}, form({ planId: String(plan.id) })),
      () => rejectPlanAction({}, form({ planId: String(plan.id) })),
    ];
  }
  const nothingChanged = async () => {
    expect(await prisma.plan.findFirstOrThrow()).toMatchObject({ status: "PENDING", decidedById: null, edited: false });
    expect(await prisma.planItem.findFirstOrThrow()).toMatchObject({ startAyah: 1, endAyah: 3 });
    expect(await prisma.auditLog.count()).toBe(0);
    expect(draftWeeklyPlan).not.toHaveBeenCalled();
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

  it("a teacher of another class gets refusals on the form, and nothing changes (the numbers in the form are not trusted)", async () => {
    const actions = await everyAction();
    await signInAs(await prisma.user.findFirstOrThrow({ where: { email: "other@example.invalid" } }));
    // Not the AI call: it is replaced here and answers "not found" like the real one.
    vi.mocked(draftWeeklyPlan).mockResolvedValue({ ok: false, reason: "not_found", message: "This student does not exist, or is not one of yours." });
    for (const run of actions) {
      const state = await run();
      expect(state.message ?? Object.keys(state.fieldErrors ?? {}).join()).toBeTruthy();
    }
    expect(await prisma.plan.findFirstOrThrow()).toMatchObject({ status: "PENDING", decidedById: null, edited: false });
    expect(await prisma.planItem.findFirstOrThrow()).toMatchObject({ startAyah: 1, endAyah: 3 });
  });
});

describe("what a teacher can do through the actions", () => {
  it("asks the AI for the student from the form, as the signed-in teacher, and opens the draft", async () => {
    const { teacher, s } = await world();
    await signInAs(teacher);
    vi.mocked(draftWeeklyPlan).mockResolvedValue({ ok: true, planId: 77, logId: 5 });
    await expect(generatePlanAction({}, form({ studentId: String(s.id) }))).rejects.toThrow("NEXT_REDIRECT:/teacher/plans/77?done=planDrafted");
    expect(draftWeeklyPlan).toHaveBeenCalledWith(expect.objectContaining({ id: teacher.id, role: "TEACHER" }), String(s.id), expect.any(Object));
  });

  it("shows the reason when the AI run fails, and goes to the existing plan when there already is one", async () => {
    const { teacher, s } = await world();
    await signInAs(teacher);
    vi.mocked(draftWeeklyPlan).mockResolvedValue({ ok: false, reason: "limit_reached", message: "The limit of AI runs for today has been reached. Try again tomorrow." });
    expect(await generatePlanAction({}, form({ studentId: String(s.id) }))).toEqual({ message: "The limit of AI runs for today has been reached. Try again tomorrow." });
    vi.mocked(draftWeeklyPlan).mockResolvedValue({ ok: false, reason: "plan_exists", message: "exists", planId: 9 });
    await expect(generatePlanAction({}, form({ studentId: String(s.id) }))).rejects.toThrow("NEXT_REDIRECT:/teacher/plans/9");
  });

  it("with no API key in the settings, the real code says the assistant is not set up (and calls nothing)", async () => {
    const { teacher, s } = await world();
    await signInAs(teacher);
    const real = await vi.importActual<typeof import("@/lib/agent/run")>("@/lib/agent/run");
    vi.mocked(draftWeeklyPlan).mockImplementation(real.draftWeeklyPlan);
    const state = await generatePlanAction({}, form({ studentId: String(s.id) }));
    expect(state.message).toMatch(/not set up/);
    expect(await prisma.agentLog.count()).toBe(0);
  });

  it("changes an item and goes back to the plan; a refused change is shown on the form with what was typed", async () => {
    const { teacher, plan, item, weekStart } = await world();
    await signInAs(teacher);
    const fields = { itemId: String(item.id), planDate: weekStart.toISOString().slice(0, 10), lessonType: "NEW", surahNumber: "2", startAyah: "4", endAyah: "6", reason: "NEXT_NEW" };
    const state = await editPlanItemAction({}, form({ ...fields, endAyah: "9" }));
    expect(state.fieldErrors?.endAyah).toBeTruthy();
    expect(state.values).toMatchObject({ startAyah: "4", endAyah: "9" });
    await expect(editPlanItemAction({}, form(fields))).rejects.toThrow(`NEXT_REDIRECT:/teacher/plans/${plan.id}?done=planEdited`);
    expect(await prisma.planItem.findUniqueOrThrow({ where: { id: item.id } })).toMatchObject({ startAyah: 4, endAyah: 6 });
  });

  it("removes an item, then approves; the decision names the signed-in teacher", async () => {
    const { teacher, plan, item } = await world();
    await signInAs(teacher);
    await expect(removePlanItemAction({}, form({ itemId: String(item.id) }))).rejects.toThrow(`done=planItemRemoved`);
    expect((await approvePlanAction({}, form({ planId: String(plan.id) }))).message).toMatch(/no items/);
    await prisma.planItem.create({ data: { planId: plan.id, planDate: plan.weekStart, lessonType: "NEW", surahNumber: 2, startAyah: 1, endAyah: 3, reason: "NEXT_NEW" } });
    await expect(approvePlanAction({}, form({ planId: String(plan.id) }))).rejects.toThrow(`NEXT_REDIRECT:/teacher/plans/${plan.id}?done=planApproved`);
    expect(await prisma.plan.findUniqueOrThrow({ where: { id: plan.id } })).toMatchObject({ status: "APPROVED", decidedById: teacher.id });
    expect((await rejectPlanAction({}, form({ planId: String(plan.id) }))).message).toMatch(/already approved or rejected/);
  });

  it("rejects a plan", async () => {
    const { teacher, plan } = await world();
    await signInAs(teacher);
    await expect(rejectPlanAction({}, form({ planId: String(plan.id) }))).rejects.toThrow("done=planRejected");
    expect((await prisma.plan.findUniqueOrThrow({ where: { id: plan.id } })).status).toBe("REJECTED");
  });

  it("an action sent a role it does not know still refuses (fails closed)", async () => {
    const { plan } = await world();
    await signInAs(await createTestUser({ role: "TEACHER" as Role, email: "x@example.invalid" }));
    const state = await approvePlanAction({}, form({ planId: String(plan.id) }));
    expect(state.message).toBeTruthy();
    expect((await prisma.plan.findUniqueOrThrow({ where: { id: plan.id } })).status).toBe("PENDING");
  });
});
