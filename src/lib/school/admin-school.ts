import { z } from "zod";
import type { ClassTeacherRole, GuardianRelationship } from "@/generated/prisma/enums";
import { Refused, invalid, runAsAdmin, type AdminResult, type Tx } from "@/lib/admin-tx";
import { writeAudit } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { text } from "@/lib/users/validation";
import type { Who } from "./access";
import { classNameSchema, guardianSchema, leavingSchema, parseId, studentDetailsSchema, teacherRoleSchema } from "./validation";

// What an administrator can do with classes, students, teacher assignment and
// parent-child links. Every change runs through runAsAdmin (src/lib/admin-tx.ts):
// the actor is re-checked as an ACTIVE admin under a database lock, and the
// audit entry is written in the same transaction as the change.
//
// Nothing here deletes a person or a class. A class is deactivated, a student
// is marked as left; only the LINKS (who teaches a class, whose child is whose)
// can be removed, and the audit trail keeps the history of those.

const iso = (date: Date) => date.toISOString().slice(0, 10);

// ---------- classes ----------

async function assertClassNameFree(tx: Tx, name: string, exceptId?: number) {
  const clash = await tx.class.findFirst({
    where: { name: { equals: name, mode: "insensitive" }, ...(exceptId ? { id: { not: exceptId } } : {}) },
    select: { id: true },
  });
  if (clash) throw new Refused("duplicate", "A class with this name already exists.");
}

export async function createClass(actorId: number, input: { name: unknown }, ip: string | null = null): Promise<AdminResult<{ classId: number }>> {
  const parsed = z.object({ name: classNameSchema }).safeParse({ name: text(input.name) });
  if (!parsed.success) return invalid(parsed.error);

  return runAsAdmin(actorId, async (tx) => {
    await assertClassNameFree(tx, parsed.data.name);
    const created = await tx.class.create({ data: { name: parsed.data.name }, select: { id: true } });
    await writeAudit(tx, { actorId, action: "CLASS_CREATED", entityType: "class", entityId: created.id, summary: "Created a class", ip });
    return { classId: created.id };
  });
}

export async function renameClass(actorId: number, classId: number, input: { name: unknown }, ip: string | null = null): Promise<AdminResult<{ changed: boolean }>> {
  const parsed = z.object({ name: classNameSchema }).safeParse({ name: text(input.name) });
  if (!parsed.success) return invalid(parsed.error);

  return runAsAdmin(actorId, async (tx) => {
    const found = await tx.class.findUnique({ where: { id: classId }, select: { name: true } });
    if (!found) throw new Refused("not_found", "This class does not exist.");
    if (found.name === parsed.data.name) return { changed: false };

    await assertClassNameFree(tx, parsed.data.name, classId);
    await tx.class.update({ where: { id: classId }, data: { name: parsed.data.name } });
    await writeAudit(tx, { actorId, action: "CLASS_RENAMED", entityType: "class", entityId: classId, summary: "Renamed a class", ip });
    return { changed: true };
  });
}

// A class that still has students can not be switched off: they would be left
// in a class nobody can open. Move them or mark them as left first.
export async function setClassActive(actorId: number, classId: number, active: boolean, ip: string | null = null): Promise<AdminResult> {
  return runAsAdmin(actorId, async (tx) => {
    const found = await tx.class.findUnique({ where: { id: classId }, select: { isActive: true } });
    if (!found) throw new Refused("not_found", "This class does not exist.");
    if (found.isActive === active) {
      throw new Refused("invalid_transition", active ? "This class is already active." : "This class is already deactivated.");
    }
    if (!active) {
      const students = await tx.student.count({ where: { classId, isActive: true } });
      if (students > 0) {
        throw new Refused("invalid_transition", `This class still has ${students} ${students === 1 ? "student" : "students"}. Move them to another class or mark them as left first.`);
      }
    }
    await tx.class.update({ where: { id: classId }, data: { isActive: active } });
    await writeAudit(tx, {
      actorId,
      action: active ? "CLASS_REACTIVATED" : "CLASS_DEACTIVATED",
      entityType: "class",
      entityId: classId,
      summary: active ? "Reactivated a class" : "Deactivated a class",
      ip,
    });
    return {};
  });
}

// ---------- teacher assignment ----------

