"use client";

import { useActionState, useState } from "react";
import { Field, Notice, errorProps, inputClass } from "../../_components/form-ui";
import { SubmitButton } from "../../_components/submit-button";
import type { AdminFormState } from "../users/form-state";
import { addNewParentAction, createStudentAction, leaveStudentAction, linkGuardianAction, moveStudentAction, updateStudentAction } from "./actions";

type ClassOption = { id: number; name: string };

// One form for adding a student (with a class choice) and for editing one (with studentId).
export function StudentForm({ student, classes, parents, preselectedClassId }: { student?: { id: number; name: string; dateOfBirth: string; joinedOn: string }; classes?: ClassOption[]; parents?: ParentOption[]; preselectedClassId?: number }) {
  const [state, formAction] = useActionState<AdminFormState, FormData>(student ? updateStudentAction : createStudentAction, {});
  const errors = state.fieldErrors ?? {};
  const values: Record<string, string> = state.values ?? { name: student?.name ?? "", dateOfBirth: student?.dateOfBirth ?? "", joinedOn: student?.joinedOn ?? "", classId: preselectedClassId ? String(preselectedClassId) : "" };

  return (
    <form action={formAction} noValidate className="flex flex-col gap-5">
      {student ? <input type="hidden" name="studentId" value={student.id} /> : null}
      {state.message ? <Notice tone="error">{state.message}</Notice> : null}

      <Field id="name" label="Full name" errors={errors.name}>
        <input id="name" name="name" type="text" autoComplete="off" defaultValue={values.name} {...errorProps(errors, "name")} className={inputClass(!!errors.name)} />
      </Field>
      <Field id="dateOfBirth" label="Date of birth" errors={errors.dateOfBirth}>
        <input id="dateOfBirth" name="dateOfBirth" type="date" autoComplete="off" defaultValue={values.dateOfBirth} {...errorProps(errors, "dateOfBirth")} className={inputClass(!!errors.dateOfBirth)} />
      </Field>
      <Field id="joinedOn" label="Date joined the school" errors={errors.joinedOn}>
        <input id="joinedOn" name="joinedOn" type="date" autoComplete="off" defaultValue={values.joinedOn} {...errorProps(errors, "joinedOn")} className={inputClass(!!errors.joinedOn)} />
      </Field>
      {classes ? (
        <Field id="classId" label="Class" errors={errors.classId} hint={classes.length === 0 ? "There is no active class yet. Add a class first." : undefined}>
          {/* The form is cleared after it is sent; the key makes the choice come back after a mistake. */}
          <select id="classId" name="classId" key={values.classId} defaultValue={values.classId} {...errorProps(errors, "classId")} className={inputClass(!!errors.classId)}>
            <option value="">Choose a class</option>
            {classes.map((option) => (
              <option key={option.id} value={option.id}>
                {option.name}
              </option>
            ))}
          </select>
        </Field>
      ) : null}

      {classes ? <ParentSection parents={parents ?? []} errors={errors} values={values} /> : null}

      <SubmitButton pendingLabel="Saving…">{student ? "Save changes" : "Add student"}</SubmitButton>
    </form>
  );
}

type ParentOption = { id: number; fullName: string; email: string };
type Errors = Record<string, string[] | undefined>;
const MODES = [
  { value: "none", label: "Add the parent later" },
  { value: "new", label: "New parent" },
  { value: "existing", label: "Parent who already has an account" },
] as const;
type Mode = (typeof MODES)[number]["value"];

// "Parent or guardian" part of the Add student form: the parent can be typed in
// right here, picked from the accounts that exist, or left for later.
function ParentSection({ parents, errors, values }: { parents: ParentOption[]; errors: Errors; values: Record<string, string> }) {
  const [mode, setMode] = useState<Mode>(MODES.find((option) => option.value === values.parentMode)?.value ?? "none");

  return (
    <fieldset className="flex flex-col gap-5 rounded-xl border border-line p-4 sm:p-5">
      <legend className="px-2 text-base font-semibold">Parent or guardian</legend>
      <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Parent or guardian">
        {MODES.map((option) => (
          <label key={option.value} className={`flex h-11 cursor-pointer items-center rounded-full border px-4 text-sm font-medium has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring ${mode === option.value ? "border-primary bg-primary text-primary-foreground" : "border-field bg-surface"}`}>
            <input type="radio" value={option.value} checked={mode === option.value} onChange={() => setMode(option.value)} className="sr-only" />
            {option.label}
          </label>
        ))}
      </div>
      {/* The choice travels in a hidden field: the browser clears radio buttons when a sent form is reset, and the parent would be lost. */}
      <input type="hidden" name="parentMode" value={mode} />
      {mode === "none" ? <p className="text-sm text-muted">No parent can see this student until you link one. You can do it on the student&apos;s page.</p> : null}
      {mode === "existing" ? <ExistingParentFields parents={parents} errors={errors} values={values} /> : null}
      {mode === "new" ? <NewParentFields errors={errors} values={values} /> : null}
    </fieldset>
  );
}

