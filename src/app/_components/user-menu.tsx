"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { ChevronDownIcon } from "./icons";

// The person's name in the top bar. Clicking it opens a small menu (the items come from the server).
// It is a plain <details>, so it also works without JavaScript; the script only closes it when you
// click elsewhere or press Escape.
export function UserMenu({ name, roleLabel, email, children }: { name: string; roleLabel: string; email: string; children: ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("");

  useEffect(() => {
    const close = () => ref.current?.removeAttribute("open");
    const onPointer = (event: PointerEvent) => {
      if (ref.current?.open && !ref.current.contains(event.target as Node)) close();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, []);

  return (
    <details ref={ref} className="relative shrink-0">
      <summary
        aria-label={`Account menu for ${name}`}
        className="flex h-11 cursor-pointer list-none items-center gap-2.5 rounded-xl border border-transparent pr-2 pl-1 transition hover:bg-line/50 focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden"
      >
        <span aria-hidden="true" className="flex size-9 items-center justify-center rounded-full bg-brand text-sm font-semibold text-brand-foreground">
          {initials}
        </span>
        <span className="hidden text-left leading-tight sm:block">
          <span className="block max-w-40 truncate text-sm font-medium">{name}</span>
          <span className="block text-xs text-muted">{roleLabel}</span>
        </span>
        <ChevronDownIcon className="size-4 text-muted" />
      </summary>
      <div className="absolute right-0 z-30 mt-2 w-64 rounded-2xl border border-line bg-surface p-2 shadow-lg">
        <div className="border-b border-line px-3 pt-2 pb-3">
          <p className="truncate text-sm font-medium">{name}</p>
          <p className="truncate text-xs text-muted">{email}</p>
        </div>
        <div className="flex flex-col gap-0.5 pt-2">{children}</div>
      </div>
    </details>
  );
}
