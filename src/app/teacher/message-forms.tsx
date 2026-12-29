"use client";

import { useActionState } from "react";
import { Field, Notice, errorProps, inputClass } from "../_components/form-ui";
import { SubmitButton } from "../_components/submit-button";
import type { AdminFormState } from "../admin/users/form-state";
import { draftMessageAction, editMessageAction } from "./actions";

const KIND_OPTIONS = [
  { value: "PROGRESS_UPDATE", label: "A progress update" },
  { value: "ABSENCE", label: "About recent absences" },
  { value: "FALLING_BEHIND", label: "The student is falling behind" },
] as const;

// Asks the AI for a draft. The AI sees numbers only; the draft waits for the teacher's approval.
export function DraftMessageForm({ studentId }: { studentId: number }) {
  const [state, formAction] = useActionState<AdminFormState, FormData>(draftMessageAction, {});
  const errors = state.fieldErrors ?? {};

  return (
    <form action={formAction} noValidate className="flex flex-col gap-4">
      <input type="hidden" name="studentId" value={studentId} />
      {state.message ? <Notice tone="error">{state.message}</Notice> : null}
      <Field id="kind" label="Draft a message to the parents" errors={errors.kind} hint="The AI sees only numbers (pages, attendance, mistake counts), never names. The names are filled in after you approve.">
        <select id="kind" name="kind" defaultValue="PROGRESS_UPDATE" {...errorProps(errors, "kind")} className={inputClass(!!errors.kind)}>
          {KIND_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </Field>
      <SubmitButton tone="quiet" pendingLabel="Drafting… up to a minute">
        Draft with AI
      </SubmitButton>
    </form>
  );
}

// The teacher's own wording. {student_name} and {parent_name} are filled in when a parent reads it.
export function EditMessageForm({ messageId, body }: { messageId: number; body: string }) {
  const [state, formAction] = useActionState<AdminFormState, FormData>(editMessageAction, {});
  const errors = state.fieldErrors ?? {};
  const value = state.values?.body ?? body;

  return (
    <form action={formAction} noValidate className="flex flex-col gap-4">
      <input type="hidden" name="messageId" value={messageId} />
      {state.message ? <Notice tone="error">{state.message}</Notice> : null}
      <Field id="body" label="Message" errors={errors.body} hint="Keep {student_name} and {parent_name} where the names should appear.">
        <textarea id="body" name="body" rows={8} maxLength={1000} defaultValue={value} {...errorProps(errors, "body")} className={`${inputClass(!!errors.body)} h-auto py-3`} />
      </Field>
      <SubmitButton tone="quiet" pendingLabel="Saving…">
        Save changes
      </SubmitButton>
    </form>
  );
}
