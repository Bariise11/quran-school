"use client";

import { useActionState } from "react";
import { Field, Notice, inputClass } from "../../_components/form-ui";
import { RoleChoice } from "../../_components/role-choice";
import { SubmitButton } from "../../_components/submit-button";
import { createUserAction } from "./actions";
import type { AdminFormState } from "./form-state";

const ROLES = [
  { value: "TEACHER", label: "Teacher" },
  { value: "PARENT", label: "Parent" },
  { value: "ADMIN", label: "Administrator" },
] as const;

export function CreateUserForm() {
  const [state, formAction] = useActionState<AdminFormState, FormData>(createUserAction, {});
  const errors = state.fieldErrors ?? {};
  const values = state.values ?? {};
  const bad = (name: string) => ({ "aria-invalid": errors[name] ? true : undefined, "aria-describedby": errors[name] ? `${name}-error` : undefined });

  return (
    <form action={formAction} noValidate className="flex flex-col gap-5">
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
      <RoleChoice legend="Role" options={ROLES} selected={values.role} errors={errors.role} columns="grid-cols-1 sm:grid-cols-3" />
      <p className="-mt-3 text-sm text-muted">The role can not be changed later.</p>
      <Field id="password" label="Password" errors={errors.password} hint="At least 12 characters. Tell the person yourself: it is not sent by email.">
        <input id="password" name="password" type="password" autoComplete="new-password" {...bad("password")} className={inputClass(!!errors.password)} />
      </Field>
      <Field id="confirmPassword" label="Confirm password" errors={errors.confirmPassword}>
        <input id="confirmPassword" name="confirmPassword" type="password" autoComplete="new-password" {...bad("confirmPassword")} className={inputClass(!!errors.confirmPassword)} />
      </Field>

      <SubmitButton pendingLabel="Creating…">Create account</SubmitButton>
    </form>
  );
}
