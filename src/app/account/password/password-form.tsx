"use client";

import { useActionState } from "react";
import { Field, Notice, inputClass } from "../../_components/form-ui";
import { SubmitButton } from "../../_components/submit-button";
import { changePasswordAction } from "./actions";
import type { PasswordFormState } from "./password-state";

export function PasswordForm() {
  const [state, formAction] = useActionState<PasswordFormState, FormData>(changePasswordAction, {});
  const errors = state.fieldErrors ?? {};
  const bad = (name: string) => ({ "aria-invalid": errors[name] ? true : undefined, "aria-describedby": errors[name] ? `${name}-error` : undefined });

  return (
    <form action={formAction} noValidate className="flex flex-col gap-5">
      {state.done ? (
        <Notice tone="success">
          Your password was changed.{" "}
          {state.otherSessionsEnded ? `You were signed out on ${state.otherSessionsEnded} other ${state.otherSessionsEnded === 1 ? "device" : "devices"}.` : "You were not signed in anywhere else."}
        </Notice>
      ) : null}
      {state.message ? <Notice tone="error">{state.message}</Notice> : null}

      <Field id="currentPassword" label="Current password" errors={errors.currentPassword}>
        <input id="currentPassword" name="currentPassword" type="password" autoComplete="current-password" {...bad("currentPassword")} className={inputClass(!!errors.currentPassword)} />
      </Field>
      <Field id="newPassword" label="New password" errors={errors.newPassword} hint="At least 12 characters.">
        <input id="newPassword" name="newPassword" type="password" autoComplete="new-password" {...bad("newPassword")} className={inputClass(!!errors.newPassword)} />
      </Field>
      <Field id="confirmPassword" label="Confirm new password" errors={errors.confirmPassword}>
        <input id="confirmPassword" name="confirmPassword" type="password" autoComplete="new-password" {...bad("confirmPassword")} className={inputClass(!!errors.confirmPassword)} />
      </Field>

      <SubmitButton pendingLabel="Saving…">Change password</SubmitButton>
    </form>
  );
}
