"use client";

import type { ReactNode } from "react";
import { useFormStatus } from "react-dom";
import { Spinner } from "../spinner";

const STYLES = {
  primary: "bg-primary text-primary-foreground shadow-sm hover:bg-primary-hover focus-visible:outline-ring",
  // "danger" is for actions that lock someone out. Text uses the page colour so it reads in light and dark mode.
  danger: "bg-danger text-background shadow-sm hover:opacity-90 focus-visible:outline-danger",
  quiet: "border border-field bg-surface text-foreground hover:bg-line/50 focus-visible:outline-ring",
} as const;

// Must be inside a <form>: it greys out and shows a spinner while the form is sent.
export function SubmitButton({ children, pendingLabel, tone = "primary", small = false }: { children: ReactNode; pendingLabel: string; tone?: keyof typeof STYLES; small?: boolean }) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      className={`flex items-center justify-center gap-2 rounded-xl px-4 font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-60 ${small ? "h-10 text-sm" : "h-12 w-full text-base"} ${STYLES[tone]}`}
    >
      {pending ? (
        <>
          <Spinner />
          {pendingLabel}
        </>
      ) : (
        children
      )}
    </button>
  );
}
