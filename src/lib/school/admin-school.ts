import { z } from "zod";
import type { ClassTeacherRole, GuardianRelationship } from "@/generated/prisma/enums";
import { Refused, invalid, runAsAdmin, type AdminResult, type FieldErrors, type Tx } from "@/lib/admin-tx";
import { writeAudit, type AuditEntry } from "@/lib/audit";
import { hashPassword } from "@/lib/auth/password";
import { prisma } from "@/lib/prisma";
import { text } from "@/lib/users/validation";
import type { Who } from "./access";
import { classNameSchema, guardianSchema, leavingSchema, newParentSchema, parseId, studentDetailsSchema, teacherRoleSchema } from "./validation";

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

export type StudentInput = { firstName: unknown; lastName: unknown; gender: unknown; program: unknown; dateOfBirth: unknown; joinedOn: unknown };

const studentFields = (input: StudentInput) => ({
  firstName: text(input.firstName),
  lastName: text(input.lastName),
  gender: text(input.gender),
  program: text(input.program),
  dateOfBirth: text(input.dateOfBirth),
  joinedOn: text(input.joinedOn),
});

// The parent typed in with the parent fields.
export type NewParentInput = {
  parentName: unknown;
  parentPhone: unknown;
  parentEmail: unknown;
  relationship: unknown;
  parentPassword: unknown;
  parentConfirmPassword: unknown;
};

// What to do about a parent while adding a student: nothing, link an account
// that already exists, or add a new parent (an account if an email was typed,
// otherwise a contact record).
export type ParentChoice = { mode: "none" } | { mode: "existing"; parentId: unknown; relationship: unknown } | ({ mode: "new" } & NewParentInput);

const parseNewParent = (input: NewParentInput) =>
  newParentSchema.safeParse({
    parentName: text(input.parentName),
    parentPhone: text(input.parentPhone),
    parentEmail: text(input.parentEmail),
    relationship: text(input.relationship),
    parentPassword: text(input.parentPassword),
    parentConfirmPassword: text(input.parentConfirmPassword),
  });
// passwordHash is filled only when an email was typed (an account is made).
type NewParent = z.infer<typeof newParentSchema> & { passwordHash: string | null };

const withHash = async (data: z.infer<typeof newParentSchema>): Promise<NewParent> => ({ ...data, passwordHash: data.parentEmail ? await hashPassword(data.parentPassword) : null });

const EMAIL_TAKEN = { reason: "email_taken", message: "Another account already uses this email address." } as const;

const audit = (tx: Tx, actorId: number, ip: string | null, action: string, entityType: string, entityId: number | string, summary: string, details?: AuditEntry["details"]) =>
  writeAudit(tx, { actorId, action, entityType, entityId, summary, ip, ...(details ? { details } : {}) });

// Saves the parent typed in. With an email: a sign-in account (active at once,
// because the admin is the approval and tells the parent the password) linked to
// the student. Without one: a contact record, which gives no access to anything.
// The first parent of a student, of either kind, is the main contact.
async function addParent(tx: Tx, actorId: number, studentId: number, parent: NewParent, ip: string | null, now: Date) {
  const isPrimary = (await tx.studentGuardian.count({ where: { studentId } })) + (await tx.guardianContact.count({ where: { studentId } })) === 0;

  if (parent.parentEmail && parent.passwordHash) {
    if (await tx.user.findUnique({ where: { email: parent.parentEmail }, select: { id: true } })) {
      throw new Refused("email_taken", EMAIL_TAKEN.message, { parentEmail: [EMAIL_TAKEN.message] });
    }
    const user = await tx.user.create({
      data: { fullName: parent.parentName, email: parent.parentEmail, phone: parent.parentPhone, role: "PARENT", passwordHash: parent.passwordHash, status: "ACTIVE", statusChangedAt: now, statusChangedById: actorId },
      select: { id: true },
    });
    await audit(tx, actorId, ip, "USER_CREATED", "user", user.id, "Created a PARENT account");
    await tx.studentGuardian.create({ data: { studentId, parentId: user.id, relationship: parent.relationship, isPrimary } });
    await audit(tx, actorId, ip, "GUARDIAN_LINKED", "student_guardian", `${studentId}:${user.id}`, "Linked a parent to a student", { studentId, parentId: user.id, relationship: parent.relationship, isPrimary });
    return;
  }

  const contact = await tx.guardianContact.create({
    data: { studentId, fullName: parent.parentName, phone: parent.parentPhone as string, relationship: parent.relationship, isPrimary },
    select: { id: true },
  });
  await audit(tx, actorId, ip, "GUARDIAN_CONTACT_ADDED", "guardian_contact", contact.id, "Added a parent contact without an account", { studentId, relationship: parent.relationship, isPrimary });
}

