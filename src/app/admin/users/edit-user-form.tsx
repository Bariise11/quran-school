"use client";

import { useActionState } from "react";
import { Field, Notice, inputClass } from "../../_components/form-ui";
import { SubmitButton } from "../../_components/submit-button";
import { updateUserAction } from "./actions";
import type { AdminFormState } from "./form-state";

export function EditUserForm({ userId, name, email, phone }: { userId: number; name: string; email: string; phone: string }) {
  const [state, formAction] = useActionState<AdminFormState, FormData>(updateUserAction, {});
  const errors = state.fieldErrors ?? {};
  const values = state.values ?? { name, email, phone };
  const bad = (field: string) => ({ "aria-invalid": errors[field] ? true : undefined, "aria-describedby": errors[field] ? `${field}-error` : undefined });

  return (
    <form action={formAction} noValidate className="flex flex-col gap-5">
      <input type="hidden" name="userId" value={userId} />
      {state.message ? <Notice tone="error">{state.message}</Notice> : null}

      <Field id="name" label="Full name" errors={errors.name}>
        <input id="name" name="name" type="text" autoComplete="off" defaultValue={values.name} {...bad("name")} className={inputClass(!!errors.name)} />
      </Field>
      <Field id="email" label="Email" errors={errors.email}>
        <input id="email" name="email" type="email" inputMode="email" autoComplete="off" autoCapitalize="none" spellCheck={false} defaultValue={values.email} {...bad("email")} className={inputClass(!!errors.email)} />
      </Field>
      <Field id="phone" label="Phone (optional)" errors={errors.phone}>
        <input id="phone" name="phone" type="tel" inputMode="tel" autoComplete="off" defaultValue={values.phone} {...bad("phone")} className={inputClass(!!errors.phone)} />
      </Field>

      <SubmitButton pendingLabel="Saving…">Save changes</SubmitButton>
    </form>
  );
}
