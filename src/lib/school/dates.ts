import { prisma } from "@/lib/prisma";

// "Today" for lessons and attendance is the school's calendar day, not the
// server's. The school's time zone is a setting (school_settings.timezone).
// Days are stored as whole dates, so a day is returned as midnight UTC of that
// calendar date, the same shape the database gives back.

export function schoolDay(now: Date, timeZone: string): Date {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  } catch {
    // An unknown time zone name must not stop the school from working: use UTC.
    return schoolDay(now, "UTC");
  }
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return new Date(`${part("year")}-${part("month")}-${part("day")}T00:00:00.000Z`);
}

export async function schoolToday(now: Date = new Date()): Promise<Date> {
  const settings = await prisma.schoolSettings.findUnique({ where: { id: 1 }, select: { timezone: true } });
  return schoolDay(now, settings?.timezone ?? "UTC");
}

export const isoDay = (date: Date) => date.toISOString().slice(0, 10);

const DAY_MS = 24 * 60 * 60 * 1000;
export const daysBetween = (later: Date, earlier: Date) => Math.round((later.getTime() - earlier.getTime()) / DAY_MS);
