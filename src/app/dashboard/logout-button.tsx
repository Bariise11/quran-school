"use client";

import { useFormStatus } from "react-dom";
import { Spinner } from "../spinner";

// Must be inside the <form action={logoutAction}> to know when it is submitting.
export function LogoutButton() {
  const { pending } = useFormStatus();

  return (
    <button
      type="submit"
      disabled={pending}
      className="flex h-12 w-full items-center justify-center gap-2 rounded-lg border border-foreground/30 px-4 text-base font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:opacity-60"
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
