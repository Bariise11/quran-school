"use client";

import { useActionState } from "react";
import { Spinner } from "../spinner";
import { loginAction } from "./actions";
import { initialLoginState } from "./login-state";

const inputClass =
  "h-12 w-full rounded-lg border bg-background px-3 text-base outline-none " +
  "focus-visible:ring-2 focus-visible:ring-blue-600";

export function LoginForm() {
  const [state, formAction, pending] = useActionState(loginAction, initialLoginState);
  const emailErrors = state.fieldErrors?.email;
  const passwordErrors = state.fieldErrors?.password;

  return (
    // noValidate: the server checks the input and every message comes from one place.
    <form action={formAction} noValidate aria-busy={pending} className="flex flex-col gap-5">
      {state.message ? (
        <p
          role="alert"
          className="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800 dark:border-red-800 dark:bg-red-950 dark:text-red-200"
        >
          {state.message}
        </p>
      ) : null}

      <div className="flex flex-col gap-1.5">
        <label htmlFor="email" className="text-sm font-medium">
          Email
        </label>
        <input
          id="email"
          name="email"
          type="email"
          inputMode="email"
          autoComplete="username"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          defaultValue={state.email}
          aria-invalid={emailErrors ? true : undefined}
          aria-describedby={emailErrors ? "email-error" : undefined}
          className={`${inputClass} ${emailErrors ? "border-red-600" : "border-foreground/30"}`}
        />
        {emailErrors ? (
          <p id="email-error" className="text-sm text-red-700 dark:text-red-300">
            {emailErrors.join(" ")}
          </p>
        ) : null}
      </div>

      <div className="flex flex-col gap-1.5">
        <label htmlFor="password" className="text-sm font-medium">
          Password
        </label>
        <input
          id="password"
          name="password"
          type="password"
          autoComplete="current-password"
          aria-invalid={passwordErrors ? true : undefined}
          aria-describedby={passwordErrors ? "password-error" : undefined}
          className={`${inputClass} ${passwordErrors ? "border-red-600" : "border-foreground/30"}`}
        />
        {passwordErrors ? (
          <p id="password-error" className="text-sm text-red-700 dark:text-red-300">
            {passwordErrors.join(" ")}
          </p>
        ) : null}
      </div>

      <button
        type="submit"
        disabled={pending}
        className="flex h-12 w-full items-center justify-center gap-2 rounded-lg bg-foreground px-4 text-base font-medium text-background focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:opacity-60"
      >
        {pending ? (
          <>
            <Spinner />
            Signing in…
          </>
        ) : (
          "Sign in"
        )}
      </button>
    </form>
  );
}
