import { splitName } from "@/lib/school/validation";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import type { Prisma } from "@/generated/prisma/client";
import { createTestUser, disconnect, resetDatabase } from "./helpers/db";

// These tests try to break the check rules of migration "people_links_reference"
// on purpose. Each one expects the DATABASE itself to refuse, not our code.

beforeEach(resetDatabase);
afterAll(disconnect);

type Tx = Prisma.TransactionClient;
class Rollback extends Error {}

// Runs the steps in a transaction that is always rolled back, so tables that
// resetDatabase does not empty (settings, Quran reference) are left untouched.
async function inRollback(steps: (tx: Tx) => Promise<void>): Promise<void> {
  await prisma
    .$transaction(async (tx) => {
      await steps(tx);
      throw new Rollback();
    })
    .catch((error) => {
      if (!(error instanceof Rollback)) throw error;
    });
}

async function makeStudent(overrides: Record<string, unknown> = {}) {
  const klass = await prisma.class.create({ data: { name: "Class A" } });
  return prisma.student.create({
    data: {
      fullName: "Test Student", ...splitName("Test Student"),
      dateOfBirth: new Date("2015-01-01"),
      classId: klass.id,
      joinedOn: new Date("2026-01-01"),
      ...overrides,
    },
  });
}

describe("users", () => {
  it("refuses a pending admin", async () => {
    await expect(createTestUser({ role: "ADMIN", status: "PENDING" })).rejects.toThrow(/users_pending_not_admin/);
  });

  it("accepts a pending teacher and a pending parent", async () => {
    await createTestUser({ role: "TEACHER", status: "PENDING" });
    await createTestUser({ role: "PARENT", status: "PENDING" });
    expect(await prisma.user.count({ where: { status: "PENDING" } })).toBe(2);
  });

  it("refuses a suspended or removed user without a reason and a time", async () => {
    const user = await createTestUser();
    for (const status of ["SUSPENDED", "REMOVED"] as const) {
      await expect(prisma.user.update({ where: { id: user.id }, data: { status } })).rejects.toThrow(
        /users_status_reason_required/,
      );
    }
    await expect(
      prisma.user.update({ where: { id: user.id }, data: { status: "REMOVED", statusReason: "left" } }),
    ).rejects.toThrow(/users_status_reason_required/);
  });

  it("accepts a removed user that has a reason and a time", async () => {
    const user = await createTestUser({ status: "REMOVED" });
    expect(user.status).toBe("REMOVED");
    expect(user.statusReason).not.toBeNull();
  });
});

describe("students", () => {
  it("refuses an inactive student without a leaving date", async () => {
    await expect(makeStudent({ isActive: false })).rejects.toThrow(/students_left_consistent/);
  });

  it("refuses a leaving date before the joining date", async () => {
    await expect(makeStudent({ isActive: false, leftOn: new Date("2025-12-31") })).rejects.toThrow(
      /students_left_after_joined/,
    );
  });

  it("accepts an inactive student with a leaving date", async () => {
    const student = await makeStudent({ isActive: false, leftOn: new Date("2026-06-01"), leftReason: "moved" });
    expect(student.isActive).toBe(false);
  });
});

