"use client";

import { useActionState } from "react";
import { Choice, Field, Notice, errorProps, inputClass } from "../_components/form-ui";
import { SubmitButton } from "../_components/submit-button";
import type { AdminFormState } from "../admin/users/form-state";
import { editPlanItemAction } from "./actions";

export const REASON_OPTIONS = [
  { value: "NEXT_NEW", label: "Continues from the last new lesson" },
  { value: "REPEAT_WEAK", label: "Repeats a weak or incomplete lesson" },
  { value: "REVISE_OVERDUE", label: "Revises pages not revised for a while" },
  { value: "REVISE_RECENT", label: "Revises what was memorized recently" },
  { value: "FIX_MISTAKES", label: "Revises pages with many mistakes" },
] as const;

type Item = { id: number; planDate: string; lessonType: string; surahNumber: number; startAyah: number; endAyah: number; reason: string };

// Changing one line of a pending plan. The same rules as for the AI: the day must be a school day of
// the week and the ayahs must exist.
export function PlanItemEditForm({ item, days, surahs }: { item: Item; days: { iso: string; label: string }[]; surahs: { number: number; nameLatin: string; ayahCount: number }[] }) {
  const [state, formAction] = useActionState<AdminFormState, FormData>(editPlanItemAction, {});
  const errors = state.fieldErrors ?? {};
  const values = state.values ?? { planDate: item.planDate, lessonType: item.lessonType, surahNumber: String(item.surahNumber), startAyah: String(item.startAyah), endAyah: String(item.endAyah), reason: item.reason };
  const id = (name: string) => `${name}-${item.id}`;

  return (
    <form action={formAction} noValidate className="flex flex-col gap-4">
      <input type="hidden" name="itemId" value={item.id} />
      {state.message ? <Notice tone="error">{state.message}</Notice> : null}

      <Field id={id("planDate")} label="Day" errors={errors.planDate}>
        <select id={id("planDate")} name="planDate" key={values.planDate} defaultValue={values.planDate} {...errorProps(errors, "planDate")} className={inputClass(!!errors.planDate)}>
          {days.map((day) => (
            <option key={day.iso} value={day.iso}>
              {day.label}
            </option>
          ))}
        </select>
      </Field>

      <fieldset>
        <legend className="mb-1.5 text-sm font-medium">What is it?</legend>
        <div className="flex gap-1.5">
          <Choice name="lessonType" value="NEW" label="New lesson" defaultChecked={values.lessonType !== "REVISION"} />
          <Choice name="lessonType" value="REVISION" label="Revision" defaultChecked={values.lessonType === "REVISION"} />
        </div>
        {errors.lessonType ? <p className="mt-1.5 text-sm text-danger">{errors.lessonType.join(" ")}</p> : null}
      </fieldset>

      <Field id={id("surahNumber")} label="Surah" errors={errors.surahNumber}>
        <select id={id("surahNumber")} name="surahNumber" key={values.surahNumber} defaultValue={values.surahNumber} {...errorProps(errors, "surahNumber")} className={inputClass(!!errors.surahNumber)}>
          {surahs.map((surah) => (
            <option key={surah.number} value={surah.number}>
              {surah.number}. {surah.nameLatin} ({surah.ayahCount} ayahs)
            </option>
          ))}
        </select>
      </Field>

      <div className="grid grid-cols-2 gap-3">
        <Field id={id("startAyah")} label="From ayah" errors={errors.startAyah}>
          <input id={id("startAyah")} name="startAyah" type="text" inputMode="numeric" autoComplete="off" defaultValue={values.startAyah} {...errorProps(errors, "startAyah")} className={inputClass(!!errors.startAyah)} />
        </Field>
        <Field id={id("endAyah")} label="To ayah" errors={errors.endAyah}>
          <input id={id("endAyah")} name="endAyah" type="text" inputMode="numeric" autoComplete="off" defaultValue={values.endAyah} {...errorProps(errors, "endAyah")} className={inputClass(!!errors.endAyah)} />
        </Field>
      </div>

      <Field id={id("reason")} label="Why" errors={errors.reason}>
        <select id={id("reason")} name="reason" key={values.reason} defaultValue={values.reason} {...errorProps(errors, "reason")} className={inputClass(!!errors.reason)}>
          {REASON_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </Field>

      <SubmitButton pendingLabel="Saving…">Save changes</SubmitButton>
    </form>
  );
}
