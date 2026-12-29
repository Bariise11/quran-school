"use client";

import { useActionState } from "react";
import { Choice, Field, Notice, errorProps, inputClass } from "../_components/form-ui";
import { SubmitButton } from "../_components/submit-button";
import type { AdminFormState } from "../admin/users/form-state";
import { saveEvaluationAction } from "./actions";

const SCALE = ["1", "2", "3", "4", "5"] as const;

// One row of five big buttons, 1 to 5.
function RatingRow({ name, label, value, errors }: { name: string; label: string; value: string; errors?: string[] }) {
  return (
    <fieldset>
      <legend className="mb-1.5 text-sm font-medium">{label}</legend>
      <div className="flex gap-1.5">
        {SCALE.map((n) => (
          <Choice key={n} name={name} value={n} label={n} defaultChecked={value === n} />
        ))}
      </div>
      {errors ? <p className="mt-1.5 text-sm text-danger">{errors.join(" ")}</p> : null}
    </fieldset>
  );
}

// A rating of one student for a day or a week. Week is the usual choice. Saving again for the same
// period changes the entry. The note and the ratings stay private unless "share" is ticked.
export function RatingForm({ studentId, today }: { studentId: number; today: string }) {
  const [state, formAction] = useActionState<AdminFormState, FormData>(saveEvaluationAction, {});
  const errors = state.fieldErrors ?? {};
  const values = state.values ?? { period: "WEEK", date: today, behavior: "", performance: "", note: "", share: "" };

  return (
    <form action={formAction} noValidate className="flex flex-col gap-5">
      <input type="hidden" name="studentId" value={studentId} />
      {state.message ? <Notice tone="error">{state.message}</Notice> : null}

      <fieldset>
        <legend className="mb-1.5 text-sm font-medium">This rating is for</legend>
        <div className="flex gap-1.5">
          <Choice name="period" value="WEEK" label="A week" defaultChecked={values.period !== "DAY"} />
          <Choice name="period" value="DAY" label="A day" defaultChecked={values.period === "DAY"} />
        </div>
        {errors.period ? <p className="mt-1.5 text-sm text-danger">{errors.period.join(" ")}</p> : null}
      </fieldset>

      <Field id="evaluationDate" label="Date" errors={errors.date} hint="For a week, choose any day of that week.">
        <input id="evaluationDate" name="date" type="date" max={today} defaultValue={values.date} {...errorProps(errors, "date")} className={inputClass(!!errors.date)} />
      </Field>

      <RatingRow name="behavior" label="Behavior" value={values.behavior} errors={errors.behavior} />
      <RatingRow name="performance" label="Performance" value={values.performance} errors={errors.performance} />
      <p className="-mt-2 text-xs text-muted">1 = needs a lot of help, 3 = as expected, 5 = excellent.</p>

      <Field id="evaluationNote" label="Note (optional)" errors={errors.note} hint="Only you and the other teachers of this student can read it, unless you share it below.">
        <textarea id="evaluationNote" name="note" rows={4} maxLength={1000} defaultValue={values.note} {...errorProps(errors, "note")} className={`${inputClass(!!errors.note)} h-auto py-3`} />
      </Field>

      <label className="flex items-start gap-3 text-sm">
        {/* The form is cleared after it is sent; the key makes the tick come back after a mistake. */}
        <input type="checkbox" name="share" key={values.share} defaultChecked={values.share === "on"} className="mt-0.5 size-5 shrink-0 accent-primary" />
        <span>
          <span className="font-medium">Share this entry with the parents</span>
          <span className="block text-muted">The ratings and the note then appear under &quot;Teacher comments&quot; for the parents of this child. Leave it unticked to keep it private.</span>
        </span>
      </label>

      <SubmitButton pendingLabel="Saving…">Save rating</SubmitButton>
    </form>
  );
}
