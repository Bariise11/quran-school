import Link from "next/link";

// Shown for pages that do not exist, and also for pages the signed-in person
// is not allowed to use (see requireRole in src/lib/dal.ts).
export default function NotFound() {
  return (
    <main className="flex flex-1 items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm text-center">
        <h1 className="text-2xl font-semibold tracking-tight">Page not found</h1>
        <p className="mt-2 text-foreground/70">
          This page does not exist, or you do not have access to it.
        </p>
        <Link
          href="/"
          className="mt-6 flex h-12 items-center justify-center rounded-lg bg-foreground px-4 text-base font-medium text-background focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
        >
          Go to the start page
        </Link>
      </div>
    </main>
  );
}
