"use client";

import { useActionState, useState } from "react";
import { Choice, Field, Notice, errorProps, inputClass } from "../_components/form-ui";
import { SubmitButton } from "../_components/submit-button";
import type { AdminFormState } from "../admin/users/form-state";
import { recordLessonAction, saveAttendanceAction } from "./actions";

const ATTENDANCE_CHOICES = [
  { value: "PRESENT", label: "Present", on: "border-primary bg-primary text-primary-foreground" },
  { value: "LATE", label: "Late", on: "border-gold bg-gold text-brand" },
  { value: "ABSENT", label: "Absent", on: "border-danger bg-danger text-background" },
  { value: "EXCUSED", label: "Excused", on: "border-muted bg-muted text-surface" },
] as const;
type AttendanceValue = (typeof ATTENDANCE_CHOICES)[number]["value"];

// One card per student with four large buttons, one tap each. Students nobody has marked yet start as
// Present; nothing is saved until the teacher presses Save. The counts at the bottom update as you tap.
export function AttendanceForm({ classId, date, students }: { classId: number; date: string; students: { id: number; fullName: string; current: string | null }[] }) {
  const [state, formAction] = useActionState<AdminFormState, FormData>(saveAttendanceAction, {});
  const errors = state.fieldErrors ?? {};
  const [values, setValues] = useState<Record<number, AttendanceValue>>(() => Object.fromEntries(students.map((s) => [s.id, (ATTENDANCE_CHOICES.find((c) => c.value === s.current)?.value ?? "PRESENT") as AttendanceValue])));
  const count = (value: AttendanceValue) => Object.values(values).filter((v) => v === value).length;

  return (
    <form action={formAction} noValidate className="flex flex-col gap-4">
      <input type="hidden" name="classId" value={classId} />
      <input type="hidden" name="date" value={date} />
      {state.message ? <Notice tone="error">{state.message}</Notice> : null}
      {errors.date ? <Notice tone="error">{errors.date.join(" ")}</Notice> : null}

      <ul className="grid gap-3 lg:grid-cols-2">
        {students.map((student) => (
          <li key={student.id} className="rounded-xl border border-line bg-surface p-4">
            <fieldset className="min-w-0">
              <legend className="mb-2.5 text-base font-medium break-words">{student.fullName}</legend>
              <div className="grid grid-cols-4 gap-2">
                {ATTENDANCE_CHOICES.map((choice) => (
                  <label key={choice.value} className="min-w-0">
                    <input type="radio" name={`status_${student.id}`} value={choice.value} checked={values[student.id] === choice.value} onChange={() => setValues((all) => ({ ...all, [student.id]: choice.value }))} className="peer sr-only" />
                    <span className={`flex h-14 cursor-pointer items-center justify-center rounded-xl border px-1 text-center text-sm font-semibold transition peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ring ${values[student.id] === choice.value ? choice.on : "border-field bg-surface text-foreground hover:bg-line/50"}`}>{choice.label}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          </li>
        ))}
      </ul>

      {/* The save bar stays at the bottom of the screen while the list scrolls. */}
      <div className="sticky bottom-3 z-10 flex flex-wrap items-center gap-3 rounded-xl border border-line bg-surface/95 p-3 shadow-md backdrop-blur">
        <p className="min-w-0 flex-1 text-sm" aria-live="polite">
          <span className="font-semibold">Present {count("PRESENT")}</span> · Late {count("LATE")} · Absent {count("ABSENT")} · Excused {count("EXCUSED")}
        </p>
        <button type="button" onClick={() => setValues(Object.fromEntries(students.map((s) => [s.id, "PRESENT" as const])))} className="h-12 rounded-lg border border-field px-4 text-sm font-semibold hover:bg-line/50 focus-visible:outline-2 focus-visible:outline-ring">
          Everyone present
        </button>
        <div className="w-full sm:w-48">
          <SubmitButton pendingLabel="Saving…">Save attendance</SubmitButton>
        </div>
      </div>
    </form>
  );
}

const MISTAKE_FIELDS = [
  { name: "forgotten", label: "Forgotten" },
  { name: "tajweed", label: "Tajweed" },
  { name: "pronunciation", label: "Pronunciation" },
  { name: "skipped", label: "Skipped" },
] as const;

type Surah = { number: number; nameLatin: string; ayahCount: number };

// Recording a lesson takes: one tap for the type, the surah and ayahs, one tap
// for the result. The surah and first ayah start where the last new lesson ended.
export function LessonForm({ studentId, today, surahs, start }: { studentId: number; today: string; surahs: Surah[]; start: { surahNumber: number; startAyah: number } | null }) {
  const [state, formAction] = useActionState<AdminFormState, FormData>(recordLessonAction, {});
  const errors = state.fieldErrors ?? {};
  const values = state.values ?? {
    lessonDate: today,
    surahNumber: start ? String(start.surahNumber) : "",
    startAyah: start ? String(start.startAyah) : "",
    endAyah: "",
    lessonType: "NEW",
    status: "",
    forgotten: "",
    tajweed: "",
    pronunciation: "",
    skipped: "",
  };
  const hasMistakes = MISTAKE_FIELDS.some((field) => values[field.name] || errors[field.name]);

  return (
    <form action={formAction} noValidate className="flex flex-col gap-5">
      <input type="hidden" name="studentId" value={studentId} />
      {state.message ? <Notice tone="error">{state.message}</Notice> : null}

      <fieldset>
        <legend className="mb-1.5 text-sm font-medium">What was it?</legend>
        <div className="flex gap-1.5">
          <Choice name="lessonType" value="NEW" label="New lesson" defaultChecked={values.lessonType !== "REVISION"} />
          <Choice name="lessonType" value="REVISION" label="Revision" defaultChecked={values.lessonType === "REVISION"} />
        </div>
        {errors.lessonType ? <p className="mt-1.5 text-sm text-danger">{errors.lessonType.join(" ")}</p> : null}
      </fieldset>

      <Field id="surahNumber" label="Surah" errors={errors.surahNumber}>
        {/* The form is cleared after it is sent; the key makes the choice come back after a mistake. */}
        <select id="surahNumber" name="surahNumber" key={values.surahNumber} defaultValue={values.surahNumber} {...errorProps(errors, "surahNumber")} className={inputClass(!!errors.surahNumber)}>
          <option value="">Choose a surah</option>
          {surahs.map((surah) => (
            <option key={surah.number} value={surah.number}>
              {surah.number}. {surah.nameLatin} ({surah.ayahCount} ayahs)
            </option>
          ))}
        </select>
      </Field>

      <div className="grid grid-cols-2 gap-3">
        <Field id="startAyah" label="From ayah" errors={errors.startAyah}>
          <input id="startAyah" name="startAyah" type="text" inputMode="numeric" autoComplete="off" defaultValue={values.startAyah} {...errorProps(errors, "startAyah")} className={inputClass(!!errors.startAyah)} />
        </Field>
        <Field id="endAyah" label="To ayah" errors={errors.endAyah}>
          <input id="endAyah" name="endAyah" type="text" inputMode="numeric" autoComplete="off" defaultValue={values.endAyah} {...errorProps(errors, "endAyah")} className={inputClass(!!errors.endAyah)} />
        </Field>
      </div>

      <fieldset>
        <legend className="mb-1.5 text-sm font-medium">Result</legend>
        <div className="flex gap-1.5">
          <Choice name="status" value="PASSED" label="Passed" defaultChecked={values.status === "PASSED"} />
          <Choice name="status" value="INCOMPLETE" label="Incomplete" defaultChecked={values.status === "INCOMPLETE"} />
          <Choice name="status" value="WEAK" label="Weak" defaultChecked={values.status === "WEAK"} />
        </div>
        {errors.status ? <p className="mt-1.5 text-sm text-danger">{errors.status.join(" ")}</p> : null}
      </fieldset>

      <details open={hasMistakes} className="rounded-xl border border-line">
        <summary className="flex h-12 cursor-pointer items-center px-4 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-ring">Mistakes (optional)</summary>
        <div className="flex flex-col gap-4 p-4 pt-2">
          <p className="text-sm text-muted">Write the ayah numbers where the student made each kind of mistake, separated by commas.</p>
          {MISTAKE_FIELDS.map((field) => (
            <Field key={field.name} id={field.name} label={field.label} errors={errors[field.name]}>
              <input id={field.name} name={field.name} type="text" inputMode="numeric" autoComplete="off" placeholder="for example 3, 7" defaultValue={values[field.name]} {...errorProps(errors, field.name)} className={inputClass(!!errors[field.name])} />
            </Field>
          ))}
        </div>
      </details>

      <Field id="lessonDate" label="Date" errors={errors.lessonDate}>
        <input id="lessonDate" name="lessonDate" type="date" max={today} defaultValue={values.lessonDate} {...errorProps(errors, "lessonDate")} className={inputClass(!!errors.lessonDate)} />
      </Field>

      <SubmitButton pendingLabel="Saving…">Save lesson</SubmitButton>
    </form>
  );
}
