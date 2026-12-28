import type { ReactNode } from "react";
import { GeometricPattern } from "./geometric-pattern";
import { Logo } from "./logo";

// The green bar at the top of every signed-in page. `children` sit on the right.
export function TopBar({ children }: { children?: ReactNode }) {
  return (
    <header className="relative overflow-hidden bg-brand text-brand-foreground">
      <GeometricPattern id="bar-lattice" className="text-gold opacity-20" />
      {/* same side padding and width limit as the page below, so the edges line up */}
      <div className="relative px-4 sm:px-6">
        <div className="mx-auto flex h-16 w-full max-w-3xl items-center justify-between gap-4">
          <div className="flex items-center gap-2 sm:gap-2.5">
            <Logo className="size-8 shrink-0 text-brand-foreground sm:size-9" />
            <span className="font-heading text-lg font-semibold tracking-tight whitespace-nowrap sm:text-xl">Quran School</span>
          </div>
          {children}
        </div>
      </div>
    </header>
  );
}
