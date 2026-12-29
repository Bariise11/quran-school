-- Day 5: behavior and performance ratings (1 to 5) with an optional note, per student and per
-- day or week, written by a teacher. A note is private unless the teacher shares it with the
-- parents. The AI agent never reads a note (see src/lib/agent/facts.ts).
-- The check rules are written by hand (Prisma 7 has no @@check).

CREATE TYPE "evaluation_period" AS ENUM ('DAY', 'WEEK');

CREATE TABLE "student_evaluations" (
    "id" SERIAL NOT NULL,
    "student_id" INTEGER NOT NULL,
    "author_id" INTEGER NOT NULL,
    "period" "evaluation_period" NOT NULL,
    -- For a DAY: that day. For a WEEK: the first day of that school week.
    "period_start" DATE NOT NULL,
    "behavior_rating" SMALLINT NOT NULL,
    "performance_rating" SMALLINT NOT NULL,
    "note" TEXT,
    -- Private by default: parents see an entry only when this is true.
    "share_with_parent" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    -- A wrong entry is voided, never deleted.
    "voided_at" TIMESTAMPTZ(3),
    "voided_by" INTEGER,

    CONSTRAINT "student_evaluations_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "student_evaluations_student_id_period_start_idx" ON "student_evaluations"("student_id", "period_start");
CREATE INDEX "student_evaluations_author_id_idx" ON "student_evaluations"("author_id");
CREATE INDEX "student_evaluations_voided_by_idx" ON "student_evaluations"("voided_by");

ALTER TABLE "student_evaluations" ADD CONSTRAINT "student_evaluations_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "students"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "student_evaluations" ADD CONSTRAINT "student_evaluations_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "student_evaluations" ADD CONSTRAINT "student_evaluations_voided_by_fkey" FOREIGN KEY ("voided_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Ratings are whole numbers from 1 to 5.
ALTER TABLE "student_evaluations"
  ADD CONSTRAINT "student_evaluations_behavior_range" CHECK ("behavior_rating" BETWEEN 1 AND 5),
  ADD CONSTRAINT "student_evaluations_performance_range" CHECK ("performance_rating" BETWEEN 1 AND 5);

-- A note is never empty text and never very long (no note at all is NULL).
ALTER TABLE "student_evaluations" ADD CONSTRAINT "student_evaluations_note_length" CHECK ("note" IS NULL OR (length(btrim("note")) > 0 AND length("note") <= 1000));

-- A voided entry says who voided it and when; a normal one has neither.
ALTER TABLE "student_evaluations" ADD CONSTRAINT "student_evaluations_void_consistent" CHECK (("voided_at" IS NULL) = ("voided_by" IS NULL));

-- One live entry per student, period and author: saving again changes it.
CREATE UNIQUE INDEX "student_evaluations_one_per_period" ON "student_evaluations" ("student_id", "period", "period_start", "author_id") WHERE "voided_at" IS NULL;
