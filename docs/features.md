# Feature list

The full list of what the Quran School Management System must do, and where each feature stands.
Requirements for the final project are in `docs/requirements.md`. The database proposal and the
day-by-day build order are in `docs/plan.md`.

**Status:** `BUILT` (done and tested) · `TODO` (agreed, not started) · `OPTIONAL` (only if time remains).

## Principles that apply to every feature

1. **The AI agent is the core of the product.** It plans each student's memorization and revision,
   flags students who are falling behind, and drafts messages to parents. Everything else exists to
   give the agent good data and to act on what it proposes.
2. **A teacher approves everything the agent produces.** The agent can only *propose*: plans,
   flags and messages are saved as pending drafts. Nothing is applied, shown to a parent as final,
   or sent until a teacher approves it. This is enforced in the database and the server code, not
   only in the screens.
3. **Privacy contract for the AI API.** No names, email addresses, phone numbers, addresses, exact
   dates of birth or free-text notes ever go to the AI API. The agent sees only numbers, categories
   and IDs. Drafts use placeholders such as `{student_name}` and `{parent_name}`, which our server
   fills in after approval.
4. **No invented data.** No fake students, payments, results, statistics or testimonials, in the
   development or production databases or on any screen. Tests use the separate test database only.
   Every number on a dashboard or report is computed from real records.
5. **Quran data comes from a verified source.** The AI never writes Quran text. Surah, ayah, page
   and juz boundaries come from one imported, cross-checked reference table (see N1). The database
   refuses ayah references that do not exist.
6. **Access is scoped on the server.** Admin sees everything. A teacher sees only students in the
   classes they are assigned to. A parent sees only their own linked children. Checked in server
   code on every page, action and export, and tested for each role.
7. **Remove means deactivate.** People, payments, results and certificates are never hard-deleted.
   They are suspended, deactivated, voided or revoked, and the history stays.
8. **Everything important is logged.** Admin actions, approvals, payments, exports and every agent
   action are written to an audit trail.
9. **Money is record-keeping only.** No online payments. Amounts are stored as whole minor units
   (for example cents), never as floating point numbers.
10. **Each step is tested and reported** against `docs/requirements.md`: what is done, what is
    missing, what was not tested.

## Built so far

Kept as is. Not part of the remaining work except where a feature below says it changes.

