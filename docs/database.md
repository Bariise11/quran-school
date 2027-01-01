# Database design

> **Migration (a) of `docs/plan.md` is applied** (`20261227140000_people_links_reference`). The rest of
> this file still describes schema v1; where it disagrees with the list below, **the list wins**.
> Later migrations (b: learning, c: money, exams and certificates) are not built yet.
>
> What migration (a) changed:
> - `users.is_active` is replaced by `status` (`PENDING`, `ACTIVE`, `SUSPENDED`, `REMOVED`) plus `phone`,
>   `status_reason`, `status_changed_at`, `status_changed_by`. Only `ACTIVE` can sign in. A pending admin is
>   refused, and a suspended or removed user must have a reason and a time.
> - `classes.teacher_id` and `students.parent_id` are gone. They are replaced by the link tables
>   `class_teachers` (one MAIN teacher per class at most, any number of assistants) and
>   `student_guardians` (several guardians per student, one primary at most). `classes.is_active` and
>   `students.left_on` / `left_reason` were added.
> - New tables: `signup_attempts`, `reference_sources`, `surahs`, `quran_ayahs` (page 1 to 604 and juz 1 to 30
>   per ayah, no Quran text; the database refuses an ayah number above the surah's count; still **empty**
>   until the verified import), `school_settings` (one row: KES (was USD until 1 January 2027), week starts Saturday, school days
>   Saturday to Wednesday, the three "falling behind" thresholds) and `audit_logs` (append-only).
> - **Quran reference (imported 27 December 2026):** `surahs` (114) and `quran_ayahs` (6,236) are filled by
>   `npm run quran:import` from Tanzil's `quran-data.xml` (kept in `data/reference/`, CC BY, credit shown in the
>   app). The import runs only if the file's shape and known boundaries are right **and** a second source
>   (`npm run quran:fetch-second`, api.quran.com, numbers only) agrees on every ayah; otherwise it prints all
>   differences and saves nothing. Both sources, their licence and SHA-256 checksums are in `reference_sources`.
>   It never overwrites existing data.
> - **Sign-up and admin rules (Day 2):** `signup_attempts` limits public sign-ups (3 per email and 10 per IP per hour,
>   60 in total). Every admin change to a user runs in one transaction that first takes a database lock, checks the actor
>   is an active admin, applies the change, ends the person's sessions when they are locked out, and writes its
>   `audit_logs` row. Nobody can suspend or remove themselves, and only an active admin can act, so there is always
>   at least one active admin (tested, including two admins acting at the same moment).
> - **Classes, students and links (Day 3):** no new migration; the tables from migration (a) are used as they are.
>   Admin changes to classes, students, teacher assignments and parent links use the same locked, audited
>   transaction as user changes. A student is marked as left (`is_active = false`, `left_on`, `left_reason`), never
>   deleted. Access is read from `class_teachers` and `student_guardians` on every request (`src/lib/school/access.ts`).
>   A changed password (`PASSWORD_CHANGED` in `audit_logs`) ends every other session of that user in the same transaction.
> - **Student fields (migration `20270101100000_student_fields`):** `students` gets `first_name` and `last_name`
>   (`full_name` stays: the code keeps it equal to first + last, and every list, search and message uses it),
>   `gender` (`MALE`, `FEMALE`) and `program` (`QAIDA`, `NAZRAH`, `HIFZ`, `TAJWEED`, `MURAJAAH`), both empty for
>   students added before and never guessed, and `admission_no` (unique, filled by the database from one counter,
>   for example `QSA-2027-004`, so two students can never share one). `date_of_birth` and `class_id` may now be empty.
>   A student with no class is seen only by administrators (and by a linked parent), never by a teacher, because a
>   teacher's access comes from the class. The AI agent gets no age when there is no date of birth. New table
>   `guardian_contacts`: a parent or guardian with a name and phone but no sign-in account (no email was given); it gives no
>   access to anything. On the Add student page a parent with an email becomes a sign-in account; a parent with only a name and phone is saved in `guardian_contacts` (the phone is required for both). Existing students were split into first and last name (first word, and the rest) and
>   numbered in the order they were added, using the year they joined.
> - **Fees (Day 9 Part A, migration `20270101120000_fees`):** new tables `fee_charges`, `payments`, `payment_allocations`, and `students.monthly_fee_cents`. The school currency is now **KES** (was USD); amounts are whole cents. The database keeps the money rules itself: a payment can only change from `RECORDED` to `VOIDED` (with a reason, who and when) and can never be edited or deleted; allocations can never be edited or deleted; a charge can only be cancelled (with a reason), and not while recorded money is on it; at commit the pieces of a payment add up to exactly the payment and the recorded money on a charge never goes above the charge (the charge row is locked, so two payments at the same moment can not both fit); one tuition charge per student per month; receipt numbers come from one counter (`R-2027-000123`, the prefix is `school_settings.receipt_prefix`, a gap is possible, a repeat is not). Only an administrator can read or change any of it, and the AI agent never sees it.
> - **Lessons, mistakes and attendance (Day 4, migration `20261229100000_lesson_voiding_and_rules`):** `lessons` gets
>   `voided_at` and `voided_by` (both set or both empty, a check rule): a wrong lesson is voided, never deleted, and a
>   voided lesson is left out of progress. Two database triggers refuse a lesson whose last ayah is beyond its surah (or
>   whose surah is not in the reference table) and a mistake whose ayah is outside its lesson. Progress is **not stored**:
>   it is computed from the lessons (`src/lib/school/progress.ts`, see `docs/plan.md` section 3). Attendance has one row
>   per student per day (`@@unique([studentId, date])`). Lesson, attendance and void changes write `audit_logs` rows with
>   ids, dates and numbers only.
> - **Weekly plans and the agent (Day 6, migrations `20261229120000` to `20261229120200`):** `plans` is now a header
>   (student, `week_start`, status, `edited`, who decided and when); the old one-row-per-range columns are gone (the table
>   was empty, and the migration refuses to run if it is not). `plan_items` holds the lessons of a plan (day, new or
>   revision, surah, ayah range, `reason` from the fixed list `plan_reason`); a trigger refuses an end ayah beyond its
>   surah. A partial unique index allows one PENDING or APPROVED plan per student and week. `agent_logs` gets
>   `input_tokens`, `output_tokens`, `duration_ms` and the status `RUNNING` (one running row per student at most).
>   `school_settings.timezone` is now `Africa/Nairobi`. Approvals, edits and drafts write `audit_logs` rows with ids only.
> - **Flags and parent messages (Day 7, migrations `20261229130000` and `20261229130100`):** `student_flags` (kind,
>   severity, status OPEN, ACKNOWLEDGED or DISMISSED, the evidence as JSON computed by our code, who decided and when,
>   the agent run that raised it) with a check rule that an open flag has no decision and a decided one has both, and a
>   partial unique index: one OPEN flag of each kind per student. `messages` gets `kind`, `original_body` (what the AI
>   wrote, kept for the audit) and `edited`; a length check; a partial unique index allows one PENDING draft of each
>   kind per student. A message body holds the placeholders `{student_name}` and `{parent_name}`; the real names are
>   never stored in it. `agent_action` gets `GENERATE_FLAGS`. Flag decisions, message edits, approvals and rejections
>   write `audit_logs` rows with ids only.
> - **Parent portal (Day 8):** no new migration. Parents read the existing tables through `src/lib/school/parent-view.ts`
>   (their own linked children only; approved plans and messages only). `package.json` now has `"engines": { "node": ">=22.12.0" }`,
>   builds with `prisma generate && next build`, and lists `prisma` and `dotenv` as normal dependencies, so migrations can
>   run in production (see `docs/deployment.md`).
> - **Ratings (Day 5, migrations `20261230100000` and `20261230100100`):** `student_evaluations` (student, author,
>   `period` DAY or WEEK, `period_start` (the day, or the week's first day), `behavior_rating` and `performance_rating`
>   with check rules 1 to 5, an optional `note` (not empty, at most 1000 characters), `share_with_parent` false by default,
>   `voided_at` and `voided_by` set together). A partial unique index allows one live entry per student, period, start date and
>   author. `flag_kind` gets `DROPPING_PERFORMANCE`. Audit rows for ratings hold ids, the period, the sharing choice and
>   whether there was a note: never the note.
> - The check rules are hand-written SQL at the end of the migration file, and tested in
>   `tests/schema-rules.test.ts`.
> - Prisma reports the database's `restrict_violation` error (used by the append-only audit table) with a
>   generic "foreign key" message, so the tests check the result, not the message.

PostgreSQL (local PostgreSQL for development), described with **Prisma ORM 7** in `prisma/schema.prisma`.

> **Version note.** We use the latest Prisma 7 (`7.10.x`), the established version, not Prisma 8. Things that are specific to Prisma 7:
> - The schema file is `prisma/schema.prisma` and has a `generator` block (`prisma-client`, with a required `output` folder, here `src/generated/prisma`) and a `datasource` block.
> - The database connection string is **not** in the schema. It goes in `prisma.config.ts` (added in a later step), read from `.env`.
> - `prisma generate` creates the client code. With the new `prisma-client` generator we also need a database adapter (`@prisma/adapter-pg`) when we create the client in code.
> - There is **no `@@check`** in the schema. Check rules are plain SQL that we put in the first migration (see below).
>
> Sources: <https://www.prisma.io/docs/orm/v7/prisma-schema/overview/generators>, <https://www.prisma.io/docs/orm/v7/reference/prisma-config-reference>, <https://www.prisma.io/docs/orm/v7/more/troubleshooting/check-constraints>, <https://www.prisma.io/docs/orm/v7/prisma-migrate/workflows/customizing-migrations>.

## The big picture

```
users (ADMIN / TEACHER / PARENT)
  |-- teaches --> classes --> students <-- is parent of -- users
                                 |
        +------------+-----------+------------+-------------+
        |            |           |            |             |
     lessons     attendance    plans       messages     agent_logs
        |                        ^            ^             |
     mistakes                    +- plan_id --+-- message_id-+
                                  (both optional)
```

Two groups of tables:

1. **School records** (what really happened): `users`, `classes`, `students`, `lessons`, `mistakes`, `attendance`.
2. **AI work that needs a teacher** (what the agent suggested): `plans`, `messages`, and `agent_logs` (a record of everything the agent did).

## Models, in simple words

### users
Everyone who can log in: admins, teachers and parents. `role` says which. `email` is unique, so two people cannot share one. We store `password_hash` (a scrambled version of the password), never the password itself. `is_active` is `true` by default; set it to `false` when someone should lose access (for example a teacher who leaves). An inactive user cannot log in and their sessions are removed. We do this instead of deleting the user, because users who decided plans or ran the agent cannot be deleted.

### classes
A class (group of students) with one teacher. `teacher_id` points to a row in `users`. One teacher can have many classes; each class has exactly one teacher.

### students
A student belongs to one class (`class_id`) and has one parent account (`parent_id`, a row in `users`). One parent can have several children. `joined_on` and `date_of_birth` are plain dates (no time). `is_active` is `true` by default; set it to `false` when a student leaves, instead of deleting them, so their history is kept. (Screens and the agent should skip inactive students.)

### lessons
One recorded lesson for one student on one day: which surah and which ayah range (`start_ayah` to `end_ayah`), whether it was `NEW` memorization or `REVISION`, and how it went (`PASSED`, `INCOMPLETE`, `WEAK`). This is the history the agent reads to plan what comes next.

### mistakes
A mistake made during a lesson: which ayah, and what kind (`FORGOTTEN`, `TAJWEED`, `PRONUNCIATION`, `SKIPPED`). A lesson can have many mistakes. If a lesson is deleted, its mistakes go with it.

### attendance
Whether a student was `PRESENT`, `ABSENT`, `LATE` or `EXCUSED` on a given date. The database refuses a second row for the same student and date (`@@unique([studentId, date])`).

### plans
A plan the **AI drafted** for a student: what to learn or revise next (surah, ayah range, `lesson_type`) and the `reason`. It starts as `PENDING`. A teacher sets it to `APPROVED` or `REJECTED`; then `decided_by` (which teacher) and `decided_at` (when) are filled in.

### messages
A message the **AI drafted** for a student's parent. Same approval flow as plans: starts `PENDING`, and nothing is sent until a teacher approves it. Both tables use the same `ApprovalStatus` enum.

### agent_logs
The audit trail. Every time the agent runs we write a row: who triggered it (`triggered_by`), which student (optional), what action (`GENERATE_PLAN` or `DRAFT_MESSAGE`), a short summary of the input and output, which AI `model` was used, whether it worked (`SUCCESS` / `FAILED`) and the `error_message` if it failed. `plan_id` links to the plan it created and `message_id` links to the message it drafted. Both are optional: a failed run has neither, and a plan run has no message.

### sessions
One row per logged-in browser. When someone logs in, the server makes a random token and puts it in a cookie. We store only a **hash** of that token (`token_hash`, unique), so a leaked database does not give anyone a working session. `expires_at` is when the session stops working (8 hours after login). Logging out deletes the row, so a logout really ends the session. If a user is deleted, their sessions go with them.

### failed_logins
One row for each **failed** login attempt: the `email` that was tried (stored trimmed and in lower case), the `ip_address` it came from (optional, because a request may not carry one) and `created_at`. We count recent rows to block repeated guessing: 5 failures per email and 30 per IP address in 15 minutes. It is **not linked to `users`** on purpose, because attempts with an email that does not exist must be counted too. Old rows are cleaned up.

## Relationships

| From | To | Meaning |
|---|---|---|
| `classes.teacher_id` | `users.id` | each class has one teacher |
| `students.class_id` | `classes.id` | each student is in one class |
| `students.parent_id` | `users.id` | each student has one parent account |
| `lessons.student_id` | `students.id` | many lessons per student |
| `mistakes.lesson_id` | `lessons.id` | many mistakes per lesson |
| `attendance.student_id` | `students.id` | one row per student per day |
| `plans.student_id` | `students.id` | many drafted plans per student |
| `plans.decided_by` | `users.id` | the teacher who decided (empty while pending) |
| `messages.student_id` | `students.id` | many drafted messages per student |
| `messages.decided_by` | `users.id` | the teacher who decided (empty while pending) |
| `agent_logs.triggered_by` | `users.id` | who ran the agent |
| `agent_logs.student_id` | `students.id` | which student (optional) |
| `agent_logs.plan_id` | `plans.id` | which plan it produced (optional) |
| `agent_logs.message_id` | `messages.id` | which message it drafted (optional) |
| `sessions.user_id` | `users.id` | whose login session this is |

In the schema, each relation has two sides. The side with the `...Id` column is the one that stores the link (`@relation(fields: [...], references: [...])`). The other side is a list (for example `User.taughtClasses Class[]`) so we can ask "which classes does this teacher teach?". Lists do not create columns.

## What happens when something is deleted (`onDelete`)

- **Cascade** (delete the children too): lessons, mistakes, attendance, plans and messages of a deleted student. Needed if a family asks us to remove their child's data. Also the sessions of a deleted user.
- **Restrict** (refuse the delete): a user who teaches a class, is a parent of a student, decided a plan or message, or triggered the agent. We must not lose who approved something or who ran the agent. A class or user with students cannot be deleted by accident.
- **SetNull** (keep the row, clear the link): `agent_logs.student_id`, `agent_logs.plan_id` and `agent_logs.message_id`. The log survives even if the student, plan or message is removed.

## Check rules (SQL, added in the first migration)

Prisma 7 cannot describe check constraints in `schema.prisma`, so the database rules below are written as SQL. They must be added to the **first migration** by hand:

1. Create the migration without applying it: `npx prisma migrate dev --create-only --name init`
2. Open the new `prisma/migrations/<timestamp>_init/migration.sql` and paste the SQL below at the **end** of the file.
3. Apply it: `npx prisma migrate dev`

Because the SQL lives in a migration file, it is committed to Git and runs on every database (local and production). Prisma does not know about these constraints, so they do not appear in `schema.prisma`, and a later `prisma migrate dev` will leave them alone.

```sql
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
```

What they enforce, so even a bug in our code cannot break them:

- Surah number is 1 to 114; `start_ayah >= 1` and `end_ayah >= start_ayah` (lessons and plans); `ayah_number >= 1` (mistakes).
- **Approval consistency** (plans and messages): a plan or message cannot be approved or rejected without recording who decided and when, and a pending one cannot already have a decision.

Enum columns (role, status, lesson type, ...) are real PostgreSQL enum types in Prisma 7, so the database already refuses any value that is not in the list. No check is needed for those.

> **Tested.** This SQL is part of the first migration (`prisma/migrations/*_init/migration.sql`) and was applied to local PostgreSQL. In throwaway transactions (rolled back, no rows kept) a lesson or plan with surah 115 was rejected; a plan `APPROVED` without `decided_by`, a `PENDING` plan that already had `decided_by`, a `REJECTED` message without `decided_at`, and a plan with `end_ayah < start_ayah` were all rejected; a valid lesson (surah 114) and a fully decided `APPROVED` plan were accepted.

## Design choices and assumptions

- **Names:** tables and columns are `snake_case` in PostgreSQL (as in the design); in code they are `camelCase` (`fullName`) through `@map` / `@@map`. Enum types are also mapped to snake_case (`user_role`, `approval_status`, ...).
- **IDs:** whole numbers that count up (`1, 2, 3...`). Simple to read while learning. They are guessable, so every page and API route must check the logged-in user is allowed to see that record. These IDs are also what we send to the AI instead of names.
- **Required vs optional:** every column is required except `decided_by`, `decided_at`, `agent_logs.student_id`, `agent_logs.plan_id`, `agent_logs.message_id`, `agent_logs.error_message` and `failed_logins.ip_address`.
- **Dates:** birth date, joined date, lesson date and attendance date are date-only columns (`@db.Date`, no time). `created_at` and `decided_at` are timestamps with time zone (`@db.Timestamptz(3)`), so they stay correct when the server and the users are in different time zones.
- **Indexes:** PostgreSQL does not index foreign keys by itself, so the schema has `@@index` on the link columns we search by (for example all plans of a student, or all `PENDING` plans for the teacher's review queue). The attendance unique rule also acts as its index.

## Time zone: connections must run in UTC

The Prisma adapter writes times as UTC and reads them back ignoring the time zone PostgreSQL reports, so it is only correct when the connection itself is in UTC. If a connection used the server's own zone (this laptop's PostgreSQL is set to `Africa/Nairobi`, +3), every time written by the app would be stored 3 hours off, sessions would expire at the wrong moment, and a server with a different setting would behave differently from this one.

`src/lib/prisma.ts` therefore opens every connection with the startup option `-c timezone=UTC`. `tests/database-time.test.ts` checks it by writing a time through Prisma and reading the raw stored moment through a separate plain connection.

If the production hosting puts a connection pooler in front of PostgreSQL that rejects startup options, the connection will fail loudly; the zone then has to be set another way (and that test must still pass).

## Not enforced by the database (the app must check)

- `classes.teacher_id` must be a user with role `TEACHER`; `students.parent_id` must have role `PARENT`; `decided_by` must be a `TEACHER` or `ADMIN`.
- Store emails trimmed and in lower case (when creating a user **and** when logging in, and in `failed_logins`), so `A@x.com` and ` a@x.com ` are not two accounts. The database unique rule on `users.email` is case-sensitive, so this must be done in code.
- A Quran reference (surah and ayah) must also be validated against a verified source, such as the real number of ayahs in each surah. The database only checks the broad range.
- `input_summary` and `output_summary` must never contain names, phone numbers or other identifying details. Use IDs.
- A rejected or approved plan must not be edited again; create a new plan instead.
- Inactive students (`is_active = false`) must be skipped by the agent and by the class lists.
