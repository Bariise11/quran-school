"use client";

import { useFormStatus } from "react-dom";
import { LogOutIcon } from "../_components/icons";
import { Spinner } from "../spinner";

// The "Sign out" row of the user menu. Must be inside the <form action={logoutAction}>
// to know when it is submitting.
export function LogoutButton() {
  const { pending } = useFormStatus();

  return (
    <button
      type="submit"
      disabled={pending}
      className="flex h-11 w-full items-center gap-3 rounded-xl px-3 text-sm font-medium text-foreground transition hover:bg-line/50 focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-60"
    >
      {pending ? <Spinner /> : <LogOutIcon className="size-5 text-muted" />}
      {pending ? "Signing out…" : "Sign out"}
    </button>
  );
}
