import Link from "next/link";
import type { Role } from "@/generated/prisma/enums";
import { Logo } from "./logo";
import { NAV } from "./nav-items";
import { ROLE_LABELS } from "./status-badge";

// The green menu on the left. `current` is the link to mark as the page you are on.
// On a phone it slides in from the left (see app-frame.tsx).
export function Sidebar({ role, current }: { role: Role; current?: string }) {
  return (
    <div className="flex h-full flex-col bg-brand text-brand-foreground">
      <div className="flex h-14 shrink-0 items-center gap-3 border-b border-brand-foreground/10 px-4">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-gold text-brand">
          <Logo className="size-6" />
        </span>
        <span className="text-base font-semibold tracking-tight whitespace-nowrap">Quran School</span>
      </div>

      <nav aria-label="Main menu" className="flex-1 overflow-y-auto px-3 py-4">
        <p className="mb-2 px-3 text-[0.6875rem] font-semibold tracking-wider text-brand-muted uppercase">Menu</p>
        <ul className="flex flex-col gap-1">
          {NAV[role].map(({ href, label, icon: Icon }) => {
            const active = href === current;
            return (
              <li key={href}>
                <Link
                  href={href}
                  aria-current={active ? "page" : undefined}
                  className={`relative flex h-11 items-center gap-3 rounded-lg px-3 lg:h-10 text-sm font-medium transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold ${active ? "bg-brand-accent text-brand-foreground" : "text-brand-muted hover:bg-brand-accent/60 hover:text-brand-foreground"}`}
                >
                  {active ? <span aria-hidden="true" className="absolute inset-y-2 left-0 w-1 rounded-r-full bg-gold" /> : null}
                  <Icon className={`size-5 ${active ? "text-gold" : ""}`} />
                  {label}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      <div className="shrink-0 border-t border-brand-foreground/10 px-5 py-3 text-xs text-brand-muted">{ROLE_LABELS[role]} account</div>
    </div>
  );
}
