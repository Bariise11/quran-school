import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { getCurrentUser } from "@/lib/dal";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Sign in" };

export default function LoginPage() {
  return (
    <main className="flex flex-1 items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm">
        <h1 className="text-2xl font-semibold tracking-tight">Quran School</h1>
        <p className="mt-1 text-foreground/70">Sign in to continue.</p>

        <div className="mt-8 rounded-2xl border border-foreground/15 p-6">
          {/* Checking who is logged in reads the cookie, so it sits behind Suspense. */}
          <Suspense fallback={<FormPlaceholder />}>
            <LoginOrContinue />
          </Suspense>
        </div>
      </div>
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
      <div className="h-12 rounded-lg bg-foreground/10" />
      <div className="h-12 rounded-lg bg-foreground/10" />
      <div className="h-12 rounded-lg bg-foreground/10" />
    </div>
  );
}
