-- Day 4: a wrong lesson is voided (kept, but left out of progress), and the
-- database itself refuses a lesson or a mistake that points at an ayah that
-- does not exist. The check rules are written by hand (Prisma 7 has no @@check).

-- AlterTable
ALTER TABLE "lessons" ADD COLUMN "voided_at" TIMESTAMPTZ(3),
ADD COLUMN "voided_by" INTEGER;

-- CreateIndex
CREATE INDEX "lessons_voided_by_idx" ON "lessons"("voided_by");

-- AddForeignKey
ALTER TABLE "lessons" ADD CONSTRAINT "lessons_voided_by_fkey" FOREIGN KEY ("voided_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A voided lesson always says who voided it and when; a normal one has neither.
ALTER TABLE "lessons" ADD CONSTRAINT "lessons_void_consistent"
  CHECK (("voided_at" IS NULL) = ("voided_by" IS NULL));

-- A lesson's last ayah must exist in its surah. If the surah is missing from the
-- reference table the lesson is refused too (the check fails closed).
CREATE FUNCTION "lessons_within_surah"() RETURNS trigger AS $$
BEGIN
  IF NEW."end_ayah" > COALESCE((SELECT "ayah_count" FROM "surahs" WHERE "number" = NEW."surah_number"), 0) THEN
    RAISE EXCEPTION 'ayah % does not exist in surah %', NEW."end_ayah", NEW."surah_number"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "lessons_within_surah" BEFORE INSERT OR UPDATE ON "lessons"
  FOR EACH ROW EXECUTE FUNCTION "lessons_within_surah"();

-- A mistake belongs to an ayah inside the lesson's own range.
CREATE FUNCTION "mistakes_within_lesson"() RETURNS trigger AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "lessons"
    WHERE "id" = NEW."lesson_id" AND NEW."ayah_number" BETWEEN "start_ayah" AND "end_ayah"
  ) THEN
    RAISE EXCEPTION 'ayah % is not inside lesson %', NEW."ayah_number", NEW."lesson_id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "mistakes_within_lesson" BEFORE INSERT OR UPDATE ON "mistakes"
  FOR EACH ROW EXECUTE FUNCTION "mistakes_within_lesson"();
