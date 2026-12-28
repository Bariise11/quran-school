"use client";

import { useActionState } from "react";
import { Field, Notice, errorProps, inputClass } from "../../_components/form-ui";
import { SubmitButton } from "../../_components/submit-button";
import type { AdminFormState } from "../users/form-state";
import { assignTeacherAction, createClassAction, renameClassAction } from "./actions";

// One form for adding a class (no classId) and for renaming one (with classId).
export function ClassNameForm({ classId, name }: { classId?: number; name?: string }) {
  const [state, formAction] = useActionState<AdminFormState, FormData>(classId ? renameClassAction : createClassAction, {});
  const errors = state.fieldErrors ?? {};
  const values = state.values ?? { name: name ?? "" };

  return (
    <form action={formAction} noValidate className="flex flex-col gap-5">
      {classId ? <input type="hidden" name="classId" value={classId} /> : null}
      {state.message ? <Notice tone="error">{state.message}</Notice> : null}
      <Field id="name" label="Class name" errors={errors.name}>
        <input id="name" name="name" type="text" autoComplete="off" defaultValue={values.name} {...errorProps(errors, "name")} className={inputClass(!!errors.name)} />
      </Field>
      <SubmitButton pendingLabel="Saving…">{classId ? "Save name" : "Add class"}</SubmitButton>
    </form>
  );
}

export function AssignTeacherForm({ classId, teachers }: { classId: number; teachers: { id: number; fullName: string; email: string }[] }) {
  const [state, formAction] = useActionState<AdminFormState, FormData>(assignTeacherAction, {});
  const errors = state.fieldErrors ?? {};

  return (
    <form action={formAction} noValidate className="flex flex-col gap-4">
      <input type="hidden" name="classId" value={classId} />
      {state.message ? <Notice tone="error">{state.message}</Notice> : null}
      <Field id="teacherId" label="Teacher" errors={errors.teacherId} hint={teachers.length === 0 ? "There is no active teacher account yet. Approve or add one under Users." : undefined}>
        <select id="teacherId" name="teacherId" defaultValue="" {...errorProps(errors, "teacherId")} className={inputClass(!!errors.teacherId)}>
          <option value="">Choose a teacher</option>
          {teachers.map((teacher) => (
            <option key={teacher.id} value={teacher.id}>
              {teacher.fullName} ({teacher.email})
            </option>
          ))}
        </select>
      </Field>
      <Field id="role" label="Role in this class" errors={errors.role} hint="A class has one main teacher. Choosing a new main teacher makes the old one an assistant.">
        <select id="role" name="role" key={state.values?.role ?? "MAIN"} defaultValue={state.values?.role ?? "MAIN"} {...errorProps(errors, "role")} className={inputClass(!!errors.role)}>
          <option value="MAIN">Main teacher</option>
          <option value="ASSISTANT">Assistant</option>
        </select>
      </Field>
      <SubmitButton pendingLabel="Assigning…">Assign teacher</SubmitButton>
    </form>
  );
}