export async function createStudent(
  actorId: number,
  input: StudentInput & { classId: unknown; parent?: ParentChoice },
  ip: string | null = null,
  now: Date = new Date(),
): Promise<AdminResult<{ studentId: number }>> {
  const choice: ParentChoice = input.parent ?? { mode: "none" };
  const parsed = studentDetailsSchema(now).safeParse(studentFields(input));
  // The class is optional: empty means "no class yet".
  const classText = input.classId == null ? "" : String(input.classId).trim();
  const classId = classText === "" ? null : parseId(classText);
  const newParent = choice.mode === "new" ? parseNewParent(choice) : null;
  const existingId = choice.mode === "existing" ? parseId(choice.parentId) : null;
  const existingRelationship = choice.mode === "existing" ? guardianSchema.safeParse({ relationship: text(choice.relationship) }) : null;

  // Show every mistake at once, student and parent together.
  const fieldErrors: FieldErrors = {
    ...(parsed.success ? {} : z.flattenError(parsed.error).fieldErrors),
    ...(classText !== "" && !classId ? { classId: ["Choose a class from the list."] } : {}),
    ...(newParent && !newParent.success ? z.flattenError(newParent.error).fieldErrors : {}),
    ...(choice.mode === "existing" && !existingId ? { parentId: ["Choose a parent."] } : {}),
    ...(existingRelationship && !existingRelationship.success ? { relationship: z.flattenError(existingRelationship.error).fieldErrors.relationship } : {}),
  };
  if (!parsed.success || Object.keys(fieldErrors).length > 0) return { ok: false, reason: "invalid_input", fieldErrors };
  const data = parsed.data;
  // Hash outside the transaction: it is slow on purpose, and the lock is held meanwhile.
  const parent: NewParent | null = newParent?.success ? await withHash(newParent.data) : null;

  return runAsAdmin(
    actorId,
    async (tx) => {
      if (classId) {
        const found = await tx.class.findUnique({ where: { id: classId }, select: { isActive: true } });
        if (!found?.isActive) throw new Refused("invalid_target", "Choose an active class.");
      }
      if (existingId) {
        const account = await tx.user.findUnique({ where: { id: existingId }, select: { role: true, status: true } });
        if (account?.role !== "PARENT" || account.status !== "ACTIVE") throw new Refused("invalid_target", "Choose an active parent account.", { parentId: ["Choose an active parent account."] });
      }

      const created = await tx.student.create({
        data: {
          fullName: `${data.firstName} ${data.lastName}`,
          firstName: data.firstName,
          lastName: data.lastName,
          gender: data.gender,
          program: data.program,
          dateOfBirth: data.dateOfBirth,
          joinedOn: data.joinedOn,
          classId,
        },
        select: { id: true },
      });
      await audit(tx, actorId, ip, "STUDENT_CREATED", "student", created.id, "Added a student", { classId });

      if (parent) await addParent(tx, actorId, created.id, parent, ip, now);
      if (existingId && existingRelationship?.success) {
        await tx.studentGuardian.create({ data: { studentId: created.id, parentId: existingId, relationship: existingRelationship.data.relationship, isPrimary: true } });
        await audit(tx, actorId, ip, "GUARDIAN_LINKED", "student_guardian", `${created.id}:${existingId}`, "Linked a parent to a student", {
          studentId: created.id,
          parentId: existingId,
          relationship: existingRelationship.data.relationship,
          isPrimary: true,
        });
      }
      return { studentId: created.id };
    },
    EMAIL_TAKEN,
  );
}

