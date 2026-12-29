import { z } from "zod";
import { Refused, invalid, type Tx } from "@/lib/admin-tx";
import { writeAudit } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { text } from "@/lib/users/validation";
import { studentScope, type Who } from "./access";
import { isoDay, schoolToday } from "./dates";
import { PLAN_REASONS, checkDay, checkRange, weekDays } from "./plan-rules";
import { LESSON_TYPES, NO_SURAH_THAT_LONG, wholeNumber } from "./record-validation";
import { loadQuranTable } from "./quran-table";
import { notFound, runAsTeacher, type TeacherResult } from "./teacher-records";
import { dateField, parseId } from "./validation";

// What a TEACHER does with a drafted plan: read it, change or remove an item,
// approve it or reject it. A plan has no effect until it is approved, and only a
// teacher of that student can approve it (the AI code in src/lib/agent can not
// reach this file; tests/agent-safety.test.ts checks that).
//
// Every change locks the plan row first, so an edit and an approval at the same
// moment are handled one after the other, and only a PENDING plan can change.

const DAY_MS = 24 * 60 * 60 * 1000;

// ---------- reading ----------

const mayRead = (user: Who) => user.role === "TEACHER" || user.role === "ADMIN";

export async function getPlanFor(user: Who, planId: number) {
  if (!mayRead(user)) return null;
  const plan = await prisma.plan.findFirst({
    where: { id: planId, student: studentScope(user) },
    select: {
      id: true,
      status: true,
      weekStart: true,
      edited: true,
      decidedAt: true,
      createdAt: true,
      decidedBy: { select: { fullName: true } },
      student: { select: { id: true, fullName: true } },
      items: { select: { id: true, planDate: true, lessonType: true, surahNumber: true, startAyah: true, endAyah: true, reason: true }, orderBy: [{ planDate: "asc" }, { id: "asc" }] },
    },
  });
  if (!plan) return null;

  const [settings, table, surahs] = await Promise.all([
    prisma.schoolSettings.findUniqueOrThrow({ where: { id: 1 }, select: { schoolDays: true } }),
    loadQuranTable(),
    prisma.surah.findMany({ select: { number: true, nameLatin: true, ayahCount: true }, orderBy: { number: "asc" } }),
  ]);
  const names = new Map(surahs.map((s) => [s.number, s.nameLatin]));
  const days = weekDays(plan.weekStart, settings.schoolDays);
  return {
    ...plan,
    days,
    surahs,
    items: plan.items.map((item) => {
      const first = table.ayahs.get(item.surahNumber * 1000 + item.startAyah);
      const last = table.ayahs.get(item.surahNumber * 1000 + item.endAyah);
      return { ...item, surahName: names.get(item.surahNumber) ?? `Surah ${item.surahNumber}`, firstPage: first?.page ?? null, lastPage: last?.page ?? null, juz: first?.juz ?? null };
    }),
  };
}

// The student's recent plans, for their page. Teachers only.
export async function listPlansFor(user: Who, studentId: number) {
  if (user.role !== "TEACHER") return [];
  return prisma.plan.findMany({
    where: { studentId, student: studentScope(user) },
    select: { id: true, weekStart: true, status: true, _count: { select: { items: true } } },
    orderBy: [{ weekStart: "desc" }, { id: "desc" }],
    take: 5,
  });
}

// ---------- changing a pending plan ----------

async function lockPendingPlan(tx: Tx, teacher: Who, planId: number, what: "plan" | "plan item" = "plan") {
  await tx.$queryRaw`SELECT id FROM plans WHERE id = ${planId} FOR UPDATE`;
  const plan = await tx.plan.findFirst({ where: { id: planId, student: studentScope(teacher) }, select: { id: true, status: true, weekStart: true, studentId: true } });
  if (!plan) throw notFound(what);
  if (plan.status !== "PENDING") throw new Refused("invalid_transition", "This plan was already approved or rejected, so it can not be changed.");
  return plan;
}

const editSchema = z.object({
  planDate: dateField("Choose a day."),
  lessonType: z.enum(LESSON_TYPES, { error: "Choose New lesson or Revision." }),
  surahNumber: wholeNumber("Choose a surah.", "Choose a surah.", 114),
  startAyah: wholeNumber("Enter the first ayah.", "Enter the first ayah as a number.", 286, NO_SURAH_THAT_LONG),
  endAyah: wholeNumber("Enter the last ayah.", "Enter the last ayah as a number.", 286, NO_SURAH_THAT_LONG),
  reason: z.enum(PLAN_REASONS, { error: "Choose a reason." }),
});

