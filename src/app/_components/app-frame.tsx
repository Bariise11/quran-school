"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { CloseIcon, MenuIcon } from "./icons";

// The frame around every signed-in page: the menu on the left (always shown on a wide screen, a drawer
// on a phone), the top bar with the page title and the user menu, and the page itself.
// The menu, the user menu and the page arrive from the server as ready-made parts.
export function AppFrame({ sidebar, userMenu, title, wide, children }: { sidebar: ReactNode; userMenu: ReactNode; title: string; wide: boolean; children: ReactNode }) {
  const pathname = usePathname();
  // The drawer is open only for the page it was opened on: going to another page closes it,
  // with no extra code to remember to do so.
  const [openOn, setOpenOn] = useState<string | null>(null);
  const open = openOn === pathname;

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpenOn(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <div className="min-h-dvh bg-background">
      {open ? <div aria-hidden="true" onClick={() => setOpenOn(null)} className="fixed inset-0 z-30 bg-black/50 lg:hidden" /> : null}

      <aside
        id="side-menu"
        className={`fixed inset-y-0 left-0 z-40 w-72 print:hidden transition-[translate,visibility] duration-200 lg:w-64 lg:translate-x-0 ${open ? "translate-x-0" : "max-lg:invisible max-lg:-translate-x-full"}`}
      >
        {sidebar}
        {open ? (
          <button type="button" onClick={() => setOpenOn(null)} aria-label="Close the menu" className="absolute top-3 right-3 flex size-10 items-center justify-center rounded-xl text-brand-foreground transition hover:bg-brand-foreground/10 focus-visible:outline-2 focus-visible:outline-gold lg:hidden">
            <CloseIcon />
          </button>
        ) : null}
      </aside>

      <div className="flex min-h-dvh flex-col lg:pl-64 print:pl-0">
        <header className="sticky top-0 z-20 flex h-14 print:hidden shrink-0 items-center gap-3 border-b border-line bg-background/90 px-4 backdrop-blur sm:px-6">
          <button
            type="button"
            onClick={() => setOpenOn(pathname)}
            aria-label="Open the menu"
            aria-expanded={open}
            aria-controls="side-menu"
            className="flex size-10 shrink-0 items-center justify-center rounded-lg border border-field text-foreground transition hover:bg-line/50 focus-visible:outline-2 focus-visible:outline-ring lg:hidden"
          >
            <MenuIcon />
          </button>
          {/* A paragraph, not a heading: every page has its own main heading. */}
          <p className="min-w-0 flex-1 truncate text-base font-semibold tracking-tight">{title}</p>
          {userMenu}
        </header>

        <main className="flex-1 px-4 py-5 sm:px-6 sm:py-6">
          <div className={`mx-auto w-full ${wide ? "max-w-[96rem]" : "max-w-3xl"}`}>{children}</div>
        </main>
      </div>
    </div>
  );
}
