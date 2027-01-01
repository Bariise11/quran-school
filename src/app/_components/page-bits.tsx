import Link from "next/link";
import type { ReactNode } from "react";
import type { ClassTeacherRole } from "@/generated/prisma/enums";

// Small pieces used by the class and student pages.

// Shown while a page waits for the signed-in person to be looked up.
export function Loading() {
  return <div role="status" aria-label="Loading" className="min-h-dvh" />;
}

export function BackLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <p className="mb-4 text-sm">
      <Link href={href} className="inline-flex min-h-10 items-center font-medium underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-ring">
        ← {children}
      </Link>
    </p>
  );
}

// Dates in the database are whole days stored at midnight UTC, so they are
// shown in UTC too (no day is lost or gained).
const dateFormat = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "UTC" });
export const formatDate = (date: Date) => dateFormat.format(date);

const dayFormat = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
export const formatDay = (date: Date) => dayFormat.format(date);

const badge = "inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium whitespace-nowrap";
export function Badge({ tone = "plain", children }: { tone?: "plain" | "green" | "grey" | "red"; children: ReactNode }) {
  const style = {
    plain: "border border-line bg-surface text-foreground",
    green: "bg-pill text-pill-text",
    grey: "border border-field text-muted",
    red: "border border-danger-line bg-danger-bg text-danger",
  }[tone];
  return <span className={`${badge} ${style}`}>{children}</span>;
}

export const TEACHER_ROLE_LABELS: Record<ClassTeacherRole, string> = { MAIN: "Main teacher", ASSISTANT: "Assistant" };

// "Main: Bilal Hassan · Assistants: A, B" or "No teacher assigned".
export function teachersSummary(teachers: { role: ClassTeacherRole; teacher: { fullName: string } }[]): string {
  if (teachers.length === 0) return "No teacher assigned";
  const names = (role: ClassTeacherRole) => teachers.filter((t) => t.role === role).map((t) => t.teacher.fullName);
  const parts = [];
  if (names("MAIN").length > 0) parts.push(`Main: ${names("MAIN").join(", ")}`);
  if (names("ASSISTANT").length > 0) parts.push(`${names("ASSISTANT").length === 1 ? "Assistant" : "Assistants"}: ${names("ASSISTANT").join(", ")}`);
  return parts.join(" · ");
}

export const studentCount = (count: number) => `${count} ${count === 1 ? "student" : "students"}`;
