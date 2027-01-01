"use client";

import type { ReactNode } from "react";
import { useSyncExternalStore } from "react";
import { inputClass } from "../../_components/form-ui";

// The two small interactive parts of the Students list. Everything else is
// plain server-rendered HTML, so the list, the search and the sorting also
// work without JavaScript.

// A filter dropdown that applies as soon as a choice is made. Without JavaScript the
// "Show" button next to the filters does the same.
export function FilterSelect({ id, name, label, defaultValue, children }: { id: string; name: string; label: string; defaultValue: string; children: ReactNode }) {
  return (
    <div className="min-w-32 flex-1 sm:flex-none">
      <label htmlFor={id} className="mb-1.5 block text-xs font-medium text-muted">
        {label}
      </label>
      <select id={id} name={name} defaultValue={defaultValue} onChange={(event) => event.currentTarget.form?.requestSubmit()} className={`${inputClass(false)} sm:w-40`}>
        {children}
      </select>
    </div>
  );
}

// "Columns": choose which columns of the table are shown. The choice is kept in
// this browser only (it is a personal view setting, not school data). The name
// column can not be hidden.
const COLUMNS = [
  { id: "admission", label: "Admission no." },
  { id: "program", label: "Program" },
  { id: "class", label: "Class" },
  { id: "guardian", label: "Guardians" },
  { id: "enrolled", label: "Enrolled on" },
  { id: "status", label: "Status" },
] as const;

const KEY = "students-table-hidden-columns";
const listeners = new Set<() => void>();

const read = () => {
  try {
    return localStorage.getItem(KEY) ?? "";
  } catch {
    return ""; // storage can be blocked (private window): every column stays shown
  }
};
const subscribe = (onChange: () => void) => {
  listeners.add(onChange);
  window.addEventListener("storage", onChange);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener("storage", onChange);
  };
};
const hiddenFrom = (raw: string) => COLUMNS.map((column) => column.id).filter((id) => raw.split(",").includes(id));

export function ColumnsMenu() {
  const raw = useSyncExternalStore(subscribe, read, () => "");
  const hidden = hiddenFrom(raw);

  const toggle = (id: string) => {
    const next = hidden.includes(id as (typeof hidden)[number]) ? hidden.filter((item) => item !== id) : [...hidden, id];
    try {
      localStorage.setItem(KEY, next.join(","));
    } catch {
      // not saved: the change still applies until the page is reloaded
    }
    listeners.forEach((listener) => listener());
  };

  return (
    <>
      {/* Hides the chosen columns (every header and cell of a column carries its data-col). */}
      <style>{hidden.map((id) => `[data-col="${id}"]{display:none}`).join("")}</style>
      <details className="relative hidden md:block">
        <summary className="flex h-10 cursor-pointer list-none items-center gap-2 rounded-lg border border-field bg-surface px-3 text-sm font-medium transition hover:bg-line/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
          <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true" className="size-4">
            <rect x="2.5" y="3.5" width="15" height="13" rx="1.5" />
            <path d="M8 3.5v13M13 3.5v13" />
          </svg>
          Columns
        </summary>
        <fieldset className="absolute right-0 z-20 mt-2 w-56 rounded-xl border border-line bg-surface p-3 shadow-lg">
          <legend className="sr-only">Columns to show</legend>
          <p className="mb-2 px-1 text-xs font-medium text-muted">Columns to show</p>
          {COLUMNS.map((column) => (
            <label key={column.id} className="flex h-10 cursor-pointer items-center gap-3 rounded-lg px-2 text-sm hover:bg-line/50">
              <input type="checkbox" checked={!hidden.includes(column.id)} onChange={() => toggle(column.id)} className="size-4 accent-primary" />
              {column.label}
            </label>
          ))}
        </fieldset>
      </details>
    </>
  );
}
