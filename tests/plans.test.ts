import { splitName } from "@/lib/school/validation";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import type { Role, UserStatus } from "@/generated/prisma/enums";
import { prisma } from "@/lib/prisma";
import { approvePlan, editPlanItem, getPlanFor, listPlansFor, rejectPlan, removePlanItem } from "@/lib/school/plans";
import { createTestUser, disconnect, resetDatabase } from "./helpers/db";
import { seedMiniReference } from "./helpers/quran";

// What a teacher does with a drafted plan: read, edit, remove, approve, reject.
// The plan is made directly in the database (as the agent would leave it: PENDING).
// "Today" is Tuesday 30 June 2026; the plan is for the week starting Saturday 4 July.

const NOW = new Date("2026-06-30T10:00:00.000Z");
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

type World = Awaited<ReturnType<typeof build>>;
let w: World;

async function build() {
  await resetDatabase();
  await seedMiniReference();
  await prisma.schoolSettings.update({ where: { id: 1 }, data: { timezone: "UTC" } });
  const user = (role: Role, name: string, status: UserStatus = "ACTIVE") => createTestUser({ role, status, fullName: name, email: `${name}@example.invalid` });
  const teacher = await user("TEACHER", "t1");
  const assistant = await user("TEACHER", "t1b");
  const other = await user("TEACHER", "t2");
  const admin = await user("ADMIN", "admin");
  const parent = await user("PARENT", "parent");
  const classA = await prisma.class.create({ data: { name: "Class A" } });
  const classB = await prisma.class.create({ data: { name: "Class B" } });
  await prisma.classTeacher.createMany({
    data: [
      { classId: classA.id, teacherId: teacher.id, role: "MAIN" },
      { classId: classA.id, teacherId: assistant.id, role: "ASSISTANT" },
      { classId: classB.id, teacherId: other.id, role: "MAIN" },
    ],
  });
  const student = await prisma.student.create({ data: { fullName: "Student One", ...splitName("Student One"), dateOfBirth: day("2015-03-09"), joinedOn: day("2026-01-01"), classId: classA.id } });
  await prisma.studentGuardian.create({ data: { studentId: student.id, parentId: parent.id, relationship: "MOTHER" } });
  const plan = await prisma.plan.create({
    data: {
      studentId: student.id,
      weekStart: day("2026-07-04"),
      items: {
        create: [
          { planDate: day("2026-07-04"), lessonType: "NEW", surahNumber: 2, startAyah: 1, endAyah: 3, reason: "REPEAT_WEAK" },
          { planDate: day("2026-07-05"), lessonType: "REVISION", surahNumber: 1, startAyah: 1, endAyah: 7, reason: "REVISE_RECENT" },
        ],
      },
    },
    include: { items: { orderBy: { id: "asc" } } },
  });
  return { teacher, assistant, other, admin, parent, classA, classB, student, plan, item1: plan.items[0], item2: plan.items[1] };
}

beforeEach(async () => {
  w = await build();
});
afterAll(disconnect);

const edit = (who: { id: number; role: Role }, itemId: number, over: Record<string, string> = {}) =>
  editPlanItem(who, itemId, { planDate: "2026-07-06", lessonType: "NEW", surahNumber: "2", startAyah: "4", endAyah: "6", reason: "NEXT_NEW", ...over }, "10.0.0.5");
const fresh = () => prisma.plan.findUniqueOrThrow({ where: { id: w.plan.id }, include: { items: { orderBy: { id: "asc" } } } });
const audit = async () => (await prisma.auditLog.findMany({ orderBy: { id: "asc" } })).map((a) => a.action);