| Feature | Status |
|---|---|
| Email and password login; passwords hashed (bcrypt, NFKC, 72-byte rule) | BUILT |
| Database sessions (8 hours, revocable), HttpOnly cookie, logout, rate limit on failed logins | BUILT |
| Roles ADMIN, TEACHER, PARENT with server-side checks (`requireRole`) | BUILT |
| First admin created by a seed script from `.env` | BUILT |
| Login page and dashboard, green/cream/gold design, light and dark mode, phone layout | BUILT |
| Login form never filled by a browser or password manager; typed email kept after a wrong password | BUILT |
| Database v1: 11 tables with check rules (users, sessions, classes, students, lessons, mistakes, attendance, plans, messages, agent_logs, failed_logins) | BUILT |
| Public sign-up (Parent or Teacher only, enforced on the server), pending until approved; same answer for a registered email; limits per email, per IP and in total; hidden trap field | BUILT |
| Admin users page: approval queue, add, edit, suspend, remove, reject, reactivate; confirmation page with a reason; sessions end at once; no self-lockout; every action in the audit trail | BUILT |
| Login says clearly when an account is pending, suspended or removed, but only after the right password | BUILT |
| Migration (a): `users.status` (only ACTIVE can sign in), parent and teacher link tables, settings, append-only audit table, empty Quran reference tables | BUILT |
| Verified Quran reference imported: 114 surahs, 6,236 ayahs, page (1-604) and juz (1-30) per ayah, cross-checked ayah by ayah against a second source with 0 differences; the importer stops and shows differences instead of choosing; Tanzil credit shown on the login page and dashboard | BUILT |
| Change my password (every role): asks for the current password, ends the sessions on all other devices, keeps this one; wrong current passwords count against the login limit | BUILT |
| Admin classes: add, rename, deactivate (only when empty) and reactivate; assign teachers as main or assistant (one main per class), remove them | BUILT |
| Admin students: add, edit, move between classes, mark as left (with a reason, nothing deleted) and reactivate; list with Left tab and class filter | BUILT |
| Parent-child links: several parents per child, several children per parent, one main contact; removing a link takes effect at once | BUILT |
| Scoped access on the server: teacher sees only active classes they are assigned to and the active students in them; parent sees only linked children; everything else is "not found" | BUILT |
| Teacher pages (My classes, class, student) and parent page (My children, student); dashboard cards with real counts for each role | BUILT |
| Teacher attendance: one tap per student (present, late, absent, excused), any of the last 31 days, saving a day again changes the marks; students who joined later or left are left out | BUILT |
| Teacher lessons: surah and ayah range, new or revision, result (passed, incomplete, weak), mistakes by ayah and type; the form starts where the last new lesson ended; the database refuses an ayah that does not exist | BUILT |
| A wrong lesson is voided (kept in the history, marked, no longer counted); nothing is deleted | BUILT |
| Progress view for teachers and administrators: pages and juz memorized, pages needing revision, last lesson, attendance rate, recent lessons with their mistakes; computed from the lessons, nothing invented | BUILT |
| AI weekly plan (Day 6): a teacher asks for a draft for one student; the agent reads only numbers through six read-only tools and hands in a plan; our code checks it against the real ayah table and the student's history and saves it as a PENDING draft (fixed reason codes, no free text) | BUILT, fake API only |
| Plan review: the student's teachers see the draft with pages and juz, change or remove items (same ayah checks), approve or reject; approval records who and when; only a pending plan can change; one open plan per student and week | BUILT |
| Agent safety and limits: no names or free text reach the API (tested by searching everything sent); no tool can approve, send, edit people or delete; 8 calls, 90 seconds and 3 refused plans per run; 30 runs per rolling 24 hours (`AGENT_MAX_RUNS_PER_DAY`); every run logged with status, model, tokens and time; API errors, timeouts and bad output save nothing | BUILT |
| School time zone Africa/Nairobi | BUILT |
| Flags (Day 7): our code finds five kinds of problem against the school's limits; the agent flags the ones that matter and rates them, quoting our numbers (checked); the evidence saved is ours; the teacher acknowledges or dismisses; a Flags page and a card on each student; nothing is sent to anyone | BUILT, fake API only |
| Parent message drafts (Day 7): the agent writes with `{student_name}` and `{parent_name}` only; refused if it has another placeholder, contact details, Arabic, or a number not in the student's records; saved PENDING with the AI's text kept; the teacher edits, approves or rejects | BUILT, fake API only |
| The approval rule (Day 7): a parent reads only APPROVED messages about their own child (and only if marked to receive messages), with names filled in at reading time; pending and rejected drafts are invisible; an approved message can not be changed; proven by tests | BUILT |
| Parent portal (Day 8, comments added on Day 5): on each child's page a parent sees the current position (surah and ayah), pages and juz memorized, attendance by day and by month (with the last six months side by side), approved weekly plans, approved messages and the teacher comments the teacher shared; only their own children; nothing pending or rejected; a phone layout | BUILT |
| Deployment guide for Railway with database backups and a restore drill (`docs/deployment.md`); nothing deployed | WRITTEN, not tried |
| Ratings (Day 5): a teacher rates behavior and performance from 1 to 5 for a week (the usual choice) or a day, with an optional note; saving the same period again changes the entry; a wrong entry is voided; every teacher of the student sees the entries | BUILT |
| "Share with parent" (Day 5): a note and its ratings are private unless the teacher ticks the box; a shared entry appears to the parent under "Teacher comments"; nothing private or voided ever does | BUILT |
| The AI reads rating numbers only (averages and the latest entries); it never reads a note, private or shared (the code selects none, and tests search everything sent); a sixth flag, "performance is dropping", from the ratings | BUILT, fake API only |
| App redesign, step 1 of 3 (30 December 2026): a fixed green side menu with icons (a drawer on phones), a top bar with the page title and a user menu (change password, sign out), full-width content, and a new administrator dashboard (stat cards, today's attendance by class, open flags, recent activity, quick actions, empty states). Every signed-in page already sits in the new frame; their own content is **not** redesigned yet and waits for approval. Screenshots: `docs/design-review/step-1/` | BUILT, awaiting approval |
| Automated tests (1,609) against a separate test database, including an authorization matrix of every role against every class and student | BUILT |

## Remaining features

### R1. Sign-up with admin approval — BUILT (Day 2)
- A public sign-up page for **parents and teachers**. Nobody can sign up as an admin.
- A new account is **pending**: it cannot sign in until an admin approves it.
- The admin sees a queue of pending accounts and approves or rejects each one (rejection has a reason).
- Protection against abuse: a limit on sign-up attempts and a hidden honeypot field. The same password
  rules as login.
- Signing in with a pending, suspended or removed account gives a clear message, shown only after
  the password has been checked, so the form still does not reveal which emails exist.

### R2. Admin: manage people, classes and links — BUILT (Days 2 and 3)
- Add, edit, **suspend** and **remove** users (Day 2); suspend and remove end all of the person's sessions at
  once, with confirmation and a reason. Remove means deactivate; history is kept.
- Create, rename and deactivate **classes** (Day 3). A class with students can not be deactivated.
- Add and edit **students**, move them between classes, mark them as **left** with a reason (Day 3). A student is
  never deleted; the record and all links are kept, and the administrator can reactivate them.
- **Link parents to children** (Day 3). A child can have more than one parent or guardian and a parent can have
  several children. One link can be marked as the main contact. Removing a link takes effect on the parent's next page.
- **Assign teachers to classes** (Day 3). A class can have one main teacher and assistants; a teacher can have
  several classes. Making someone main turns the old main teacher into an assistant.
- Every change is written to the audit trail, in the same transaction as the change.

**Known limits of what is built:** a user's role can not be changed after creation (make a new account); the admin sets
the first password of an account they create and tells the person themselves (nothing is emailed); there is a
change-password page but no forgot-password page; students are not searchable by name yet (class filter only, and
lists stop at 200); a teacher does not see the parents' contact details (not asked for yet); dates are shown in UTC.

### R3. Teacher: memorization progress, mistakes, attendance — BUILT (Day 4)
- Mark attendance for a class on a date (present, absent, late, excused).
- Record a lesson: the surah and ayah range (pages and juz are filled in automatically from the
  verified table), new memorization or revision, and the result (passed, incomplete, weak).
- Record mistakes by ayah and type (forgotten, tajweed, pronunciation, skipped).
- See each student's progress: pages and juz memorized, what was revised recently, what is overdue.
- A teacher only sees and edits students in their own classes.

**Known limits of what is built:** a lesson stays inside one surah (a lesson that crosses two surahs is entered as two);
attendance and lessons can be filled in for the last 31 days only; a lesson can be voided but not edited (void it and enter
it again); the attendance form starts everyone as Present until the teacher saves; a student's page lists the 15 most
recent lessons; the teacher's class page shows today's marks but no class-wide progress table; an administrator can read
the records but not enter them; parents do not see lessons yet (Day 8). Tested in headless Edge only.

### R4. AI agent (the core) — BUILT (weekly plans: Day 6; flags and parent messages: Day 7), with the fake API only
- **Plans** each student's new memorization and revision for the coming week, using their real
  history (progress, mistakes, attendance, ratings).
- **Flags** students who are falling behind (behind on memorization, revision overdue, low
  attendance, repeated mistakes, dropping performance), with a reason.
- **Drafts parent messages** (progress update, absence, falling behind) using placeholders.
- The teacher **approves, edits or rejects** every plan and message, and **acknowledges or dismisses**
  every flag. Nothing reaches a parent before approval.
- **Safety:** the agent only reads through a small set of read-only functions and only writes pending
  drafts. Its output is validated before it is saved (valid surah, ayah and page ranges; no names or
  contact details; only known placeholders). A failed or invalid run saves nothing and is logged.
- **Logging:** every run is logged: who started it, which student, the model used, a summary of the
  input and output (IDs and numbers only), result, errors, and the size of the request.
- **Limits:** a cap on students per run, on cost per day and on time per call; the API key is
  server-side only.

**Built on Day 6 (weekly plans):** see `docs/plan.md` section 3. **NOT tested: a real call to the Claude API.** Everything
was tested with a fake API; `npm run agent:try` does one real run on a made-up student in the test database once a real
`ANTHROPIC_API_KEY` is in `.env`. The default model is `claude-haiku-4-5-20251001`; Haiku 5.5 was asked for but its ID could
not be confirmed, so it is not set (`AGENT_MODEL` changes it). **Known limits:** a plan is for one student at a time (no
whole-class run); admins can read a plan but not start or decide one; a teacher
can edit and remove plan items but not add one; the plan is not shown to parents yet (Day 8); the run limit is school-wide, not
per teacher; a run takes several seconds and the page waits for it (up to 90 seconds); flags and parent messages are Day 7.

**Built on Day 7 (flags and parent messages):** see `docs/plan.md` section 3. **NOT tested: a real call to the Claude API**, for the
flag and the message runs either. **Known limits:** a flag or message
is made for one student at a time (no whole-class run); the message agent can quote only numbers that are in the student's
records, but it can not check that its sentences are *true*, so a teacher must read every draft; the AI might write
transliterated Quran text in English letters, which no check can detect (the teacher's review is the only guard, and the
prompt forbids it); a message goes to every parent marked to receive messages and the teacher can not choose one;
nothing is e-mailed or texted (parents read approved messages in the app; e-mail and SMS are the optional O1); the
teacher can not write a message from scratch, only edit a draft; a flag's checks use a minimum of 4 marked days and
3 repeated ayahs or 2 missed lessons, which are fixed in the code, not settings.

### R5. Parent portal — BUILT (Day 8), except fees and teacher comments
- Parents see only their linked children: attendance, memorization progress (pages and juz), the
  approved weekly plan, **teacher comments** the teacher chose to share, and approved messages.
- Fees information from N3 is shown here too.
- Works on a phone.

**Built on Day 8:** see `docs/plan.md` section 3. **Not built yet:** fees (Day 9). **Known limits:** a parent sees the last four weeks of plans and the last six months
of attendance in the summary (any month of the last two years by address); dates are shown in UTC; there are no alerts: a
parent sees a new message or plan only by opening the page (no email or SMS, that is the optional O1); the "current position"
is the end of the latest new lesson that was passed (a lesson that was weak or incomplete does not move it); a parent can
not see lessons or mistakes on purpose; tested in headless Edge only.

### R6. Deployment on paid hosting with our own domain — TODO
- Paid, production-grade hosting; our own registered domain with HTTPS; no `*.vercel.app` or free tier.
- A production PostgreSQL with backups; secrets only in environment variables.
- The first deploy happens early (Day 1 of `docs/plan.md`) and is repeated after every day's work, so
  deployment problems appear early, not at the end.

## New features

### N1. Page and juz tracking from a verified source — PARTLY BUILT
**Done:** the reference tables are imported and cross-checked (27 December 2026); pages and juz are used in the progress
view (Day 4, 29 December 2026). **Still to do:** using them in plans (agent, Day 6).
- Pages (the standard 604-page Madani mushaf) and the 30 juz, for every student's progress and every
  plan, lesson and report.
- Source: Tanzil's metadata file (`quran-data.xml`): 114 surahs, 6,236 ayahs, 604 pages, 30 juz,
  licence CC-BY (credit required). It contains **no Quran text**. Checked on 27 December 2026 against
  facts known independently: the ayah total, the counts, and the starts of juz 2, 3 and 30 and pages
  2, 50 and 604 all match.
- Import once into a reference table, record where it came from (URL, date, checksum), and cross-check
  it against a second source before it is used.

### N2. Behavior and performance ratings with daily or weekly notes — BUILT (Day 5)
- A teacher records, per student and per day or week: a behavior rating, a performance rating (1 to 5)
  and an optional note.
- Each entry has a "share with parent" choice. Shared notes become the parent's "teacher comments".
- The agent sees the ratings (numbers) but **never the note text**.

**Built on Day 5:** see `docs/plan.md` section 3. **Known limits:** a rating has no list of reasons, only the 1 to 5 numbers and one
note; every teacher of a student can read the other teachers' private notes; only the author can void an entry (an administrator
can not); there is no teacher home screen yet (the dashboard still shows counts only); an administrator can not see ratings; a
parent sees the 20 newest shared entries; the fall in performance is judged only on the performance rating (not behavior), over
fixed windows of 14 days; real AI runs on ratings are not tested (fake API only); tested in headless Edge only.

