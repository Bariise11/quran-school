// ONE real run of the AI agent on a made-up TEST student, in the TEST database only.
// Run it with:  npm run agent:try
//
// It needs a real ANTHROPIC_API_KEY in .env, and the real Quran reference imported into the
// test database (see docs/database.md). It refuses to touch any database whose name does not
// end in _test. It makes real API calls, so it costs a few cents.
//
// It creates a teacher, a class and one student with three weeks of made-up lessons, asks the
// agent for a weekly plan, and prints what happened. Nothing is approved: the draft stays
// pending, so you can open it in the app as that teacher and review it.
import "dotenv/config";

async function main(): Promise<number> {
  // Point the app's database code at the TEST database before it is loaded.
  const testUrl = process.env.TEST_DATABASE_URL;
  if (!testUrl) return fail("TEST_DATABASE_URL is not set in .env.");
  process.env.DATABASE_URL = testUrl;

  const { readAgentConfig } = await import("../src/lib/agent/config");
  const config = readAgentConfig();
  if (!config) return fail("ANTHROPIC_API_KEY in .env is missing or still CHANGE_ME. Put your real key there first.");

  const { prisma } = await import("../src/lib/prisma");
  const [{ name: database }] = await prisma.$queryRaw<{ name: string }[]>`SELECT current_database() AS name`;
  if (!database.endsWith("_test")) return fail(`Refusing to run on "${database}": the name must end in _test.`);
  console.log(`Database: ${database} (test). Model: ${config.model}.`);

  const surahCount = await prisma.surah.count();
  const ayahCount = await prisma.quranAyah.count();
  if (surahCount !== 114 || ayahCount !== 6236) return fail("The test database has no real Quran reference. Run the import against it first (npm run quran:import with DATABASE_URL set to the test database).");

  const { hashPassword } = await import("../src/lib/auth/password");
  const { schoolToday } = await import("../src/lib/school/dates");
  const { draftWeeklyPlan } = await import("../src/lib/agent/run");

  const today = await schoolToday();
  const ago = (days: number) => new Date(today.getTime() - days * 86_400_000);
  const stamp = Date.now().toString(36);

  // ---- the made-up test people (test database only) ----
  const password = `Try-${stamp}-Pass-1234`;
  const teacher = await prisma.user.create({ data: { role: "TEACHER", status: "ACTIVE", fullName: "Test Teacher", email: `agent-try-${stamp}@example.test`, passwordHash: await hashPassword(password) } });
  const cls = await prisma.class.create({ data: { name: `Agent try class ${stamp}` } });
  await prisma.classTeacher.create({ data: { classId: cls.id, teacherId: teacher.id, role: "MAIN" } });
  const student = await prisma.student.create({ data: { fullName: `Test Student ${stamp}`, firstName: "Test", lastName: `Student ${stamp}`, dateOfBirth: ago(365 * 10), joinedOn: ago(120), classId: cls.id } });

  // Three weeks of lessons from the end of the Quran, with real surah and ayah numbers.
  const lesson = (daysAgo: number, surahNumber: number, endAyah: number, lessonType: "NEW" | "REVISION", status: "PASSED" | "WEAK" | "INCOMPLETE") =>
    prisma.lesson.create({ data: { studentId: student.id, lessonDate: ago(daysAgo), surahNumber, startAyah: 1, endAyah, lessonType, status } });
  await lesson(20, 114, 6, "NEW", "PASSED");
  await lesson(19, 113, 5, "NEW", "PASSED");
  await lesson(18, 112, 4, "NEW", "PASSED");
  await lesson(13, 111, 5, "NEW", "PASSED");
  await lesson(12, 110, 3, "NEW", "PASSED");
  const weak = await lesson(6, 109, 6, "NEW", "WEAK");
  await lesson(5, 108, 3, "NEW", "INCOMPLETE");
  await lesson(4, 114, 6, "REVISION", "PASSED");
  await lesson(3, 113, 5, "REVISION", "PASSED");
  await prisma.mistake.createMany({
    data: [
      { lessonId: weak.id, ayahNumber: 2, mistakeType: "FORGOTTEN" },
      { lessonId: weak.id, ayahNumber: 4, mistakeType: "TAJWEED" },
      { lessonId: weak.id, ayahNumber: 5, mistakeType: "TAJWEED" },
    ],
  });
  const marks = ["PRESENT", "PRESENT", "LATE", "PRESENT", "ABSENT", "PRESENT", "PRESENT", "EXCUSED", "PRESENT", "ABSENT"] as const;
  await prisma.attendance.createMany({ data: marks.map((status, i) => ({ studentId: student.id, date: ago(i + 1), status })) });

  // ---- the real run ----
  console.log("Asking the real API for a plan (this takes some seconds)...");
  const result = await draftWeeklyPlan({ id: teacher.id, role: "TEACHER" }, student.id, { config });
  console.log("Result:", JSON.stringify(result));

  const log = await prisma.agentLog.findFirst({ where: { studentId: student.id }, orderBy: { id: "desc" } });
  if (log) {
    console.log("\nAgent log:");
    console.log(`  status ${log.status}, model ${log.model}, ${log.durationMs} ms`);
    console.log(`  tokens: ${log.inputTokens} in, ${log.outputTokens} out`);
    console.log(`  input:  ${log.inputSummary}`);
    console.log(`  output: ${log.outputSummary}`);
    if (log.errorMessage) console.log(`  error:  ${log.errorMessage}`);
    // Haiku 4.5 list price (USD per million tokens): 1 in, 5 out. An estimate only.
    const cost = ((log.inputTokens ?? 0) * 1 + (log.outputTokens ?? 0) * 5) / 1_000_000;
    console.log(`  estimated cost: about $${cost.toFixed(4)} (Haiku 4.5 list price; check the Console for the real figure)`);
  }

  if (result.ok) {
    const plan = await prisma.plan.findUniqueOrThrow({ where: { id: result.planId }, include: { items: { orderBy: [{ planDate: "asc" }, { id: "asc" }] } } });
    const surahs = new Map((await prisma.surah.findMany()).map((s) => [s.number, s.nameLatin]));
    console.log(`\nPlan ${plan.id}: status ${plan.status}, week of ${plan.weekStart.toISOString().slice(0, 10)}`);
    for (const item of plan.items) {
      const first = await prisma.quranAyah.findUniqueOrThrow({ where: { surahNumber_ayahNumber: { surahNumber: item.surahNumber, ayahNumber: item.startAyah } } });
      const last = await prisma.quranAyah.findUniqueOrThrow({ where: { surahNumber_ayahNumber: { surahNumber: item.surahNumber, ayahNumber: item.endAyah } } });
      console.log(`  ${item.planDate.toISOString().slice(0, 10)}  ${item.lessonType.padEnd(8)} ${surahs.get(item.surahNumber)} ${item.startAyah}-${item.endAyah} (page ${first.page}-${last.page})  ${item.reason}`);
    }
    console.log(`\nTo review it in the app (test database), sign in as:\n  email: ${teacher.email}\n  password: ${password}\n  student id: ${student.id}, plan id: ${plan.id}`);
  }
  await prisma.$disconnect();
  return result.ok ? 0 : 1;
}

function fail(message: string): number {
  console.error(message);
  return 1;
}

main().then(
  (code) => process.exit(code),
  (error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  },
);