// A teacher's edit has to follow the same rules about the real ayah data and the school
// days as the AI's plan. The history rules (revise only what is memorized) are not applied:
// the teacher knows the student.
export async function editPlanItem(actor: Who, itemIdInput: unknown, input: Record<string, unknown>, ip: string | null = null): Promise<TeacherResult<{ planId: number }>> {
  const itemId = parseId(itemIdInput);
  if (!itemId) return { ok: false, reason: "not_found", message: "This plan item does not exist, or is not one of yours." };
  const parsed = editSchema.safeParse({ planDate: text(input.planDate), lessonType: text(input.lessonType), surahNumber: text(input.surahNumber), startAyah: text(input.startAyah), endAyah: text(input.endAyah), reason: text(input.reason) });
  if (!parsed.success) return invalid(parsed.error);
  const edit = parsed.data;

  const [settings, table] = await Promise.all([prisma.schoolSettings.findUniqueOrThrow({ where: { id: 1 }, select: { schoolDays: true } }), loadQuranTable()]);

  return runAsTeacher(actor.id, async (tx, teacher) => {
    const item = await tx.planItem.findUnique({ where: { id: itemId }, select: { id: true, planId: true } });
    if (!item) throw notFound("plan item");
    const plan = await lockPendingPlan(tx, teacher, item.planId, "plan item");

    const dayProblem = checkDay(weekDays(plan.weekStart, settings.schoolDays), edit.planDate);
    const range = checkRange(table, edit.surahNumber, edit.startAyah, edit.endAyah);
    const fieldErrors: Record<string, string[]> = {};
    if (dayProblem) fieldErrors.planDate = [dayProblem];
    if ("problem" in range) fieldErrors.endAyah = [range.problem];
    if (Object.keys(fieldErrors).length > 0) throw new Refused("invalid_target", "", fieldErrors);

    await tx.planItem.update({ where: { id: itemId }, data: { planDate: edit.planDate, lessonType: edit.lessonType, surahNumber: edit.surahNumber, startAyah: edit.startAyah, endAyah: edit.endAyah, reason: edit.reason } });
    await tx.plan.update({ where: { id: plan.id }, data: { edited: true } });
    await writeAudit(tx, { actorId: teacher.id, action: "PLAN_ITEM_EDITED", entityType: "plan", entityId: plan.id, summary: "A teacher changed a plan item", details: { itemId, studentId: plan.studentId }, ip });
    return { planId: plan.id };
  });
}

// Removes a line from a draft. The plan itself is never deleted.
export async function removePlanItem(actor: Who, itemIdInput: unknown, ip: string | null = null): Promise<TeacherResult<{ planId: number }>> {
  const itemId = parseId(itemIdInput);
  if (!itemId) return { ok: false, reason: "not_found", message: "This plan item does not exist, or is not one of yours." };

  return runAsTeacher(actor.id, async (tx, teacher) => {
    const item = await tx.planItem.findUnique({ where: { id: itemId }, select: { id: true, planId: true } });
    if (!item) throw notFound("plan item");
    const plan = await lockPendingPlan(tx, teacher, item.planId, "plan item");
    await tx.planItem.delete({ where: { id: itemId } });
    await tx.plan.update({ where: { id: plan.id }, data: { edited: true } });
    await writeAudit(tx, { actorId: teacher.id, action: "PLAN_ITEM_REMOVED", entityType: "plan", entityId: plan.id, summary: "A teacher removed a plan item", details: { itemId, studentId: plan.studentId }, ip });
    return { planId: plan.id };
  });
}

// ---------- the decision ----------

async function decide(actor: Who, planIdInput: unknown, decision: "APPROVED" | "REJECTED", ip: string | null, now: Date): Promise<TeacherResult<{ planId: number; studentId: number }>> {
  const planId = parseId(planIdInput);
  if (!planId) return { ok: false, reason: "not_found", message: "This plan does not exist, or is not one of yours." };
  const today = await schoolToday(now);

  return runAsTeacher(actor.id, async (tx, teacher) => {
    const plan = await lockPendingPlan(tx, teacher, planId);
    if (decision === "APPROVED") {
      if ((await tx.planItem.count({ where: { planId } })) === 0) throw new Refused("invalid_transition", "A plan with no items can not be approved. Reject it instead.");
      if (plan.weekStart.getTime() + 6 * DAY_MS < today.getTime()) throw new Refused("invalid_transition", "The week of this plan is over, so it can not be approved. Reject it and draft a new one.");
    }
    // The decision is written only while the plan is still PENDING.
    const done = await tx.plan.updateMany({ where: { id: planId, status: "PENDING" }, data: { status: decision, decidedById: teacher.id, decidedAt: now } });
    if (done.count === 0) throw new Refused("invalid_transition", "This plan was already approved or rejected.");
    await writeAudit(tx, {
      actorId: teacher.id,
      action: decision === "APPROVED" ? "PLAN_APPROVED" : "PLAN_REJECTED",
      entityType: "plan",
      entityId: planId,
      summary: decision === "APPROVED" ? "A teacher approved a plan" : "A teacher rejected a plan",
      details: { studentId: plan.studentId, week: isoDay(plan.weekStart) },
      ip,
    });
    return { planId, studentId: plan.studentId };
  });
}

export const approvePlan = (actor: Who, planId: unknown, ip: string | null = null, now: Date = new Date()) => decide(actor, planId, "APPROVED", ip, now);
export const rejectPlan = (actor: Who, planId: unknown, ip: string | null = null, now: Date = new Date()) => decide(actor, planId, "REJECTED", ip, now);