describe("student details", () => {
  it("gives every new student an admission number that looks like QSA-2027-004", async () => {
    const a = await makeStudent();
    expect(a.admissionNo).toMatch(/^QSA-\d{4}-\d{3,}$/);
    expect(a.admissionNo.slice(4, 8)).toBe(String(new Date().getUTCFullYear()));
  });

  it("never gives two students the same number, even when they are added at the same moment", async () => {
    const klass = await prisma.class.create({ data: { name: "Class A" } });
    const added = await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        prisma.student.create({ data: { fullName: `Student ${i}`, firstName: "Student", lastName: String(i), dateOfBirth: new Date("2015-01-01"), classId: klass.id, joinedOn: new Date("2026-01-01") } }),
      ),
    );
    expect(new Set(added.map((s) => s.admissionNo)).size).toBe(8);
  });

  it("keeps numbers unique and whole after the 999th student (a number is never cut short)", async () => {
    await prisma.$executeRawUnsafe(`SELECT setval('admission_no_seq', 998)`);
    const numbers = [];
    for (let i = 0; i < 4; i++) numbers.push((await makeStudent({ fullName: `Student ${i}`, firstName: `S${i}` })).admissionNo.slice(-4));
    expect(numbers).toEqual(["-999", "1000", "1001", "1002"]);
  });

  it("refuses an admission number that is already used", async () => {
    const a = await makeStudent();
    await expect(makeStudent({ admissionNo: a.admissionNo })).rejects.toThrow(/admission_no/);
  });

  it("refuses a blank first name, and accepts a one-word name with an empty last name", async () => {
    await expect(makeStudent({ firstName: "  " })).rejects.toThrow(/students_first_name_not_blank/);
    expect(await makeStudent({ fullName: "Madonna", firstName: "Madonna", lastName: "" })).toMatchObject({ lastName: "" });
  });

  it("accepts a student with no date of birth, no class, no gender and no program (an older record)", async () => {
    const s = await makeStudent({ dateOfBirth: null, classId: null });
    expect(s).toMatchObject({ dateOfBirth: null, classId: null, gender: null, program: null });
  });

  it("stores a gender and a program, and refuses a value outside the list", async () => {
    const s = await makeStudent({ gender: "FEMALE", program: "MURAJAAH" });
    expect(s).toMatchObject({ gender: "FEMALE", program: "MURAJAAH" });
    await expect(prisma.$executeRawUnsafe(`UPDATE "students" SET "program" = 'KARATE' WHERE "id" = ${s.id}`)).rejects.toThrow(/program/);
    await expect(prisma.$executeRawUnsafe(`UPDATE "students" SET "gender" = 'OTHER' WHERE "id" = ${s.id}`)).rejects.toThrow(/gender/);
  });

  it("keeps a parent contact without an account, and refuses a blank name or phone", async () => {
    const s = await makeStudent();
    const contact = await prisma.guardianContact.create({ data: { studentId: s.id, fullName: "Fatima Yusuf", phone: "+252 61 555 0100", relationship: "MOTHER", isPrimary: true } });
    expect(contact).toMatchObject({ studentId: s.id, isPrimary: true });
    await expect(prisma.guardianContact.create({ data: { studentId: s.id, fullName: " ", phone: "+252 61 555 0100", relationship: "FATHER" } })).rejects.toThrow(/guardian_contacts_not_blank/);
    await expect(prisma.guardianContact.create({ data: { studentId: s.id, fullName: "Yusuf Ali", phone: "", relationship: "FATHER" } })).rejects.toThrow(/guardian_contacts_not_blank/);
  });

  it("does not allow a student who has a parent contact to be hard-deleted", async () => {
    const s = await makeStudent();
    await prisma.guardianContact.create({ data: { studentId: s.id, fullName: "Fatima Yusuf", phone: "+252 61 555 0100", relationship: "MOTHER" } });
    await expect(prisma.student.delete({ where: { id: s.id } })).rejects.toThrow();
    expect(await prisma.student.count()).toBe(1);
  });
});

describe("links between people", () => {
  it("allows only one MAIN teacher per class, but any number of assistants", async () => {
    const klass = await prisma.class.create({ data: { name: "Class A" } });
    const [t1, t2, t3] = [await createTestUser(), await createTestUser(), await createTestUser()];
    await prisma.classTeacher.create({ data: { classId: klass.id, teacherId: t1.id, role: "MAIN" } });
    await prisma.classTeacher.create({ data: { classId: klass.id, teacherId: t2.id, role: "ASSISTANT" } });
    await prisma.classTeacher.create({ data: { classId: klass.id, teacherId: t3.id, role: "ASSISTANT" } });
    await expect(
      prisma.classTeacher.create({ data: { classId: klass.id, teacherId: (await createTestUser()).id, role: "MAIN" } }),
    ).rejects.toThrow(/class_teachers_one_main|Unique constraint/);
  });

  it("allows only one primary guardian per student, but several guardians", async () => {
    const student = await makeStudent();
    const [p1, p2, p3] = [
      await createTestUser({ role: "PARENT" }),
      await createTestUser({ role: "PARENT" }),
      await createTestUser({ role: "PARENT" }),
    ];
    await prisma.studentGuardian.create({
      data: { studentId: student.id, parentId: p1.id, relationship: "MOTHER", isPrimary: true },
    });
    await prisma.studentGuardian.create({ data: { studentId: student.id, parentId: p2.id, relationship: "FATHER" } });
    await expect(
      prisma.studentGuardian.create({
        data: { studentId: student.id, parentId: p3.id, relationship: "GUARDIAN", isPrimary: true },
      }),
    ).rejects.toThrow(/student_guardians_one_primary|Unique constraint/);
  });

  it("does not allow the same parent to be linked to the same student twice", async () => {
    const student = await makeStudent();
    const parent = await createTestUser({ role: "PARENT" });
    const link = { studentId: student.id, parentId: parent.id, relationship: "MOTHER" as const };
    await prisma.studentGuardian.create({ data: link });
    await expect(prisma.studentGuardian.create({ data: link })).rejects.toThrow();
  });

  it("does not allow a teacher or a parent with links to be hard-deleted", async () => {
    const klass = await prisma.class.create({ data: { name: "Class A" } });
    const teacher = await createTestUser();
    await prisma.classTeacher.create({ data: { classId: klass.id, teacherId: teacher.id, role: "MAIN" } });
    await expect(prisma.user.delete({ where: { id: teacher.id } })).rejects.toThrow();
  });
});

