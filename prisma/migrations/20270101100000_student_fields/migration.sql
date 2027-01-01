-- Student fields of the new Add student page: first and last name, gender, program,
-- an admission number, and an optional date of birth and class. Also a place for a
-- parent or guardian who has no sign-in account.
-- Nothing is deleted. Existing students keep every value; the new columns are filled
-- from what is already there, or left empty when the school never recorded it
-- (gender, program). The check rules are written by hand (Prisma 7 has no @@check).

CREATE TYPE "gender" AS ENUM ('MALE', 'FEMALE');
CREATE TYPE "program" AS ENUM ('QAIDA', 'NAZRAH', 'HIFZ', 'TAJWEED', 'MURAJAAH');

ALTER TABLE "students"
    ADD COLUMN "first_name" TEXT,
    ADD COLUMN "last_name" TEXT,
    ADD COLUMN "gender" "gender",
    ADD COLUMN "program" "program",
    ADD COLUMN "admission_no" TEXT;

-- Existing names: the first word is the first name, the rest is the last name.
UPDATE "students"
SET "first_name" = split_part(btrim("full_name"), ' ', 1),
    "last_name" = btrim(substr(btrim("full_name"), length(split_part(btrim("full_name"), ' ', 1)) + 1));

-- Admission numbers come from one counter, so two students can never get the same one,
-- even if two are added at the same moment. Existing students are numbered in the
-- order they were added, using the year they joined.
CREATE SEQUENCE "admission_no_seq";

UPDATE "students" AS s
SET "admission_no" = 'QSA-' || to_char(s."joined_on", 'YYYY') || '-' || lpad(n.rn::text, 3, '0')
FROM (SELECT "id", row_number() OVER (ORDER BY "id") AS rn FROM "students") AS n
WHERE n."id" = s."id";

SELECT setval('admission_no_seq', greatest((SELECT count(*) FROM "students"), 1), (SELECT count(*) FROM "students") > 0);

CREATE FUNCTION "next_admission_no"() RETURNS TEXT
    LANGUAGE sql
    AS $$ SELECT 'QSA-' || to_char(now() AT TIME ZONE 'UTC', 'YYYY') || '-' || lpad(nextval('admission_no_seq')::text, 3, '0') $$;

ALTER TABLE "students"
    ALTER COLUMN "first_name" SET NOT NULL,
    ALTER COLUMN "last_name" SET NOT NULL,
    ALTER COLUMN "admission_no" SET NOT NULL,
    ALTER COLUMN "admission_no" SET DEFAULT next_admission_no(),
    ALTER COLUMN "date_of_birth" DROP NOT NULL,
    ALTER COLUMN "class_id" DROP NOT NULL;

CREATE UNIQUE INDEX "students_admission_no_key" ON "students"("admission_no");

-- A first name can not be empty (a one-word name has an empty last name).
ALTER TABLE "students" ADD CONSTRAINT "students_first_name_not_blank" CHECK (btrim("first_name") <> '');

-- A parent or guardian without a sign-in account.
CREATE TABLE "guardian_contacts" (
    "id" SERIAL NOT NULL,
    "student_id" INTEGER NOT NULL,
    "full_name" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "relationship" "guardian_relationship" NOT NULL,
    "is_primary" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "guardian_contacts_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "guardian_contacts_not_blank" CHECK (btrim("full_name") <> '' AND btrim("phone") <> '')
);

CREATE INDEX "guardian_contacts_student_id_idx" ON "guardian_contacts"("student_id");

ALTER TABLE "guardian_contacts" ADD CONSTRAINT "guardian_contacts_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "students"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
