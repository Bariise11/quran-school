# Plan: database changes and build order

> **Status: APPROVED on 27 December 2026, with the decisions in section 7. Days 1 to 8 are done (the real API run of Days 6 and 7 is not tested yet).**
> **Build order changed on 29 December 2026:** the AI agent (Days 6 and 7) is built right after Day 4 and
> **before** ratings (Day 5). See section 5.
> The deployment part of Day 1 is deferred until the user has bought hosting and a domain.
> The feature list is in `docs/features.md`; this file says how to build it. The current database is
> described in `docs/database.md` (schema v1).

## 1. Why change the database now

The database holds **no real data yet**: one admin account, no students, no lessons. Restructuring
costs almost nothing today and would be painful after real students are entered. So the plan changes
the shape of the data once, early (Day 1), instead of patching it later.

Three things in schema v1 do not fit the new features:
- A student has **one** parent (`students.parent_id`) and a class has **one** teacher (`classes.teacher_id`).
  The features need many-to-many links.
- A plan is **one** surah/ayah range. The agent needs to plan a **week** with several new and revision items.
- There is no page or juz information, and nothing that checks an ayah really exists.

## 2. Summary

### Existing tables that change

| Table | Change | Why |
|---|---|---|
| `users` | `is_active` becomes `status` (PENDING, ACTIVE, SUSPENDED, REMOVED); add `phone`, `status_reason`, `status_changed_at`, `status_changed_by`; a pending account can never be ADMIN | R1, R2 |
| `classes` | remove `teacher_id`; add `is_active` | teachers move to `class_teachers` (R2) |
| `students` | remove `parent_id`; add `left_on` and `left_reason`; keep `is_active` | parents move to `student_guardians` (R2) |
| `lessons` | add `recorded_by`, `start_page`, `end_page`, `plan_item_id` (optional); the surah and ayah columns get foreign keys to the verified ayah table | R3, N1 |
| `mistakes` | add `surah_number` (kept equal to the lesson's surah by a foreign key); foreign key to the ayah table | N1 |
| `attendance` | add `recorded_by`, `note`, `updated_at` | R3 |
| `plans` | becomes a **header** (student, week start, reason, approval fields); the range columns move to `plan_items` | R4 |
| `messages` | add `kind`, `ai_draft_body` (original draft kept), `edited_by_teacher`; `body` is the current text with placeholders | R4, R5 |
| `agent_logs` | add `run_id`, `prompt_version`, token counts, `latency_ms`, `request_json` and `response_json` (IDs and numbers only), new action `FLAG_STUDENT`, link to a flag | R4 logging |

Unchanged: `sessions`, `failed_logins`, and every check rule that still applies (the approval
consistency rule stays on `plans` and `messages`).

### New tables

| Table | Purpose | Feature |
|---|---|---|
| `student_guardians` | links a student to parents or guardians (relationship, primary contact, receives messages) | R2, R5 |
| `class_teachers` | links a class to teachers (main or assistant) | R2, R3 |
| `signup_attempts` | rate limit for the public sign-up (same idea as `failed_logins`) | R1 |
| `reference_sources` | where the Quran reference data came from: name, URL, licence, date, checksum | N1 |
| `surahs` | the 114 surahs and their ayah counts | N1 |
| `quran_ayahs` | all 6,236 ayahs with their page (1 to 604) and juz (1 to 30). **No Quran text.** | N1 |
| ~~`student_ayah_progress`~~ | **not built** (Day 4): progress is computed from the lessons, see section 3 | R3, R4, N1 |
| `plan_items` | the lines of a weekly plan: day, new or revision, surah and ayah range, pages | R4 |
| `student_flags` | an agent flag: kind, severity, reason, numeric evidence, open, acknowledged or dismissed | R4 |
| `student_evaluations` | behavior and performance ratings with a daily or weekly note and a "share with parent" choice | N2 |
| `fee_charges` | an amount a student owes (kind, label, month, due date, active or cancelled); one tuition charge per student per month | N3 |
| `payments` | money received, with a receipt number, a method and the payer's name as text; void instead of edit | N3 |
| `payment_allocations` | which charges a payment paid, and how much; the pieces add up to exactly the payment | N3 |
| `exams`, `exam_results` | an exam and each student's score and outcome | N4 |
| `certificates` | issued certificates with a number and verification code; revoked, never deleted | N4 |
| `audit_logs` | who did what to what and when, for every important action | N5, all |
| `school_settings` | one row: school name, currency, time zone, first day of the week, receipt and certificate prefixes | N3, N4 |
| `notification_outbox` | queued SMS or email for approved messages (only if O1 is built) | O1 |

## 3. Details and decisions inside the design

**People and sign-up (R1, R2).** `users.status` replaces `is_active`. Only `ACTIVE` can sign in. A
sign-up creates a `PENDING` row with the requested role (PARENT or TEACHER); a check rule forbids a
pending ADMIN. Suspend and remove revoke all sessions in the same action. Students keep `is_active`;
removing a student sets it to false and records when and why. `login()` and the seed keep working.

**Links (R2).** `student_guardians(student_id, parent_id)` and `class_teachers(class_id, teacher_id)` are
many-to-many. A partial unique index allows one MAIN teacher per class. Since there is no data, the
old columns are removed in the same migration. All "who may see this student" rules come from these
two tables.

**Quran reference and page/juz (N1).**
- `quran_ayahs(surah_number, ayah_number, page, juz)` has 6,236 rows, derived from the page and juz
  start points in the verified source. The import runs once as a script, records its source in
  `reference_sources`, and fails unless the totals and the known boundaries match, and unless a
  second independent source agrees.
- Lessons, plan items and mistakes reference this table with **composite foreign keys**, so the database
  itself refuses an ayah that does not exist. This is stronger than the range check rules in v1.
- Source candidate (checked): Tanzil `quran-data.xml`, licence CC-BY, credit shown in the app footer or about page.

**Progress (R3, R4).** *(Changed on Day 4, 29 December 2026.)* The plan first proposed a stored table
`student_ayah_progress` kept in step with every lesson. It was **not built**: progress is **computed from the
lessons every time** (`src/lib/school/progress.ts`), which was the simpler alternative named here. Reasons: it
cannot drift from the lessons (so there is no "recompute equals incremental" test to get wrong), a voided lesson
simply stops counting, and a school-sized history is small. If a page is ever slow, the table can be added later
without changing the rules. The rules: an ayah is memorized when a **passed new lesson** covers it; a page or juz
counts when **every** ayah on it is memorized (page and juz come only from `quran_ayahs`); a memorized page needs
revision when its least recently revised ayah was last passed `revision_overdue_days` or more days ago.
Lesson entries are checked by the database too (the last ayah must exist in its surah; a mistake must be inside
its lesson), and a wrong lesson is **voided** (`lessons.voided_at`, `voided_by`), never deleted.

**Plans, flags and messages (R4).**
- `plans` (header) + `plan_items` *(built on Day 6)*: the approval fields and the approval consistency check stay on the
  header. A plan is for one student and one school week (`week_start`). Each item has a day, new or revision, a
  surah and ayah range, and a **reason code from a fixed list** (not free text). Pages and juz are not stored: they
  are read from `quran_ayahs`. The database allows one pending or approved plan per student and week.
- **The agent (Day 6):** `src/lib/agent/`. It has six read-only tools (progress, recent lessons, mistakes,
  attendance, the week, page ranges) and one tool to hand in a plan; every tool is fixed to one student. Our code
  checks what it hands in (shape, real ayah data, the student's history, sane limits) and saves a **pending** draft;
  it can retry after a refused plan up to 3 times. Limits: 8 API calls and 90 seconds per run, 30 runs per rolling
  24 hours school-wide (`AGENT_MAX_RUNS_PER_DAY`), one running run per student. Every run is in `agent_logs`
  (written before the call as RUNNING, so the limit holds when runs start together). Teachers of the student
  review, edit, remove items, approve or reject; only a pending plan can change; approval records who and when.
  Admins can read a plan but not start or decide one yet.
- **The flag agent (Day 7):** our code (`src/lib/agent/flags.ts`) computes five kinds of problem from the records and
  the school's thresholds: no lesson for 7+ days, attendance under 75% (over at least 4 marked days), pages overdue
  for revision, the same mistake on 3+ ayahs in different lessons, and 2+ lessons of the approved plan not held.
  The agent reads them (`get_flag_candidates`) and chooses which **crossed** ones to flag and how serious (LOW,
  MEDIUM, HIGH). It must quote each problem's main number exactly, and what is saved is **our** evidence, never its
  numbers. If nothing passes a threshold, no API call is made. One OPEN flag per kind per student. The teacher
  acknowledges or dismisses each flag. A sixth kind, **dropping performance** *(Day 5)*, compares the average performance rating of the last 14 days with the 14 days before (each needs at least 2 ratings; a fall of 1.0 or more is a problem).
- **The message agent (Day 7):** drafts one message (progress update, absence or falling behind) with only the
  placeholders `{student_name}` and `{parent_name}`. Checks before saving: known placeholders only; must name the child;
  no email, web address, phone number or long number; English only (no Arabic script, so no Quran text); every
  number in it must be one of the student's recorded numbers; 40 to 700 characters. It is saved PENDING, with the
  AI's original text kept. The teacher edits (placeholders and length only are checked), approves or rejects.
  **The approval rule:** a parent can read only APPROVED messages about their own child, only if marked to receive
  messages (`listApprovedMessagesFor`, the only parent-side read), with the real names filled in at that moment.
  Nothing is e-mailed or texted; "approved" means "visible in the app". Approval needs at least one active parent
  linked to receive messages. All three kinds of run share the same limits, log and daily count.
- Flags *(built on Day 7, table `student_flags`)*: the **code** computes the numbers (days since last lesson, attendance rate, mistake counts,
  pages behind the plan). The agent decides which students to flag and why; the numbers it quotes are
  checked against the computed ones, so it cannot invent evidence.
- Messages *(built on Day 7)* hold placeholders only. The agent's original draft is kept for the audit; a teacher's edit
  replaces `body`. Approved messages appear in the parent portal.

**The parent portal (R5, Day 8).** All parent reads are in one file, `src/lib/school/parent-view.ts`; each answers
"nothing" unless the signed-in person is a PARENT and the student is one of their linked children (a child who has left
stays visible to their parent). What a parent sees: **current position** (surah and ayah where the latest passed new
lesson ended), **pages and juz memorized**, **attendance by day and by month** (the month in the address,
`?month=2026-11`; anything that is not a real month, a future month, or before the child joined means the current
month; the last six months side by side), **approved plans only** (the last four weeks and any approved plan for weeks to
come; a pending or rejected plan does not exist for a parent), and **approved messages** (Day 7). A parent never sees
lessons, results, mistakes, flags, drafts, who decided, or whether a teacher edited a plan.

**Ratings (N2, built on Day 5).** Ratings are 1 to 5 with a check rule; one live entry per student, period and author
(`student_evaluations`). An entry covers a **day** or a **school week** (stored as the week's first day, from the
school's week-start setting); the form offers Week first, because decision 9 says ratings are recorded weekly. Saving the
same period again changes the entry; a wrong entry is voided by its author, never deleted. The note is **private** unless the
teacher ticks "share with the parents"; a shared entry (both ratings and the note) is the parent's "teacher comments".
Every teacher of the student sees every entry and note of that student. **The agent reads the rating numbers only** (averages
and the latest entries, `get_ratings`); the code that builds its input selects no note and no sharing choice, and a test
searches everything sent to the API for the notes. The audit trail never holds a note.
`share_with_parent` is false by default.

**Fees (N3, built in Day 9 Part A).** Amounts are integers in minor units (cents); one currency, from `school_settings` (KES). The payer is
stored as a name (text), because a parent may be only a contact without an account. A payment is split over charges by
`payment_allocations`, always in full (no credit balance). A payment is
immutable, enforced by the database; `VOIDED` with a reason, who and when. A charge can not be edited, only cancelled (with a reason), and
not while recorded money is on it. A charge's state (unpaid, partly paid, paid, overdue, cancelled) is computed, never stored. Receipt numbers come from a database sequence
(a rolled-back transaction can leave a gap, which is acceptable and explainable). Check rules: amounts
positive, an allocation never exceeds its payment or its charge (enforced in a locked transaction
and tested).

**Exams and certificates (N4).** One result per student per exam. A certificate is created by a
person, has a unique number and verification code, and its PDF is generated from the row, so it
cannot drift from the record.

**Audit (N5).** `audit_logs` is written in the same transaction as the action it records, so an action
cannot succeed without its log entry. It stores IDs and short summaries, not personal data.

**Check rules (SQL, added to each migration, as in v1):** status transitions that must be consistent
(a removed user has a reason and a time), ratings 1 to 5, money greater than zero, allocations not
above their payment, one main teacher per class, no pending admin.

**Migrations.** Four, each applied to the test database first and followed by tests of its check rules:
(a) people, structure, settings, audit and reference tables; (b) learning: lessons, progress, plans,
flags, messages, agent logs, ratings; (c) money, exams and certificates; (d) the optional outbox.

## 4. What the AI agent may and may not see

| The agent receives | The agent never receives |
|---|---|
| a student **ID** (or a per-run alias) and a class ID | names of students, parents or teachers |
| age in whole years | exact date of birth |
| pages and juz memorized, which pages are due for revision, days since last revision | email addresses, phone numbers, addresses |
| mistake counts by type and by page | **any free-text note**: teacher notes, exam notes, evaluation notes, reasons |
| attendance rates over recent weeks | class names (they can identify a teacher), school name |
| rating numbers (1 to 5) and dates as "days ago" | fee amounts, balances, payment history |
| the current plan's items and how much was completed | anything not listed on the left |

Output rules: the agent returns structured data only (validated). Messages use only the placeholders
`{student_name}` and `{parent_name}`; any other braces, email-like text, or digit sequences that look
like phone numbers cause the draft to be rejected. The agent never writes Quran text.

**Agent permissions.** Read: a few read-only functions that return the table above. Write: it can only
create **pending** plans, flags and messages. It cannot approve, send, edit people, touch money or
delete anything. It is started by a teacher (their classes only) or an admin, and every run is logged.

## 5. Day-by-day build order

**Order (changed 29 December 2026):** Day 4, then **Day 6 and Day 7 (the agent)**, then Day 5 (ratings), then
Day 8 onwards. The day numbers stay as first written, so older notes and commits still make sense. Reason: the
agent is the core of the product, so it is built and demonstrated before the extras. Consequence: until Day 5
exists, the agent plans from lessons, mistakes and attendance only, and has no ratings to read.

Assumption: about **12 working days** remain. If fewer, apply the cut line (section 6) from the
start. Each day is several small steps, each explained, tested, committed and pushed, and each ends
with a report against `docs/requirements.md`. After every day the app is deployed.

| Day | What gets built | Done when |
|---|---|---|
| **0** (before coding) | You answer the decisions in section 7; you buy the domain and paid hosting (lead time matters) | decisions recorded in this file |
| **1** (migration and import done; deployment deferred) | Migration (a): `users.status`, `student_guardians`, `class_teachers`, settings, audit, reference tables. **Import and cross-check the page/juz data.** Login honours the new statuses. **First deployment** to the real domain with HTTPS and the production database | tests pass; the current app is live on the domain; the import checks pass |
| **2** (done 27 December 2026) | Public **sign-up**, the **approval queue**, admin **add, edit, suspend, remove** for users; audit entries; sessions revoked on suspend | a parent signs up, is approved, signs in; a suspended user is locked out at once |
| **3** (done 28 December 2026, with a change-password page for every role) | Admin: **classes, students, parent-child links, teacher assignment**; the scoped-access helpers; an **authorization matrix test** (each role against each kind of record) | teacher sees only own classes, parent only own children, proven by tests |
| **4** (done 29 December 2026) | Teacher: **attendance**, **lesson entry** (ayah range; pages and juz come from the reference table), **mistakes**, a lesson can be **voided**, **progress view** (computed from the lessons, see section 3) | a lesson updates pages and juz progress; a teacher sees only own classes, proven by tests |
| **6** (done 29 December 2026; the one real API run is NOT yet tested) | **Agent 1:** the privacy mapper (the only code that builds the agent's input), read-only functions, migration (b) (plans and plan items, flags, message changes, agent log columns), **weekly plan** generation, output validation, approval screen, logging | a plan is drafted, validated, approved or rejected; no names reach the API (tested) |
| **7** (done 30 December 2026; the real API run is NOT yet tested) | **Agent 2:** **flags** (computed numbers, agent reasons), **parent message drafts** with placeholders, teacher edit and approve, cost and error limits, end-to-end tests of the approval rule | nothing reaches a parent before approval, proven by tests; failures save nothing |
| **5** (done 30 December 2026, after Days 6 to 8) | **Ratings and notes** (day or week, share with parent); the agent reads the rating numbers; a *dropping performance* flag. **Not built:** the teacher home screen (the dashboard still shows only counts) | ratings saved and shown; check rules tested; no note reaches the AI, proven by tests |
| **8** (done 30 December 2026; shared comments added with Day 5; fees on the parent page come with Day 9) | **Parent portal:** children, attendance, progress, approved plan, shared comments, approved messages | a parent sees only their children; tests for every page |
| **9** | **Fees:** charges, payments, allocation, receipts, paid/unpaid lists, parent balance and history | money tests pass (partial payments, voids, rounding) |
| **10** | **Exams and results, certificates (PDF)**; **admin dashboard** with real totals and the activity log | totals match direct queries; certificate PDF correct |
| **11** | **Reports** (N6: financial, attendance, academic), charts, **Excel and PDF** export | exports match the screens; access rules hold for exports |
| **12** | **Hardening and release:** security review, sign-up abuse test, accessibility pass, backup and restore test, final production release, requirements audit, demo script | every item of `docs/requirements.md` checked and listed as done, missing or untested |
| **After** | **O1** SMS or email alerts, only if time remains | outbox with retries |

## 6. Cut line and risks

**This is a lot for about 12 days at a one-small-step-at-a-time pace.** If the schedule slips, cut in
this order, never touching the core (R1 to R6, N1, and the agent's approval rule):
1. O1 notifications (already last)
2. PDF export of reports (keep Excel and on-screen tables)
3. Charts (keep tables)
4. Certificates as a printable page instead of a generated PDF
5. Exams (keep results as a simple list)

| Risk | Plan |
|---|---|
| Arabic names in PDFs (right-to-left text and fonts) | test on Day 10 with a real Arabic name before building the exports; fallback is a printable HTML page |
| Deployment surprises (database pooler, time zone, environment variables) | first deploy on Day 1, repeated daily |
| Data from one family or class leaking to another | the authorization matrix test (Day 3) is reused on every new page |
| Agent cost, slowness or odd output | daily cost cap, call timeouts, strict output validation, every failure logged and nothing saved |
| Money errors | integer amounts, immutable payments, locked transactions, tests for partial payments and voids |
| Public sign-up abuse | rate limit, honeypot, approval needed, nothing accessible while pending |
| Scope too large | cut line above; the demo must show the agent loop working before the other features |

## 7. Decisions (approved 27 December 2026)

1. **Hosting.** A paid Railway plan for the app and PostgreSQL. Domain name and budget: **not decided yet**.
   Prices are checked and reported before anything is bought. Nothing is deployed until hosting and
   the domain are bought.
2. **Money.** Currency **KES (Kenyan shilling)**, changed from USD on 1 January 2027. One monthly fee per student, stored on the student. Partial payments allowed. (Stored as whole cents, 100 cents to the shilling.) Every payment is fully assigned to existing charges when it is recorded: there is no credit balance and no unassigned money. Receipt numbers look like `R-2027-000123`.
3. **Mushaf.** The 604-page Madani mushaf.
4. **Language.** English screens; Arabic names allowed (stored and shown as typed).
5. **Sign-up.** Parents and teachers sign up. Only the admin links children to parents.
6. **AI.** Claude API, key created by the user and kept server-side only. *(Day 6: the default model is
   `claude-haiku-4-5-20251001`, the cheapest in the model list available when it was built. The user asked for
   Haiku 5.5; that ID could not be confirmed, so it is NOT set. Change it with `AGENT_MODEL` in `.env` after
   checking the account's model list.)* Model chosen from current
   pricing (see the report, not fixed here). Monthly budget: **not decided yet**; the daily cost cap in
   the app will be a setting.
7. **"Falling behind" thresholds.** No new lesson for 7 days; attendance under 75% over 4 weeks;
   revision overdue by 14 days. These are settings, not hard-coded.
8. **School week.** School days Saturday to Wednesday. The week starts on Saturday.
9. **Ratings.** 1 to 5, recorded weekly.
10. **Certificates.** Simple wording. Signatory: **not decided yet** (left blank in the settings).
11. **Data.** No invented data presented as real. The user will try to obtain real records from a
    Quran school, with consent. Until then, only the screens and the separate test database are used.

**Still open:** domain name and budget, AI monthly budget, certificate signatory, number of days left.
