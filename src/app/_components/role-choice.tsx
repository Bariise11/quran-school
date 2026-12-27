// The "I am a / Role" choice as big radio cards. Used by the sign-up form and the
// admin's "Add a user" form. Radio buttons are used (not a dropdown) because a
// form is reset after every submit, and a dropdown would fall back to its first
// option, losing the choice after a validation error; a radio keeps it.
export type RoleOption = { value: string; label: string; hint?: string };

export function RoleChoice({ legend, options, selected, errors, columns = "grid-cols-2" }: { legend: string; options: readonly RoleOption[]; selected?: string; errors?: string[]; columns?: string }) {
  return (
    <fieldset>
      <legend className="mb-1.5 block text-sm font-medium">{legend}</legend>
      <div className={`grid gap-3 ${columns}`}>
        {options.map((option) => (
          <label key={option.value} className="relative cursor-pointer">
            <input type="radio" name="role" value={option.value} defaultChecked={selected === option.value} className="peer sr-only" />
            <span className="flex h-full flex-col rounded-xl border border-field bg-surface px-4 py-3 transition peer-checked:border-primary peer-checked:ring-2 peer-checked:ring-primary peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ring">
              <span className="font-medium">{option.label}</span>
              {option.hint ? <span className="text-sm text-muted">{option.hint}</span> : null}
            </span>
          </label>
        ))}
      </div>
      {errors ? <p className="mt-1.5 text-sm text-danger">{errors.join(" ")}</p> : null}
    </fieldset>
  );
}