// Assigns a teacher to a class, or changes their role if they are already
// assigned. A class has at most one MAIN teacher: making someone main turns the
// previous main teacher into an assistant (the database enforces the same rule).
export async function assignTeacher(actorId: number, classId: number, teacherId: number, roleInput: unknown, ip: string | null = null): Promise<AdminResult> {
  const role = teacherRoleSchema.safeParse(text(roleInput));
  if (!role.success) return invalid(role.error);

  return runAsAdmin(actorId, async (tx) => {
    const found = await tx.class.findUnique({ where: { id: classId }, select: { isActive: true } });
    if (!found) throw new Refused("not_found", "This class does not exist.");
    if (!found.isActive) throw new Refused("invalid_target", "This class is not active. Reactivate it first.");

    const teacher = await tx.user.findUnique({ where: { id: teacherId }, select: { role: true, status: true } });
    if (teacher?.role !== "TEACHER" || teacher.status !== "ACTIVE") {
      throw new Refused("invalid_target", "Choose an active teacher account.");
    }

    const before: ClassTeacherRole | null = (await tx.classTeacher.findUnique({ where: { classId_teacherId: { classId, teacherId } }, select: { role: true } }))?.role ?? null;
    // Step down the old main teacher BEFORE the new one is saved.
    const replaced = role.data === "MAIN" ? (await tx.classTeacher.updateMany({ where: { classId, role: "MAIN", teacherId: { not: teacherId } }, data: { role: "ASSISTANT" } })).count : 0;

    if (before) await tx.classTeacher.update({ where: { classId_teacherId: { classId, teacherId } }, data: { role: role.data } });
    else await tx.classTeacher.create({ data: { classId, teacherId, role: role.data } });

    await writeAudit(tx, {
      actorId,
      action: "CLASS_TEACHER_ASSIGNED",
      entityType: "class_teacher",
      entityId: `${classId}:${teacherId}`,
      summary: before ? "Changed a teacher's role in a class" : "Assigned a teacher to a class",
      details: { classId, teacherId, role: role.data, ...(before ? { previousRole: before } : {}), ...(replaced ? { replacedMainTeacher: true } : {}) },
      ip,
    });
    return {};
  });
}

export async function unassignTeacher(actorId: number, classId: number, teacherId: number, ip: string | null = null): Promise<AdminResult> {
  return runAsAdmin(actorId, async (tx) => {
    const link = await tx.classTeacher.findUnique({ where: { classId_teacherId: { classId, teacherId } }, select: { role: true } });
    if (!link) throw new Refused("not_found", "This teacher is not assigned to this class.");

    await tx.classTeacher.delete({ where: { classId_teacherId: { classId, teacherId } } });
    await writeAudit(tx, {
      actorId,
      action: "CLASS_TEACHER_UNASSIGNED",
      entityType: "class_teacher",
      entityId: `${classId}:${teacherId}`,
      summary: "Removed a teacher from a class",
      details: { classId, teacherId, role: link.role },
      ip,
    });
    return {};
  });
}

// ---------- students ----------

export type StudentInput = { name: unknown; dateOfBirth: unknown; joinedOn: unknown };

export async function createStudent(
  actorId: number,
  input: StudentInput & { classId: unknown },
  ip: string | null = null,
  now: Date = new Date(),
): Promise<AdminResult<{ studentId: number }>> {
  const parsed = studentDetailsSchema(now).safeParse({ name: text(input.name), dateOfBirth: text(input.dateOfBirth), joinedOn: text(input.joinedOn) });
  if (!parsed.success) return invalid(parsed.error);
  const classId = parseId(input.classId);
  if (!classId) return { ok: false, reason: "invalid_input", fieldErrors: { classId: ["Choose a class."] } };
  const data = parsed.data;

  return runAsAdmin(actorId, async (tx) => {
    const found = await tx.class.findUnique({ where: { id: classId }, select: { isActive: true } });
    if (!found?.isActive) throw new Refused("invalid_target", "Choose an active class.");

    const created = await tx.student.create({
      data: { fullName: data.name, dateOfBirth: data.dateOfBirth, joinedOn: data.joinedOn, classId },
      select: { id: true },
    });
    await writeAudit(tx, { actorId, action: "STUDENT_CREATED", entityType: "student", entityId: created.id, summary: "Added a student", details: { classId }, ip });
    return { studentId: created.id };
  });
}

