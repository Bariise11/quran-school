@AGENTS.md

# Quran School Management System

Next.js + TypeScript + PostgreSQL. The core is an AI agent that plans each student's memorization and revision. A teacher must approve every plan and every message before it takes effect or is sent.

Project requirements: `docs/requirements.md`.
Feature list and status: `docs/features.md` (the full list, what is built and what is not).
Database and build plan: `docs/plan.md` (APPROVED on 27 December 2026 with the decisions in its section 7; Days 1 to 4 and Day 6 are done (the real API run of Day 6 is not tested yet); Day 7 (flags and parent messages) is next, then ratings (Day 5); deployment waits until the user has bought hosting and a domain).
Current database: `docs/database.md`.

## How to work with me (the user is learning)

- Work one small step at a time. Do one step, then stop and wait for the user before continuing.
- Explain the code you write: what it does and why, in plain language, so the user can learn from it.
- Write app code only for the step the user asked for, after the user agrees to the plan.
- The deadline is under 2 weeks. Prefer the simplest approach that meets the requirements; do not add features or abstractions that are not asked for.
- At the end of every step, compare the work with `docs/requirements.md` and report three things: what is done, what is missing, and what was not tested.
- Never say something works unless it was tested. If it was not tested, say so plainly.

## Product rules

- Human approval is mandatory: the AI agent may only draft plans and messages. Nothing is applied or sent to a student or parent until a teacher approves it. Store drafts with a status (e.g. pending / approved / rejected) and enforce this in the code, not just the UI.
- Never let the agent send messages or change a student's plan directly.
- The AI must never write or generate Quran text. Any Quran text or references must come from a verified source.
- Do not send students' or parents' names, phone numbers, or other identifying details to the AI API. Use IDs instead.
- What the AI API may see is listed in `docs/plan.md` section 4: numbers, categories and IDs only. **Never** names, emails, phone numbers, addresses, exact dates of birth, class names, fee data, or any free-text note. Drafts use placeholders (`{student_name}`, `{parent_name}`) that our server fills in after approval. One piece of code builds the agent's input, and it is tested.
- The agent only reads through a few read-only functions and only writes **pending** drafts (plans, flags, messages). It cannot approve, send, edit people, touch money, or delete.
- **No invented data.** No fake students, payments, results, statistics, or testimonials in the development or production databases or on any screen. Tests use the test database only. Every number shown is computed from real records.
- **Remove means deactivate.** Never hard-delete people, payments, results, or certificates. Suspend, deactivate, void, or revoke, and keep the history.
- **Access is scoped on the server:** admin sees everything, a teacher only students in their assigned classes, a parent only their linked children. Check it in server code on every page, action, and export.
- Money is record-keeping only (no online payments). Store amounts as whole minor units (integers), never floating point.
- Quran page, juz, and ayah data comes only from the verified, cross-checked reference table (see `docs/plan.md`).

## Project requirements checklist

Full text: `docs/requirements.md`. This is a web app, so the mobile APK section does not apply.

- **Agent safety:** the agent has limited permissions (only the tools it needs), and every agent action is logged (audit log). Important actions such as sending messages need teacher approval.
- **No AI slop:** no fake or hardcoded data shown as real, no buttons, links, forms, or pages that do not work, no unused or duplicated code left in the repo, and no AI feature without a clear purpose. The user must be able to explain every line of code.
- **Production:** deploy on paid, production-grade hosting with its own registered domain and HTTPS. No free hosting and no `*.vercel.app` subdomain. Keep this in mind when choosing where PostgreSQL lives.
- **Security:** API keys and secrets only in environment variables, never committed. Validate all inputs and prevent common vulnerabilities. Student data is sensitive.
- **AI handling:** handle AI errors and unexpected output, validate the agent's output before saving a draft, and plan for hallucinations and AI limitations.
- **UI:** clean, user-friendly, and responsive (desktop and mobile).
- **Validation and errors:** validate user input and show meaningful error messages.
- **Testing:** test the main features, especially the approval flow.
- **Git:** use Git and GitHub with regular commits and clear messages.
- **Database:** proper table design and relationships in PostgreSQL.
