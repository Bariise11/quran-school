import { describe, expect, it } from "vitest";
import { schoolDay } from "@/lib/school/dates";
import { lessonSchema, toAsciiDigits } from "@/lib/school/record-validation";
import { computeProgress, summarizeAttendance, type Ayah, type ProgressLesson } from "@/lib/school/progress";

// The progress rules, tested on their own (no database). The reference table
// here is made up and tiny: surah 1 has 4 ayahs (2 on page 1, 2 on page 2),
// surah 2 has 2 ayahs (page 3, a different juz).
const ayahs: Ayah[] = [
  { surahNumber: 1, ayahNumber: 1, page: 1, juz: 1 },
  { surahNumber: 1, ayahNumber: 2, page: 1, juz: 1 },
  { surahNumber: 1, ayahNumber: 3, page: 2, juz: 1 },
  { surahNumber: 1, ayahNumber: 4, page: 2, juz: 1 },
  { surahNumber: 2, ayahNumber: 1, page: 3, juz: 2 },
  { surahNumber: 2, ayahNumber: 2, page: 3, juz: 2 },
];
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const TODAY = day("2026-06-30");
const lesson = (over: Partial<ProgressLesson>): ProgressLesson => ({ lessonDate: day("2026-06-20"), surahNumber: 1, startAyah: 1, endAyah: 2, lessonType: "NEW", status: "PASSED", ...over });

describe("what counts as memorized", () => {
  it("an empty history has no progress", () => {
    expect(computeProgress([], ayahs, TODAY, 14)).toEqual({ ayahsMemorized: 0, pagesMemorized: 0, memorizedPages: [], juzMemorized: [], overduePages: [], overdueAges: [], lastLessonOn: null, lastRevisionOn: null });
  });

  it("lists the memorized pages in order (for the Quran map)", () => {
    // surah 2 (page 3) and then surah 1 ayahs 3-4 (page 2): the list is by page number, not by lesson order
    const result = computeProgress([lesson({ surahNumber: 2, startAyah: 1, endAyah: 2 }), lesson({ startAyah: 3, endAyah: 4 })], ayahs, TODAY, 14);
    expect(result.memorizedPages).toEqual([2, 3]);
    expect(computeProgress([lesson({ startAyah: 1, endAyah: 1 })], ayahs, TODAY, 14).memorizedPages).toEqual([]); // half a page is not a page
  });

  it("a passed new lesson memorizes its ayahs", () => {
    expect(computeProgress([lesson({})], ayahs, TODAY, 14).ayahsMemorized).toBe(2);
  });

  it.each(["INCOMPLETE", "WEAK"] as const)("a %s new lesson memorizes nothing", (status) => {
    const result = computeProgress([lesson({ status })], ayahs, TODAY, 14);
    expect(result.ayahsMemorized).toBe(0);
    expect(result.pagesMemorized).toBe(0);
  });

  it("a revision lesson does not memorize anything new", () => {
    expect(computeProgress([lesson({ lessonType: "REVISION" })], ayahs, TODAY, 14).ayahsMemorized).toBe(0);
  });

  it("a page counts only when every ayah on it is memorized", () => {
    expect(computeProgress([lesson({ startAyah: 1, endAyah: 1 })], ayahs, TODAY, 14).pagesMemorized).toBe(0);
    expect(computeProgress([lesson({ startAyah: 1, endAyah: 2 })], ayahs, TODAY, 14).pagesMemorized).toBe(1);
  });

  it("two lessons can together complete a page", () => {
    const result = computeProgress([lesson({ startAyah: 3, endAyah: 3 }), lesson({ startAyah: 4, endAyah: 4, lessonDate: day("2026-06-21") })], ayahs, TODAY, 14);
    expect(result.pagesMemorized).toBe(1);
  });

  it("a juz counts only when every ayah of the juz is memorized", () => {
    expect(computeProgress([lesson({ startAyah: 1, endAyah: 4 })], ayahs, TODAY, 14).juzMemorized).toEqual([1]);
    expect(computeProgress([lesson({ startAyah: 1, endAyah: 3 })], ayahs, TODAY, 14).juzMemorized).toEqual([]);
    const both = computeProgress([lesson({ startAyah: 1, endAyah: 4 }), lesson({ surahNumber: 2, startAyah: 1, endAyah: 2 })], ayahs, TODAY, 14);
    expect(both.juzMemorized).toEqual([1, 2]);
    expect(both.pagesMemorized).toBe(3);
  });

  it("memorizing the same ayahs twice counts them once", () => {
    expect(computeProgress([lesson({}), lesson({ lessonDate: day("2026-06-25") })], ayahs, TODAY, 14).ayahsMemorized).toBe(2);
  });
});

