"use client";

import { useActionState } from "react";
import type { StatusAction } from "@/lib/users/admin-users";
import { Field, Notice, inputClass } from "../../_components/form-ui";
import { SubmitButton } from "../../_components/submit-button";
import { statusAction } from "./actions";
import type { AdminFormState } from "./form-state";

// One form for every status change. With `withReason` it asks why (suspend,
// remove and reject must have a reason); without it, it is just a button.
export function StatusForm({
  userId,
  action,
  label,
  pendingLabel,
  tone = "primary",
  withReason = false,
  returnTo,
  small = false,
}: {
  userId: number;
  action: StatusAction;
  label: string;
  pendingLabel: string;
  tone?: "primary" | "danger" | "quiet";
  withReason?: boolean;
  returnTo?: "queue";
  small?: boolean;
}) {
  const [state, formAction] = useActionState<AdminFormState, FormData>(statusAction, {});
  const reasonErrors = state.fieldErrors?.reason;

  return (
    <form action={formAction} noValidate className="flex flex-col gap-4">
      <input type="hidden" name="userId" value={userId} />
      <input type="hidden" name="action" value={action} />
      {returnTo ? <input type="hidden" name="returnTo" value={returnTo} /> : null}

      {state.message ? <Notice tone="error">{state.message}</Notice> : null}

      {withReason ? (
        <Field id={`reason-${action}`} label="Reason" errors={reasonErrors} hint="Only administrators can see this.">
          <textarea
            id={`reason-${action}`}
            name="reason"
            rows={3}
            maxLength={500}
            aria-invalid={reasonErrors ? true : undefined}
            aria-describedby={reasonErrors ? `reason-${action}-error` : undefined}
            className={`${inputClass(!!reasonErrors)} h-auto py-3`}
          />
        </Field>
      ) : null}

      <SubmitButton tone={tone} pendingLabel={pendingLabel} small={small}>
        {label}
      </SubmitButton>
    </form>
  );
}