describe("who can read a plan", () => {
  it("the student's teachers and the administrator can; a teacher of another class, a parent and an unknown role can not", async () => {
    expect(await getPlanFor(w.teacher, w.plan.id)).not.toBeNull();
    expect(await getPlanFor(w.assistant, w.plan.id)).not.toBeNull();
    expect(await getPlanFor(w.admin, w.plan.id)).not.toBeNull();
    expect(await getPlanFor(w.other, w.plan.id)).toBeNull();
    expect(await getPlanFor(w.parent, w.plan.id)).toBeNull();
    expect(await getPlanFor({ id: w.teacher.id, role: "NOBODY" as Role }, w.plan.id)).toBeNull();
    expect(await getPlanFor(w.teacher, 99999)).toBeNull();
  });

  it("shows each item with its pages, juz and surah name from the verified table, and the week's school days", async () => {
    const plan = await getPlanFor(w.teacher, w.plan.id);
    expect(plan?.items.map((i) => [i.surahName, i.firstPage, i.lastPage, i.juz])).toEqual([
      ["Test Two", 2, 2, 1],
      ["Test One", 1, 1, 1],
    ]);
    expect(plan?.days.map((d) => d.date.toISOString().slice(0, 10))).toEqual(["2026-07-04", "2026-07-05", "2026-07-06", "2026-07-07", "2026-07-08"]);
  });

  it("a teacher loses the plan when the student moves to another class", async () => {
    await prisma.student.update({ where: { id: w.student.id }, data: { classId: w.classB.id } });
    expect(await getPlanFor(w.teacher, w.plan.id)).toBeNull();
    expect(await getPlanFor(w.other, w.plan.id)).not.toBeNull();
  });

  it("the student's page lists their plans for teachers only", async () => {
    expect((await listPlansFor(w.teacher, w.student.id)).map((p) => [p.id, p.status, p._count.items])).toEqual([[w.plan.id, "PENDING", 2]]);
    expect(await listPlansFor(w.other, w.student.id)).toEqual([]);
    expect(await listPlansFor(w.parent, w.student.id)).toEqual([]);
    expect(await listPlansFor(w.admin, w.student.id)).toEqual([]);
  });
});

