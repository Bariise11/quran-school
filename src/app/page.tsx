import { redirect } from "next/navigation";
import { Suspense } from "react";
import { getCurrentUser } from "@/lib/dal";

// The start page has no content of its own: it sends the visitor to the
// dashboard if they are logged in, and to the login page if not.
export default function Home() {
  return (
    <Suspense
      fallback={
        <main className="flex flex-1 items-center justify-center px-4">
          <p role="status" className="text-foreground/70">
            Loading…
          </p>
        </main>
      }
    >
      <GoToStart />
    </Suspense>
  );
}

// Never renders anything: it always redirects.
async function GoToStart(): Promise<never> {
  const user = await getCurrentUser();
  redirect(user ? "/dashboard" : "/login");
}