describe("last lesson and last revision", () => {
  it("any lesson counts as a lesson, whatever its result", () => {
    const result = computeProgress([lesson({ status: "WEAK", lessonDate: day("2026-06-28") }), lesson({ lessonDate: day("2026-06-10") })], ayahs, TODAY, 14);
    expect(result.lastLessonOn).toEqual(day("2026-06-28"));
  });

  it("only revision lessons set the last revision", () => {
    expect(computeProgress([lesson({})], ayahs, TODAY, 14).lastRevisionOn).toBeNull();
    expect(computeProgress([lesson({}), lesson({ lessonType: "REVISION", status: "WEAK", lessonDate: day("2026-06-25") })], ayahs, TODAY, 14).lastRevisionOn).toEqual(day("2026-06-25"));
  });
});

describe("revision that is overdue", () => {
  const memorizedPageOne = lesson({ lessonDate: day("2026-06-10") }); // 20 days before TODAY

  it("a page not revised for the threshold number of days is overdue", () => {
    expect(computeProgress([memorizedPageOne], ayahs, TODAY, 14).overduePages).toEqual([1]);
  });

  it("says how many days each overdue page has waited", () => {
    expect(computeProgress([memorizedPageOne], ayahs, TODAY, 14).overdueAges).toEqual([20]);
  });

  it("the threshold day itself is overdue, the day before is not", () => {
    expect(computeProgress([lesson({ lessonDate: day("2026-06-16") })], ayahs, TODAY, 14).overduePages).toEqual([1]); // 14 days
    expect(computeProgress([lesson({ lessonDate: day("2026-06-17") })], ayahs, TODAY, 14).overduePages).toEqual([]); // 13 days
  });

  it("a passed revision makes the page fresh again", () => {
    const revised = lesson({ lessonType: "REVISION", lessonDate: day("2026-06-28") });
    expect(computeProgress([memorizedPageOne, revised], ayahs, TODAY, 14).overduePages).toEqual([]);
  });

  it("a weak or incomplete revision does not make the page fresh", () => {
    for (const status of ["WEAK", "INCOMPLETE"] as const) {
      const revised = lesson({ lessonType: "REVISION", lessonDate: day("2026-06-28"), status });
      expect(computeProgress([memorizedPageOne, revised], ayahs, TODAY, 14).overduePages).toEqual([1]);
    }
  });

  it("the least recently revised ayah decides", () => {
    const partlyRevised = lesson({ lessonType: "REVISION", startAyah: 1, endAyah: 1, lessonDate: day("2026-06-29") });
    expect(computeProgress([memorizedPageOne, partlyRevised], ayahs, TODAY, 14).overduePages).toEqual([1]);
  });

  it("a page that is not memorized is never overdue", () => {
    expect(computeProgress([lesson({ startAyah: 1, endAyah: 1, lessonDate: day("2026-05-01") })], ayahs, TODAY, 14).overduePages).toEqual([]);
  });

  it("the page that has waited longest comes first", () => {
    const result = computeProgress([lesson({ surahNumber: 1, startAyah: 3, endAyah: 4, lessonDate: day("2026-05-01") }), lesson({ lessonDate: day("2026-06-01") })], ayahs, TODAY, 14);
    expect(result.overduePages).toEqual([2, 1]);
  });
});

describe("attendance summary", () => {
  const rec = (iso: string, status: "PRESENT" | "ABSENT" | "LATE" | "EXCUSED") => ({ date: day(iso), status });

  it("no records means no rate (nothing is invented)", () => {
    expect(summarizeAttendance([], TODAY, 4)).toEqual({ present: 0, late: 0, absent: 0, excused: 0, recorded: 0, ratePercent: null });
  });

  it("late counts as attended; excused days are left out of the rate", () => {
    const result = summarizeAttendance([rec("2026-06-29", "PRESENT"), rec("2026-06-28", "LATE"), rec("2026-06-27", "ABSENT"), rec("2026-06-26", "EXCUSED")], TODAY, 4);
    expect(result).toEqual({ present: 1, late: 1, absent: 1, excused: 1, recorded: 4, ratePercent: 67 });
  });

  it("only the last N weeks count", () => {
    const old = rec("2026-06-02", "ABSENT"); // 28 days ago: outside 4 weeks
    const edge = rec("2026-06-03", "ABSENT"); // 27 days ago: inside
    expect(summarizeAttendance([old], TODAY, 4).recorded).toBe(0);
    expect(summarizeAttendance([edge], TODAY, 4).recorded).toBe(1);
  });

  it("only excused days gives no rate", () => {
    expect(summarizeAttendance([rec("2026-06-29", "EXCUSED")], TODAY, 4).ratePercent).toBeNull();
  });
});

