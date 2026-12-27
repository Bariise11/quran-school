// The credit that Tanzil's licence (CC BY) requires: the page and juz numbers
// in this app come from Tanzil's metadata. Shown on the pages people see first.
export function DataCredit({ className = "" }: { className?: string }) {
  return (
    <p className={`text-xs leading-relaxed text-muted ${className}`}>
      Mushaf page and juz data: quran-data.xml by{" "}
      <a
        href="https://tanzil.net"
        target="_blank"
        rel="noopener noreferrer"
        className="underline underline-offset-2 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        Tanzil.info
      </a>
      , licensed CC&nbsp;BY.
    </p>
  );
}
