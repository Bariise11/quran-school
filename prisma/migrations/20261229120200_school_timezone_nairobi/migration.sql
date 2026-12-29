-- The school's time zone is Africa/Nairobi (decided 29 December 2026).
ALTER TABLE "school_settings" ALTER COLUMN "timezone" SET DEFAULT 'Africa/Nairobi';
UPDATE "school_settings" SET "timezone" = 'Africa/Nairobi' WHERE "id" = 1;