describe("approving", () => {
  it("records the teacher who approved and when, and writes an audit entry", async () => {
    expect(await approvePlan(w.teacher, w.plan.id, "10.0.0.5", NOW)).toMatchObject({ ok: true, planId: w.plan.id, studentId: w.student.id });
    expect(await fresh()).toMatchObject({ status: "APPROVED", decidedById: w.teacher.id, decidedAt: NOW });
    const entry = await prisma.auditLog.findFirstOrThrow();
    expect(entry).toMatchObject({ actorId: w.teacher.id, action: "PLAN_APPROVED", entityType: "plan", entityId: String(w.plan.id), ipAddress: "10.0.0.5" });
    expect(JSON.stringify(entry)).not.toMatch(/Student One|t1@/);
  });

  it.each<[string, () => { id: number; role: Role }]>([
    ["a teacher of another class", () => w.other],
    ["an administrator", () => w.admin],
    ["a parent of the student", () => w.parent],
  ])("is refused for %s, and the plan stays pending", async (_name, who) => {
    expect((await approvePlan(who(), w.plan.id, null, NOW)).ok).toBe(false);
    expect(await fresh()).toMatchObject({ status: "PENDING", decidedById: null, decidedAt: null });
    expect(await audit()).toEqual([]);
  });

  it.each<[string, UserStatus]>([
    ["suspended", "SUSPENDED"],
    ["removed", "REMOVED"],
  ])("is refused for a %s teacher", async (_name, status) => {
    await prisma.user.update({ where: { id: w.teacher.id }, data: { status, statusReason: "x", statusChangedAt: NOW } });
    expect(await approvePlan(w.teacher, w.plan.id, null, NOW)).toMatchObject({ ok: false, reason: "not_allowed" });
    expect((await fresh()).status).toBe("PENDING");
  });

  it("is refused for a caller who only CLAIMS to be the teacher", async () => {
    expect(await approvePlan({ id: w.parent.id, role: "TEACHER" }, w.plan.id, null, NOW)).toMatchObject({ ok: false, reason: "not_allowed" });
    expect((await fresh()).status).toBe("PENDING");
  });

  it("can only be done once, and a decided plan can not be decided again", async () => {
    await approvePlan(w.teacher, w.plan.id, null, NOW);
    expect(await approvePlan(w.teacher, w.plan.id, null, NOW)).toMatchObject({ ok: false, reason: "invalid_transition" });
    expect(await rejectPlan(w.teacher, w.plan.id, null, NOW)).toMatchObject({ ok: false, reason: "invalid_transition" });
    expect((await fresh()).status).toBe("APPROVED");
    expect(await audit()).toEqual(["PLAN_APPROVED"]);
  });

  it("an approval and a rejection at the same moment: exactly one wins", async () => {
    const results = await Promise.all([approvePlan(w.teacher, w.plan.id, null, NOW), rejectPlan(w.assistant, w.plan.id, null, NOW)]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect((await prisma.auditLog.count())).toBe(1);
    expect((await fresh()).status).not.toBe("PENDING");
  });

  it("an empty plan can not be approved", async () => {
    await prisma.planItem.deleteMany({ where: { planId: w.plan.id } });
    expect(await approvePlan(w.teacher, w.plan.id, null, NOW)).toMatchObject({ ok: false, reason: "invalid_transition", message: expect.stringContaining("no items") });
  });

  it("a plan whose week is over can not be approved, but the last day of the week still can", async () => {
    expect((await approvePlan(w.teacher, w.plan.id, null, day("2026-07-10"))).ok).toBe(true); // 6 days after the start
    await resetPlan();
    expect(await approvePlan(w.teacher, w.plan.id, null, new Date("2026-07-11T12:00:00.000Z"))).toMatchObject({ ok: false, reason: "invalid_transition", message: expect.stringContaining("week") });
  });

  async function resetPlan() {
    await prisma.plan.update({ where: { id: w.plan.id }, data: { status: "PENDING", decidedById: null, decidedAt: null } });
  }

  it("the database itself refuses an approval with nobody named", async () => {
    await expect(prisma.plan.update({ where: { id: w.plan.id }, data: { status: "APPROVED" } })).rejects.toThrow(/plans_decision_consistent/);
    await expect(prisma.plan.update({ where: { id: w.plan.id }, data: { decidedById: w.teacher.id } })).rejects.toThrow(/plans_decision_consistent/);
  });
});

describe("rejecting", () => {
  it("records who and when; the plan and its items stay in the records", async () => {
    expect((await rejectPlan(w.teacher, w.plan.id, null, NOW)).ok).toBe(true);
    expect(await fresh()).toMatchObject({ status: "REJECTED", decidedById: w.teacher.id, decidedAt: NOW });
    expect((await fresh()).items).toHaveLength(2);
    expect(await audit()).toEqual(["PLAN_REJECTED"]);
  });

  it.each<[string, () => { id: number; role: Role }]>([
    ["a teacher of another class", () => w.other],
    ["an administrator", () => w.admin],
    ["a parent", () => w.parent],
  ])("is refused for %s", async (_name, who) => {
    expect((await rejectPlan(who(), w.plan.id, null, NOW)).ok).toBe(false);
    expect((await fresh()).status).toBe("PENDING");
  });
});

describe("editing a pending plan", () => {
  it("changes the item, marks the plan as edited and writes an audit entry", async () => {
    expect(await edit(w.teacher, w.item1.id)).toMatchObject({ ok: true, planId: w.plan.id });
    const plan = await fresh();
    expect(plan.edited).toBe(true);
    expect(plan.status).toBe("PENDING");
    expect(plan.items[0]).toMatchObject({ planDate: day("2026-07-06"), lessonType: "NEW", surahNumber: 2, startAyah: 4, endAyah: 6, reason: "NEXT_NEW" });
    expect(plan.items[1]).toMatchObject({ surahNumber: 1, startAyah: 1, endAyah: 7 }); // the other item is untouched
    expect(await audit()).toEqual(["PLAN_ITEM_EDITED"]);
  });

  it("holds a teacher's edit to the real ayah data and the school days", async () => {
    const errors = async (over: Record<string, string>) => {
      const result = await edit(w.teacher, w.item1.id, over);
      return result.ok === false && result.reason === "invalid_input" ? Object.keys(result.fieldErrors) : result;
    };
    expect(await errors({ surahNumber: "3", startAyah: "1", endAyah: "1" })).toEqual(["endAyah"]); // not in the table
    expect(await errors({ endAyah: "9" })).toEqual(["endAyah"]); // beyond the surah
    expect(await errors({ startAyah: "5", endAyah: "4" })).toEqual(["endAyah"]);
    expect(await errors({ planDate: "2026-07-09" })).toEqual(["planDate"]); // a Thursday
    expect(await errors({ planDate: "2026-07-11" })).toEqual(["planDate"]); // next week
    expect(await errors({ planDate: "2026-02-30" })).toEqual(["planDate"]);
    expect(await errors({ lessonType: "EXAM" })).toEqual(["lessonType"]);
    expect(await errors({ reason: "BECAUSE" })).toEqual(["reason"]);
    expect(await errors({ surahNumber: "" })).toEqual(["surahNumber"]);
    expect(await prisma.auditLog.count()).toBe(0);
    expect((await fresh()).edited).toBe(false);
  });

  it("does not hold a teacher to the AI's history rules (revising what is not memorized is the teacher's call)", async () => {
    expect((await edit(w.teacher, w.item2.id, { lessonType: "REVISION", surahNumber: "2", startAyah: "1", endAyah: "3", reason: "FIX_MISTAKES" })).ok).toBe(true);
  });

  it.each<[string, () => { id: number; role: Role }]>([
    ["a teacher of another class", () => w.other],
    ["an administrator", () => w.admin],
    ["a parent", () => w.parent],
  ])("is refused for %s", async (_name, who) => {
    expect((await edit(who(), w.item1.id)).ok).toBe(false);
    expect((await fresh()).items[0]).toMatchObject({ surahNumber: 2, startAyah: 1, endAyah: 3 });
  });

  it("an item that does not exist looks the same as another class's item", async () => {
    expect(await edit(w.other, w.item1.id)).toEqual(await edit(w.other, 99999));
    expect(await edit(w.teacher, "abc" as unknown as number)).toMatchObject({ ok: false, reason: "not_found" });
  });

  it.each(["APPROVED", "REJECTED"] as const)("is refused once the plan is %s", async (status) => {
    await prisma.plan.update({ where: { id: w.plan.id }, data: { status, decidedById: w.teacher.id, decidedAt: NOW } });
    expect(await edit(w.teacher, w.item1.id)).toMatchObject({ ok: false, reason: "invalid_transition" });
    expect(await removePlanItem(w.teacher, w.item1.id)).toMatchObject({ ok: false, reason: "invalid_transition" });
    expect((await fresh()).items).toHaveLength(2);
    expect((await fresh()).items[0].startAyah).toBe(1);
  });

  it("an edit and an approval at the same moment never leave an approved plan that was edited after approval", async () => {
    const [editResult, approveResult] = await Promise.all([edit(w.teacher, w.item1.id), approvePlan(w.teacher, w.plan.id, null, NOW)]);
    expect(approveResult.ok).toBe(true);
    const plan = await fresh();
    // Either the edit came first (and is in the approved plan) or it was refused; the item matches what the audit says.
    const edited = await prisma.auditLog.count({ where: { action: "PLAN_ITEM_EDITED" } });
    expect(editResult.ok).toBe(edited === 1);
    expect(plan.items[0].startAyah).toBe(editResult.ok ? 4 : 1);
  });
});

describe("removing an item", () => {
  it("removes the line only; the plan stays, marked as edited", async () => {
    expect(await removePlanItem(w.teacher, w.item1.id, "10.0.0.6")).toMatchObject({ ok: true, planId: w.plan.id });
    const plan = await fresh();
    expect(plan.items.map((i) => i.id)).toEqual([w.item2.id]);
    expect(plan.edited).toBe(true);
    expect(await audit()).toEqual(["PLAN_ITEM_REMOVED"]);
  });

  it.each<[string, () => { id: number; role: Role }]>([
    ["a teacher of another class", () => w.other],
    ["an administrator", () => w.admin],
    ["a parent", () => w.parent],
  ])("is refused for %s", async (_name, who) => {
    expect((await removePlanItem(who(), w.item1.id)).ok).toBe(false);
    expect((await fresh()).items).toHaveLength(2);
  });
});

describe("the database allows one open plan per student and week", () => {
  const make = (status: "PENDING" | "APPROVED" | "REJECTED") =>
    prisma.plan.create({ data: { studentId: w.student.id, weekStart: day("2026-07-04"), status, ...(status === "PENDING" ? {} : { decidedById: w.teacher.id, decidedAt: NOW }) } });

  it("refuses a second pending or approved plan, but allows rejected ones and other weeks", async () => {
    await expect(make("PENDING")).rejects.toThrow();
    await expect(make("APPROVED")).rejects.toThrow();
    await expect(make("REJECTED")).resolves.toBeTruthy();
    await expect(make("REJECTED")).resolves.toBeTruthy();
    await expect(prisma.plan.create({ data: { studentId: w.student.id, weekStart: day("2026-07-11") } })).resolves.toBeTruthy();
  });

  it("refuses a plan item beyond its surah, even if the code is bypassed", async () => {
    await expect(prisma.planItem.create({ data: { planId: w.plan.id, planDate: day("2026-07-04"), lessonType: "NEW", surahNumber: 2, startAyah: 1, endAyah: 7, reason: "NEXT_NEW" } })).rejects.toThrow(/does not exist in surah 2/);
  });
});
