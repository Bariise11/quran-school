"use client";

import { useActionState, useEffect, useRef, useState, type RefObject } from "react";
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

// This form is meant to start empty every time, even when the browser or a
// password manager has a saved password for the site (a deliberate choice: on
// a shared computer a saved login should not appear on this page).
//
// Layer 1, the attributes on the two inputs (see below): the password field
// says autocomplete="new-password", which Chrome treats as "do not fill a saved
// password here"; the email field says "off"; and the data-* attributes are the
// documented opt-outs of the LastPass, 1Password and Bitwarden extensions.
const NO_AUTOFILL = {
  "data-lpignore": "true",
  "data-1p-ignore": "true",
  "data-bwignore": "true",
  "data-form-type": "other",
} as const;

// Layer 2, for any browser that fills anyway. globals.css gives a filled input
// a tiny invisible animation with this name, so we get an event the moment the
// browser fills a field.
const AUTOFILL_ANIMATION = "autofill-detected";

function isAutofilled(input: HTMLInputElement): boolean {
  for (const selector of [":autofill", ":-webkit-autofill"]) {
    try {
      if (input.matches(selector)) return true;
    } catch {
      // this browser does not know that selector
    }
  }
  return false;
}

// Empties any field the browser filled by itself, and any value a browser
// extension put in with a script (its "input" event is not "trusted"). A value
// the person typed, or the email the app keeps after a wrong password, is not
// autofilled and is never touched.
function useDiscardBrowserAutofill(formRef: RefObject<HTMLFormElement | null>) {
  useEffect(() => {
    const form = formRef.current;
    if (!form) return;

    function discard() {
      for (const input of form!.querySelectorAll("input")) {
        if (isAutofilled(input)) input.value = "";
      }
    }
    function onAnimationStart(event: AnimationEvent) {
      if (event.animationName === AUTOFILL_ANIMATION) discard();
    }
    function onInput(event: Event) {
      if (!event.isTrusted && event.target instanceof HTMLInputElement) {
        event.target.value = "";
      }
    }

    form.addEventListener("animationstart", onAnimationStart);
    form.addEventListener("input", onInput, true);
    // Some browsers fill a moment after the page loads, so also check for a few seconds.
    discard();
    const timer = window.setInterval(discard, 250);
    const stop = window.setTimeout(() => window.clearInterval(timer), 5000);

    return () => {
      form.removeEventListener("animationstart", onAnimationStart);
      form.removeEventListener("input", onInput, true);
      window.clearInterval(timer);
      window.clearTimeout(stop);
    };
  }, [formRef]);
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
  const formRef = useRef<HTMLFormElement>(null);
  useDiscardBrowserAutofill(formRef);
  const emailErrors = state.fieldErrors?.email;
  const passwordErrors = state.fieldErrors?.password;

  return (
    // noValidate: the server checks the input and every message comes from one place.
    <form ref={formRef} action={formAction} noValidate aria-busy={pending} className="flex flex-col gap-5">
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
          // "off": do not refill this field on Back/Forward or suggest earlier entries.
          // The email is only kept by the app itself, after a wrong password (state.email).
          autoComplete="off"
          {...NO_AUTOFILL}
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
            // "new-password": Chrome-based browsers do not fill a saved password here.
            autoComplete="new-password"
            {...NO_AUTOFILL}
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
