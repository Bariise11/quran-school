import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import type { Who } from "./access";
import { studentScope } from "./access";
import { PROGRAM_LABELS } from "./labels";
import { PROGRAMS } from "./validation";

// The administrator's Students table: search, filters, sorting and paging.
//
// It shows the parents' names and phone numbers, which teachers and parents
// must never see, so it refuses anyone who is not an administrator. The search
// and the filters go through Prisma (the scope from access.ts is part of the
// same query); the sorting is done here, in code, because "sort by program" or
// "by the main guardian's name" is not one column in the database.

export const STUDENT_PAGE_SIZE = 20;
export const STUDENT_SEARCH_MAX = 80;
// A safety limit on one search. A school is far below it; if it is ever reached the page says so.
export const STUDENT_TABLE_CAP = 5000;

export const STUDENT_SORTS = ["name", "admission", "program", "class", "guardian", "enrolled", "status"] as const;
export type StudentSort = (typeof STUDENT_SORTS)[number];
export type SortDirection = "asc" | "desc";

export type StudentTableFilter = {
  search?: string;
  status?: "all" | "active" | "left";
  // "none" = students whose program is not set
  program?: (typeof PROGRAMS)[number] | "none";
  // "none" = students with no class yet
  classId?: number | "none";
  archived?: "all" | "no" | "yes";
  sort?: StudentSort;
  dir?: SortDirection;
  page?: number;
};

export type StudentTableRow = {
  id: number;
  fullName: string;
  admissionNo: string;
  program: (typeof PROGRAMS)[number] | null;
  className: string | null;
  // The main contact (an account or a contact record) and how many more there are.
  guardian: { name: string; phone: string | null; more: number } | null;
  joinedOn: Date;
  isActive: boolean;
  leftOn: Date | null;
};

const collator = new Intl.Collator("en", { sensitivity: "base", numeric: true });

export async function pageStudentTable(user: Who, filter: StudentTableFilter = {}) {
  if (user.role !== "ADMIN") throw new Error("Only an administrator can read this.");

  const search = (filter.search ?? "").trim().slice(0, STUDENT_SEARCH_MAX);
  const status = filter.status ?? "all";
  const archived = filter.archived ?? "all";
  const sort = filter.sort ?? "name";
  const dir = filter.dir ?? "asc";

  // "Archived" is a student who has left: the record is kept, never deleted.
  const where: Prisma.StudentWhereInput = {
    AND: [
      studentScope(user),
      search ? { OR: [{ fullName: { contains: search, mode: "insensitive" } }, { admissionNo: { contains: search, mode: "insensitive" } }] } : {},
      status === "all" ? {} : { isActive: status === "active" },
      archived === "all" ? {} : { isActive: archived === "no" },
      filter.program === undefined ? {} : { program: filter.program === "none" ? null : filter.program },
      filter.classId === undefined ? {} : { classId: filter.classId === "none" ? null : filter.classId },
    ],
  };

  const found = await prisma.student.findMany({
    where,
    select: {
      id: true,
      fullName: true,
      admissionNo: true,
      program: true,
      joinedOn: true,
      isActive: true,
      leftOn: true,
      class: { select: { name: true } },
      guardians: { select: { isPrimary: true, createdAt: true, parent: { select: { fullName: true, phone: true } } } },
      guardianContacts: { select: { isPrimary: true, createdAt: true, fullName: true, phone: true } },
    },
    take: STUDENT_TABLE_CAP,
  });

  const all: StudentTableRow[] = found.map((student) => {
    // The main contact first, then the one added first; accounts and contacts are counted together.
    const people = [
      ...student.guardians.map((g) => ({ isPrimary: g.isPrimary, createdAt: g.createdAt, name: g.parent.fullName, phone: g.parent.phone })),
      ...student.guardianContacts.map((g) => ({ isPrimary: g.isPrimary, createdAt: g.createdAt, name: g.fullName, phone: g.phone })),
    ].sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary) || a.createdAt.getTime() - b.createdAt.getTime());
    const [main] = people;
    return {
      id: student.id,
      fullName: student.fullName,
      admissionNo: student.admissionNo,
      program: student.program,
      className: student.class?.name ?? null,
      guardian: main ? { name: main.name, phone: main.phone, more: people.length - 1 } : null,
      joinedOn: student.joinedOn,
      isActive: student.isActive,
      leftOn: student.leftOn,
    };
  });

  // A missing value (no program, no class, no guardian) goes last in both directions.
  const text = (value: string | null | undefined, other: string | null | undefined) => {
    if (value == null || other == null) return value == null ? (other == null ? 0 : 1) : -1;
    return collator.compare(value, other) * (dir === "asc" ? 1 : -1);
  };
  const key: Record<StudentSort, (a: StudentTableRow, b: StudentTableRow) => number> = {
    name: (a, b) => text(a.fullName, b.fullName),
    admission: (a, b) => text(a.admissionNo, b.admissionNo),
    program: (a, b) => text(a.program && PROGRAM_LABELS[a.program], b.program && PROGRAM_LABELS[b.program]),
    class: (a, b) => text(a.className, b.className),
    guardian: (a, b) => text(a.guardian?.name, b.guardian?.name),
    enrolled: (a, b) => (a.joinedOn.getTime() - b.joinedOn.getTime()) * (dir === "asc" ? 1 : -1),
    status: (a, b) => (Number(b.isActive) - Number(a.isActive)) * (dir === "asc" ? 1 : -1),
  };
  all.sort((a, b) => key[sort](a, b) || collator.compare(a.fullName, b.fullName) || a.id - b.id);

  const total = all.length;
  const pages = Math.max(Math.ceil(total / STUDENT_PAGE_SIZE), 1);
  // A page number past the end (an old link) shows the last page instead of an empty one.
  const page = Math.min(Math.max(Math.trunc(filter.page ?? 1) || 1, 1), pages);
  const start = (page - 1) * STUDENT_PAGE_SIZE;
  const rows = all.slice(start, start + STUDENT_PAGE_SIZE);
  return { rows, total, page, pages, from: total === 0 ? 0 : start + 1, to: start + rows.length, capped: found.length >= STUDENT_TABLE_CAP };
}
