"use client";

// Shown when something unexpected breaks, for example the database is
// unreachable. It never shows technical details to the visitor.
export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  return (
    <main className="flex flex-1 items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm text-center" role="alert">
        <h1 className="text-2xl font-semibold tracking-tight">Something went wrong</h1>
        <p className="mt-2 text-foreground/70">
          We could not complete that. Please try again in a moment.
        </p>
        <button
          type="button"
          onClick={reset}
          className="mt-6 flex h-12 w-full items-center justify-center rounded-lg bg-foreground px-4 text-base font-medium text-background focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
        >
          Try again
        </button>
      </div>
    </main>
  );
}