function RelationshipField({ errors, value }: { errors: Errors; value?: string }) {
  return (
    <Field id="relationship" label="Relationship to the student" errors={errors.relationship}>
      <select id="relationship" name="relationship" key={value ?? "MOTHER"} defaultValue={value ?? "MOTHER"} {...errorProps(errors, "relationship")} className={inputClass(!!errors.relationship)}>
        {RELATIONSHIPS.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </Field>
  );
}

function ExistingParentFields({ parents, errors, values }: { parents: ParentOption[]; errors: Errors; values: Record<string, string> }) {
  return (
    <div className="flex flex-col gap-5">
      <Field id="parentId" label="Parent account" errors={errors.parentId} hint={parents.length === 0 ? "There is no active parent account yet. Choose New parent instead." : undefined}>
        <select id="parentId" name="parentId" key={values.parentId} defaultValue={values.parentId ?? ""} {...errorProps(errors, "parentId")} className={inputClass(!!errors.parentId)}>
          <option value="">Choose a parent</option>
          {parents.map((parent) => (
            <option key={parent.id} value={parent.id}>
              {parent.fullName} ({parent.email})
            </option>
          ))}
        </select>
      </Field>
      <RelationshipField errors={errors} value={values.relationship} />
    </div>
  );
}

// Name, phone and email of a new parent, and the password they will sign in with.
function NewParentFields({ errors, values }: { errors: Errors; values: Record<string, string> }) {
  return (
    <div className="grid gap-5 sm:grid-cols-2">
      <Field id="parentName" label="Parent's full name" errors={errors.parentName}>
        <input id="parentName" name="parentName" type="text" autoComplete="off" defaultValue={values.parentName} {...errorProps(errors, "parentName")} className={inputClass(!!errors.parentName)} />
      </Field>
      <RelationshipField errors={errors} value={values.relationship} />
      <Field id="parentEmail" label="Parent's email" errors={errors.parentEmail} hint="The parent signs in with this email.">
        <input id="parentEmail" name="parentEmail" type="email" inputMode="email" autoComplete="off" autoCapitalize="none" spellCheck={false} defaultValue={values.parentEmail} {...errorProps(errors, "parentEmail")} className={inputClass(!!errors.parentEmail)} />
      </Field>
      <Field id="parentPhone" label="Parent's phone (optional)" errors={errors.parentPhone}>
        <input id="parentPhone" name="parentPhone" type="tel" inputMode="tel" autoComplete="off" defaultValue={values.parentPhone} {...errorProps(errors, "parentPhone")} className={inputClass(!!errors.parentPhone)} />
      </Field>
      <Field id="parentPassword" label="Password for the parent" errors={errors.parentPassword} hint="At least 12 characters. Tell the parent yourself: it is not sent by email.">
        <input id="parentPassword" name="parentPassword" type="password" autoComplete="new-password" {...errorProps(errors, "parentPassword")} className={inputClass(!!errors.parentPassword)} />
      </Field>
      <Field id="parentConfirmPassword" label="Confirm the password" errors={errors.parentConfirmPassword}>
        <input id="parentConfirmPassword" name="parentConfirmPassword" type="password" autoComplete="new-password" {...errorProps(errors, "parentConfirmPassword")} className={inputClass(!!errors.parentConfirmPassword)} />
      </Field>
    </div>
  );
}

// On the student's page: a parent who has no account yet.
export function NewParentForm({ studentId }: { studentId: number }) {
  const [state, formAction] = useActionState<AdminFormState, FormData>(addNewParentAction, {});

  return (
    <form action={formAction} noValidate className="flex flex-col gap-5">
      <input type="hidden" name="studentId" value={studentId} />
      {state.message ? <Notice tone="error">{state.message}</Notice> : null}
      <NewParentFields errors={state.fieldErrors ?? {}} values={state.values ?? {}} />
      <SubmitButton pendingLabel="Saving…">Create parent account</SubmitButton>
    </form>
  );
}

export function MoveStudentForm({ studentId, currentClassId, classes }: { studentId: number; currentClassId: number | null; classes: ClassOption[] }) {
  const [state, formAction] = useActionState<AdminFormState, FormData>(moveStudentAction, {});
  const errors = state.fieldErrors ?? {};
  const others = classes.filter((option) => option.id !== currentClassId);

  return (
    <form action={formAction} noValidate className="flex flex-col gap-4">
      <input type="hidden" name="studentId" value={studentId} />
      {state.message ? <Notice tone="error">{state.message}</Notice> : null}
      <Field id="moveClassId" label="Move to class" errors={errors.classId} hint={others.length === 0 ? "There is no other active class." : undefined}>
        <select id="moveClassId" name="classId" defaultValue="" {...errorProps(errors, "classId")} className={inputClass(!!errors.classId)}>
          <option value="">Choose a class</option>
          {others.map((option) => (
            <option key={option.id} value={option.id}>
              {option.name}
            </option>
          ))}
        </select>
      </Field>
      <SubmitButton tone="quiet" pendingLabel="Moving…">
        Move student
      </SubmitButton>
    </form>
  );
}

// "Removing" a student marks them as left. It asks for a reason first.
export function LeaveStudentForm({ studentId }: { studentId: number }) {
  const [state, formAction] = useActionState<AdminFormState, FormData>(leaveStudentAction, {});
  const errors = state.fieldErrors ?? {};
  const values = state.values ?? { reason: "", leftOn: "" };

  return (
    <form action={formAction} noValidate className="flex flex-col gap-4">
      <input type="hidden" name="studentId" value={studentId} />
      {state.message ? <Notice tone="error">{state.message}</Notice> : null}
      <p className="text-sm text-muted">The student is kept in the records, with their history and parent links, but is no longer shown to teachers. You can reactivate them later.</p>
      <Field id="reason" label="Reason" errors={errors.reason} hint="Only administrators can see this.">
        <textarea id="reason" name="reason" rows={3} maxLength={500} defaultValue={values.reason} {...errorProps(errors, "reason")} className={`${inputClass(!!errors.reason)} h-auto py-3`} />
      </Field>
      <Field id="leftOn" label="Date left (leave empty for today)" errors={errors.leftOn}>
        <input id="leftOn" name="leftOn" type="date" defaultValue={values.leftOn} {...errorProps(errors, "leftOn")} className={inputClass(!!errors.leftOn)} />
      </Field>
      <SubmitButton tone="danger" pendingLabel="Saving…">
        Mark as left
      </SubmitButton>
    </form>
  );
}

const RELATIONSHIPS = [
  { value: "MOTHER", label: "Mother" },
  { value: "FATHER", label: "Father" },
  { value: "GUARDIAN", label: "Guardian" },
  { value: "OTHER", label: "Other" },
] as const;

export function LinkParentForm({ studentId, parents }: { studentId: number; parents: { id: number; fullName: string; email: string }[] }) {
  const [state, formAction] = useActionState<AdminFormState, FormData>(linkGuardianAction, {});
  const errors = state.fieldErrors ?? {};

  return (
    <form action={formAction} noValidate className="flex flex-col gap-4">
      <input type="hidden" name="studentId" value={studentId} />
      {state.message ? <Notice tone="error">{state.message}</Notice> : null}
      <Field id="parentId" label="Parent account" errors={errors.parentId} hint={parents.length === 0 ? "There is no active parent account yet. Approve or add one under Users." : "Choosing a parent who is already linked changes that link."}>
        <select id="parentId" name="parentId" defaultValue="" {...errorProps(errors, "parentId")} className={inputClass(!!errors.parentId)}>
          <option value="">Choose a parent</option>
          {parents.map((parent) => (
            <option key={parent.id} value={parent.id}>
              {parent.fullName} ({parent.email})
            </option>
          ))}
        </select>
      </Field>
      <Field id="relationship" label="Relationship" errors={errors.relationship}>
        <select id="relationship" name="relationship" key={state.values?.relationship ?? "MOTHER"} defaultValue={state.values?.relationship ?? "MOTHER"} {...errorProps(errors, "relationship")} className={inputClass(!!errors.relationship)}>
          {RELATIONSHIPS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </Field>
      <label className="flex items-center gap-3 text-sm">
        <input type="checkbox" name="isPrimary" className="size-5 accent-primary" />
        Main contact for this student
      </label>
      <SubmitButton pendingLabel="Saving…">Save link</SubmitButton>
    </form>
  );
}
