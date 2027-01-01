import { splitName } from "@/lib/school/validation";
import { cookies, headers } from "next/headers";
import { io } from "next/cache";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { acknowledgeFlagAction, approveMessageAction, checkFlagsAction, dismissFlagAction, draftMessageAction, editMessageAction, rejectMessageAction } from "@/app/teacher/actions";
import { checkStudentForFlags } from "@/lib/agent/flag-run";
import { draftParentMessage } from "@/lib/agent/message-run";
import { createSession } from "@/lib/auth/session";
import { prisma } from "@/lib/prisma";
import { createTestUser, disconnect, resetDatabase } from "./helpers/db";

// Only the Next.js pieces and the two calls to the AI are replaced. The database and all our other code are real.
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
vi.mock("@/lib/agent/flag-run", () => ({ checkStudentForFlags: vi.fn() }));
vi.mock("@/lib/agent/message-run", () => ({ draftParentMessage: vi.fn() }));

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

beforeEach(async () => {
  await resetDatabase();
  vi.clearAllMocks();
  vi.mocked(io).mockResolvedValue(undefined);
  vi.mocked(headers).mockResolvedValue(new Headers() as never);
  delete process.env.TRUST_PROXY_HEADERS;
  sendCookie(undefined);
});
afterAll(disconnect);

const BODY = "Dear {parent_name}, {student_name} did well this month. Best wishes, your child's teacher";

async function world() {
  const teacher = await createTestUser({ role: "TEACHER", email: "t@example.invalid" });
  const other = await createTestUser({ role: "TEACHER", email: "other@example.invalid" });
  const parent = await createTestUser({ role: "PARENT", email: "p@example.invalid", fullName: "Hamdan" });
  const c = await prisma.class.create({ data: { name: "Hifz A" } });
  await prisma.classTeacher.create({ data: { classId: c.id, teacherId: teacher.id, role: "MAIN" } });
  const s = await prisma.student.create({ data: { fullName: "Amina Yusuf", ...splitName("Amina Yusuf"), dateOfBirth: day("2014-03-09"), joinedOn: day("2020-01-01"), classId: c.id } });
  await prisma.studentGuardian.create({ data: { studentId: s.id, parentId: parent.id, relationship: "MOTHER" } });
  const flag = await prisma.studentFlag.create({ data: { studentId: s.id, kind: "NO_RECENT_LESSON", severity: "HIGH", evidence: { daysSinceLastLesson: 9, thresholdDays: 7 } } });
  const message = await prisma.message.create({ data: { studentId: s.id, kind: "PROGRESS_UPDATE", body: BODY, originalBody: BODY } });
  return { teacher, other, parent, s, flag, message };
}

describe("every flag and message action checks for a teacher itself, before doing anything", () => {
  async function everyAction() {
    const { s, flag, message } = await world();
    return [
      () => checkFlagsAction({}, form({ studentId: String(s.id) })),
      () => acknowledgeFlagAction({}, form({ flagId: String(flag.id), from: "student" })),
      () => dismissFlagAction({}, form({ flagId: String(flag.id), from: "flags" })),
      () => draftMessageAction({}, form({ studentId: String(s.id), kind: "ABSENCE" })),
      () => editMessageAction({}, form({ messageId: String(message.id), body: "Changed {student_name}" })),
      () => approveMessageAction({}, form({ messageId: String(message.id) })),
      () => rejectMessageAction({}, form({ messageId: String(message.id) })),
    ];
  }
  const nothingChanged = async () => {
    expect(await prisma.studentFlag.findFirstOrThrow()).toMatchObject({ status: "OPEN", decidedById: null });
    expect(await prisma.message.findFirstOrThrow()).toMatchObject({ status: "PENDING", decidedById: null, body: BODY, edited: false });
    expect(await prisma.auditLog.count()).toBe(0);
    expect(checkStudentForFlags).not.toHaveBeenCalled();
    expect(draftParentMessage).not.toHaveBeenCalled();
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
    vi.mocked(checkStudentForFlags).mockResolvedValue({ ok: false, reason: "not_found", message: "This student does not exist, or is not one of yours." });
    vi.mocked(draftParentMessage).mockResolvedValue({ ok: false, reason: "not_found", message: "This student does not exist, or is not one of yours." });
    for (const run of actions) {
      const state = await run();
      expect(state.message ?? Object.keys(state.fieldErrors ?? {}).join()).toBeTruthy();
    }
    expect(await prisma.studentFlag.findFirstOrThrow()).toMatchObject({ status: "OPEN" });
    expect(await prisma.message.findFirstOrThrow()).toMatchObject({ status: "PENDING", body: BODY });
    expect(await prisma.auditLog.count()).toBe(0);
  });
});

