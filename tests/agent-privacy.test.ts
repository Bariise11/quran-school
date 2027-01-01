import { splitName } from "@/lib/school/validation";
import type Anthropic from "@anthropic-ai/sdk";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AgentConfig } from "@/lib/agent/config";
import { checkStudentForFlags } from "@/lib/agent/flag-run";
import { draftParentMessage } from "@/lib/agent/message-run";
import { draftWeeklyPlan } from "@/lib/agent/run";
import { createCharge, recordPayment } from "@/lib/fees/fees";
import { prisma } from "@/lib/prisma";
import { createTestUser, disconnect, resetDatabase } from "./helpers/db";
import { fakeApi, message, planItem, toolUse } from "./helpers/fake-api";
import { seedMiniReference } from "./helpers/quran";

// WHAT THE AGENT SEES. Everything sent to the API during a run is collected and
// searched. The student, the parent, the teacher and the class have distinctive
// names, emails, phone numbers and notes; none of them may appear.
// (Rule: docs/plan.md section 4: only IDs, numbers and fixed categories.)

const NOW = new Date("2026-06-30T10:00:00.000Z");
const CONFIG: AgentConfig = { apiKey: "test-key", model: "test-model", maxRunsPerDay: 30 };
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

const SECRETS = {
  studentName: "Zaynabzzq Quillfeather",
  firstName: "Zaynabzzq",
  parentName: "Hamdanzzq Quillfeather",
  parentEmail: "hamdanzzq.parent@private-mail.example",
  parentPhone: "+254700123987",
  teacherName: "Ustadhzzq Brightwater",
  teacherEmail: "ustadhzzq@school-private.example",
  className: "Secretclasszzq North",
  leavingNote: "free text note zzq about the family",
  privateRatingNote: "Privateratingnotezzq about family trouble",
  sharedRatingNote: "Sharedratingnotezzq praised the work",
  // Fees: what a family owes and pays is never sent either.
  feeLabel: "Feelabelzzq Swimming Trip",
  feePayer: "Payerzzq Fundi",
  feeReference: "Refzzq88",
  feeAmountInCents: "9876543",
};

const sent = { requests: [] as Anthropic.MessageCreateParamsNonStreaming[] };

