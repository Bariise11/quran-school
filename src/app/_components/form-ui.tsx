import type { ReactNode } from "react";

// Small building blocks shared by the sign-up and admin forms, in the same
// style as the login form: big touch targets, clear errors under each field.

export const fieldBase =
  "w-full rounded-xl border bg-surface px-4 text-base text-foreground outline-none transition focus-visible:ring-4";
export const fieldOk = "border-field focus-visible:border-ring focus-visible:ring-ring/25";
export const fieldBad = "border-danger focus-visible:ring-danger/20";
export const inputClass = (hasError: boolean) => `${fieldBase} h-12 ${hasError ? fieldBad : fieldOk}`;

// The accessibility attributes of an input that has an error message under it.
export const errorProps = (errors: Record<string, string[] | undefined>, name: string) => ({
  "aria-invalid": errors[name] ? (true as const) : undefined,
  "aria-describedby": errors[name] ? `${name}-error` : undefined,
});

export function AlertIcon() {
  return (
    <svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true" className="mt-0.5 size-4 shrink-0">
      <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zM9 6h2v5H9V6zm0 6.5h2v2H9v-2z" clipRule="evenodd" />
    </svg>
  );
}

export function FieldError({ id, messages }: { id: string; messages: string[] }) {
  return (
    <p id={id} className="mt-1.5 flex items-start gap-1.5 text-sm text-danger">
      <AlertIcon />
      <span>{messages.join(" ")}</span>
    </p>
  );
}

// A label, the input (passed as children) and its error and hint.
export function Field({ id, label, errors, hint, children }: { id: string; label: string; errors?: string[]; hint?: string; children: ReactNode }) {
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium">
        {label}
      </label>
      {children}
      {hint && !errors ? <p className="mt-1.5 text-sm text-muted">{hint}</p> : null}
      {errors ? <FieldError id={`${id}-error`} messages={errors} /> : null}
    </div>
  );
}

// A message above a form. "error" is red; "success" is green.
function CheckIcon() {
  return (
    <svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true" className="mt-0.5 size-4 shrink-0">
      <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.7-9.3a1 1 0 00-1.4-1.4L9 10.6 7.7 9.3a1 1 0 00-1.4 1.4l2 2a1 1 0 001.4 0l4-4z" clipRule="evenodd" />
    </svg>
  );
}

export function Notice({ tone, children }: { tone: "error" | "success"; children: ReactNode }) {
  const style = tone === "error" ? "border-danger-line bg-danger-bg text-danger" : "border-line bg-pill text-pill-text";
  return (
    <p role={tone === "error" ? "alert" : "status"} className={`flex items-start gap-2 rounded-xl border px-4 py-3 text-sm ${style}`}>
      {tone === "error" ? <AlertIcon /> : <CheckIcon />}
      <span>{children}</span>
    </p>
  );
}
