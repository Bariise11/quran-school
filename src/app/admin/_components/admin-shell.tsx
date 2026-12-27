import Link from "next/link";
import type { ReactNode } from "react";
import { logoutAction } from "../../dashboard/actions";
import { LogoutButton } from "../../dashboard/logout-button";
import { TopBar } from "../../_components/top-bar";

const NAV = [
  { href: "/dashboard", label: "Dashboard" },
  { href: "/admin/users", label: "Users" },
] as const;

// The frame of every administrator page: the green bar, a small menu, and a
// centred column that works from phone to desktop.
export function AdminShell({ current, children }: { current: (typeof NAV)[number]["href"]; children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-1 flex-col">
      <TopBar>
        <form action={logoutAction}>
          <LogoutButton />
        </form>
      </TopBar>

      <nav aria-label="Administration" className="border-b border-line bg-surface px-4 sm:px-6">
        <ul className="mx-auto flex w-full max-w-3xl gap-1 overflow-x-auto">
          {NAV.map((item) => (
            <li key={item.href}>
              <Link
                href={item.href}
                aria-current={item.href === current ? "page" : undefined}
                className={`flex h-12 items-center border-b-2 px-3 text-sm font-medium whitespace-nowrap transition focus-visible:outline-2 focus-visible:outline-ring ${item.href === current ? "border-gold text-foreground" : "border-transparent text-muted hover:text-foreground"}`}
              >
                {item.label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>

      <main className="flex-1 px-4 py-8 sm:px-6 sm:py-10">
        <div className="mx-auto w-full max-w-3xl">{children}</div>
      </main>
    </div>
  );
}

export function PageHeader({ title, intro, action }: { title: string; intro?: string; action?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="font-heading text-3xl font-semibold tracking-tight">{title}</h1>
        {intro ? <p className="mt-1.5 text-muted">{intro}</p> : null}
      </div>
      {action}
    </div>
  );
}

export function Card({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className="rounded-3xl border border-line bg-surface p-5 shadow-sm sm:p-7">
      {title ? <h2 className="mb-4 font-heading text-xl font-semibold">{title}</h2> : null}
      {children}
    </section>
  );
}

export const linkButton =
  "inline-flex h-10 items-center justify-center rounded-xl px-4 text-sm font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
export const linkPrimary = `${linkButton} bg-primary text-primary-foreground shadow-sm hover:bg-primary-hover`;
export const linkQuiet = `${linkButton} border border-field bg-surface text-foreground hover:bg-line/50`;
export const linkDanger = `${linkButton} border border-danger text-danger hover:bg-danger-bg`;
