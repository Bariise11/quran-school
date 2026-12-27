// A quiet Islamic geometric lattice: eight-pointed stars (two overlapping
// squares) joined by small circles, drawn as an SVG pattern. It only draws
// thin lines in the current text colour; set the colour and the strength with
// className, for example "text-gold opacity-25".
export function GeometricPattern({ id, className = "" }: { id: string; className?: string }) {
  const side = 20; // half the side of the square
  const reach = Math.round(side * Math.SQRT2 * 100) / 100; // corner of the turned square

  return (
    <svg
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 h-full w-full ${className}`}
    >
      <defs>
        <g id={`${id}-star`}>
          <path d={`M${-side} ${-side}H${side}V${side}H${-side}Z`} />
          <path d={`M0 ${-reach}L${reach} 0L0 ${reach}L${-reach} 0Z`} />
          <circle r="5" />
        </g>
        <pattern id={id} width="84" height="84" patternUnits="userSpaceOnUse">
          <g fill="none" stroke="currentColor" strokeWidth="1" strokeLinejoin="round">
            <use href={`#${id}-star`} x="42" y="42" />
            <use href={`#${id}-star`} x="0" y="0" />
            <use href={`#${id}-star`} x="84" y="0" />
            <use href={`#${id}-star`} x="0" y="84" />
            <use href={`#${id}-star`} x="84" y="84" />
            <circle cx="42" cy="0" r="7" />
            <circle cx="42" cy="84" r="7" />
            <circle cx="0" cy="42" r="7" />
            <circle cx="84" cy="42" r="7" />
          </g>
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill={`url(#${id})`} />
    </svg>
  );
}
