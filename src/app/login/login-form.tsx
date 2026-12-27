"use client";

import { useActionState, useEffect, useState } from "react";
import { Spinner } from "../spinner";
import { loginAction } from "./actions";
import { initialLoginState } from "./login-state";

const fieldBase =
  "h-12 w-full rounded-xl border bg-surface px-4 text-base text-foreground outline-none transition focus-visible:ring-4";
const fieldOk = "border-field focus-visible:border-ring focus-visible:ring-ring/25";
const fieldBad = "border-danger focus-visible:ring-danger/20";

function AlertIcon() {
  return (
    <svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true" className="mt-0.5 size-4 shrink-0">
      <path
        fillRule="evenodd"
        d="M10 18a8 8 0 100-16 8 8 0 000 16zM9 6h2v5H9V6zm0 6.5h2v2H9v-2z"
        clipRule="evenodd"
      />
    </svg>
  );
}

function EyeIcon({ crossed }: { crossed: boolean }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="size-5"
    >
      <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" />
      <circle cx="12" cy="12" r="3" />
      {crossed ? <path d="M4 4l16 16" /> : null}
    </svg>
  );
}

function FieldError({ id, messages }: { id: string; messages: string[] }) {
  return (
    <p id={id} className="mt-1.5 flex items-start gap-1.5 text-sm text-danger">
      <AlertIcon />
      <span>{messages.join(" ")}</span>
    </p>
  );
}

// Browsers keep whole pages in a "back/forward cache" and bring them back exactly
// as they were, typed email included. When that happens the browser fires
// "pageshow" with persisted = true, and we start from a fresh, empty form (a new
// key makes React throw the old form away, including its error message).
export function LoginForm() {
  const [formKey, setFormKey] = useState(0);

  useEffect(() => {
    function onPageShow(event: PageTransitionEvent) {
      if (event.persisted) {
        setFormKey((key) => key + 1);
      }
    }
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, []);

  return <LoginFields key={formKey} />;
}

function LoginFields() {
  const [state, formAction, pending] = useActionState(loginAction, initialLoginState);
  const [showPassword, setShowPassword] = useState(false);
  const emailErrors = state.fieldErrors?.email;
  const passwordErrors = state.fieldErrors?.password;

  return (
    // noValidate: the server checks the input and every message comes from one place.
    <form action={formAction} noValidate aria-busy={pending} className="flex flex-col gap-5">
      {state.message ? (
        <p
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-danger-line bg-danger-bg px-4 py-3 text-sm text-danger"
        >
          <AlertIcon />
          <span>{state.message}</span>
        </p>
      ) : null}

      <div>
        <label htmlFor="email" className="mb-1.5 block text-sm font-medium">
          Email
        </label>
        <input
          id="email"
          name="email"
          type="email"
          inputMode="email"
          // "off" tells the browser not to refill this field when someone comes back
          // to the page with Back/Forward, and not to suggest earlier entries. The
          // email is only kept by the app itself, after a wrong password (see state.email).
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          defaultValue={state.email}
          aria-invalid={emailErrors ? true : undefined}
          aria-describedby={emailErrors ? "email-error" : undefined}
          className={`${fieldBase} ${emailErrors ? fieldBad : fieldOk}`}
        />
        {emailErrors ? <FieldError id="email-error" messages={emailErrors} /> : null}
      </div>

      <div>
        <label htmlFor="password" className="mb-1.5 block text-sm font-medium">
          Password
        </label>
        <div className="relative">
          <input
            id="password"
            name="password"
            type={showPassword ? "text" : "password"}
            autoComplete="current-password"
            aria-invalid={passwordErrors ? true : undefined}
            aria-describedby={passwordErrors ? "password-error" : undefined}
            className={`${fieldBase} pr-12 ${passwordErrors ? fieldBad : fieldOk}`}
          />
          <button
            type="button"
            onClick={() => setShowPassword((shown) => !shown)}
            aria-label={showPassword ? "Hide password" : "Show password"}
            aria-pressed={showPassword}
            className="absolute right-1.5 top-1.5 flex size-9 items-center justify-center rounded-lg text-muted outline-none transition hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          >
            <EyeIcon crossed={showPassword} />
          </button>
        </div>
        {passwordErrors ? <FieldError id="password-error" messages={passwordErrors} /> : null}
      </div>

      <button
        type="submit"
        disabled={pending}
        className="mt-1 flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 text-base font-semibold text-primary-foreground shadow-sm transition hover:bg-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-60"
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
