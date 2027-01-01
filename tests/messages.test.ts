import { splitName } from "@/lib/school/validation";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import type { Role, UserStatus } from "@/generated/prisma/enums";
import { prisma } from "@/lib/prisma";
import { approveMessage, editMessage, getMessageFor, listApprovedMessagesFor, listMessagesFor, rejectMessage } from "@/lib/school/messages";
import { createTestUser, disconnect, resetDatabase } from "./helpers/db";

// THE APPROVAL RULE, end to end: nothing reaches a parent before a teacher of the student approves it.
// Drafts are made directly in the database, as the agent leaves them: PENDING, with placeholders.

const NOW = new Date("2026-06-30T10:00:00.000Z");
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const BODY = "Dear {parent_name}, {student_name} did well this month. Best wishes, your child's teacher";

type World = Awaited<ReturnType<typeof build>>;
let w: World;

async function build() {
  await resetDatabase();
  const user = (role: Role, name: string, status: UserStatus = "ACTIVE") => createTestUser({ role, status, fullName: name, email: `${name.replace(/\s/g, "")}@example.invalid` });
  const teacher = await user("TEACHER", "Teacher One");
  const other = await user("TEACHER", "Teacher Two");
  const admin = await user("ADMIN", "Admin");
  const mother = await user("PARENT", "Mother Hamdan");
  const father = await user("PARENT", "Father Hamdan");
  const silent = await user("PARENT", "Silent Guardian");
  const stranger = await user("PARENT", "Other Parent");
  const classA = await prisma.class.create({ data: { name: "Class A" } });
  const classB = await prisma.class.create({ data: { name: "Class B" } });
  await prisma.classTeacher.createMany({
    data: [
      { classId: classA.id, teacherId: teacher.id, role: "MAIN" },
      { classId: classB.id, teacherId: other.id, role: "MAIN" },
    ],
  });
  const student = await prisma.student.create({ data: { fullName: "Amina Yusuf", ...splitName("Amina Yusuf"), dateOfBirth: day("2015-03-09"), joinedOn: day("2026-01-01"), classId: classA.id } });
  const otherChild = await prisma.student.create({ data: { fullName: "Bilal Hassan", ...splitName("Bilal Hassan"), dateOfBirth: day("2015-03-09"), joinedOn: day("2026-01-01"), classId: classB.id } });
  await prisma.studentGuardian.createMany({
    data: [
      { studentId: student.id, parentId: mother.id, relationship: "MOTHER", isPrimary: true },
      { studentId: student.id, parentId: father.id, relationship: "FATHER" },
      { studentId: student.id, parentId: silent.id, relationship: "GUARDIAN", receivesMessages: false },
      { studentId: otherChild.id, parentId: stranger.id, relationship: "MOTHER" },
    ],
  });
  const draft = (studentId: number, kind: "PROGRESS_UPDATE" | "ABSENCE" | "FALLING_BEHIND" = "PROGRESS_UPDATE") => prisma.message.create({ data: { studentId, kind, body: BODY, originalBody: BODY } });
  return { teacher, other, admin, mother, father, silent, stranger, student, otherChild, message: await draft(student.id), draft };
}

beforeEach(async () => {
  w = await build();
});
afterAll(disconnect);

const fresh = () => prisma.message.findUniqueOrThrow({ where: { id: w.message.id } });
const audit = async () => (await prisma.auditLog.findMany({ orderBy: { id: "asc" } })).map((a) => a.action);
const parentsSee = async (who: { id: number; role: Role }, studentId = w.student.id) => (await listApprovedMessagesFor(who, studentId)).map((m) => m.text);

