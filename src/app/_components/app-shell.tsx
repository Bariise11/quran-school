import Link from "next/link";
import type { ReactNode } from "react";
import type { Role } from "@/generated/prisma/enums";
import { requireUser } from "@/lib/dal";
import { logoutAction } from "../dashboard/actions";
import { LogoutButton } from "../dashboard/logout-button";
import { AppFrame } from "./app-frame";
import { DataCredit } from "./data-credit";
import { LockIcon } from "./icons";
import { NAV } from "./nav-items";
import { Sidebar } from "./sidebar";
import { ROLE_LABELS } from "./status-badge";
import { UserMenu } from "./user-menu";

// The frame of every signed-in page: the green menu on the left (a drawer on a phone), the top bar with
// the page title and the user menu, and the page itself.
//   role     which menu to show
//   current  the menu link to mark as "you are here" (a page that is not in the menu passes nothing)
//   title    the top-bar title; by default the name of the current menu item
//   wide     true: the page uses the full width (dashboards, tables); false: a readable column (forms, details)
export async function AppShell({ role, current, title, wide = false, children }: { role: Role; current?: string; title?: string; wide?: boolean; children: ReactNode }) {
  // The person's name for the user menu. The page has already asked who is signed in; this is the same
  // answer (remembered for the one request), not another database lookup.
  const user = await requireUser();
  const heading = title ?? NAV[role].find((item) => item.href === current)?.label ?? "Quran School";

  return (
    <AppFrame
      sidebar={<Sidebar role={role} current={current} />}
      title={heading}
      wide={wide}
      userMenu={
        <UserMenu name={user.fullName} email={user.email} roleLabel={ROLE_LABELS[role]}>
          <Link href="/account/password" className="flex h-11 items-center gap-3 rounded-xl px-3 text-sm font-medium transition hover:bg-line/50 focus-visible:outline-2 focus-visible:outline-ring">
            <LockIcon className="size-5 text-muted" />
            Change password
          </Link>
          <form action={logoutAction}>
            <LogoutButton />
          </form>
        </UserMenu>
      }
    >
      {children}
      <footer className="mt-10 border-t border-line pt-4 print:hidden">
        <DataCredit />
      </footer>
    </AppFrame>
  );
}

export function PageHeader({ title, intro, action }: { title: string; intro?: string; action?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight break-words">{title}</h1>
        {intro ? <p className="mt-1.5 text-muted">{intro}</p> : null}
      </div>
      {action}
    </div>
  );
}

export function Card({ title, className = "", children }: { title?: string; className?: string; children: ReactNode }) {
  return (
    <section className={`rounded-xl border border-line bg-surface p-5 shadow-sm sm:p-6 ${className}`}>
      {title ? <h2 className="mb-4 text-lg font-semibold">{title}</h2> : null}
      {children}
    </section>
  );
}

export const linkButton =
  "inline-flex h-10 items-center justify-center rounded-lg px-4 text-sm font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
export const linkPrimary = `${linkButton} bg-primary text-primary-foreground shadow-sm hover:bg-primary-hover`;
export const linkQuiet = `${linkButton} border border-field bg-surface text-foreground hover:bg-line/50`;
export const linkDanger = `${linkButton} border border-danger text-danger hover:bg-danger-bg`;