describe("school_settings", () => {
  it("has exactly one row with the approved defaults", async () => {
    const rows = await prisma.schoolSettings.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: 1,
      currency: "KES",
      weekStartDay: 6,
      schoolDays: [6, 7, 1, 2, 3],
      noLessonDays: 7,
      minAttendancePercent: 75,
      attendanceWindowWeeks: 4,
      revisionOverdueDays: 14,
      schoolName: null,
      certificateSignatory: null,
    });
  });

  it("refuses a second row", async () => {
    await inRollback(async (tx) => {
      await expect(tx.$executeRawUnsafe(`INSERT INTO "school_settings" ("id") VALUES (2)`)).rejects.toThrow(
        /school_settings_single_row/,
      );
    });
  });

  it.each([
    ["a currency that is not three capital letters", `"currency" = 'usd'`, /school_settings_currency/],
    ["a week start day of 8", `"week_start_day" = 8`, /school_settings_week_start/],
    ["a school day of 8", `"school_days" = ARRAY[8]`, /school_settings_school_days/],
    ["no school days", `"school_days" = ARRAY[]::integer[]`, /school_settings_school_days/],
    ["a threshold of 0 days", `"no_lesson_days" = 0`, /school_settings_thresholds/],
    ["an attendance threshold of 101 percent", `"min_attendance_percent" = 101`, /school_settings_thresholds/],
  ])("refuses %s", async (_name, assignment, pattern) => {
    await inRollback(async (tx) => {
      await expect(tx.$executeRawUnsafe(`UPDATE "school_settings" SET ${assignment} WHERE "id" = 1`)).rejects.toThrow(
        pattern,
      );
    });
  });
});

describe("audit_logs", () => {
  const entry = { action: "TEST", entityType: "user", summary: "a test entry" };

  it("accepts a new entry", async () => {
    await inRollback(async (tx) => {
      const row = await tx.auditLog.create({ data: entry });
      expect(row.id).toBeGreaterThan(0);
    });
  });

  // Prisma reports the database's "restrict_violation" error with a generic
  // message, so these tests do not match the text. They check what matters: the
  // operation fails and the row is exactly as it was. (resetDatabase empties
  // the table with TRUNCATE, which the append-only trigger does not block.)
  it("refuses to change an entry, and the entry stays as it was", async () => {
    const row = await prisma.auditLog.create({ data: entry });
    await expect(prisma.auditLog.update({ where: { id: row.id }, data: { summary: "changed" } })).rejects.toThrow();
    expect((await prisma.auditLog.findUniqueOrThrow({ where: { id: row.id } })).summary).toBe(entry.summary);
  });

  it("refuses to delete an entry, and the entry is still there", async () => {
    const row = await prisma.auditLog.create({ data: entry });
    await expect(prisma.auditLog.delete({ where: { id: row.id } })).rejects.toThrow();
    expect(await prisma.auditLog.count({ where: { id: row.id } })).toBe(1);
  });
});

describe("Quran reference tables", () => {
  const sourceSql = `INSERT INTO "reference_sources" ("name", "url", "licence", "retrieved_at", "sha256")
    VALUES ('test', 'https://example.invalid', 'test', now(), '${"a".repeat(64)}') RETURNING "id"`;

  async function withSurah(tx: Tx, number: number, ayahCount: number) {
    const [{ id }] = await tx.$queryRawUnsafe<{ id: number }[]>(sourceSql);
    await tx.$executeRawUnsafe(
      `INSERT INTO "surahs" ("number", "ayah_count", "name_latin", "name_english", "source_id") VALUES (${number}, ${ayahCount}, 'x', 'x', ${id})`,
    );
  }
  const ayah = (tx: Tx, surah: number, ayahNumber: number, page = 1, juz = 1) =>
    tx.$executeRawUnsafe(
      `INSERT INTO "quran_ayahs" ("surah_number", "ayah_number", "page", "juz") VALUES (${surah}, ${ayahNumber}, ${page}, ${juz})`,
    );

  it("accepts an ayah that exists", async () => {
    await inRollback(async (tx) => {
      await withSurah(tx, 1, 7);
      await ayah(tx, 1, 7);
    });
  });

  it("refuses an ayah number above the surah's ayah count", async () => {
    await inRollback(async (tx) => {
      await withSurah(tx, 1, 7);
      await expect(ayah(tx, 1, 8)).rejects.toThrow(/ayah 8 does not exist in surah 1/);
    });
  });

  it("refuses an ayah of a surah that is not in the table", async () => {
    await inRollback(async (tx) => {
      await expect(ayah(tx, 2, 1)).rejects.toThrow();
    });
  });

  it.each([
    ["page 605", 605, 1, /quran_ayahs_page_range/],
    ["page 0", 0, 1, /quran_ayahs_page_range/],
    ["juz 31", 1, 31, /quran_ayahs_juz_range/],
    ["juz 0", 1, 0, /quran_ayahs_juz_range/],
  ])("refuses %s", async (_name, page, juz, pattern) => {
    await inRollback(async (tx) => {
      await withSurah(tx, 1, 7);
      await expect(ayah(tx, 1, 1, page, juz)).rejects.toThrow(pattern);
    });
  });

  it("refuses a surah number outside 1 to 114", async () => {
    await inRollback(async (tx) => {
      await expect(withSurah(tx, 115, 7)).rejects.toThrow(/surahs_number_range/);
    });
  });

  it("refuses a checksum that is not 64 hexadecimal characters", async () => {
    await inRollback(async (tx) => {
      await expect(tx.$executeRawUnsafe(sourceSql.replace("a".repeat(64), "xyz"))).rejects.toThrow(
        /reference_sources_sha256/,
      );
    });
  });
});
