import { describe, expect, it } from "vitest";
import { PLAN_LIMITS, ayahId, checkAgainstHistory, checkDay, checkRange, planWeek, type PlanItemInput, type QuranTable } from "@/lib/school/plan-rules";

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

describe("the week to plan", () => {
  const SCHOOL = [6, 7, 1, 2, 3]; // Saturday to Wednesday
  const iso = (d: Date) => d.toISOString().slice(0, 10);

  it("on a Tuesday, the next Saturday starts the week, with five school days", () => {
    const week = planWeek(day("2026-06-30"), 6, SCHOOL);
    expect(iso(week.weekStart)).toBe("2026-07-04");
    expect(week.days.map((d) => [d.slot, iso(d.date), d.weekday])).toEqual([
      [1, "2026-07-04", 6],
      [2, "2026-07-05", 7],
      [3, "2026-07-06", 1],
      [4, "2026-07-07", 2],
      [5, "2026-07-08", 3],
    ]);
  });

  it("on a Saturday, the plan is for that same week", () => {
    expect(iso(planWeek(day("2026-07-04"), 6, SCHOOL).weekStart)).toBe("2026-07-04");
  });

  it("on a Friday (not a school day), the plan is for the next day's week", () => {
    expect(iso(planWeek(day("2026-07-03"), 6, SCHOOL).weekStart)).toBe("2026-07-04");
  });

  it("follows the school's settings", () => {
    const week = planWeek(day("2026-06-30"), 1, [1, 2, 3, 4, 5]); // week starts Monday, Monday to Friday
    expect(iso(week.weekStart)).toBe("2026-07-06");
    expect(week.days).toHaveLength(5);
    expect(planWeek(day("2026-06-30"), 6, [6]).days).toHaveLength(1);
  });

  it("a day is accepted only if it is a school day of that week", () => {
    const { days } = planWeek(day("2026-06-30"), 6, SCHOOL);
    expect(checkDay(days, day("2026-07-08"))).toBeNull();
    expect(checkDay(days, day("2026-07-09"))).toMatch(/not a school day/); // Thursday
    expect(checkDay(days, day("2026-07-11"))).toMatch(/not a school day/); // the next week
  });
});

// A made-up table: surah 1 has 30 ayahs, each on its own page (1 to 30); surah 2 has 4 ayahs on page 40.
const table: QuranTable = {
  ayahCounts: new Map([
    [1, 30],
    [2, 4],
  ]),
  ayahs: new Map<number, { page: number; juz: number }>([
    ...Array.from({ length: 30 }, (_, i): [number, { page: number; juz: number }] => [ayahId(1, i + 1), { page: i + 1, juz: 1 }]),
    ...[1, 2, 3, 4].map((n): [number, { page: number; juz: number }] => [ayahId(2, n), { page: 40, juz: 2 }]),
  ]),
};
const D = day("2026-07-04");
const item = (over: Partial<PlanItemInput>): PlanItemInput => ({ planDate: D, lessonType: "NEW", surahNumber: 1, startAyah: 1, endAyah: 1, reason: "NEXT_NEW", ...over });

describe("a range must exist in the verified table", () => {
  it("gives the first and last page", () => {
    expect(checkRange(table, 1, 3, 5)).toEqual({ firstPage: 3, lastPage: 5 });
  });
  it.each([
    ["a surah that does not exist", 9, 1, 1, /does not exist/],
    ["an ayah beyond the surah", 2, 1, 5, /only 4 ayahs/],
    ["a last ayah before the first", 1, 5, 4, /not a valid range/],
    ["an ayah of 0", 1, 0, 3, /not a valid range/],
    ["a decimal ayah", 1, 1, 2.5, /not a valid range/],
    ["more pages than one item may cover", 1, 1, 11, /at most 10 per item/],
  ])("refuses %s", (_name, surah, start, end, message) => {
    expect(checkRange(table, surah, start, end)).toMatchObject({ problem: expect.stringMatching(message) });
  });
  it("accepts exactly the page limit", () => {
    expect(checkRange(table, 1, 1, PLAN_LIMITS.maxPagesPerItem)).toEqual({ firstPage: 1, lastPage: 10 });
  });
});

describe("the AI's plan against the student's history", () => {
  const memorized = new Set([ayahId(1, 1), ayahId(1, 2), ayahId(1, 3)]);

  it("accepts revision of memorized ayahs and new ayahs not yet memorized", () => {
    expect(checkAgainstHistory(table, memorized, [item({ lessonType: "REVISION", startAyah: 1, endAyah: 3, reason: "REVISE_RECENT" }), item({ startAyah: 4, endAyah: 5 })])).toEqual([]);
  });
  it("refuses revision that includes an ayah not memorized", () => {
    expect(checkAgainstHistory(table, memorized, [item({ lessonType: "REVISION", startAyah: 2, endAyah: 4 })])).toEqual([expect.stringContaining("already memorized")]);
  });
  it("refuses a new lesson that is all memorized already", () => {
    expect(checkAgainstHistory(table, memorized, [item({ startAyah: 1, endAyah: 3 })])).toEqual([expect.stringContaining("not memorized yet")]);
  });
  it("accepts a new lesson that is only partly new", () => {
    expect(checkAgainstHistory(table, memorized, [item({ startAyah: 3, endAyah: 4 })])).toEqual([]);
  });
  it("allows three items a day, not four", () => {
    const three = [4, 5, 6].map((n) => item({ startAyah: n, endAyah: n }));
    expect(checkAgainstHistory(table, memorized, three)).toEqual([]);
    expect(checkAgainstHistory(table, memorized, [...three, item({ startAyah: 7, endAyah: 7 })])).toEqual([expect.stringContaining("At most 3 items per day")]);
  });
  it("counts items per day, not per week", () => {
    const week = [4, 5, 6, 7].map((n, i) => item({ planDate: new Date(D.getTime() + i * 86_400_000), startAyah: n, endAyah: n }));
    expect(checkAgainstHistory(table, memorized, week)).toEqual([]);
  });
  it("caps the new pages of a week", () => {
    // Ayahs 4-13 and 14-23 are 10 pages each; 24-30 is 7 more: 27 pages in all, over the cap of 20.
    const items = [item({ startAyah: 4, endAyah: 13 }), item({ planDate: new Date(D.getTime() + 86_400_000), startAyah: 14, endAyah: 23 }), item({ planDate: new Date(D.getTime() + 2 * 86_400_000), startAyah: 24, endAyah: 30 })];
    expect(checkAgainstHistory(table, memorized, items)).toEqual([expect.stringContaining("at most 20 per week")]);
    expect(checkAgainstHistory(table, memorized, items.slice(0, 2))).toEqual([]); // exactly 20
  });
  it("revision pages do not count towards the cap of new pages", () => {
    const all = new Set(Array.from({ length: 30 }, (_, i) => ayahId(1, i + 1)));
    const items = [1, 2, 3].map((n) => item({ lessonType: "REVISION", planDate: new Date(D.getTime() + n * 86_400_000), startAyah: 1, endAyah: 10, reason: "REVISE_OVERDUE" }));
    expect(checkAgainstHistory(table, all, items)).toEqual([]);
  });
});
