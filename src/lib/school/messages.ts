import { Refused, type Tx } from "@/lib/admin-tx";
import { writeAudit } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { text } from "@/lib/users/validation";
import { studentScope, type Who } from "./access";
import { checkTeacherMessage, renderMessage } from "./message-rules";
import { notFound, runAsTeacher, type TeacherResult } from "./teacher-records";
import { parseId } from "./validation";

// Messages to parents. The AI drafts them (src/lib/agent/message-run.ts); here a TEACHER
// of the student reads, edits, approves or rejects them. THE APPROVAL RULE:
//
//   - a message is created PENDING, and only a teacher of the student can decide it;
//   - a parent can read only APPROVED messages, only of their own child, and only if they are
//     marked to receive messages (listApprovedMessagesFor below is the only parent-side read);
//   - the real names replace the placeholders here, after approval, never earlier.
//
// Nothing is e-mailed or texted: "approved" means the parent can read it in the app.

// ---------- the teacher's side ----------

const mayRead = (user: Who) => user.role === "TEACHER" || user.role === "ADMIN";

export async function getMessageFor(user: Who, messageId: number) {
  if (!mayRead(user)) return null;
  const message = await prisma.message.findFirst({
    where: { id: messageId, student: studentScope(user) },
    select: {
      id: true,
      kind: true,
      body: true,
      originalBody: true,
      edited: true,
      status: true,
      decidedAt: true,
      createdAt: true,
      decidedBy: { select: { fullName: true } },
      student: { select: { id: true, fullName: true, guardians: { where: { receivesMessages: true, parent: { status: "ACTIVE" } }, select: { parent: { select: { fullName: true } } }, orderBy: { isPrimary: "desc" } } } },
    },
  });
  if (!message) return null;
  const { guardians, ...student } = message.student;
  const recipients = guardians.map((g) => g.parent.fullName);
  return { ...message, student, recipients, preview: renderMessage(message.body, { studentName: student.fullName, parentName: recipients[0] ?? "(parent)" }) };
}

// The student's recent messages, for their page. Teachers only.
export async function listMessagesFor(user: Who, studentId: number) {
  if (user.role !== "TEACHER") return [];
  return prisma.message.findMany({
    where: { studentId, student: studentScope(user) },
    select: { id: true, kind: true, status: true, createdAt: true },
    orderBy: { id: "desc" },
    take: 5,
  });
}

async function lockPendingMessage(tx: Tx, teacher: Who, messageId: number) {
  await tx.$queryRaw`SELECT id FROM messages WHERE id = ${messageId} FOR UPDATE`;
  const message = await tx.message.findFirst({ where: { id: messageId, student: studentScope(teacher) }, select: { id: true, status: true, body: true, studentId: true } });
  if (!message) throw notFound("message");
  if (message.status !== "PENDING") throw new Refused("invalid_transition", "This message was already approved or rejected, so it can not be changed.");
  return message;
}

export async function editMessage(actor: Who, messageIdInput: unknown, bodyInput: unknown, ip: string | null = null): Promise<TeacherResult<{ messageId: number }>> {
  const messageId = parseId(messageIdInput);
  if (!messageId) return { ok: false, reason: "not_found", message: "This message does not exist, or is not one of yours." };
  const body = text(bodyInput).trim();
  const problem = checkTeacherMessage(body);
  if (problem) return { ok: false, reason: "invalid_input", fieldErrors: { body: [problem] } };

  return runAsTeacher(actor.id, async (tx, teacher) => {
    const message = await lockPendingMessage(tx, teacher, messageId);
    if (message.body !== body) {
      await tx.message.update({ where: { id: messageId }, data: { body, edited: true } });
      await writeAudit(tx, { actorId: teacher.id, action: "MESSAGE_EDITED", entityType: "message", entityId: messageId, summary: "A teacher edited a message draft", details: { studentId: message.studentId }, ip });
    }
    return { messageId };
  });
}

async function decide(actor: Who, messageIdInput: unknown, decision: "APPROVED" | "REJECTED", ip: string | null, now: Date): Promise<TeacherResult<{ messageId: number; studentId: number }>> {
  const messageId = parseId(messageIdInput);
  if (!messageId) return { ok: false, reason: "not_found", message: "This message does not exist, or is not one of yours." };

  return runAsTeacher(actor.id, async (tx, teacher) => {
    const message = await lockPendingMessage(tx, teacher, messageId);
    if (decision === "APPROVED") {
      // A message nobody can read would be approved for nothing.
      const receivers = await tx.studentGuardian.count({ where: { studentId: message.studentId, receivesMessages: true, parent: { status: "ACTIVE" } } });
      if (receivers === 0) throw new Refused("invalid_transition", "No parent is linked to receive messages for this student, so it can not be approved. Ask the administrator to link a parent.");
    }
    // The decision is written only while the message is still PENDING.
    const done = await tx.message.updateMany({ where: { id: messageId, status: "PENDING" }, data: { status: decision, decidedById: teacher.id, decidedAt: now } });
    if (done.count === 0) throw new Refused("invalid_transition", "This message was already approved or rejected.");
    await writeAudit(tx, {
      actorId: teacher.id,
      action: decision === "APPROVED" ? "MESSAGE_APPROVED" : "MESSAGE_REJECTED",
      entityType: "message",
      entityId: messageId,
      summary: decision === "APPROVED" ? "A teacher approved a message to parents" : "A teacher rejected a message draft",
      details: { studentId: message.studentId },
      ip,
    });
    return { messageId, studentId: message.studentId };
  });
}

export const approveMessage = (actor: Who, messageId: unknown, ip: string | null = null, now: Date = new Date()) => decide(actor, messageId, "APPROVED", ip, now);
export const rejectMessage = (actor: Who, messageId: unknown, ip: string | null = null, now: Date = new Date()) => decide(actor, messageId, "REJECTED", ip, now);

// ---------- the parent's side ----------

// The ONLY thing that gives a parent a message: approved messages about their own child, for a
// parent who is marked to receive messages, with the names filled in. Everything else is invisible.
export async function listApprovedMessagesFor(user: Who, studentId: number) {
  if (user.role !== "PARENT") return [];
  const [parent, rows] = await Promise.all([
    prisma.user.findUnique({ where: { id: user.id }, select: { fullName: true, status: true } }),
    prisma.message.findMany({
      where: { studentId, status: "APPROVED", student: { guardians: { some: { parentId: user.id, receivesMessages: true } } } },
      select: { id: true, kind: true, body: true, decidedAt: true, student: { select: { fullName: true } } },
      orderBy: { id: "desc" },
      take: 20,
    }),
  ]);
  if (!parent || parent.status !== "ACTIVE") return [];
  return rows.map((row) => ({ id: row.id, kind: row.kind, decidedAt: row.decidedAt, text: renderMessage(row.body, { studentName: row.student.fullName, parentName: parent.fullName }) }));
}
