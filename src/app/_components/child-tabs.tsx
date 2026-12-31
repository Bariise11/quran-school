import Link from "next/link";

// A parent with more than one child switches between them with these tabs. Each tab is a plain link to
// that child's page, so the address says which child is shown. A parent with one child sees no tabs.
export function ChildTabs({ kids, activeId }: { kids: { id: number; fullName: string }[]; activeId: number }) {
  if (kids.length < 2) return null;
  return (
    <nav aria-label="Your children" className="mb-5">
      <ul className="flex gap-2 overflow-x-auto pb-1">
        {kids.map((child) => {
          const active = child.id === activeId;
          return (
            <li key={child.id} className="shrink-0">
              <Link
                href={`/students/${child.id}`}
                aria-current={active ? "page" : undefined}
                className={`flex h-11 items-center rounded-full border px-5 text-sm font-medium whitespace-nowrap transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${active ? "border-primary bg-primary text-primary-foreground" : "border-field bg-surface hover:bg-line/50"}`}
              >
                {child.fullName}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