// From the student page: a parent who is not saved yet (an account if an email is typed, otherwise a contact).
export async function addNewParent(actorId: number, studentId: number, input: NewParentInput, ip: string | null = null, now: Date = new Date()): Promise<AdminResult> {
  const parsed = parseNewParent(input);
  if (!parsed.success) return invalid(parsed.error);
  const parent = await withHash(parsed.data);

  return runAsAdmin(
    actorId,
    async (tx) => {
      if (!(await tx.student.findUnique({ where: { id: studentId }, select: { id: true } }))) throw new Refused("not_found", "This student does not exist.");
      await addParent(tx, actorId, studentId, parent, ip, now);
      return {};
    },
    EMAIL_TAKEN,
  );
}

export async function updateStudent(actorId: number, studentId: number, input: StudentInput, ip: string | null = null, now: Date = new Date()): Promise<AdminResult<{ changed: string[] }>> {
  const parsed = studentDetailsSchema(now).safeParse(studentFields(input));
  if (!parsed.success) return invalid(parsed.error);
  const data = parsed.data;
  const fullName = `${data.firstName} ${data.lastName}`;

  return runAsAdmin(actorId, async (tx) => {
    const student = await tx.student.findUnique({ where: { id: studentId }, select: { fullName: true, gender: true, program: true, dateOfBirth: true, joinedOn: true, leftOn: true } });
    if (!student) throw new Refused("not_found", "This student does not exist.");
    if (student.leftOn && data.joinedOn > student.leftOn) {
      throw new Refused("invalid_target", "The enrolment date can not be after the date the student left.");
    }

    const changed = [
      fullName !== student.fullName && "name",
      data.gender !== student.gender && "gender",
      data.program !== student.program && "program",
      data.dateOfBirth?.getTime() !== student.dateOfBirth?.getTime() && "date of birth",
      data.joinedOn.getTime() !== student.joinedOn.getTime() && "enrolment date",
    ].filter((field): field is string => field !== false);
    if (changed.length === 0) return { changed };

    await tx.student.update({
      where: { id: studentId },
      data: { fullName, firstName: data.firstName, lastName: data.lastName, gender: data.gender, program: data.program, dateOfBirth: data.dateOfBirth, joinedOn: data.joinedOn },
    });
    // Field NAMES only: the audit trail does not copy personal data.
    await audit(tx, actorId, ip, "STUDENT_UPDATED", "student", studentId, `Edited ${changed.join(", ")}`, { fields: changed });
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
    if (student.class && !student.class.isActive) throw new Refused("invalid_target", "The student's class is not active. Reactivate the class first.");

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
  return prisma.user.findMany({ where: { role: "PARENT", status: "ACTIVE" }, select: { id: true, fullName: true, email: true, phone: true }, orderBy: [{ fullName: "asc" }, { id: "asc" }], take: PICK_LIMIT });
}

export async function getStudentAdminDetails(user: Who, studentId: number) {
  assertAdmin(user);
  return prisma.student.findUnique({
    where: { id: studentId },
    select: {
      id: true,
      fullName: true,
      firstName: true,
      lastName: true,
      admissionNo: true,
      gender: true,
      program: true,
      monthlyFeeCents: true,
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
      // Parents who have no sign-in account: a name and a phone only.
      guardianContacts: {
        select: { id: true, fullName: true, phone: true, relationship: true, isPrimary: true },
        orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }],
      },
    },
  });
}
