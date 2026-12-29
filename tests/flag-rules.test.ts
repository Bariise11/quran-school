import { describe, expect, it } from "vitest";
import { MIN_ATTENDANCE_DAYS, computeCandidates, countPlanProgress, countRepeatedMistakes, numbersIn, type CandidateInput } from "@/lib/agent/flags";

// WHEN IS A STUDENT "FALLING BEHIND"? Our code decides, from numbers and the school's thresholds.
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

const healthy: CandidateInput = {
  daysSinceJoined: 100,
  lastLessonDaysAgo: 2,
  noLessonDays: 7,
  attendance: { ratePercent: 90, recorded: 12, weeks: 4 },
  minAttendancePercent: 75,
  overdue: { pages: 0, oldestDaysSinceRevised: null, afterDays: 14 },
  mistakes: { repeatedAyahs: 0, total: 2 },
  plan: { itemsDue: 3, itemsDone: 3 },
  ratings: { recent: { average: 4.2, count: 3 }, earlier: { average: 4.4, count: 3 } },
};
const crossed = (input: CandidateInput) => computeCandidates(input).filter((c) => c.crossed).map((c) => c.kind);
const candidate = (input: CandidateInput, kind: string) => computeCandidates(input).find((c) => c.kind === kind)!;

describe("a healthy student has no flag", () => {
  it("crosses nothing", () => expect(crossed(healthy)).toEqual([]));
  it("lists every kind of problem, crossed or not, with the numbers behind it", () => {
    expect(computeCandidates(healthy).map((c) => c.kind)).toEqual(["NO_RECENT_LESSON", "LOW_ATTENDANCE", "REVISION_OVERDUE", "REPEATED_MISTAKES", "BEHIND_PLAN", "DROPPING_PERFORMANCE"]);
  });
});

describe("no recent lesson", () => {
  it("the threshold day itself is a problem, the day before is not", () => {
    expect(crossed({ ...healthy, lastLessonDaysAgo: 7 })).toEqual(["NO_RECENT_LESSON"]);
    expect(crossed({ ...healthy, lastLessonDaysAgo: 6 })).toEqual([]);
  });
  it("a student who joined only a few days ago is not flagged", () => {
    expect(crossed({ ...healthy, lastLessonDaysAgo: 9, daysSinceJoined: 5 })).toEqual([]);
  });
  it("follows the school's setting", () => {
    expect(crossed({ ...healthy, lastLessonDaysAgo: 4, noLessonDays: 3 })).toEqual(["NO_RECENT_LESSON"]);
  });
  it("its main number is the days since the last lesson", () => {
    expect(candidate({ ...healthy, lastLessonDaysAgo: 12 }, "NO_RECENT_LESSON")).toMatchObject({ main: 12, evidence: { daysSinceLastLesson: 12, thresholdDays: 7 } });
  });
});

describe("low attendance", () => {
  it("below the minimum rate is a problem; exactly the minimum is not", () => {
    expect(crossed({ ...healthy, attendance: { ratePercent: 74, recorded: 10, weeks: 4 } })).toEqual(["LOW_ATTENDANCE"]);
    expect(crossed({ ...healthy, attendance: { ratePercent: 75, recorded: 10, weeks: 4 } })).toEqual([]);
  });
  it(`needs at least ${MIN_ATTENDANCE_DAYS} marked days: a rate over fewer means nothing`, () => {
    expect(crossed({ ...healthy, attendance: { ratePercent: 0, recorded: MIN_ATTENDANCE_DAYS - 1, weeks: 4 } })).toEqual([]);
    expect(crossed({ ...healthy, attendance: { ratePercent: 0, recorded: MIN_ATTENDANCE_DAYS, weeks: 4 } })).toEqual(["LOW_ATTENDANCE"]);
  });
  it("no rate at all (nothing marked) is not a problem", () => {
    expect(crossed({ ...healthy, attendance: { ratePercent: null, recorded: 0, weeks: 4 } })).toEqual([]);
  });
});

describe("revision overdue, repeated mistakes, behind the plan", () => {
  it("any overdue page is a problem, with the number of pages as the main number", () => {
    const c = candidate({ ...healthy, overdue: { pages: 3, oldestDaysSinceRevised: 30, afterDays: 14 } }, "REVISION_OVERDUE");
    expect(c).toMatchObject({ crossed: true, main: 3, evidence: { overduePages: 3, oldestDaysSinceRevised: 30, thresholdDays: 14 } });
  });
  it("three ayahs with the same repeated mistake is a problem, two is not", () => {
    expect(crossed({ ...healthy, mistakes: { repeatedAyahs: 3, total: 9 } })).toEqual(["REPEATED_MISTAKES"]);
    expect(crossed({ ...healthy, mistakes: { repeatedAyahs: 2, total: 9 } })).toEqual([]);
  });
  it("two planned lessons not held is a problem, one is not", () => {
    expect(crossed({ ...healthy, plan: { itemsDue: 4, itemsDone: 2 } })).toEqual(["BEHIND_PLAN"]);
    expect(crossed({ ...healthy, plan: { itemsDue: 4, itemsDone: 3 } })).toEqual([]);
  });
  it("with no approved plan there is nothing to be behind", () => {
    expect(candidate({ ...healthy, plan: null }, "BEHIND_PLAN")).toMatchObject({ crossed: false, main: null });
  });
});

