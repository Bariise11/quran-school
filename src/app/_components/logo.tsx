// The Quran School mark: an open book with a small gold star above it.
// It takes its colour from the text colour around it (currentColor).
export function Logo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 48 48" fill="none" aria-hidden="true" className={className}>
      {/* small star */}
      <path
        d="M24 2.5l1.7 3.6 3.8 1.7-3.8 1.7L24 13l-1.7-3.5-3.8-1.7 3.8-1.7z"
        className="fill-gold"
      />
      {/* the two pages and the spine */}
      <path
        d="M24 17c-4.2-3-10.4-4-17-3v24c6.6-1 12.8 0 17 3"
        stroke="currentColor"
        strokeWidth="2.6"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      <path
        d="M24 17c4.2-3 10.4-4 17-3v24c-6.6-1-12.8 0-17 3"
        stroke="currentColor"
        strokeWidth="2.6"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      <path d="M24 17v24" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" />
      {/* a few lines of text on each page */}
      <path
        d="M12 21.5c3-.6 6-.3 8 .8M12 27c3-.6 6-.3 8 .8M28 22.3c2-1.1 5-1.4 8-.8M28 27.8c2-1.1 5-1.4 8-.8"
        className="stroke-gold"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}