describe("NOTHING REACHES A PARENT BEFORE APPROVAL", () => {
  it("a pending draft is invisible to every parent, linked or not", async () => {
    for (const who of [w.mother, w.father, w.silent, w.stranger]) expect(await parentsSee(who)).toEqual([]);
  });

  it("a rejected draft is invisible too", async () => {
    await rejectMessage(w.teacher, w.message.id, null, NOW);
    for (const who of [w.mother, w.father]) expect(await parentsSee(who)).toEqual([]);
  });

  it("once approved it is visible to the parents who receive messages, with their own names filled in", async () => {
    await approveMessage(w.teacher, w.message.id, null, NOW);
    expect(await parentsSee(w.mother)).toEqual(["Dear Mother Hamdan, Amina Yusuf did well this month. Best wishes, your child's teacher"]);
    expect(await parentsSee(w.father)).toEqual(["Dear Father Hamdan, Amina Yusuf did well this month. Best wishes, your child's teacher"]);
  });

  it("but never to a guardian who is not marked to receive messages, a parent of another child, or a suspended parent", async () => {
    await approveMessage(w.teacher, w.message.id, null, NOW);
    expect(await parentsSee(w.silent)).toEqual([]);
    expect(await parentsSee(w.stranger)).toEqual([]);
    expect(await parentsSee(w.stranger, w.otherChild.id)).toEqual([]); // their own child has no message
    await prisma.user.update({ where: { id: w.mother.id }, data: { status: "SUSPENDED", statusReason: "x", statusChangedAt: NOW } });
    expect(await parentsSee(w.mother)).toEqual([]);
  });

  it("a parent loses it the moment the link is removed", async () => {
    await approveMessage(w.teacher, w.message.id, null, NOW);
    await prisma.studentGuardian.delete({ where: { studentId_parentId: { studentId: w.student.id, parentId: w.mother.id } } });
    expect(await parentsSee(w.mother)).toEqual([]);
    expect(await parentsSee(w.father)).toHaveLength(1);
  });

  it("only a parent can use the parent-side read: teachers, administrators and unknown roles get nothing from it", async () => {
    await approveMessage(w.teacher, w.message.id, null, NOW);
    expect(await parentsSee(w.teacher)).toEqual([]);
    expect(await parentsSee(w.admin)).toEqual([]);
    expect(await parentsSee({ id: w.mother.id, role: "NOBODY" as Role })).toEqual([]);
  });

  it("a parent can not read a draft through the teacher's read either", async () => {
    expect(await getMessageFor(w.mother, w.message.id)).toBeNull();
    expect(await getMessageFor({ id: w.mother.id, role: "NOBODY" as Role }, w.message.id)).toBeNull();
    expect(await listMessagesFor(w.mother, w.student.id)).toEqual([]);
  });

  it("the database keeps the placeholders: real names are filled in only when a parent reads", async () => {
    await approveMessage(w.teacher, w.message.id, null, NOW);
    const stored = await fresh();
    expect(stored.body).toBe(BODY);
    expect(stored.body).not.toContain("Amina");
  });

  it("an approved message can not be changed afterwards, so a parent never reads text nobody approved", async () => {
    await approveMessage(w.teacher, w.message.id, null, NOW);
    expect(await editMessage(w.teacher, w.message.id, "Something else {student_name}")).toMatchObject({ ok: false, reason: "invalid_transition" });
    expect(await rejectMessage(w.teacher, w.message.id, null, NOW)).toMatchObject({ ok: false, reason: "invalid_transition" });
    expect((await fresh()).body).toBe(BODY);
    expect(await parentsSee(w.mother)).toHaveLength(1);
  });

  it("the database refuses an approval with nobody named, or a name on a pending draft", async () => {
    await expect(prisma.message.update({ where: { id: w.message.id }, data: { status: "APPROVED" } })).rejects.toThrow(/messages_decision_consistent/);
    await expect(prisma.message.update({ where: { id: w.message.id }, data: { decidedById: w.teacher.id } })).rejects.toThrow(/messages_decision_consistent/);
  });
});

