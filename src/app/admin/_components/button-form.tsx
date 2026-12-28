"use client";

import { useActionState } from "react";
import { Notice } from "../../_components/form-ui";
import { SubmitButton } from "../../_components/submit-button";
import type { AdminFormState } from "../users/form-state";

type Action = (previous: AdminFormState, formData: FormData) => Promise<AdminFormState>;

// A button that runs one admin action (the numbers it needs go in hidden
// fields). With `confirmText` the button first opens a small box that says
// what will happen, and only a second button does it: this works without
// JavaScript, because it is a plain <details> element.
export function ButtonForm({
  action,
  fields,
  label,
  pendingLabel,
  tone = "quiet",
  confirmText,
  small = true,
}: {
  action: Action;
  fields: Record<string, string>;
  label: string;
  pendingLabel: string;
  tone?: "primary" | "danger" | "quiet";
  confirmText?: string;
  small?: boolean;
}) {
  const [state, formAction] = useActionState<AdminFormState, FormData>(action, {});

  const form = (
    <form action={formAction} className="flex flex-col gap-3">
      {Object.entries(fields).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      {state.message ? <Notice tone="error">{state.message}</Notice> : null}
      {confirmText ? <p className="text-sm text-muted">{confirmText}</p> : null}
      <SubmitButton tone={tone} pendingLabel={pendingLabel} small={small}>
        {confirmText ? `Yes, ${label.toLowerCase()}` : label}
      </SubmitButton>
    </form>
  );

  if (!confirmText) return form;

  return (
    <details className="rounded-xl border border-line bg-surface open:bg-background">
      <summary className="flex h-10 cursor-pointer list-none items-center justify-center rounded-xl px-4 text-sm font-semibold text-foreground transition hover:bg-line/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
        {label}…
      </summary>
      <div className="p-4 pt-1">{form}</div>
    </details>
  );
}
