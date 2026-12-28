"use client";

import { useFormStatus } from "react-dom";
import { Spinner } from "../spinner";

// Sits in the green top bar. Must be inside the <form action={logoutAction}>
// to know when it is submitting.
export function LogoutButton() {
  const { pending } = useFormStatus();

  return (
    <button
      type="submit"
      disabled={pending}
      className="flex h-10 items-center justify-center gap-2 rounded-xl border border-brand-foreground/50 px-3 text-sm whitespace-nowrap sm:px-4 font-medium text-brand-foreground transition hover:bg-brand-foreground/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold disabled:opacity-60"
    >
      {pending ? (
        <>
          <Spinner />
          Signing out…
        </>
      ) : (
        "Sign out"
      )}
    </button>
  );
}
