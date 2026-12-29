# Deploying to Railway

> **Status: NOT DEPLOYED.** This guide was written on 30 December 2026 so the deployment can be done step by step
> once hosting and a domain have been bought (decision 1 in `docs/plan.md`). **Nothing in it has been tried on
> Railway yet.** Where a fact comes from Railway's own documentation it says so and links to it; where it is my
> reading or a guess it says "not verified". Railway changes its screens and prices, so read each linked page
> once before you rely on it.
>
> Follow the steps in order. Stop and ask if any result differs from what is written here.

## 0. Before you start

| You need | Why |
|---|---|
| A **Railway account on the Pro plan** | Scheduled database backups and point-in-time recovery need Pro. **The Hobby plan has no native backups** (see section 8). |
| A **domain name** | Production must run on our own domain with HTTPS, not a free or generated address. |
| The code on **GitHub**, with everything pushed | Railway builds from the repository. |
| An **Anthropic API key** | For the AI plans, flags and messages. The app works without it; the AI buttons say "not set up". |
| A computer with **Node 22.12 or newer**, `git`, and PostgreSQL's **client tools** (`pg_dump`, `pg_restore`) | For the one-time data setup (section 6) and for your own backups (section 8). |
| An **admin email and a strong password** (at least 12 characters) | The first administrator account. |

**Prices.** Not quoted here because they change. Check <https://railway.com/pricing> and report the monthly cost
before buying (this is the rule you set on 27 December). Railway bills by usage on top of the plan fee.

## 1. Create the project and the database