describe("who may decide", () => {
  it("approving records the teacher and the time, and writes an audit entry with ids only", async () => {
    expect(await approveMessage(w.teacher, w.message.id, "10.0.0.7", NOW)).toMatchObject({ ok: true, messageId: w.message.id, studentId: w.student.id });
    expect(await fresh()).toMatchObject({ status: "APPROVED", decidedById: w.teacher.id, decidedAt: NOW });
    const entry = await prisma.auditLog.findFirstOrThrow();
    expect(entry).toMatchObject({ actorId: w.teacher.id, action: "MESSAGE_APPROVED", entityType: "message", entityId: String(w.message.id), ipAddress: "10.0.0.7" });
    expect(JSON.stringify(entry)).not.toMatch(/Amina|did well/);
  });

  it.each<[string, () => { id: number; role: Role }]>([
    ["a teacher of another class", () => w.other],
    ["an administrator", () => w.admin],
    ["a parent of the student", () => w.mother],
  ])("approve, reject and edit are refused for %s", async (_name, who) => {
    expect((await approveMessage(who(), w.message.id, null, NOW)).ok).toBe(false);
    expect((await rejectMessage(who(), w.message.id, null, NOW)).ok).toBe(false);
    expect((await editMessage(who(), w.message.id, "New {student_name}")).ok).toBe(false);
    expect(await fresh()).toMatchObject({ status: "PENDING", decidedById: null, body: BODY, edited: false });
    expect(await audit()).toEqual([]);
  });

  it.each<[string, UserStatus]>([
    ["suspended", "SUSPENDED"],
    ["removed", "REMOVED"],
  ])("a %s teacher can not decide", async (_name, status) => {
    await prisma.user.update({ where: { id: w.teacher.id }, data: { status, statusReason: "x", statusChangedAt: NOW } });
    expect(await approveMessage(w.teacher, w.message.id, null, NOW)).toMatchObject({ ok: false, reason: "not_allowed" });
    expect((await fresh()).status).toBe("PENDING");
  });

  it("a caller who only CLAIMS to be the teacher can not decide", async () => {
    expect(await approveMessage({ id: w.mother.id, role: "TEACHER" }, w.message.id, null, NOW)).toMatchObject({ ok: false, reason: "not_allowed" });
    expect((await fresh()).status).toBe("PENDING");
  });

  it("a message that does not exist looks the same as another class's message", async () => {
    expect(await approveMessage(w.other, w.message.id, null, NOW)).toEqual(await approveMessage(w.other, 99999, null, NOW));
    expect(await approveMessage(w.teacher, "abc", null, NOW)).toMatchObject({ ok: false, reason: "not_found" });
  });

  it("can only be decided once; an approval and a rejection at the same moment: one wins", async () => {
    const results = await Promise.all([approveMessage(w.teacher, w.message.id, null, NOW), rejectMessage(w.teacher, w.message.id, null, NOW)]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(await prisma.auditLog.count()).toBe(1);
    expect((await fresh()).status).not.toBe("PENDING");
  });

  it("is refused when no parent could read it (no one linked, none receiving, or only suspended accounts)", async () => {
    await prisma.studentGuardian.updateMany({ where: { studentId: w.student.id }, data: { receivesMessages: false } });
    expect(await approveMessage(w.teacher, w.message.id, null, NOW)).toMatchObject({ ok: false, reason: "invalid_transition", message: expect.stringContaining("No parent") });
    expect((await fresh()).status).toBe("PENDING");
    // Rejecting is still possible.
    expect((await rejectMessage(w.teacher, w.message.id, null, NOW)).ok).toBe(true);
  });
});

describe("editing a draft", () => {
  it("replaces the text, keeps what the AI wrote, and marks it as edited", async () => {
    expect(await editMessage(w.teacher, w.message.id, "  Dear {parent_name}, a calmer note about {student_name}.  ", "10.0.0.8")).toMatchObject({ ok: true });
    expect(await fresh()).toMatchObject({ body: "Dear {parent_name}, a calmer note about {student_name}.", originalBody: BODY, edited: true, status: "PENDING" });
    expect(await audit()).toEqual(["MESSAGE_EDITED"]);
  });

  it("saving the same text again changes nothing and is not logged", async () => {
    await editMessage(w.teacher, w.message.id, BODY);
    expect(await fresh()).toMatchObject({ edited: false });
    expect(await audit()).toEqual([]);
  });

  it("a teacher may write anything, even Arabic, but the placeholders must be right", async () => {
    expect((await editMessage(w.teacher, w.message.id, "السلام عليكم {parent_name}, {student_name} is well")).ok).toBe(true);
    for (const bad of ["Dear {parent}, hi", "Dear {parent_name} }", "", "   ", "x".repeat(1001)]) {
      const result = await editMessage(w.teacher, w.message.id, bad);
      expect(result).toMatchObject({ ok: false, reason: "invalid_input", fieldErrors: { body: [expect.any(String)] } });
    }
    expect((await fresh()).body).toBe("السلام عليكم {parent_name}, {student_name} is well");
  });

  it("an edit and an approval at the same moment: the parent reads exactly what the teacher approved", async () => {
    const [edit, approve] = await Promise.all([editMessage(w.teacher, w.message.id, "Edited {student_name} text"), approveMessage(w.teacher, w.message.id, null, NOW)]);
    expect(approve.ok).toBe(true);
    const stored = await fresh();
    expect(stored.body).toBe(edit.ok ? "Edited {student_name} text" : BODY);
    expect(stored.status).toBe("APPROVED");
  });
});

describe("what the teacher sees", () => {
  it("the draft with a preview using the main parent's name, and who would receive it", async () => {
    const view = await getMessageFor(w.teacher, w.message.id);
    expect(view?.preview).toBe("Dear Mother Hamdan, Amina Yusuf did well this month. Best wishes, your child's teacher");
    expect(view?.recipients).toEqual(["Mother Hamdan", "Father Hamdan"]); // not the guardian who does not receive messages
    expect(view?.body).toBe(BODY);
  });

  it("who can read it: the student's teachers and the administrator, nobody else", async () => {
    expect(await getMessageFor(w.teacher, w.message.id)).not.toBeNull();
    expect(await getMessageFor(w.admin, w.message.id)).not.toBeNull();
    expect(await getMessageFor(w.other, w.message.id)).toBeNull();
    expect(await getMessageFor(w.stranger, w.message.id)).toBeNull();
  });

  it("the student's page lists their messages for their teacher only", async () => {
    expect((await listMessagesFor(w.teacher, w.student.id)).map((m) => [m.id, m.kind, m.status])).toEqual([[w.message.id, "PROGRESS_UPDATE", "PENDING"]]);
    expect(await listMessagesFor(w.other, w.student.id)).toEqual([]);
    expect(await listMessagesFor(w.admin, w.student.id)).toEqual([]);
  });
});

describe("one pending draft of each kind per student", () => {
  it("the database refuses a second pending draft of the same kind, but not of another kind or after a decision", async () => {
    await expect(w.draft(w.student.id)).rejects.toThrow();
    await expect(w.draft(w.student.id, "ABSENCE")).resolves.toBeTruthy();
    await rejectMessage(w.teacher, w.message.id, null, NOW);
    await expect(w.draft(w.student.id)).resolves.toBeTruthy();
  });
  it("refuses an empty or very long message even if the code is bypassed", async () => {
    await expect(prisma.message.update({ where: { id: w.message.id }, data: { body: "   " } })).rejects.toThrow(/messages_body_length/);
    await expect(prisma.message.update({ where: { id: w.message.id }, data: { body: "x".repeat(2001) } })).rejects.toThrow(/messages_body_length/);
  });
});
