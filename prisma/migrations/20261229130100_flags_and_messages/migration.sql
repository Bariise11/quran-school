-- Day 7: flags (a student may be falling behind) and parent message drafts.
-- The check rules are written by hand (Prisma 7 has no @@check).

-- ---------- messages ----------
-- The old messages table was never used. It must be empty to change it.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "messages") THEN
    RAISE EXCEPTION 'messages is not empty: it can not be reshaped without losing data';
  END IF;
END $$;

CREATE TYPE "message_kind" AS ENUM ('PROGRESS_UPDATE', 'ABSENCE', 'FALLING_BEHIND');

ALTER TABLE "messages"
  ADD COLUMN "kind" "message_kind" NOT NULL,
  ADD COLUMN "original_body" TEXT NOT NULL,
  ADD COLUMN "edited" BOOLEAN NOT NULL DEFAULT false;

-- A message is never empty and never very long.
ALTER TABLE "messages" ADD CONSTRAINT "messages_body_length" CHECK (length(btrim("body")) > 0 AND length("body") <= 2000);

-- One pending draft of each kind per student: a second draft waits until the first is decided.
CREATE UNIQUE INDEX "messages_one_pending_per_kind" ON "messages" ("student_id", "kind") WHERE "status" = 'PENDING';

-- ---------- flags ----------
CREATE TYPE "flag_kind" AS ENUM ('NO_RECENT_LESSON', 'LOW_ATTENDANCE', 'REVISION_OVERDUE', 'REPEATED_MISTAKES', 'BEHIND_PLAN');
CREATE TYPE "flag_severity" AS ENUM ('LOW', 'MEDIUM', 'HIGH');
CREATE TYPE "flag_status" AS ENUM ('OPEN', 'ACKNOWLEDGED', 'DISMISSED');

CREATE TABLE "student_flags" (
    "id" SERIAL NOT NULL,
    "student_id" INTEGER NOT NULL,
    "kind" "flag_kind" NOT NULL,
    "severity" "flag_severity" NOT NULL,
    "status" "flag_status" NOT NULL DEFAULT 'OPEN',
    -- The numbers behind the flag. Computed by our code from the records, never written by the AI.
    "evidence" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decided_by" INTEGER,
    "decided_at" TIMESTAMPTZ(3),
    "agent_log_id" INTEGER,

    CONSTRAINT "student_flags_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "student_flags_student_id_idx" ON "student_flags"("student_id");
CREATE INDEX "student_flags_status_idx" ON "student_flags"("status");
CREATE INDEX "student_flags_decided_by_idx" ON "student_flags"("decided_by");
CREATE INDEX "student_flags_agent_log_id_idx" ON "student_flags"("agent_log_id");

ALTER TABLE "student_flags" ADD CONSTRAINT "student_flags_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "students"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "student_flags" ADD CONSTRAINT "student_flags_decided_by_fkey" FOREIGN KEY ("decided_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "student_flags" ADD CONSTRAINT "student_flags_agent_log_id_fkey" FOREIGN KEY ("agent_log_id") REFERENCES "agent_logs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- An open flag has no decision; a decided flag says who and when.
ALTER TABLE "student_flags" ADD CONSTRAINT "student_flags_decision_consistent" CHECK (
  ("status" = 'OPEN' AND "decided_by" IS NULL AND "decided_at" IS NULL)
  OR
  ("status" <> 'OPEN' AND "decided_by" IS NOT NULL AND "decided_at" IS NOT NULL)
);

-- At most one OPEN flag of each kind per student (checking again does not pile up copies).
CREATE UNIQUE INDEX "student_flags_one_open_per_kind" ON "student_flags" ("student_id", "kind") WHERE "status" = 'OPEN';
