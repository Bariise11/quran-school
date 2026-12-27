import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { getCurrentUser } from "@/lib/dal";
import { DataCredit } from "../_components/data-credit";
import { BrandPanel } from "./brand-panel";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Sign in" };

export default function LoginPage() {
  return (
    <main className="flex min-h-dvh flex-1 flex-col lg:flex-row">
      <BrandPanel />

      {/* On a phone the form sits on a rounded sheet that overlaps the green header. */}
      <section className="relative z-10 -mt-5 flex flex-1 flex-col items-center justify-start rounded-t-[1.75rem] bg-background px-5 pb-10 pt-9 lg:mt-0 lg:w-1/2 lg:flex-none lg:justify-center lg:rounded-none lg:px-12 lg:py-12">
        <div className="w-full max-w-sm">
          <h1 className="font-heading text-3xl font-semibold tracking-tight">Welcome back</h1>
          <p className="mt-1.5 text-muted">Sign in to continue.</p>

          <div className="mt-8">
            {/* Checking who is logged in reads the cookie, so it sits behind Suspense. */}
            <Suspense fallback={<FormPlaceholder />}>
              <LoginOrContinue />
            </Suspense>
          </div>

          <p className="mt-8 text-center text-sm text-muted">
            New parent or teacher?{" "}
            <Link href="/signup" className="font-medium text-foreground underline underline-offset-4">
              Request an account
            </Link>
          </p>
          <DataCredit className="mt-6 text-center" />
        </div>
      </section>
    </main>
  );
}

// Someone who is already signed in has no reason to see the form.
async function LoginOrContinue() {
  if (await getCurrentUser()) {
    redirect("/dashboard");
  }
  return <LoginForm />;
}

function FormPlaceholder() {
  return (
    <div role="status" aria-label="Loading" className="flex animate-pulse flex-col gap-5">
      <div className="h-12 rounded-xl bg-line" />
      <div className="h-12 rounded-xl bg-line" />
      <div className="h-12 rounded-xl bg-line" />
    </div>
  );
}
