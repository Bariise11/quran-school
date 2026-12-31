import type { ChildProgress } from "@/lib/school/parent-view";

// The Quran map: every page of the mushaf as one small square, grouped by juz. A memorized page is filled
// green; a page not memorized yet is an empty outline, so the meaning never depends on colour alone.
// The pages and the juz limits come from the verified reference table (see parent-view.ts); nothing is guessed.
export function QuranMap({ progress }: { progress: ChildProgress }) {
  const memorized = new Set(progress.memorizedPages);
  return (
    <div className="mt-6 border-t border-line pt-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-sm font-semibold">Quran map</h3>
        <ul className="flex gap-4 text-xs text-muted">
          <li className="flex items-center gap-1.5">
            <span aria-hidden="true" className="size-3.5 rounded-sm border border-primary bg-primary" />
            Memorized
          </li>
          <li className="flex items-center gap-1.5">
            <span aria-hidden="true" className="size-3.5 rounded-sm border border-field bg-surface" />
            Not yet
          </li>
        </ul>
      </div>
      <ol className="mt-4 grid gap-x-6 gap-y-5 sm:grid-cols-2 xl:grid-cols-3">
        {progress.juzRanges.map(({ juz, firstPage, lastPage }) => {
          const pages = Array.from({ length: lastPage - firstPage + 1 }, (_, i) => firstPage + i);
          const done = pages.filter((page) => memorized.has(page)).length;
          return (
            <li key={juz}>
              <p className="mb-1.5 flex items-baseline justify-between text-xs">
                <span className="font-medium">Juz {juz}</span>
                <span className="text-muted tabular-nums">
                  {done} of {pages.length}
                </span>
              </p>
              <div role="img" aria-label={`Juz ${juz}: ${done} of ${pages.length} pages memorized`} className="grid grid-cols-10 gap-1">
                {pages.map((page) => (
                  <span key={page} title={`Page ${page}`} className={`aspect-square rounded-sm border ${memorized.has(page) ? "border-primary bg-primary" : "border-field bg-surface"}`} />
                ))}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
