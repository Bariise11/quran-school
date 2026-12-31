import Link from "next/link";
import type { ReactNode } from "react";
import type { SessionUser } from "@/lib/auth/session";
import { getAdminDashboard } from "@/lib/school/admin-dashboard";
import { FLAG_TITLE, describeFlag } from "@/lib/school/student-flags";
import { Badge, formatDay } from "../_components/page-bits";
import { AttendanceTrendChart, ClassSizeChart } from "./charts";
import { ArrowRightIcon, BookIcon, ActivityIcon, CheckSquareIcon, FlagIcon, GraduationIcon, PlusIcon, UserCheckIcon, UserIcon, UsersIcon } from "../_components/icons";

type Data = Awaited<ReturnType<typeof getAdminDashboard>>;

const SEVERITY = { HIGH: "High", MEDIUM: "Medium", LOW: "Low" } as const;

// The administrator's home page. Everything comes from getAdminDashboard (real records only).
export async function AdminDashboard({ user }: { user: SessionUser }) {
  const data = await getAdminDashboard(user);
  const now = new Date(); // read after the data, so this page is never prepared in advance
  const hour = Number(new Intl.DateTimeFormat("en-GB", { hour: "numeric", hourCycle: "h23", timeZone: data.timeZone }).format(now));
  const greeting = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  const dateLine = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(data.today);

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="font-heading text-3xl font-semibold tracking-tight break-words">
          {greeting}, {user.fullName.split(/\s+/)[0]}
        </h1>
        <p className="mt-1 text-muted">{dateLine}</p>
      </div>

      <StatCards counts={data.counts} />

      <div className="grid gap-6 lg:grid-cols-2">
        <TrendPanel weeks={data.trend} />
        <ClassSizePanel classes={data.classSizes} />
      </div>

      {/* On a wide screen: attendance and activity on the left, quick actions and flags on the right.
          On a phone the two columns dissolve ("contents") and the order below is used: attendance, quick actions, flags, activity. */}
      <div className="flex flex-col gap-6 xl:grid xl:grid-cols-3 xl:items-start">
        <div className="contents xl:col-span-2 xl:flex xl:flex-col xl:gap-6">
          <div className="order-1">
            <AttendancePanel data={data} />
          </div>
          <div className="order-4">
            <ActivityPanel activity={data.activity} timeZone={data.timeZone} />
          </div>
        </div>
        <div className="contents xl:flex xl:flex-col xl:gap-6">
          <div className="order-2">
            <QuickActions pending={data.counts.pendingApprovals} />
          </div>
          <div className="order-3">
            <FlagsPanel flags={data.flags} />
          </div>
        </div>
      </div>
    </div>
  );
}

// ---------- the row of numbers ----------