export async function updateStudent(actorId: number, studentId: number, input: StudentInput, ip: string | null = null, now: Date = new Date()): Promise<AdminResult<{ changed: string[] }>> {
  const parsed = studentDetailsSchema(now).safeParse({ name: text(input.name), dateOfBirth: text(input.dateOfBirth), joinedOn: text(input.joinedOn) });
  if (!parsed.success) return invalid(parsed.error);
  const data = parsed.data;

  return runAsAdmin(actorId, async (tx) => {
    const student = await tx.student.findUnique({ where: { id: studentId }, select: { fullName: true, dateOfBirth: true, joinedOn: true, leftOn: true } });
    if (!student) throw new Refused("not_found", "This student does not exist.");
    if (student.leftOn && data.joinedOn > student.leftOn) {
      throw new Refused("invalid_target", "The joining date can not be after the date the student left.");
    }

    const changed = [
      data.name !== student.fullName && "name",
      data.dateOfBirth.getTime() !== student.dateOfBirth.getTime() && "date of birth",
      data.joinedOn.getTime() !== student.joinedOn.getTime() && "joining date",
    ].filter((field): field is string => field !== false);
    if (changed.length === 0) return { changed };

    await tx.student.update({ where: { id: studentId }, data: { fullName: data.name, dateOfBirth: data.dateOfBirth, joinedOn: data.joinedOn } });
    // Field NAMES only: the audit trail does not copy personal data.
    await writeAudit(tx, { actorId, action: "STUDENT_UPDATED", entityType: "student", entityId: studentId, summary: `Edited ${changed.join(", ")}`, details: { fields: changed }, ip });
    return { changed };
  });
}

export async function moveStudent(actorId: number, studentId: number, classIdInput: unknown, ip: string | null = null): Promise<AdminResult> {
  const classId = parseId(classIdInput);
  if (!classId) return { ok: false, reason: "invalid_input", fieldErrors: { classId: ["Choose a class."] } };

  return runAsAdmin(actorId, async (tx) => {
    const student = await tx.student.findUnique({ where: { id: studentId }, select: { classId: true, isActive: true } });
    if (!student) throw new Refused("not_found", "This student does not exist.");
    if (!student.isActive) throw new Refused("invalid_transition", "This student has left. Reactivate the student first.");
    if (student.classId === classId) throw new Refused("invalid_transition", "The student is already in this class.");

    const target = await tx.class.findUnique({ where: { id: classId }, select: { isActive: true } });
    if (!target?.isActive) throw new Refused("invalid_target", "Choose an active class.");

    await tx.student.update({ where: { id: studentId }, data: { classId } });
    await writeAudit(tx, {
      actorId,
      action: "STUDENT_MOVED",
      entityType: "student",
      entityId: studentId,
      summary: "Moved a student to another class",
      details: { fromClassId: student.classId, toClassId: classId },
      ip,
    });
    return {};
  });
}

// "Removing" a student marks them as left. The record, the lessons and every
// link are kept.
export async function markStudentLeft(actorId: number, studentId: number, input: { reason: unknown; leftOn: unknown }, ip: string | null = null, now: Date = new Date()): Promise<AdminResult> {
  const parsed = leavingSchema(now).safeParse({ reason: text(input.reason), leftOn: text(input.leftOn) });
  if (!parsed.success) return invalid(parsed.error);
  const today = new Date(`${iso(now)}T00:00:00.000Z`);
  const leftOn = parsed.data.leftOn ?? today;

  return runAsAdmin(actorId, async (tx) => {
    const student = await tx.student.findUnique({ where: { id: studentId }, select: { isActive: true, joinedOn: true } });
    if (!student) throw new Refused("not_found", "This student does not exist.");
    if (!student.isActive) throw new Refused("invalid_transition", "This student has already left.");
    if (leftOn < student.joinedOn) throw new Refused("invalid_target", "The leaving date can not be before the joining date.");

    await tx.student.update({ where: { id: studentId }, data: { isActive: false, leftOn, leftReason: parsed.data.reason } });
    await writeAudit(tx, { actorId, action: "STUDENT_LEFT", entityType: "student", entityId: studentId, summary: "Marked a student as left", details: { leftOn: iso(leftOn) }, ip });
    return {};
  });
}

export async function reactivateStudent(actorId: number, studentId: number, ip: string | null = null): Promise<AdminResult> {
  return runAsAdmin(actorId, async (tx) => {
    const student = await tx.student.findUnique({ where: { id: studentId }, select: { isActive: true, class: { select: { isActive: true } } } });
    if (!student) throw new Refused("not_found", "This student does not exist.");
    if (student.isActive) throw new Refused("invalid_transition", "This student is already active.");
    if (!student.class.isActive) throw new Refused("invalid_target", "The student's class is not active. Reactivate the class first.");

    await tx.student.update({ where: { id: studentId }, data: { isActive: true, leftOn: null, leftReason: null } });
    await writeAudit(tx, { actorId, action: "STUDENT_REACTIVATED", entityType: "student", entityId: studentId, summary: "Reactivated a student", ip });
    return {};
  });
}