beforeAll(async () => {
  await resetDatabase();
  await seedMiniReference();
  await prisma.schoolSettings.update({ where: { id: 1 }, data: { timezone: "UTC", schoolName: "Schoolzzq Academy" } });
  const teacher = await createTestUser({ role: "TEACHER", fullName: SECRETS.teacherName, email: SECRETS.teacherEmail });
  const parent = await createTestUser({ role: "PARENT", fullName: SECRETS.parentName, email: SECRETS.parentEmail });
  await prisma.user.update({ where: { id: parent.id }, data: { phone: SECRETS.parentPhone } });
  const cls = await prisma.class.create({ data: { name: SECRETS.className } });
  await prisma.classTeacher.create({ data: { classId: cls.id, teacherId: teacher.id, role: "MAIN" } });
  const student = await prisma.student.create({ data: { fullName: SECRETS.studentName, ...splitName(SECRETS.studentName), dateOfBirth: day("2015-03-09"), joinedOn: day("2026-01-01"), classId: cls.id, leftReason: SECRETS.leavingNote } });
  await prisma.studentGuardian.create({ data: { studentId: student.id, parentId: parent.id, relationship: "MOTHER" } });
  const lesson = await prisma.lesson.create({ data: { studentId: student.id, lessonDate: day("2026-06-20"), surahNumber: 1, startAyah: 1, endAyah: 7, lessonType: "NEW", status: "PASSED" } });
  await prisma.lesson.create({ data: { studentId: student.id, lessonDate: day("2026-06-25"), surahNumber: 2, startAyah: 1, endAyah: 3, lessonType: "NEW", status: "WEAK" } });
  await prisma.mistake.create({ data: { lessonId: lesson.id, ayahNumber: 3, mistakeType: "TAJWEED" } });
  // Ratings, with notes (one private, one shared with the parents). The agent may read the numbers, never a note.
  const rating = (periodStart: string, performance: number, note: string, shareWithParent: boolean) =>
    prisma.studentEvaluation.create({ data: { studentId: student.id, authorId: teacher.id, period: "DAY", periodStart: day(periodStart), behaviorRating: 4, performanceRating: performance, note, shareWithParent } });
  await rating("2026-06-10", 5, SECRETS.privateRatingNote, false);
  await rating("2026-06-12", 5, SECRETS.sharedRatingNote, true);
  await rating("2026-06-25", 3, SECRETS.privateRatingNote, false);
  await rating("2026-06-27", 3, SECRETS.sharedRatingNote, true);
  await prisma.attendance.createMany({
    data: [
      { studentId: student.id, date: day("2026-06-28"), status: "PRESENT" },
      { studentId: student.id, date: day("2026-06-29"), status: "ABSENT" },
    ],
  });

  // A fee charge and a payment with distinctive words and a distinctive amount.
  const admin = await createTestUser({ role: "ADMIN", email: "fees-admin@private-mail.example" });
  const charge = await createCharge(admin.id, student.id, { kind: "OTHER", label: SECRETS.feeLabel, amount: "98765.43", dueOn: "2026-06-01" });
  if (!charge.ok) throw new Error("charge refused");
  const payment = await recordPayment(admin.id, { payerName: SECRETS.feePayer, amount: "98765.43", paidOn: "2026-06-10", method: "CASH", reference: SECRETS.feeReference, allocations: [{ chargeId: charge.chargeId, amount: "98765.43" }] }, null, NOW);
  if (!payment.ok) throw new Error("payment refused");

  // The agent looks at everything it can, then hands in a plan.
  const api = fakeApi([
    message([toolUse("get_progress"), toolUse("get_recent_lessons"), toolUse("get_mistakes"), toolUse("get_attendance"), toolUse("get_ratings"), toolUse("get_week")]),
    message([toolUse("get_page_ranges", { from_page: 1, to_page: 3 })]),
    message([toolUse("submit_plan", { items: [planItem(1, "NEW", 2, 1, 3, "REPEAT_WEAK")] })]),
  ]);
  const result = await draftWeeklyPlan(teacher, student.id, { now: NOW, client: api.client, config: CONFIG });
  expect(result.ok).toBe(true);
  sent.requests = [...api.requests];

  // The flag run and the message run, too. A low revision limit makes a problem pass its threshold,
  // so the flag run really asks the API (a run with nothing to ask is skipped).
  await prisma.schoolSettings.update({ where: { id: 1 }, data: { revisionOverdueDays: 5 } });
  const flagApi = fakeApi([
    message([toolUse("get_flag_candidates"), toolUse("get_progress"), toolUse("get_recent_lessons"), toolUse("get_mistakes"), toolUse("get_attendance")]),
    message([toolUse("submit_flags", { flags: [{ kind: "REVISION_OVERDUE", severity: "LOW", quoted_number: 1 }] })]),
  ]);
  expect(await checkStudentForFlags(teacher, student.id, { now: NOW, client: flagApi.client, config: CONFIG })).toMatchObject({ ok: true, raised: 1, asked: true });
  const body = "Dear {parent_name}, {student_name} has some pages to revise at home. Please let us know if we can help. Best wishes, your child's teacher";
  const messageApi = fakeApi([message([toolUse("get_progress"), toolUse("get_attendance"), toolUse("get_flag_candidates")]), message([toolUse("submit_message", { body })])]);
  expect(await draftParentMessage(teacher, student.id, "FALLING_BEHIND", { now: NOW, client: messageApi.client, config: CONFIG })).toMatchObject({ ok: true });
  sent.requests.push(...flagApi.requests, ...messageApi.requests);
});
afterAll(disconnect);

const everything = () => JSON.stringify(sent.requests);