function StatCards({ counts }: { counts: Data["counts"] }) {
  const cards = [
    { label: "Students", value: counts.students, href: "/admin/students", icon: GraduationIcon },
    { label: "Teachers", value: counts.teachers, href: "/admin/users", icon: UserIcon },
    { label: "Parents", value: counts.parents, href: "/admin/users", icon: UsersIcon },
    { label: "Classes", value: counts.classes, href: "/admin/classes", icon: BookIcon },
    { label: "Pending approvals", value: counts.pendingApprovals, href: "/admin/users", icon: UserCheckIcon, attention: counts.pendingApprovals > 0 },
  ];
  return (
    <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
      {cards.map(({ label, value, href, icon: Icon, attention }) => (
        <li key={label} className={label === "Pending approvals" ? "col-span-2 sm:col-span-1" : ""}>
          <Link href={href} className={`flex items-center gap-3.5 rounded-2xl border bg-surface p-4 shadow-sm transition hover:shadow-md focus-visible:outline-2 focus-visible:outline-ring ${attention ? "border-gold" : "border-line"}`}>
            <span className={`flex size-11 shrink-0 items-center justify-center rounded-xl ${attention ? "bg-gold text-brand" : "bg-pill text-pill-text"}`}>
              <Icon className="size-5" />
            </span>
            <span className="min-w-0">
              <span className="block font-heading text-3xl leading-none font-semibold">{value}</span>
              <span className="mt-1.5 block truncate text-sm text-muted">{label}</span>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

// ---------- a panel with a title ----------

function Panel({ title, icon, aside, children }: { title: string; icon: ReactNode; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="rounded-2xl border border-line bg-surface shadow-sm">
      <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-4">
        <h2 className="flex items-center gap-2.5 font-heading text-lg font-semibold">
          <span className="text-muted">{icon}</span>
          {title}
        </h2>
        {aside}
      </div>
      <div className="p-5">{children}</div>
    </section>
  );
}

function EmptyState({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <div className="rounded-xl border border-dashed border-line px-5 py-8 text-center">
      <p className="font-medium">{title}</p>
      <p className="mx-auto mt-1.5 max-w-md text-sm text-muted">{children}</p>
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

const emptyAction = "inline-flex h-10 items-center gap-2 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground shadow-sm transition hover:bg-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

// ---------- the two charts ----------

function TrendPanel({ weeks }: { weeks: Data["trend"] }) {
  const hasData = weeks.some((w) => w.rate !== null);
  return (
    <Panel title="Attendance, last 4 weeks" icon={<ActivityIcon className="size-5" />} aside={hasData ? <span className="text-sm text-muted">Present or late, by week ending</span> : null}>
      {hasData ? (
        <AttendanceTrendChart weeks={weeks} />
      ) : (
        <EmptyState title="No attendance recorded yet">Once teachers mark attendance, the share of students who came each week is drawn here.</EmptyState>
      )}
    </Panel>
  );
}

function ClassSizePanel({ classes }: { classes: Data["classSizes"] }) {
  return (
    <Panel title="Students in each class" icon={<GraduationIcon className="size-5" />}>
      {classes.length > 0 ? (
        <ClassSizeChart classes={classes} />
      ) : (
        <EmptyState
          title="No class has students yet"
          action={
            <Link href="/admin/students/new" className={emptyAction}>
              <PlusIcon className="size-4" />
              Add a student
            </Link>
          }
        >
          Classes with students are compared here.
        </EmptyState>
      )}
    </Panel>
  );
}

// ---------- today's attendance ----------

const SEGMENTS = [
  { key: "present", label: "Present", color: "bg-primary" },
  { key: "late", label: "Late", color: "bg-gold" },
  { key: "absent", label: "Absent", color: "bg-danger" },
  { key: "excused", label: "Excused", color: "bg-field" },
] as const;

function AttendancePanel({ data }: { data: Data }) {
  const a = data.attendance;
  const unmarked = Math.max(a.students - a.marked, 0);
  const whole = Math.max(a.students, a.marked, 1);

  return (
    <Panel title="Today's attendance" icon={<CheckSquareIcon className="size-5" />} aside={<span className="text-sm text-muted">{formatDay(data.today)}</span>}>
      {a.students === 0 && a.marked === 0 ? (
        <EmptyState
          title="There are no students yet"
          action={
            <Link href="/admin/students/new" className={emptyAction}>
              <PlusIcon className="size-4" />
              Add a student
            </Link>
          }
        >
          Once students are added to a class, the teachers mark their attendance and today&apos;s numbers appear here.
        </EmptyState>
      ) : (
        <div className="flex flex-col gap-5">
          {data.isSchoolDay ? null : <p className="rounded-xl bg-pill px-4 py-3 text-sm text-pill-text">Today is not a school day, so attendance is not expected.</p>}

          <div className="flex flex-wrap items-end justify-between gap-3">
            <p>
              <span className="font-heading text-4xl font-semibold">{a.marked}</span>
              <span className="text-muted"> of {a.students} students marked</span>
            </p>
            {data.isSchoolDay && unmarked > 0 ? <Badge>{unmarked} not marked yet</Badge> : null}
          </div>

          <div role="img" aria-label={`Today: ${a.present} present, ${a.late} late, ${a.absent} absent, ${a.excused} excused, ${unmarked} not marked`} className="flex h-3 overflow-hidden rounded-full bg-line">
            {SEGMENTS.map(({ key, color }) => (a[key] > 0 ? <span key={key} className={color} style={{ width: `${(a[key] / whole) * 100}%` }} /> : null))}
          </div>
          <ul className="flex flex-wrap gap-x-5 gap-y-1.5 text-sm">
            {SEGMENTS.map(({ key, label, color }) => (
              <li key={key} className="flex items-center gap-2">
                <span aria-hidden="true" className={`size-2.5 rounded-full ${color}`} />
                {label} <span className="font-medium">{a[key]}</span>
              </li>
            ))}
            <li className="flex items-center gap-2">
              <span aria-hidden="true" className="size-2.5 rounded-full bg-line" />
              Not marked <span className="font-medium">{unmarked}</span>
            </li>
          </ul>

          {a.classes.length > 0 ? (
            <div>
              <h3 className="mb-2 text-sm font-semibold">By class</h3>
              {/* a table on a wide screen, cards on a phone */}
              <table className="hidden w-full text-sm sm:table">
                <thead>
                  <tr className="border-b border-line text-left text-xs text-muted">
                    <th scope="col" className="py-2 pr-3 font-medium">Class</th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">Marked</th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">Present</th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">Late</th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">Absent</th>
                    <th scope="col" className="py-2 pl-3 text-right font-medium">Excused</th>
                  </tr>
                </thead>
                <tbody>
                  {a.classes.map((c) => (
                    <tr key={c.id} className="border-b border-line last:border-0">
                      <th scope="row" className="py-2.5 pr-3 text-left font-medium">
                        <Link href={`/admin/classes/${c.id}`} className="underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring">
                          {c.name}
                        </Link>
                      </th>
                      <td className="px-3 py-2.5 text-right">{c.marked} / {c.students}</td>
                      <td className="px-3 py-2.5 text-right">{c.present}</td>
                      <td className="px-3 py-2.5 text-right">{c.late}</td>
                      <td className="px-3 py-2.5 text-right">{c.absent}</td>
                      <td className="py-2.5 pl-3 text-right">{c.excused}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <ul className="flex flex-col gap-2 sm:hidden">
                {a.classes.map((c) => (
                  <li key={c.id} className="rounded-xl border border-line p-3 text-sm">
                    <div className="flex items-center justify-between gap-2">
                      <Link href={`/admin/classes/${c.id}`} className="font-medium underline underline-offset-4">
                        {c.name}
                      </Link>
                      <span className="text-muted">{c.marked} / {c.students} marked</span>
                    </div>
                    <p className="mt-1 text-muted">
                      Present {c.present} · Late {c.late} · Absent {c.absent} · Excused {c.excused}
                    </p>
                  </li>
                ))}
              </ul>
              {a.classesWithStudents > a.classes.length ? <p className="mt-2 text-xs text-muted">{a.classesWithStudents - a.classes.length} more classes are not shown.</p> : null}
            </div>
          ) : null}
        </div>
      )}
    </Panel>
  );
}

// ---------- quick actions ----------

function QuickActions({ pending }: { pending: number }) {
  const actions = [
    { label: "Add a student", href: "/admin/students/new", icon: GraduationIcon },
    { label: "Add a class", href: "/admin/classes/new", icon: BookIcon },
    { label: "Add a user", href: "/admin/users/new", icon: UsersIcon },
    { label: pending > 0 ? `Review sign-ups (${pending})` : "Review sign-ups", href: "/admin/users", icon: UserCheckIcon },
  ];
  return (
    <Panel title="Quick actions" icon={<PlusIcon className="size-5" />}>
      <ul className="flex flex-col gap-2">
        {actions.map(({ label, href, icon: Icon }) => (
          <li key={label}>
            <Link href={href} className="group flex h-12 items-center gap-3 rounded-xl border border-line px-3.5 text-sm font-medium transition hover:border-gold hover:bg-line/30 focus-visible:outline-2 focus-visible:outline-ring">
              <span className="flex size-8 items-center justify-center rounded-lg bg-pill text-pill-text">
                <Icon className="size-4" />
              </span>
              <span className="flex-1">{label}</span>
              <ArrowRightIcon className="size-4 text-muted transition group-hover:translate-x-0.5" />
            </Link>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

// ---------- open flags ----------

function FlagsPanel({ flags }: { flags: Data["flags"] }) {
  return (
    <Panel title="Open flags" icon={<FlagIcon className="size-5" />} aside={flags.open > 0 ? <Badge tone="green">{flags.open}</Badge> : null}>
      {flags.items.length === 0 ? (
        <EmptyState title="No open flags">A teacher can ask the AI to check a student from the student&apos;s page. Students who may be falling behind are listed here.</EmptyState>
      ) : (
        <>
          <ul className="flex flex-col gap-3">
            {flags.items.map((flag) => (
              <li key={flag.id} className="rounded-xl border border-line p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Link href={`/students/${flag.student.id}`} className="font-medium break-words underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring">
                    {flag.student.fullName}
                  </Link>
                  <Badge tone={flag.severity === "HIGH" ? "green" : "plain"}>{SEVERITY[flag.severity]}</Badge>
                </div>
                <p className="mt-1 text-sm font-medium">{FLAG_TITLE[flag.kind]}</p>
                <p className="mt-0.5 text-sm text-muted">{describeFlag(flag.kind, flag.evidence)}</p>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-xs text-muted">{flags.open > flags.items.length ? `Showing the ${flags.items.length} most serious of ${flags.open}. ` : ""}Teachers acknowledge or dismiss flags.</p>
        </>
      )}
    </Panel>
  );
}

// ---------- recent activity ----------

function ActivityPanel({ activity, timeZone }: { activity: Data["activity"]; timeZone: string }) {
  const when = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone });
  return (
    <Panel title="Recent activity" icon={<ActivityIcon className="size-5" />} aside={activity.length > 0 ? <span className="text-sm text-muted">Latest {activity.length}</span> : null}>
      {activity.length === 0 ? (
        <EmptyState title="Nothing has happened yet">Changes such as adding a class, approving an account or recording a lesson are listed here, with who made them.</EmptyState>
      ) : (
        <>
          <table className="hidden w-full text-sm sm:table">
            <thead>
              <tr className="border-b border-line text-left text-xs text-muted">
                <th scope="col" className="w-36 py-2 pr-3 font-medium">When</th>
                <th scope="col" className="w-56 px-3 py-2 font-medium">Who</th>
                <th scope="col" className="py-2 pl-3 font-medium">What happened</th>
              </tr>
            </thead>
            <tbody>
              {activity.map((row) => (
                <tr key={row.id} className="border-b border-line last:border-0">
                  <td className="py-2.5 pr-3 whitespace-nowrap text-muted">{when.format(row.createdAt)}</td>
                  <td className="px-3 py-2.5 font-medium">{row.actorName ?? <span className="font-normal text-muted">Public sign-up</span>}</td>
                  <td className="py-2.5 pl-3">{row.summary}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <ul className="flex flex-col gap-2 sm:hidden">
            {activity.map((row) => (
              <li key={row.id} className="rounded-xl border border-line p-3 text-sm">
                <p>{row.summary}</p>
                <p className="mt-1 text-xs text-muted">
                  {row.actorName ?? "Public sign-up"} · {when.format(row.createdAt)}
                </p>
              </li>
            ))}
          </ul>
        </>
      )}
    </Panel>
  );
}
