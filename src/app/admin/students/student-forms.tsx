"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { GENDER_LABELS, PROGRAM_LABELS } from "@/lib/school/labels";
import { GENDERS, PROGRAMS } from "@/lib/school/validation";
import { Field, Notice, errorProps, inputClass } from "../../_components/form-ui";
import { SubmitButton } from "../../_components/submit-button";
import type { AdminFormState } from "../users/form-state";
import { addNewParentAction, createStudentAction, leaveStudentAction, linkGuardianAction, moveStudentAction, updateStudentAction } from "./actions";

type ClassOption = { id: number; name: string };
type ParentOption = { id: number; fullName: string; email: string; phone: string | null };
type Errors = Record<string, string[] | undefined>;
type Values = Record<string, string>;

const TEXT_INPUT = { autoComplete: "off" } as const;

// One form for adding a student (with a class choice and a parent box) and for
// editing one (with the student). The fields and their order follow the old system's screen.
export function StudentForm({
  student,
  classes,
  parents,
  today,
  preselectedClassId,
}: {
  student?: { id: number; firstName: string; lastName: string; gender: string; program: string; dateOfBirth: string; joinedOn: string };
  classes?: ClassOption[];
  parents?: ParentOption[];
  today?: string;
  preselectedClassId?: number;
}) {
  const [state, formAction] = useActionState<AdminFormState, FormData>(student ? updateStudentAction : createStudentAction, {});
  const errors = state.fieldErrors ?? {};
  const values: Values = state.values ?? {
    firstName: student?.firstName ?? "",
    lastName: student?.lastName ?? "",
    gender: student?.gender ?? "",
    program: student?.program ?? "HIFZ",
    dateOfBirth: student?.dateOfBirth ?? "",
    joinedOn: student?.joinedOn ?? today ?? "",
    classId: preselectedClassId ? String(preselectedClassId) : "",
  };

  return (
    <form action={formAction} noValidate className="flex flex-col gap-6">
      {student ? <input type="hidden" name="studentId" value={student.id} /> : null}
      {state.message ? <Notice tone="error">{state.message}</Notice> : null}

      <div className="grid gap-x-6 gap-y-5 sm:grid-cols-2">
        <Field id="firstName" label="First name" errors={errors.firstName}>
          <input id="firstName" name="firstName" type="text" {...TEXT_INPUT} defaultValue={values.firstName} {...errorProps(errors, "firstName")} className={inputClass(!!errors.firstName)} />
        </Field>
        <Field id="lastName" label="Last name" errors={errors.lastName}>
          <input id="lastName" name="lastName" type="text" {...TEXT_INPUT} defaultValue={values.lastName} {...errorProps(errors, "lastName")} className={inputClass(!!errors.lastName)} />
        </Field>
        <Field id="gender" label="Gender" errors={errors.gender}>
          {/* No choice is made for the school: a wrong guess would be saved as a fact. */}
          <select id="gender" name="gender" key={values.gender} defaultValue={values.gender} {...errorProps(errors, "gender")} className={inputClass(!!errors.gender)}>
            <option value="">Choose…</option>
            {GENDERS.map((gender) => (
              <option key={gender} value={gender}>
                {GENDER_LABELS[gender]}
              </option>
            ))}
          </select>
        </Field>
        <Field id="dateOfBirth" label="Date of birth" optional errors={errors.dateOfBirth}>
          <input id="dateOfBirth" name="dateOfBirth" type="date" {...TEXT_INPUT} defaultValue={values.dateOfBirth} {...errorProps(errors, "dateOfBirth")} className={inputClass(!!errors.dateOfBirth)} />
        </Field>
        {classes ? (
          <Field id="classId" label="Class" optional errors={errors.classId} hint={classes.length === 0 ? "There is no active class yet. You can add the student now and choose a class later." : "Teachers see a student only once the student has a class."}>
            {/* The form is cleared after it is sent; the key makes the choice come back after a mistake. */}
            <select id="classId" name="classId" key={values.classId} defaultValue={values.classId} {...errorProps(errors, "classId")} className={inputClass(!!errors.classId)}>
              <option value="">No class yet</option>
              {classes.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.name}
                </option>
              ))}
            </select>
          </Field>
        ) : null}
        <Field id="program" label="Program" errors={errors.program}>
          <select id="program" name="program" key={values.program} defaultValue={values.program} {...errorProps(errors, "program")} className={inputClass(!!errors.program)}>
            {PROGRAMS.map((program) => (
              <option key={program} value={program}>
                {PROGRAM_LABELS[program]}
              </option>
            ))}
          </select>
        </Field>
        <Field id="joinedOn" label="Enrolled on" errors={errors.joinedOn}>
          <input id="joinedOn" name="joinedOn" type="date" {...TEXT_INPUT} defaultValue={values.joinedOn} {...errorProps(errors, "joinedOn")} className={inputClass(!!errors.joinedOn)} />
        </Field>
      </div>

      {classes ? <ParentBox parents={parents ?? []} errors={errors} values={values} /> : null}

      <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
        {student ? null : (
          <Link href="/admin/students" className="flex h-12 items-center justify-center rounded-xl border border-field bg-surface px-6 text-base font-semibold transition hover:bg-line/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
            Cancel
          </Link>
        )}
        <div className="sm:w-44">
          <SubmitButton pendingLabel="Saving…">{student ? "Save changes" : "Save"}</SubmitButton>
        </div>
      </div>
    </form>
  );
}