describe("the school's calendar day", () => {
  const moment = new Date("2026-06-30T22:30:00.000Z");
  it("is the same as UTC for UTC", () => expect(schoolDay(moment, "UTC")).toEqual(day("2026-06-30")));
  it("moves to the next day east of UTC", () => expect(schoolDay(moment, "Asia/Riyadh")).toEqual(day("2026-07-01")));
  it("stays on the earlier day west of UTC", () => expect(schoolDay(new Date("2026-07-01T02:00:00.000Z"), "America/New_York")).toEqual(day("2026-06-30")));
  it("falls back to UTC for a time zone name that does not exist", () => expect(schoolDay(moment, "Not/AZone")).toEqual(day("2026-06-30")));
});

describe("lesson input rules", () => {
  const input = { lessonDate: "2026-06-29", surahNumber: "2", startAyah: "1", endAyah: "5", lessonType: "NEW", status: "PASSED", forgotten: "", tajweed: "", pronunciation: "", skipped: "" };
  const parse = (over: Record<string, string> = {}) => lessonSchema(TODAY).safeParse({ ...input, ...over });
  const errorsOf = (over: Record<string, string>) => {
    const result = parse(over);
    return result.success ? {} : Object.keys(result.error.flatten().fieldErrors);
  };

  it("accepts a normal lesson", () => expect(parse().success).toBe(true));

  it("reads Arabic-Indic and Persian digits", () => {
    expect(toAsciiDigits("٠١٢٣٤٥٦٧٨٩ ۰۱۲۳۴۵۶۷۸۹")).toBe("0123456789 0123456789");
    const result = parse({ surahNumber: "٢", startAyah: "١", endAyah: "٥", tajweed: "٣، ۴" });
    expect(result.success && result.data).toMatchObject({ surahNumber: 2, startAyah: 1, endAyah: 5, tajweed: [3, 4] });
  });

  it("reads a list of mistakes, sorted and without repeats", () => {
    const result = parse({ forgotten: "5, 3 3;4" });
    expect(result.success && result.data.forgotten).toEqual([3, 4, 5]);
  });

  it.each([
    ["a surah of 0", { surahNumber: "0" }, "surahNumber"],
    ["a surah of 115", { surahNumber: "115" }, "surahNumber"],
    ["a surah that is text", { surahNumber: "abc" }, "surahNumber"],
    ["no first ayah", { startAyah: "" }, "startAyah"],
    ["a first ayah of 0", { startAyah: "0" }, "startAyah"],
    ["a decimal ayah", { endAyah: "2.5" }, "endAyah"],
    ["a negative ayah", { endAyah: "-1" }, "endAyah"],
    ["the last ayah before the first", { startAyah: "4", endAyah: "2" }, "endAyah"],
    ["an unknown lesson type", { lessonType: "EXAM" }, "lessonType"],
    ["no result", { status: "" }, "status"],
    ["a mistake outside the lesson", { forgotten: "9" }, "forgotten"],
    ["a mistake list with a word in it", { skipped: "two" }, "skipped"],
    ["a lesson in the future", { lessonDate: "2026-07-01" }, "lessonDate"],
    ["a lesson more than 31 days ago", { lessonDate: "2026-05-29" }, "lessonDate"],
    ["a date that does not exist", { lessonDate: "2026-02-30" }, "lessonDate"],
  ])("refuses %s", (_name, over, field) => {
    expect(errorsOf(over)).toContain(field);
  });

  it("says why an ayah number above 286 is refused, instead of calling it 'not a number'", () => {
    const result = parse({ endAyah: "300" });
    expect(!result.success && result.error.flatten().fieldErrors.endAyah).toEqual(["No surah has more than 286 ayahs."]);
  });

  it("accepts today and exactly 31 days ago", () => {
    expect(parse({ lessonDate: "2026-06-30" }).success).toBe(true);
    expect(parse({ lessonDate: "2026-05-30" }).success).toBe(true);
  });
});
