-- CreateEnum
CREATE TYPE "user_role" AS ENUM ('ADMIN', 'TEACHER', 'PARENT');

-- CreateEnum
CREATE TYPE "lesson_type" AS ENUM ('NEW', 'REVISION');

-- CreateEnum
CREATE TYPE "lesson_status" AS ENUM ('PASSED', 'INCOMPLETE', 'WEAK');

-- CreateEnum
CREATE TYPE "mistake_type" AS ENUM ('FORGOTTEN', 'TAJWEED', 'PRONUNCIATION', 'SKIPPED');

-- CreateEnum
CREATE TYPE "attendance_status" AS ENUM ('PRESENT', 'ABSENT', 'LATE', 'EXCUSED');

-- CreateEnum
CREATE TYPE "approval_status" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "agent_action" AS ENUM ('GENERATE_PLAN', 'DRAFT_MESSAGE');

-- CreateEnum
CREATE TYPE "agent_log_status" AS ENUM ('SUCCESS', 'FAILED');

-- CreateTable
CREATE TABLE "users" (
    "id" SERIAL NOT NULL,
    "full_name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "password_hash" TEXT NOT NULL,
    "role" "user_role" NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "classes" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "teacher_id" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "classes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "students" (
    "id" SERIAL NOT NULL,
    "full_name" TEXT NOT NULL,
    "date_of_birth" DATE NOT NULL,
    "class_id" INTEGER NOT NULL,
    "parent_id" INTEGER NOT NULL,
    "joined_on" DATE NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "students_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lessons" (
    "id" SERIAL NOT NULL,
    "student_id" INTEGER NOT NULL,
    "lesson_date" DATE NOT NULL,
    "surah_number" INTEGER NOT NULL,
    "start_ayah" INTEGER NOT NULL,
    "end_ayah" INTEGER NOT NULL,
    "lesson_type" "lesson_type" NOT NULL,
    "status" "lesson_status" NOT NULL,

    CONSTRAINT "lessons_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mistakes" (
    "id" SERIAL NOT NULL,
    "lesson_id" INTEGER NOT NULL,
    "ayah_number" INTEGER NOT NULL,
    "mistake_type" "mistake_type" NOT NULL,

    CONSTRAINT "mistakes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attendance" (
    "id" SERIAL NOT NULL,
    "student_id" INTEGER NOT NULL,
    "date" DATE NOT NULL,
    "status" "attendance_status" NOT NULL,

    CONSTRAINT "attendance_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "plans" (
    "id" SERIAL NOT NULL,
    "student_id" INTEGER NOT NULL,
    "surah_number" INTEGER NOT NULL,
    "start_ayah" INTEGER NOT NULL,
    "end_ayah" INTEGER NOT NULL,
    "lesson_type" "lesson_type" NOT NULL,
    "reason" TEXT NOT NULL,
    "status" "approval_status" NOT NULL DEFAULT 'PENDING',
    "decided_by" INTEGER,
    "decided_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "plans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "messages" (
    "id" SERIAL NOT NULL,
    "student_id" INTEGER NOT NULL,
    "body" TEXT NOT NULL,
    "status" "approval_status" NOT NULL DEFAULT 'PENDING',
    "decided_by" INTEGER,
    "decided_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agent_logs" (
    "id" SERIAL NOT NULL,
    "triggered_by" INTEGER NOT NULL,
    "student_id" INTEGER,
    "action" "agent_action" NOT NULL,
    "input_summary" TEXT NOT NULL,
    "output_summary" TEXT NOT NULL,
    "plan_id" INTEGER,
    "message_id" INTEGER,
    "model" TEXT NOT NULL,
    "status" "agent_log_status" NOT NULL,
    "error_message" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "agent_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE INDEX "classes_teacher_id_idx" ON "classes"("teacher_id");

-- CreateIndex
CREATE INDEX "students_class_id_idx" ON "students"("class_id");

-- CreateIndex
CREATE INDEX "students_parent_id_idx" ON "students"("parent_id");

-- CreateIndex
CREATE INDEX "lessons_student_id_lesson_date_idx" ON "lessons"("student_id", "lesson_date");

-- CreateIndex
CREATE INDEX "mistakes_lesson_id_idx" ON "mistakes"("lesson_id");

-- CreateIndex
CREATE UNIQUE INDEX "attendance_student_id_date_key" ON "attendance"("student_id", "date");

-- CreateIndex
CREATE INDEX "plans_student_id_idx" ON "plans"("student_id");

-- CreateIndex
CREATE INDEX "plans_status_idx" ON "plans"("status");

-- CreateIndex
CREATE INDEX "plans_decided_by_idx" ON "plans"("decided_by");

-- CreateIndex
CREATE INDEX "messages_student_id_idx" ON "messages"("student_id");

-- CreateIndex
CREATE INDEX "messages_status_idx" ON "messages"("status");

-- CreateIndex
CREATE INDEX "messages_decided_by_idx" ON "messages"("decided_by");

-- CreateIndex
CREATE INDEX "agent_logs_triggered_by_idx" ON "agent_logs"("triggered_by");

-- CreateIndex
CREATE INDEX "agent_logs_student_id_idx" ON "agent_logs"("student_id");

-- CreateIndex
CREATE INDEX "agent_logs_plan_id_idx" ON "agent_logs"("plan_id");

-- CreateIndex
CREATE INDEX "agent_logs_message_id_idx" ON "agent_logs"("message_id");

-- AddForeignKey
ALTER TABLE "classes" ADD CONSTRAINT "classes_teacher_id_fkey" FOREIGN KEY ("teacher_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "students" ADD CONSTRAINT "students_class_id_fkey" FOREIGN KEY ("class_id") REFERENCES "classes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "students" ADD CONSTRAINT "students_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lessons" ADD CONSTRAINT "lessons_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "students"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mistakes" ADD CONSTRAINT "mistakes_lesson_id_fkey" FOREIGN KEY ("lesson_id") REFERENCES "lessons"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance" ADD CONSTRAINT "attendance_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "students"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "plans" ADD CONSTRAINT "plans_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "students"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "plans" ADD CONSTRAINT "plans_decided_by_fkey" FOREIGN KEY ("decided_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "messages" ADD CONSTRAINT "messages_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "students"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "messages" ADD CONSTRAINT "messages_decided_by_fkey" FOREIGN KEY ("decided_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_logs" ADD CONSTRAINT "agent_logs_triggered_by_fkey" FOREIGN KEY ("triggered_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_logs" ADD CONSTRAINT "agent_logs_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "students"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_logs" ADD CONSTRAINT "agent_logs_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "plans"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_logs" ADD CONSTRAINT "agent_logs_message_id_fkey" FOREIGN KEY ("message_id") REFERENCES "messages"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ---------------------------------------------------------------------
-- Check rules added by hand (Prisma 7 cannot express CHECK in schema.prisma).
-- See docs/database.md.
-- ---------------------------------------------------------------------

-- Quran references must be in a valid range.
ALTER TABLE "lessons"
  ADD CONSTRAINT "lessons_surah_range" CHECK ("surah_number" BETWEEN 1 AND 114),
  ADD CONSTRAINT "lessons_ayah_range"  CHECK ("start_ayah" >= 1 AND "end_ayah" >= "start_ayah");

ALTER TABLE "mistakes"
  ADD CONSTRAINT "mistakes_ayah_positive" CHECK ("ayah_number" >= 1);

ALTER TABLE "plans"
  ADD CONSTRAINT "plans_surah_range" CHECK ("surah_number" BETWEEN 1 AND 114),
  ADD CONSTRAINT "plans_ayah_range"  CHECK ("start_ayah" >= 1 AND "end_ayah" >= "start_ayah");

-- Approval consistency: a draft is either PENDING with no decision,
-- or decided (APPROVED / REJECTED) with who decided and when.
ALTER TABLE "plans"
  ADD CONSTRAINT "plans_decision_consistent" CHECK (
    ("status" = 'PENDING' AND "decided_by" IS NULL AND "decided_at" IS NULL)
    OR
    ("status" <> 'PENDING' AND "decided_by" IS NOT NULL AND "decided_at" IS NOT NULL)
  );

ALTER TABLE "messages"
  ADD CONSTRAINT "messages_decision_consistent" CHECK (
    ("status" = 'PENDING' AND "decided_by" IS NULL AND "decided_at" IS NULL)
    OR
    ("status" <> 'PENDING' AND "decided_by" IS NOT NULL AND "decided_at" IS NOT NULL)
  );