Create the **Pro plan first**, then the database. Railway's documentation says a PostgreSQL database created from
its template in a Pro workspace starts with the daily, weekly and monthly backup schedules already switched on;
databases in other plans, or created before, start with none
([Backups](https://docs.railway.com/volumes/backups)).

1. Railway dashboard → **New Project** → **Deploy PostgreSQL** (the database template). Name the service `Postgres`.
2. Choose the **region** closest to the people who will use the school. For Kenya, an EU or Asia region is the likely
   closest, but this is **not verified**: compare the regions Railway offers and pick one. Put the database and the
   web service in the **same project and region** so they can talk over the private network.
3. Wait until the database shows as deployed.

## 2. Add the web service

1. In the same project: **New → GitHub Repo → quran-school** (authorise Railway to read the repository).
2. Do **not** deploy yet if it starts building by itself: it will fail until the variables in step 3 exist. If it
   already failed, that is fine; it will build again after you add the variables.
3. Railway's builder (Railpack) runs the `build` script from `package.json` and starts the app with the `start`
   script ([Railpack, Node.js](https://railpack.com/languages/node/)). Nothing to change in the settings:
   - **Build:** `npm run build`. In this project it is `prisma generate && next build`.
   - **Start:** `npm start` (`next start`). Next.js listens on all addresses and takes its port from the `PORT`
     variable that Railway sets (this is in the Next.js docs bundled in `node_modules/next/dist/docs/`).
   - **Node version:** `package.json` says `"engines": { "node": ">=22.12.0" }`. Railpack reads this field to pick the
     version ([Railpack, Node.js](https://railpack.com/languages/node/)). Prisma 7 needs Node 20.19, 22.12 or newer.

## 3. Set the variables on the web service

Web service → **Variables**. Add these **before the first build**: `prisma generate` reads `DATABASE_URL` while
building, and the build fails with `PrismaConfigEnvError: Cannot resolve environment variable: DATABASE_URL`
without it (checked on this project).

| Variable | Value | Notes |
|---|---|---|
| `DATABASE_URL` | `${{Postgres.DATABASE_URL}}` | A **reference** to the database service (use the service's real name). It uses the **private network**: no cost for traffic. Do **not** use `DATABASE_PUBLIC_URL` here: that goes over the public proxy and is billed as network egress ([Railway guide](https://docs.railway.com/guides/postgres-backups-restores)). |
| `ANTHROPIC_API_KEY` | your key | Server only. Never commit it, never paste it in chat or in a screenshot. |
| `AGENT_MODEL` | *(leave unset)* | The default is `claude-haiku-4-5-20251001`, the cheapest model in the list used when this was built (`src/lib/agent/config.ts`). Set it only after checking your account's own model list. |
| `AGENT_MAX_RUNS_PER_DAY` | `30` | The most AI runs in 24 hours, school-wide. Lower it to spend less. |
| `TRUST_PROXY_HEADERS` | `false` | Leave **false** until you have done the test in section 7. |
| `NODE_ENV` | *(leave unset)* | Railway sets `production` for the running service. The session cookie is `Secure` (HTTPS only) in production. |

Do **not** set `TEST_DATABASE_URL` in production. Do **not** keep `ADMIN_PASSWORD` in the service variables
after the first administrator exists (section 6).

**No connection pooler.** The app opens every database connection with the startup option `-c timezone=UTC`
(`src/lib/prisma.ts`). Poolers such as PgBouncer can reject that option, and the connection then fails. Use the
database's own `DATABASE_URL` directly. One Railway guide mentions a pooled `DATABASE_URL` for a PgBouncer
template; **which one the standard PostgreSQL template gives was not verified**. After the first deploy, section 9
checks that the app really reads and writes times correctly.

## 4. Run the migrations before every deploy

Web service → **Settings → Deploy → Pre-deploy Command**:

```
npx prisma migrate deploy
```

Railway runs this between the build and the start, with access to the service variables and the private network;
if it fails, the deployment stops and the old version keeps running
([Config as Code](https://docs.railway.com/config-as-code/reference),
[Next.js guide](https://docs.railway.com/guides/nextjs)). The Prisma command and `dotenv` are in `dependencies`
(not `devDependencies`) so they exist in the deploy container.

Migrations **only go forward**. Before any release that adds a migration, take a manual backup (section 8).

## 5. First deploy

1. Click **Deploy** (or push a commit). Watch the **build logs**, then the **pre-deploy logs**: you should see the
   migrations applied one by one (the last one in this repository is `20261229130100_flags_and_messages`).
2. The service gets a generated address ending in `.up.railway.app`. Use it **only to look**, once, to see that the
   login page opens. Do not give it to anyone: production runs on your own domain (section 7).
3. The tables now exist but are **empty**: no users, no Quran reference. The next section fills those in.

## 6. One-time data setup (from your computer)

These scripts run on **your computer** and talk to the production database through its **public** address. The
private address only works inside Railway.

1. Railway → the `Postgres` service → **Variables** → copy **`DATABASE_PUBLIC_URL`**. Treat it like a password.
2. In PowerShell, in the project folder (nothing is written to `.env`):

```powershell
$env:DATABASE_URL = "<paste DATABASE_PUBLIC_URL here>"
```

3. **The first administrator.** Set the three values for this one command only, then clear them:

```powershell
$env:ADMIN_NAME = "Your Name"
$env:ADMIN_EMAIL = "you@example.com"
$env:ADMIN_PASSWORD = "a-long-password-of-12-or-more-characters"
npm run db:seed
Remove-Item Env:ADMIN_NAME, Env:ADMIN_EMAIL, Env:ADMIN_PASSWORD
```

   It prints `Target database: <name>`: check that it is the production database, not your local one. It never
   prints the password. If an administrator already exists, it says so and changes nothing.

4. **The Quran reference** (surahs, ayahs, pages, juz). The second source file is not stored in Git, so fetch it first:

```powershell
npm run quran:fetch-second
npm run quran:import
```

   It must end with `Imported: 114 surahs, 6236 ayahs.` The import stops and prints every difference if the two
   sources disagree, and it never overwrites existing data.

5. **Clear the variable** from the PowerShell window: `Remove-Item Env:DATABASE_URL` (or close the window).

Do **not** add test or demo students, parents or lessons to the production database: every number the app shows
must come from real records (a rule of this project).

## 7. Your domain, HTTPS, and the proxy test

### The domain

1. Web service → **Settings → Networking → Custom Domain** → enter your domain.
2. Railway shows the DNS records to create: a **CNAME** (sends traffic) and a **TXT** (proves you own the domain).
   Create both at your domain registrar.
3. When DNS has updated, Railway issues a **Let's Encrypt** certificate by itself, and the domain works over
   `https://` ([Working with Domains](https://docs.railway.com/networking/domains/working-with-domains)).
4. A CNAME is not allowed on the bare domain (`example.com`) at some registrars. Use `www.example.com`, or a
   registrar that supports CNAME flattening or ALIAS records. This is general DNS knowledge, **not verified for
   your registrar**.
5. When the custom domain works, **remove the generated `.up.railway.app` domain** from the same Networking page.

### The proxy test (decides `TRUST_PROXY_HEADERS`)

The app limits failed sign-ins per email, and per visitor address **only if** `TRUST_PROXY_HEADERS=true`. It reads
`x-real-ip`, else the first value of `x-forwarded-for`. Anyone can send those headers, so it is only safe if
Railway's edge **replaces** what a visitor sends. **This is not verified.** Test it before turning it on:

1. Set `TRUST_PROXY_HEADERS` to `true` and let the service redeploy.
2. **Test A, the real address is recorded.** In your browser, open the sign-in page and sign in with a made-up email
   and a wrong password. Then, with `DATABASE_URL` set to the public address as in section 6:

```powershell
psql $env:DATABASE_URL -c "SELECT email, ip_address, created_at FROM failed_logins ORDER BY id DESC LIMIT 3;"
```

   `ip_address` must be **your real public address** (compare with any "what is my IP" website). If it is empty,
   or an internal address (starting `10.` or `100.`), set `TRUST_PROXY_HEADERS` back to `false` and stop here.
3. **Test B, a forged header is not believed.** In Edge or Chrome: open the developer tools → **Network**, sign in
   again with a wrong password, right-click the sign-in request → **Copy → Copy as fetch**. Paste it into the
   **Console**, add `"x-forwarded-for": "203.0.113.99"` (and `"x-real-ip": "203.0.113.98"`) inside its `headers`,
   and run it. Run the SQL query again. The newest row's `ip_address` must **still be your real address**.
   If it shows `203.0.113.99` or `203.0.113.98`, Railway does not overwrite the headers: anyone could dodge the
   limit by forging them. Set `TRUST_PROXY_HEADERS` back to `false`.
4. Keep `true` only if both tests pass. With `false` the app works normally; only the per-address limit is off (the
   per-email limit stays).

## 8. Database backups

### What Railway offers (from its documentation, checked 30 December 2026)

| | Pro / Enterprise | Hobby |
|---|---|---|
| Scheduled backups of the database volume | **Yes.** Daily, weekly and monthly, on by default for a new PostgreSQL template database. Kept: **daily 6 days, weekly 27 days, monthly 89 days** | **No** |
| Point-in-time recovery (restore to a chosen moment) | Yes, with Railway's *PostgreSQL with point-in-time recovery* template | No |

Sources: [Backups](https://docs.railway.com/volumes/backups),
[Back Up and Restore Postgres](https://docs.railway.com/guides/postgres-backups-restores),
[Point-in-time recovery](https://docs.railway.com/volumes/point-in-time-recovery). **Confirm in the dashboard
when you buy that the Backups tab is present and the schedules are on**; this was an open item on the project list.

### Switch on and check (once)

1. `Postgres` service → **Backups** tab.
2. Make sure **Daily, Weekly and Monthly** are enabled (they should be, on Pro).
3. Click **Back up now** once and see the backup appear in the list.

### A copy that Railway does not control (recommended, even on Pro)

Railway's backups live in Railway. Keep your own copy too, weekly, on a computer you control. With `DATABASE_PUBLIC_URL`
in `$env:DATABASE_URL` as in section 6:

```powershell
pg_dump --format=custom --no-owner --file="quran-school-$(Get-Date -Format yyyyMMdd).dump" $env:DATABASE_URL
```

- `pg_dump` must be the **same major version as the server, or newer**. Find the server's version with
  `psql $env:DATABASE_URL -c "SHOW server_version;"`.
- The dump contains **personal data of children and parents**. Store it only on an encrypted disk or folder
  (for example BitLocker), never in email or a shared drive, and delete old copies. Treat it like the database.
- On the **Hobby plan** this is your only backup: do it before every release and at least every week.

### Restore drill (do this before launch, then every three months)

A backup you have never restored is not a backup. Practise on your own computer, never on production:

```powershell
createdb quran_school_restore_test
pg_restore --no-owner --dbname=quran_school_restore_test "quran-school-YYYYMMDD.dump"
psql quran_school_restore_test -c "SELECT (SELECT count(*) FROM users) AS users, (SELECT count(*) FROM students) AS students, (SELECT count(*) FROM quran_ayahs) AS ayahs;"
```

`ayahs` must be 6236. Then delete the test database (`dropdb quran_school_restore_test`) and the dump if it is
old. Write the date of the drill down.

### Restoring for real (an emergency)

1. **Do not delete anything first.** Stop signing people in if you can (take the web service offline).
2. With point-in-time recovery, Railway's *Restore to this moment* creates a **new** PostgreSQL service next to the
   original, named `…-restored-YYYYMMDD-HHMM`
   ([Point-in-time recovery](https://docs.railway.com/volumes/point-in-time-recovery)). For ordinary scheduled
   backups, follow the steps on [Backups](https://docs.railway.com/volumes/backups); the buttons may differ from
   this guide.
3. Point the web service's `DATABASE_URL` reference at the restored database, redeploy, and check the app.
4. If you restore from your own dump instead, restore into a **new** empty database and switch over, as in the drill.

## 9. After the first real deploy: a short check

Do these with your own administrator account only. Create nothing that is not real.

- `https://YOUR-DOMAIN` opens the sign-in page, and `http://` goes to `https://`.
- In the browser's developer tools (Application → Cookies), the session cookie is marked **HttpOnly** and **Secure**.
- Sign in as the administrator, open **Users**, then sign out.
- Open **Password** and change the administrator's password to a new long one.
- Times are right (this also proves no pooler is rewriting the connection settings). After signing in, run
  `SELECT created_at, expires_at FROM sessions ORDER BY id DESC LIMIT 1;` as in section 6: `expires_at` must be
  **8 hours** after `created_at`. If it is not, stop and ask.
- `Postgres` → **Backups** shows a backup; you ran a manual backup and, later, the restore drill.
- Railway → **Usage** is watched: look in the workspace's billing settings for a usage limit or alert, and set
  one (the exact name was not verified).
- In the Anthropic Console, set a **monthly spending limit** for the key (the monthly AI budget is still to be
  decided). `AGENT_MAX_RUNS_PER_DAY` is the second brake.

## 10. Every later release

1. Run the tests locally: `npm test` (they use the separate `_test` database, never production).
2. If the release has a new folder under `prisma/migrations`, take a **manual backup** first (section 8).
3. Push to `main`. Railway builds, runs the pre-deploy migration, then starts the new version.
4. If something is wrong, Railway lets you redeploy an earlier deployment from the **Deployments** list. A database
   migration is **not** undone by that: restore from backup only if the data is damaged.

## 11. If something goes wrong

| What you see | Likely cause |
|---|---|
| Build fails with `Cannot resolve environment variable: DATABASE_URL` | The variable is missing on the web service. Add it (section 3) and redeploy. |
| Pre-deploy fails and the deployment stops | A migration failed, or the database cannot be reached. Read the pre-deploy log. The old version keeps running. |
| The app starts, but sign-in or any page fails with a database error about a connection or a startup parameter | A pooler is between the app and the database (section 3). Use the database's own `DATABASE_URL`. |
| 502 or "application failed to respond" | Look at the deploy logs. The app must start with `npm start`; do not hard-code a port. |
| Users are not kept signed in | The site is opened over `http://`, so the `Secure` cookie is not sent. Use `https://`. |
| AI buttons say "not set up" | `ANTHROPIC_API_KEY` is missing, or still `CHANGE_ME`. |
| AI buttons say the limit was reached | `AGENT_MAX_RUNS_PER_DAY` runs were used in 24 hours. |

## 12. What this guide does not cover, and what was not verified

- **Nothing has been deployed or tested on Railway.** Every step is untested.
- Not verified: the region choice, the exact Railway menu names, whether the standard PostgreSQL template's
  `DATABASE_URL` is direct or pooled, the headers Railway's proxy sets (section 7), the exact restore buttons for
  scheduled volume backups, the PostgreSQL version Railway installs, and any usage-limit setting.
- Not covered: email or SMS to parents (the optional feature O1), a staging environment, and moving to another host.
- Prices were not checked. Report them before buying.

## Sources (Railway and Railpack documentation, read on 30 December 2026)

- Backups: <https://docs.railway.com/volumes/backups>
- Back up and restore Postgres: <https://docs.railway.com/guides/postgres-backups-restores>
- Point-in-time recovery: <https://docs.railway.com/volumes/point-in-time-recovery>
- Config as Code (pre-deploy command): <https://docs.railway.com/config-as-code/reference>
- Deploy a Next.js app with Postgres: <https://docs.railway.com/guides/nextjs>
- Working with domains: <https://docs.railway.com/networking/domains/working-with-domains>
- Railpack, Node.js: <https://railpack.com/languages/node/>