### N3. Fees — PARTS A AND B BUILT (1 January 2027): the money rules and the administrator's Finance pages. The dashboard cards and the parent's view are not built yet (Part C)
- **Built (Part B, tested in a real browser):** the **Finance** menu item and pages for the administrator. Overview by month (charged, paid, still to pay, overdue; a paid and unpaid list for every student with search and a status filter; make the month's charges), **Record a payment** (find a student, add brothers and sisters, type the amount paid next to each charge, a running total, a "Full" button), the **receipt** (printable, with the reason if voided), **void a payment**, the **payments list** (search, filter, paging), and a **student's fees page** (monthly fee, charges with paid and balance, add or cancel a charge, the student's payments). Amounts show in the currency from the school settings (KES).
- **Built (Part A, tested, no screens yet):** the tables `fee_charges`, `payments`, `payment_allocations`; the monthly fee on each student; making a charge, making the month's charges for everyone, cancelling a charge; recording a payment with a receipt number (for example `R-2027-000123`); voiding a payment; the reads for a student's fees, the paid and unpaid list for a month, the totals (collected, owed, overdue) and a receipt. Currency: **KES**. The database itself refuses to edit or delete a payment, refuses allocations that do not add up to the payment, and refuses a charge being overpaid. Only an administrator can read or change any of it. The AI agent never sees fee data (tested).
- **Not built:** the dashboard cards for collected and outstanding money, and the parent's balance and history (Part C).
- Record **charges** (for example a monthly fee) per student, and **payments** received from a parent.
- Each payment gets a **receipt number** and a printable receipt. A payment is never edited or
  deleted; a mistake is corrected by voiding it with a reason.
- A payment is allocated to specific charges, so partial payments work.
- **Paid and unpaid lists** by class and month. **Parent balance and payment history.**
- No online payments and no payment cards.

### N4. Exam results and certificates — TODO
- An exam has a date, a scope and a pass mark; each student gets a score and an outcome.
- A certificate is issued to a student for an exam pass or a completed juz, with a number and a
  verification code, and a printable PDF. A certificate is revoked, not deleted.
- Certificates are issued by a person, not by the agent.

### N5. Admin dashboard — TODO
- Real totals computed from the database: students, teachers, parents, classes, pending sign-ups,
  today's attendance, fees collected and outstanding, open flags, plans and messages waiting for approval.
- An activity log: a searchable list of audit entries and agent runs.
- No placeholder numbers: a total that cannot be computed is not shown.

### N6. Reports with charts and exports — TODO
- **Financial:** charges, payments and outstanding balances by month and class.
- **Attendance:** rates by class, student and period.
- **Academic:** memorization progress, pages and juz, exam results.
- Charts, and export to **PDF** and **Excel**. Exports follow the same access rules as the screens
  and are written to the audit trail.

### O1. SMS or email alerts — OPTIONAL, last
- Only for messages a teacher has already approved, and only if time remains.
- Messages first appear in the parent portal; SMS or email is an extra delivery channel.
- Uses an outbox with retries, so a failure never loses or duplicates a message. Provider to be chosen.

## Not in scope

- Online payments of any kind.
- Student logins (students do not have accounts; teachers and parents act for them).
- The AI writing, quoting or checking Quran text.
- Anything the agent could do without a teacher's approval.