// "Parent / guardian" box of the Add student form: pick an account that exists,
// or type a new parent. A parent with an email gets a sign-in account; without
// one the parent is only a contact. With the name and phone left empty, no parent is added.
function ParentBox({ parents, errors, values }: { parents: ParentOption[]; errors: Errors; values: Values }) {
  const [existing, setExisting] = useState(values.parentId ?? "");

  return (
    <fieldset className="rounded-xl border border-line p-4 sm:p-5">
      <legend className="px-2 text-base font-semibold">Parent / guardian</legend>
      <div className="grid gap-x-6 gap-y-5 sm:grid-cols-2">
        {parents.length > 0 ? (
          <div className="sm:col-span-2">
            <Field id="parentId" label="Existing parent" optional errors={errors.parentId}>
              {/* The choice travels in a hidden field: the browser resets a select after a sent form, and the parent would be lost. */}
              <input type="hidden" name="parentId" value={existing} />
              <select id="parentId" value={existing} onChange={(event) => setExisting(event.target.value)} {...errorProps(errors, "parentId")} className={inputClass(!!errors.parentId)}>
                <option value="">— Add a new parent —</option>
                {parents.map((parent) => (
                  <option key={parent.id} value={parent.id}>
                    {parent.fullName}
                    {parent.phone ? ` · ${parent.phone}` : ""} ({parent.email})
                  </option>
                ))}
              </select>
            </Field>
          </div>
        ) : null}
        {existing === "" ? <ParentFields errors={errors} values={values} /> : <RelationshipField errors={errors} value={values.relationship} />}
      </div>
      <p className="mt-4 text-sm text-muted">Leave the name and phone empty to add the student without a parent for now.</p>
    </fieldset>
  );
}

const RELATIONS = [
  { value: "FATHER", label: "Father" },
  { value: "MOTHER", label: "Mother" },
  { value: "GUARDIAN", label: "Guardian" },
  { value: "OTHER", label: "Other" },
] as const;

function RelationshipField({ errors, value }: { errors: Errors; value?: string }) {
  return (
    <Field id="relationship" label="Relation" errors={errors.relationship}>
      <select id="relationship" name="relationship" key={value ?? "FATHER"} defaultValue={value ?? "FATHER"} {...errorProps(errors, "relationship")} className={inputClass(!!errors.relationship)}>
        {RELATIONS.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </Field>
  );
}

// Name, phone and email of a new parent. The password boxes appear only once an
// email is typed, because only an email makes a sign-in account.
function ParentFields({ errors, values }: { errors: Errors; values: Values }) {
  const [email, setEmail] = useState(values.parentEmail ?? "");
  const hasEmail = email.trim() !== "";

  return (
    <>
      <Field id="parentName" label="Parent name" optional errors={errors.parentName}>
        <input id="parentName" name="parentName" type="text" {...TEXT_INPUT} defaultValue={values.parentName} {...errorProps(errors, "parentName")} className={inputClass(!!errors.parentName)} />
      </Field>
      <Field id="parentPhone" label="Phone number" optional errors={errors.parentPhone}>
        <input id="parentPhone" name="parentPhone" type="tel" inputMode="tel" placeholder="+254…" {...TEXT_INPUT} defaultValue={values.parentPhone} {...errorProps(errors, "parentPhone")} className={inputClass(!!errors.parentPhone)} />
      </Field>
      <Field id="parentEmail" label="Email" optional errors={errors.parentEmail} hint={hasEmail ? "The parent signs in with this email." : "Optional. Without an email the parent cannot sign in."}>
        <input
          id="parentEmail"
          name="parentEmail"
          type="email"
          inputMode="email"
          autoCapitalize="none"
          spellCheck={false}
          {...TEXT_INPUT}
          defaultValue={values.parentEmail}
          onChange={(event) => setEmail(event.target.value)}
          {...errorProps(errors, "parentEmail")}
          className={inputClass(!!errors.parentEmail)}
        />
      </Field>
      <RelationshipField errors={errors} value={values.relationship} />
      {hasEmail ? (
        <>
          <Field id="parentPassword" label="Password for the parent" errors={errors.parentPassword} hint="At least 12 characters. Tell the parent yourself: it is not sent by email.">
            <input id="parentPassword" name="parentPassword" type="password" autoComplete="new-password" {...errorProps(errors, "parentPassword")} className={inputClass(!!errors.parentPassword)} />
          </Field>
          <Field id="parentConfirmPassword" label="Confirm the password" errors={errors.parentConfirmPassword}>
            <input id="parentConfirmPassword" name="parentConfirmPassword" type="password" autoComplete="new-password" {...errorProps(errors, "parentConfirmPassword")} className={inputClass(!!errors.parentConfirmPassword)} />
          </Field>
        </>
      ) : null}
    </>
  );
}

// On the student page: a parent who is not saved yet (name and phone; an email makes a sign-in account).
export function NewParentForm({ studentId }: { studentId: number }) {
  const [state, formAction] = useActionState<AdminFormState, FormData>(addNewParentAction, {});

  return (
    <form action={formAction} noValidate className="flex flex-col gap-5">
      <input type="hidden" name="studentId" value={studentId} />
      {state.message ? <Notice tone="error">{state.message}</Notice> : null}
      <div className="grid gap-x-6 gap-y-5 sm:grid-cols-2">
        <ParentFields errors={state.fieldErrors ?? {}} values={state.values ?? {}} />
      </div>
      <SubmitButton pendingLabel="Saving…">Save parent</SubmitButton>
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
