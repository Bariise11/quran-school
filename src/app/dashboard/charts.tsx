import type { WeekAttendance } from "@/lib/school/admin-dashboard";

// Two small charts drawn as plain SVG (no chart library). Both are server components: they only turn
// the numbers they are given into shapes, so there is nothing to load in the browser.
// Colours come from the --chart-* tokens in globals.css, whose contrast is tested.

const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

// ---------- attendance over the last four weeks ----------

const W = 320;
const H = 180;
const LEFT = 36;
const RIGHT = 14;
const TOP = 16;
const BOTTOM = 30;
const PLOT_W = W - LEFT - RIGHT;
const PLOT_H = H - TOP - BOTTOM;
const GRID = [0, 25, 50, 75, 100];

// The points are kept away from the edges so the first value does not touch the axis labels and the last date is not cut off.
const INSET = 26;
const xAt = (i: number, n: number) => LEFT + (n === 1 ? PLOT_W / 2 : INSET + (i * (PLOT_W - 2 * INSET)) / (n - 1));
const yAt = (rate: number) => TOP + PLOT_H * (1 - rate / 100);

export function AttendanceTrendChart({ weeks }: { weeks: WeekAttendance[] }) {
  const points = weeks.map((w, i) => (w.rate === null ? null : { x: xAt(i, weeks.length), y: yAt(w.rate), rate: w.rate }));
  if (points.every((p) => p === null)) return null;

  // A week with nothing marked leaves a gap: the line is drawn in separate pieces, never through a made-up value.
  const pieces: { x: number; y: number }[][] = [];
  for (const p of points) {
    if (p === null) pieces.push([]);
    else if (pieces.length === 0) pieces.push([p]);
    else pieces[pieces.length - 1].push(p);
  }
  const summary = weeks.map((w) => `week ending ${day.format(w.end)}: ${w.rate === null ? "nothing marked" : `${w.rate}%`}`).join(", ");

  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Attendance by week. ${summary}.`} className="mx-auto h-auto w-full max-w-md">
      {GRID.map((g) => (
        <g key={g}>
          <line x1={LEFT} x2={W - RIGHT} y1={yAt(g)} y2={yAt(g)} className="stroke-line" strokeWidth={1} />
          <text x={LEFT - 6} y={yAt(g) + 4} textAnchor="end" fontSize={11} className="fill-muted">
            {g}%
          </text>
        </g>
      ))}
      {pieces.map((piece, i) =>
        piece.length > 1 ? <polyline key={i} points={piece.map((p) => `${p.x},${p.y}`).join(" ")} fill="none" className="stroke-chart-1" strokeWidth={3} strokeLinejoin="round" strokeLinecap="round" /> : null,
      )}
      {points.map((p, i) =>
        p === null ? null : (
          <g key={i}>
            <circle cx={p.x} cy={p.y} r={4.5} className="fill-chart-1 stroke-surface" strokeWidth={2} />
            <text x={p.x} y={p.y - 10} textAnchor="middle" fontSize={11} fontWeight={600} className="fill-foreground">
              {p.rate}%
            </text>
          </g>
        ),
      )}
      {weeks.map((w, i) => (
        <text key={i} x={xAt(i, weeks.length)} y={H - 10} textAnchor="middle" fontSize={11} className="fill-muted">
          {day.format(w.end)}
        </text>
      ))}
    </svg>
  );
}

// ---------- students in each class ----------

export function ClassSizeChart({ classes }: { classes: { id: number; name: string; students: number }[] }) {
  if (classes.length === 0) return null;
  const biggest = Math.max(...classes.map((c) => c.students));
  return (
    <ul className="flex flex-col gap-3" aria-label="Students in each class">
      {classes.map((c) => (
        <li key={c.id}>
          <div className="mb-1 flex items-baseline justify-between gap-3 text-sm">
            <span className="min-w-0 truncate font-medium">{c.name}</span>
            <span className="shrink-0 text-muted tabular-nums">{c.students}</span>
          </div>
          <svg aria-hidden="true" className="block h-2.5 w-full">
            <rect width="100%" height="100%" rx={5} className="fill-line" />
            <rect width={`${Math.max((c.students / biggest) * 100, 4)}%`} height="100%" rx={5} className="fill-chart-2" />
          </svg>
        </li>
      ))}
    </ul>
  );
}
