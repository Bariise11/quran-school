import { z } from "zod";
import { dateField } from "./validation";

// Input rules for attendance and lessons. Every rule runs on the server.

export const MAX_BACKDATE_DAYS = 31; // a teacher can fill in the last month, not rewrite old history
const DAY_MS = 24 * 60 * 60 * 1000;

export const NO_SURAH_THAT_LONG = "No surah has more than 286 ayahs.";
export const LESSON_TYPES = ["NEW", "REVISION"] as const;
export const LESSON_STATUSES = ["PASSED", "INCOMPLETE", "WEAK"] as const;
export const ATTENDANCE_STATUSES = ["PRESENT", "LATE", "ABSENT", "EXCUSED"] as const;
export const MISTAKE_TYPES = ["FORGOTTEN", "TAJWEED", "PRONUNCIATION", "SKIPPED"] as const;

// People on Arabic or Persian keyboards type digits like ٣ or ۳. Turn them into 0-9 first.
export const toAsciiDigits = (value: string) =>
  value
    .replace(/[\u0660-\u0669]/g, (c) => String(c.charCodeAt(0) - 0x0660))
    .replace(/[\u06f0-\u06f9]/g, (c) => String(c.charCodeAt(0) - 0x06f0));

// A day that is not in the future and not more than a month back.
export const recordingDate = (today: Date, emptyMessage: string) =>
  dateField(emptyMessage).superRefine((day, ctx) => {
    if (day > today) ctx.addIssue({ code: "custom", message: "The date can not be in the future." });
    else if (day < new Date(today.getTime() - MAX_BACKDATE_DAYS * DAY_MS)) {
      ctx.addIssue({ code: "custom", message: `The date can not be more than ${MAX_BACKDATE_DAYS} days ago.` });
    }
  });

export const wholeNumber = (empty: string, bad: string, max: number, tooBig: string = bad) =>
  z
    .string()
    .transform((value) => toAsciiDigits(value.trim()))
    .pipe(z.string().min(1, empty).regex(/^\d{1,3}$/, bad))
    .transform(Number)
    .pipe(z.number().min(1, bad).max(max, tooBig));

// "3, 7 12" becomes [3, 7, 12]. Empty means no mistakes of this kind.
const ayahList = z.string().transform((value, ctx) => {
  const numbers = new Set<number>();
  for (const token of toAsciiDigits(value).split(/[\s,\u060c;]+/).filter(Boolean)) {
    if (!/^\d{1,3}$/.test(token) || Number(token) < 1) {
      ctx.addIssue({ code: "custom", message: "Write ayah numbers separated by commas, for example 3, 7." });
      return z.NEVER;
    }
    numbers.add(Number(token));
  }
  return [...numbers].sort((a, b) => a - b);
});

export function lessonSchema(today: Date) {
  return z
    .object({
      lessonDate: recordingDate(today, "Enter the lesson date."),
      surahNumber: wholeNumber("Choose a surah.", "Choose a surah.", 114),
      startAyah: wholeNumber("Enter the first ayah.", "Enter the first ayah as a number.", 286, NO_SURAH_THAT_LONG),
      endAyah: wholeNumber("Enter the last ayah.", "Enter the last ayah as a number.", 286, NO_SURAH_THAT_LONG),
      lessonType: z.enum(LESSON_TYPES, { error: "Choose New lesson or Revision." }),
      status: z.enum(LESSON_STATUSES, { error: "Choose the result." }),
      forgotten: ayahList,
      tajweed: ayahList,
      pronunciation: ayahList,
      skipped: ayahList,
    })
    .superRefine((lesson, ctx) => {
      if (lesson.endAyah < lesson.startAyah) {
        ctx.addIssue({ code: "custom", path: ["endAyah"], message: "The last ayah can not be before the first ayah." });
        return;
      }
      for (const field of ["forgotten", "tajweed", "pronunciation", "skipped"] as const) {
        if (lesson[field].some((ayah) => ayah < lesson.startAyah || ayah > lesson.endAyah)) {
          ctx.addIssue({ code: "custom", path: [field], message: `Every ayah must be inside the lesson (${lesson.startAyah} to ${lesson.endAyah}).` });
        }
      }
    });
}

export const attendanceStatusSchema = z.enum(ATTENDANCE_STATUSES);
