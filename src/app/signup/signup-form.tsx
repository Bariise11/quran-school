"use client";

import Link from "next/link";
import { useActionState } from "react";
import { SIGNUP_RECEIVED_MESSAGE } from "@/lib/auth/signup-messages";
import { Field, Notice, inputClass } from "../_components/form-ui";
import { RoleChoice } from "../_components/role-choice";
import { SubmitButton } from "../_components/submit-button";
import { signupAction } from "./actions";
import { initialSignupState } from "./signup-state";

// Only these two can be chosen. The server enforces the same list, so a changed
// form still can not ask for an administrator account.
const CHOICES = [
  { value: "PARENT", label: "Parent", hint: "See my child's progress" },
  { value: "TEACHER", label: "Teacher", hint: "Teach and track students" },
] as const;

export function SignupForm() {
  const [state, formAction] = useActionState(signupAction, initialSignupState);
  const errors = state.fieldErrors ?? {};

  if (state.done) {
    return (
      <div className="flex flex-col gap-5">
        <Notice tone="success">{SIGNUP_RECEIVED_MESSAGE}</Notice>
        <Link href="/login" className="text-center text-sm font-medium underline underline-offset-4">
          Back to sign in
        </Link>
      </div>
    );
  }

  return (
    <form action={formAction} noValidate className="flex flex-col gap-5">
      {state.message ? <Notice tone="error">{state.message}</Notice> : null}

      <Field id="name" label="Full name" errors={errors.name}>
        <input id="name" name="name" type="text" autoComplete="name" defaultValue={state.values.name} aria-invalid={errors.name ? true : undefined} aria-describedby={errors.name ? "name-error" : undefined} className={inputClass(!!errors.name)} />
      </Field>

      <Field id="email" label="Email" errors={errors.email}>
        <input id="email" name="email" type="email" inputMode="email" autoComplete="email" autoCapitalize="none" spellCheck={false} defaultValue={state.values.email} aria-invalid={errors.email ? true : undefined} aria-describedby={errors.email ? "email-error" : undefined} className={inputClass(!!errors.email)} />
      </Field>

      <Field id="phone" label="Phone (optional)" errors={errors.phone}>
        <input id="phone" name="phone" type="tel" inputMode="tel" autoComplete="tel" defaultValue={state.values.phone} aria-invalid={errors.phone ? true : undefined} aria-describedby={errors.phone ? "phone-error" : undefined} className={inputClass(!!errors.phone)} />
      </Field>

      <RoleChoice legend="I am a" options={CHOICES} selected={state.values.role} errors={errors.role} />

      <Field id="password" label="Password" errors={errors.password} hint="At least 12 characters.">
        <input id="password" name="password" type="password" autoComplete="new-password" aria-invalid={errors.password ? true : undefined} aria-describedby={errors.password ? "password-error" : undefined} className={inputClass(!!errors.password)} />
      </Field>

      <Field id="confirmPassword" label="Confirm password" errors={errors.confirmPassword}>
        <input id="confirmPassword" name="confirmPassword" type="password" autoComplete="new-password" aria-invalid={errors.confirmPassword ? true : undefined} aria-describedby={errors.confirmPassword ? "confirmPassword-error" : undefined} className={inputClass(!!errors.confirmPassword)} />
      </Field>

      {/* A trap for bots. Real visitors never see it or tab to it; a bot that fills every field fills this one. */}
      <div aria-hidden="true" className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
        <label htmlFor="nickname">Leave this field empty</label>
        <input id="nickname" name="nickname" type="text" tabIndex={-1} autoComplete="off" />
      </div>

      <SubmitButton pendingLabel="Sending…">Request an account</SubmitButton>
    </form>
  );
}