describe("dropping performance (from the ratings)", () => {
  const rated = (recent: { average: number | null; count: number }, earlier: { average: number | null; count: number }) => ({ ...healthy, ratings: { recent, earlier } });

  it("a fall of a whole point or more is a problem; a smaller fall is not", () => {
    expect(crossed(rated({ average: 3.4, count: 2 }, { average: 4.4, count: 2 }))).toEqual(["DROPPING_PERFORMANCE"]);
    expect(crossed(rated({ average: 3.5, count: 2 }, { average: 4.4, count: 2 }))).toEqual([]); // fell by 0.9
  });
  it("its main number is the fall, to one decimal, and the evidence holds both averages", () => {
    expect(candidate(rated({ average: 2.8, count: 3 }, { average: 4.3, count: 4 }), "DROPPING_PERFORMANCE")).toMatchObject({
      crossed: true,
      main: 1.5,
      evidence: { earlierAverage: 4.3, recentAverage: 2.8, earlierRatings: 4, recentRatings: 3, windowDays: 14, thresholdDrop: 1 },
    });
  });
  it("needs at least two ratings in each window (one rating is not a trend)", () => {
    expect(crossed(rated({ average: 1, count: 1 }, { average: 5, count: 3 }))).toEqual([]);
    expect(crossed(rated({ average: 1, count: 3 }, { average: 5, count: 1 }))).toEqual([]);
  });
  it("no ratings in a window means no problem and no number (nothing is invented)", () => {
    expect(candidate(rated({ average: null, count: 0 }, { average: 4, count: 3 }), "DROPPING_PERFORMANCE")).toMatchObject({ crossed: false, main: null });
  });
  it("a rise is never a problem", () => {
    expect(crossed(rated({ average: 5, count: 2 }, { average: 2, count: 2 }))).toEqual([]);
  });
});

describe("repeated mistakes are counted per ayah and kind across different lessons", () => {
  const lesson = (surahNumber: number, ...mistakes: [number, "TAJWEED" | "FORGOTTEN"][]) => ({ surahNumber, mistakes: mistakes.map(([ayahNumber, mistakeType]) => ({ ayahNumber, mistakeType })) });
  it("the same ayah and kind in two lessons counts once", () => {
    expect(countRepeatedMistakes([lesson(2, [5, "TAJWEED"]), lesson(2, [5, "TAJWEED"])])).toBe(1);
  });
  it("a different kind of mistake, a different ayah or a different surah does not repeat", () => {
    expect(countRepeatedMistakes([lesson(2, [5, "TAJWEED"]), lesson(2, [5, "FORGOTTEN"])])).toBe(0);
    expect(countRepeatedMistakes([lesson(2, [5, "TAJWEED"]), lesson(2, [6, "TAJWEED"])])).toBe(0);
    expect(countRepeatedMistakes([lesson(2, [5, "TAJWEED"]), lesson(3, [5, "TAJWEED"])])).toBe(0);
  });
  it("the same mistake twice in ONE lesson is not a repeat", () => {
    expect(countRepeatedMistakes([lesson(2, [5, "TAJWEED"], [5, "TAJWEED"])])).toBe(0);
  });
  it("counts each repeated ayah", () => {
    expect(countRepeatedMistakes([lesson(2, [5, "TAJWEED"], [6, "TAJWEED"]), lesson(2, [5, "TAJWEED"], [6, "TAJWEED"]), lesson(2, [7, "TAJWEED"])])).toBe(2);
  });
});

describe("how much of an approved plan was held", () => {
  const week = day("2026-07-04");
  const item = (planDate: string, lessonType: string, surahNumber: number, startAyah: number, endAyah: number) => ({ planDate: day(planDate), lessonType, surahNumber, startAyah, endAyah });
  const held = (lessonDate: string, lessonType: string, surahNumber: number, startAyah: number, endAyah: number) => ({ lessonDate: day(lessonDate), lessonType, surahNumber, startAyah, endAyah });
  const items = [item("2026-07-04", "NEW", 2, 1, 5), item("2026-07-05", "REVISION", 1, 1, 7), item("2026-07-07", "NEW", 2, 6, 10)];

  it("only lessons of days before today are due", () => {
    expect(countPlanProgress(items, [], week, day("2026-07-06"))).toEqual({ itemsDue: 2, itemsDone: 0 });
    expect(countPlanProgress(items, [], week, day("2026-07-04"))).toEqual({ itemsDue: 0, itemsDone: 0 });
  });
  it("a lesson of the same type and surah that overlaps the planned ayahs, in that week, counts", () => {
    expect(countPlanProgress(items, [held("2026-07-04", "NEW", 2, 3, 8)], week, day("2026-07-06")).itemsDone).toBe(1);
  });
  it.each([
    ["another type", held("2026-07-04", "REVISION", 2, 1, 5)],
    ["another surah", held("2026-07-04", "NEW", 3, 1, 5)],
    ["other ayahs", held("2026-07-04", "NEW", 2, 6, 9)],
    ["before the week", held("2026-07-03", "NEW", 2, 1, 5)],
    ["after today", held("2026-07-07", "NEW", 2, 1, 5)],
  ])("a lesson of %s does not count", (_name, lesson) => {
    expect(countPlanProgress(items, [lesson], week, day("2026-07-06")).itemsDone).toBe(0);
  });
});

describe("the numbers a parent message may quote", () => {
  it("collects every number inside any structure, and no text", () => {
    expect([...numbersIn({ a: 1, b: [2, { c: 3.5 }], d: "text 99", e: null, f: true })].sort()).toEqual([1, 2, 3.5]);
  });
});