describe("nothing identifying is sent to the API", () => {
  it.each(Object.entries(SECRETS))("never sends the %s", (_name, secret) => {
    expect(everything()).not.toContain(secret);
  });

  it("never sends the school name, an email address, a phone number or a date of birth", () => {
    const all = everything();
    expect(all).not.toContain("Schoolzzq");
    expect(all).not.toMatch(/@/);
    expect(all).not.toMatch(/\+?\d{9,}/); // no phone-like run of digits
    expect(all).not.toMatch(/2015/); // the birth year
    expect(all).not.toMatch(/\d{4}-\d{2}-\d{2}/); // no exact date at all
  });

  it("sends the student only as a number, in all three kinds of run", () => {
    const firstMessages = sent.requests.map((r) => r.messages[0].content).filter((c, i, all) => all.indexOf(c) === i);
    expect(firstMessages).toHaveLength(3);
    const shapes = [/^Plan the coming school week for student \d+\.$/, /^Check student \d+ for signs of falling behind\.$/, /^Draft a caring, constructive note that the student is falling behind: [^{}]* for the parents of student \d+\.$/];
    for (const content of firstMessages) expect(shapes.some((shape) => shape.test(String(content))), String(content)).toBe(true);
    expect(firstMessages.join(" ")).not.toContain(SECRETS.studentName);
  });

  it("a note written with a rating, private or shared, never reaches the API, and no field of the ratings is a note", () => {
    expect(everything()).not.toContain("ratingnotezzq");
    expect(everything()).not.toMatch(/shareWithParent|share_with_parent|"note"/);
  });

  it("the message is saved with the placeholders, never with a name", async () => {
    const saved = await prisma.message.findFirstOrThrow();
    expect(saved.body).toContain("{student_name}");
    for (const secret of Object.values(SECRETS)) expect(saved.body).not.toContain(secret);
    expect(saved).toMatchObject({ status: "PENDING", decidedById: null });
  });

  it("every piece of data the agent receives is a number or a fixed category: no free text exists in it", () => {
    const allowed = new Set(["DAY", "WEEK", "DROPPING_PERFORMANCE", "NO_RECENT_LESSON", "LOW_ATTENDANCE", "REVISION_OVERDUE", "REPEATED_MISTAKES", "BEHIND_PLAN", "NEW", "REVISION", "PASSED", "INCOMPLETE", "WEAK", "FORGOTTEN", "TAJWEED", "PRONUNCIATION", "SKIPPED", "NEXT_NEW", "REPEAT_WEAK", "REVISE_OVERDUE", "REVISE_RECENT", "FIX_MISTAKES"]);
    const keys = new Set<string>();
    const strings: string[] = [];
    const walk = (value: unknown) => {
      if (typeof value === "string") strings.push(value);
      else if (Array.isArray(value)) value.forEach(walk);
      else if (value && typeof value === "object") {
        for (const [key, inner] of Object.entries(value)) {
          keys.add(key);
          walk(inner);
        }
      }
    };
    let toolResults = 0;
    for (const request of sent.requests) {
      for (const turn of request.messages) {
        if (turn.role !== "user" || typeof turn.content === "string") continue;
        for (const block of turn.content) {
          if (block.type !== "tool_result") continue;
          toolResults += 1;
          walk(JSON.parse(block.content as string));
        }
      }
    }
    expect(toolResults).toBeGreaterThanOrEqual(16); // the plan, flag and message runs together
    // Every string value is one of the fixed categories. A name, a note or a reason would show up here.
    expect(strings.filter((s) => !allowed.has(s))).toEqual([]);
    // And no field is called name, email, phone, note and so on.
    expect([...keys].filter((k) => /name|email|phone|address|note|birth|class|school|fee|parent|teacher/i.test(k))).toEqual([]);
  });

  it("the age is a whole number of years, and times are 'days ago'", () => {
    // What the agent read back from its tools (decoded, so quotes are not escaped).
    const results = sent.requests.flatMap((r) => r.messages.flatMap((m) => (m.role === "user" && typeof m.content !== "string" ? m.content : []))).flatMap((b) => (b.type === "tool_result" ? [String(b.content)] : []));
    const joined = results.join(" ");
    expect(joined).toContain('"ageYears":11');
    expect(joined).toContain('"daysAgo":5');
    expect(joined).toContain('"startsInDays":4');
    // The ratings arrive as numbers: averages and the latest entries (no note, no sharing choice).
    expect(joined).toContain('"performanceAverage":4');
    expect(joined).toContain('"behaviorAverage":4');
    expect(joined).toMatch(/"latest":\[\{"daysAgo":3,"period":"DAY","behavior":4,"performance":3\}/);
  });
});