describe("what a teacher can do through the actions", () => {
  it("checks a student for flags as the signed-in teacher, and says whether anything was raised", async () => {
    const { teacher, s } = await world();
    await signInAs(teacher);
    vi.mocked(checkStudentForFlags).mockResolvedValue({ ok: true, raised: 2, alreadyOpen: 0, asked: true });
    await expect(checkFlagsAction({}, form({ studentId: String(s.id) }))).rejects.toThrow(`NEXT_REDIRECT:/students/${s.id}?done=flagsRaised`);
    expect(checkStudentForFlags).toHaveBeenCalledWith(expect.objectContaining({ id: teacher.id, role: "TEACHER" }), s.id, expect.any(Object));
    vi.mocked(checkStudentForFlags).mockResolvedValue({ ok: true, raised: 0, alreadyOpen: 1, asked: true });
    await expect(checkFlagsAction({}, form({ studentId: String(s.id) }))).rejects.toThrow("done=flagsNone");
    vi.mocked(checkStudentForFlags).mockResolvedValue({ ok: false, reason: "limit_reached", message: "The limit of AI runs for today has been reached. Try again tomorrow." });
    expect(await checkFlagsAction({}, form({ studentId: String(s.id) }))).toEqual({ message: "The limit of AI runs for today has been reached. Try again tomorrow." });
  });

  it("acknowledges and dismisses flags, and goes back to where the teacher was (and only to there)", async () => {
    const { teacher, s, flag } = await world();
    await signInAs(teacher);
    await expect(acknowledgeFlagAction({}, form({ flagId: String(flag.id), from: "student" }))).rejects.toThrow(`NEXT_REDIRECT:/students/${s.id}?done=flagAcknowledged`);
    expect(await prisma.studentFlag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: "ACKNOWLEDGED", decidedById: teacher.id });
    const second = await prisma.studentFlag.create({ data: { studentId: s.id, kind: "LOW_ATTENDANCE", severity: "LOW", evidence: {} } });
    await expect(dismissFlagAction({}, form({ flagId: String(second.id), from: "flags" }))).rejects.toThrow("NEXT_REDIRECT:/teacher/flags?done=flagDismissed");
    const third = await prisma.studentFlag.create({ data: { studentId: s.id, kind: "REVISION_OVERDUE", severity: "LOW", evidence: {} } });
    // A `from` that is anything else (an attempt at redirecting elsewhere) goes to the student page.
    await expect(dismissFlagAction({}, form({ flagId: String(third.id), from: "https://evil.example" }))).rejects.toThrow(`NEXT_REDIRECT:/students/${s.id}?done=flagDismissed`);
    expect((await dismissFlagAction({}, form({ flagId: String(flag.id), from: "student" }))).message).toMatch(/already acknowledged or dismissed/);
  });

  it("drafts a message of a known kind, and refuses a kind that is not on the list", async () => {
    const { teacher, s } = await world();
    await signInAs(teacher);
    vi.mocked(draftParentMessage).mockResolvedValue({ ok: true, messageId: 41, logId: 3 });
    await expect(draftMessageAction({}, form({ studentId: String(s.id), kind: "ABSENCE" }))).rejects.toThrow("NEXT_REDIRECT:/teacher/messages/41?done=messageDrafted");
    expect(draftParentMessage).toHaveBeenCalledWith(expect.objectContaining({ id: teacher.id }), String(s.id), "ABSENCE", expect.any(Object));
    vi.mocked(draftParentMessage).mockClear();
    const state = await draftMessageAction({}, form({ studentId: String(s.id), kind: "FEES_REMINDER" }));
    expect(state.fieldErrors?.kind).toBeTruthy();
    expect(draftParentMessage).not.toHaveBeenCalled();
  });

  it("edits a message (a refused edit is shown on the form with what was typed), then approves it; the parent can then read it", async () => {
    const { teacher, parent, s, message } = await world();
    await signInAs(teacher);
    const refused = await editMessageAction({}, form({ messageId: String(message.id), body: "Dear {parent}, hi" }));
    expect(refused.fieldErrors?.body).toBeTruthy();
    expect(refused.values).toEqual({ body: "Dear {parent}, hi" });
    await expect(editMessageAction({}, form({ messageId: String(message.id), body: "Dear {parent_name}, a calm note about {student_name}." }))).rejects.toThrow(`/teacher/messages/${message.id}?done=messageEdited`);

    const { listApprovedMessagesFor } = await import("@/lib/school/messages");
    expect(await listApprovedMessagesFor({ id: parent.id, role: "PARENT" }, s.id)).toEqual([]); // still a draft
    await expect(approveMessageAction({}, form({ messageId: String(message.id) }))).rejects.toThrow(`/teacher/messages/${message.id}?done=messageApproved`);
    expect(await prisma.message.findUniqueOrThrow({ where: { id: message.id } })).toMatchObject({ status: "APPROVED", decidedById: teacher.id, edited: true, originalBody: BODY });
    expect((await listApprovedMessagesFor({ id: parent.id, role: "PARENT" }, s.id)).map((m) => m.text)).toEqual(["Dear Hamdan, a calm note about Amina Yusuf."]);
    expect((await rejectMessageAction({}, form({ messageId: String(message.id) }))).message).toMatch(/already approved or rejected/);
  });

  it("rejects a message; the parent never sees it", async () => {
    const { teacher, parent, s, message } = await world();
    await signInAs(teacher);
    await expect(rejectMessageAction({}, form({ messageId: String(message.id) }))).rejects.toThrow("done=messageRejected");
    const { listApprovedMessagesFor } = await import("@/lib/school/messages");
    expect(await listApprovedMessagesFor({ id: parent.id, role: "PARENT" }, s.id)).toEqual([]);
  });
});