// ---------- parent-child links ----------

// Links a parent to a student, or changes an existing link. A student has at
// most one primary contact: choosing a new one steps the old one down. The
// first parent linked to a student becomes the primary contact.
export async function linkGuardian(actorId: number, studentId: number, parentId: number, input: { relationship: unknown; isPrimary: boolean }, ip: string | null = null): Promise<AdminResult> {
  const parsed = guardianSchema.safeParse({ relationship: text(input.relationship) });
  if (!parsed.success) return invalid(parsed.error);
  const relationship: GuardianRelationship = parsed.data.relationship;

  return runAsAdmin(actorId, async (tx) => {
    if (!(await tx.student.findUnique({ where: { id: studentId }, select: { id: true } }))) throw new Refused("not_found", "This student does not exist.");
    const parent = await tx.user.findUnique({ where: { id: parentId }, select: { role: true, status: true } });
    if (parent?.role !== "PARENT" || parent.status !== "ACTIVE") throw new Refused("invalid_target", "Choose an active parent account.");

    const existing = await tx.studentGuardian.findUnique({ where: { studentId_parentId: { studentId, parentId } }, select: { relationship: true, isPrimary: true } });
    const others = await tx.studentGuardian.count({ where: { studentId, parentId: { not: parentId } } });
    const isPrimary = input.isPrimary || (!existing && others === 0);

    if (isPrimary) await tx.studentGuardian.updateMany({ where: { studentId, isPrimary: true, parentId: { not: parentId } }, data: { isPrimary: false } });
    if (existing) await tx.studentGuardian.update({ where: { studentId_parentId: { studentId, parentId } }, data: { relationship, isPrimary } });
    else await tx.studentGuardian.create({ data: { studentId, parentId, relationship, isPrimary } });

    await writeAudit(tx, {
      actorId,
      action: existing ? "GUARDIAN_LINK_CHANGED" : "GUARDIAN_LINKED",
      entityType: "student_guardian",
      entityId: `${studentId}:${parentId}`,
      summary: existing ? "Changed a parent link" : "Linked a parent to a student",
      details: { studentId, parentId, relationship, isPrimary },
      ip,
    });
    return {};
  });
}

// The parent can no longer see the child from this moment: access is read from
// this link on every request.
export async function unlinkGuardian(actorId: number, studentId: number, parentId: number, ip: string | null = null): Promise<AdminResult> {
  return runAsAdmin(actorId, async (tx) => {
    const link = await tx.studentGuardian.findUnique({ where: { studentId_parentId: { studentId, parentId } }, select: { parentId: true } });
    if (!link) throw new Refused("not_found", "This parent is not linked to this student.");

    await tx.studentGuardian.delete({ where: { studentId_parentId: { studentId, parentId } } });
    await writeAudit(tx, {
      actorId,
      action: "GUARDIAN_UNLINKED",
      entityType: "student_guardian",
      entityId: `${studentId}:${parentId}`,
      summary: "Removed a parent link",
      details: { studentId, parentId },
      ip,
    });
    return {};
  });
}

// ---------- administrator-only reads ----------
// These show things teachers and parents must never see (contact details, the
// date of birth). The pages call requireRole("ADMIN") first, and these refuse
// anyone else too.

function assertAdmin(user: Who): void {
  if (user.role !== "ADMIN") throw new Error("Only an administrator can read this.");
}

const PICK_LIMIT = 500;

export async function listAssignableTeachers(user: Who) {
  assertAdmin(user);
  return prisma.user.findMany({ where: { role: "TEACHER", status: "ACTIVE" }, select: { id: true, fullName: true, email: true }, orderBy: [{ fullName: "asc" }, { id: "asc" }], take: PICK_LIMIT });
}

export async function listLinkableParents(user: Who) {
  assertAdmin(user);
  return prisma.user.findMany({ where: { role: "PARENT", status: "ACTIVE" }, select: { id: true, fullName: true, email: true }, orderBy: [{ fullName: "asc" }, { id: "asc" }], take: PICK_LIMIT });
}

export async function getStudentAdminDetails(user: Who, studentId: number) {
  assertAdmin(user);
  return prisma.student.findUnique({
    where: { id: studentId },
    select: {
      id: true,
      fullName: true,
      dateOfBirth: true,
      joinedOn: true,
      isActive: true,
      leftOn: true,
      leftReason: true,
      class: { select: { id: true, name: true, isActive: true } },
      guardians: {
        select: { relationship: true, isPrimary: true, parent: { select: { id: true, fullName: true, email: true, phone: true } } },
        orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }],
      },
    },
  });
}
