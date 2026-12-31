import type { Prisma } from "@/generated/prisma/client";
import type { SessionUser } from "@/lib/auth/session";
import { prisma } from "@/lib/prisma";
import { LIST_LIMIT } from "@/lib/users/admin-users";

// WHO MAY SEE WHICH CLASS OR STUDENT. This is the one place that decides.
//
//   Administrator: everything.
//   Teacher:       only ACTIVE classes they are assigned to (class_teachers),
//                  and only the ACTIVE students in those classes.
//   Parent:        only the students linked to them (student_guardians),
//                  including a child who has left (the record is theirs to see);
//                  never a class page.
//
// Every page and action that shows a class or a student must read it through
// the functions below, and pass the signed-in user from requireRole(). The
// answer depends on the person's ROLE first and on the links second, so a
// parent who was linked to a class by mistake still gets no class access.
// A record outside the person's scope is reported exactly like a record that
// does not exist.
//
// tests/access-matrix.test.ts checks every role against every kind of record.

export type Who = Pick<SessionUser, "id" | "role">;

// A filter that matches nothing, for people who may see no records of a kind.
const nothing = () => ({ id: { in: [] as number[] } });

export function classScope(user: Who): Prisma.ClassWhereInput {
  switch (user.role) {
    case "ADMIN":
      return {};
    case "TEACHER":
      return { isActive: true, teachers: { some: { teacherId: user.id } } };
    default:
      return nothing();
  }
}

export function studentScope(user: Who): Prisma.StudentWhereInput {
  switch (user.role) {
    case "ADMIN":
      return {};
    case "TEACHER":
      return { isActive: true, class: { isActive: true, teachers: { some: { teacherId: user.id } } } };
    case "PARENT":
      return { guardians: { some: { parentId: user.id } } };
    default:
      return nothing();
  }
}

// ---------- classes ----------

const teachersOfClass = {
  select: { role: true, teacher: { select: { id: true, fullName: true } } },
  orderBy: [{ role: "asc" }, { teacher: { fullName: "asc" } }],
} satisfies Prisma.Class$teachersArgs;

export async function listClassesFor(user: Who) {
  return prisma.class.findMany({
    where: classScope(user),
    select: {
      id: true,
      name: true,
      isActive: true,
      teachers: teachersOfClass,
      _count: { select: { students: { where: { isActive: true } } } },
    },
    orderBy: [{ isActive: "desc" }, { name: "asc" }, { id: "asc" }],
    take: LIST_LIMIT,
  });
}

export async function getClassFor(user: Who, classId: number) {
  return prisma.class.findFirst({
    where: { AND: [{ id: classId }, classScope(user)] },
    select: {
      id: true,
      name: true,
      isActive: true,
      teachers: teachersOfClass,
      // Only the administrator also sees students who have left.
      students: {
        where: user.role === "ADMIN" ? {} : { isActive: true },
        select: { id: true, fullName: true, isActive: true },
        orderBy: [{ isActive: "desc" }, { fullName: "asc" }, { id: "asc" }],
        take: LIST_LIMIT,
      },
    },
  });
}

// ---------- students ----------

export type StudentFilter = { classId?: number; left?: boolean };

export async function listStudentsFor(user: Who, filter: StudentFilter = {}) {
  return prisma.student.findMany({
    where: {
      AND: [studentScope(user), filter.classId ? { classId: filter.classId } : {}, filter.left === undefined ? {} : { isActive: !filter.left }],
    },
    select: { id: true, fullName: true, isActive: true, leftOn: true, class: { select: { id: true, name: true } } },
    orderBy: [{ fullName: "asc" }, { id: "asc" }],
    take: LIST_LIMIT,
  });
}

export const STUDENT_PAGE_SIZE = 15;
export const SEARCH_MAX = 80;

export type StudentPageFilter = { search?: string; classId?: number; status?: "active" | "left" | "all"; page?: number };

// One page of the students list for the table: the same scope as listStudentsFor, plus a name search and paging.
// `total` counts every match (not just this page) so the table can say "21–30 of 83".
export async function pageStudentsFor(user: Who, filter: StudentPageFilter = {}) {
  const search = (filter.search ?? "").trim().slice(0, SEARCH_MAX);
  const status = filter.status ?? "active";
  const where: Prisma.StudentWhereInput = {
    AND: [
      studentScope(user),
      filter.classId ? { classId: filter.classId } : {},
      status === "all" ? {} : { isActive: status === "active" },
      search ? { fullName: { contains: search, mode: "insensitive" } } : {},
    ],
  };
  const total = await prisma.student.count({ where });
  const pages = Math.max(Math.ceil(total / STUDENT_PAGE_SIZE), 1);
  // A page number past the end (an old link) shows the last page instead of an empty one.
  const page = Math.min(Math.max(Math.trunc(filter.page ?? 1) || 1, 1), pages);
  const rows = await prisma.student.findMany({
    where,
    select: { id: true, fullName: true, isActive: true, leftOn: true, joinedOn: true, class: { select: { id: true, name: true } }, _count: { select: { guardians: true } } },
    orderBy: [{ fullName: "asc" }, { id: "asc" }],
    skip: (page - 1) * STUDENT_PAGE_SIZE,
    take: STUDENT_PAGE_SIZE,
  });
  return { rows, total, page, pages, from: total === 0 ? 0 : (page - 1) * STUDENT_PAGE_SIZE + 1, to: (page - 1) * STUDENT_PAGE_SIZE + rows.length };
}

// What a teacher or a parent may know about a student. The date of birth, the
// reason for leaving and the parents' contact details are NOT in it: those are
// read by the administrator's own functions (see admin-school.ts).
export async function getStudentFor(user: Who, studentId: number) {
  return prisma.student.findFirst({
    where: { AND: [{ id: studentId }, studentScope(user)] },
    select: {
      id: true,
      fullName: true,
      joinedOn: true,
      isActive: true,
      leftOn: true,
      class: { select: { id: true, name: true, isActive: true, teachers: teachersOfClass } },
    },
  });
}

// Real counts for the dashboards, inside the person's own scope.
export async function countsFor(user: Who): Promise<{ classes: number; students: number }> {
  const [classes, students] = await Promise.all([
    prisma.class.count({ where: { AND: [classScope(user), { isActive: true }] } }),
    prisma.student.count({ where: { AND: [studentScope(user), { isActive: true }] } }),
  ]);
  return { classes, students };
}
