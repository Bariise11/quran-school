-- Day 6: weekly plans. A plan (header) has several plan_items, one per lesson
-- the AI drafted. Nothing is applied until a teacher approves the plan.
-- The check rules are written by hand (Prisma 7 has no @@check).

-- The old plans table held one surah range per row. It must be empty to change it.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "plans") THEN
    RAISE EXCEPTION 'plans is not empty: it can not be reshaped without losing data';
  END IF;
END $$;

ALTER TABLE "plans" DROP CONSTRAINT "plans_surah_range";
ALTER TABLE "plans" DROP CONSTRAINT "plans_ayah_range";
ALTER TABLE "plans"
  DROP COLUMN "surah_number",
  DROP COLUMN "start_ayah",
  DROP COLUMN "end_ayah",
  DROP COLUMN "lesson_type",
  DROP COLUMN "reason",
  ADD COLUMN "week_start" DATE NOT NULL,
  ADD COLUMN "edited" BOOLEAN NOT NULL DEFAULT false;

-- Why an item is in the plan. A fixed list, so the AI can not write free text into a plan.
CREATE TYPE "plan_reason" AS ENUM ('NEXT_NEW', 'REPEAT_WEAK', 'REVISE_OVERDUE', 'REVISE_RECENT', 'FIX_MISTAKES');

CREATE TABLE "plan_items" (
    "id" SERIAL NOT NULL,
    "plan_id" INTEGER NOT NULL,
    "plan_date" DATE NOT NULL,
    "lesson_type" "lesson_type" NOT NULL,
    "surah_number" INTEGER NOT NULL,
    "start_ayah" INTEGER NOT NULL,
    "end_ayah" INTEGER NOT NULL,
    "reason" "plan_reason" NOT NULL,

    CONSTRAINT "plan_items_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "plan_items_plan_id_idx" ON "plan_items"("plan_id");
ALTER TABLE "plan_items" ADD CONSTRAINT "plan_items_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "plans"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "plan_items"
  ADD CONSTRAINT "plan_items_surah_range" CHECK ("surah_number" BETWEEN 1 AND 114),
  ADD CONSTRAINT "plan_items_ayah_range"  CHECK ("start_ayah" >= 1 AND "end_ayah" >= "start_ayah");

-- Same rule as for lessons: the last ayah must exist in its surah.
CREATE TRIGGER "plan_items_within_surah" BEFORE INSERT OR UPDATE ON "plan_items"
  FOR EACH ROW EXECUTE FUNCTION "lessons_within_surah"();

-- At most one plan per student and week that is waiting or approved. A rejected plan does not count,
-- so after a rejection a new one can be drafted.
CREATE UNIQUE INDEX "plans_one_open_per_week" ON "plans" ("student_id", "week_start") WHERE "status" <> 'REJECTED';

-- Agent log: the size and time of each run; and only one running run per student.
ALTER TABLE "agent_logs"
  ADD COLUMN "input_tokens" INTEGER,
  ADD COLUMN "output_tokens" INTEGER,
  ADD COLUMN "duration_ms" INTEGER;
CREATE UNIQUE INDEX "agent_logs_one_running_per_student" ON "agent_logs" ("student_id") WHERE "status" = 'RUNNING';
