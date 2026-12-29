// Rules for messages to parents. A message is written with two placeholders:
//   {student_name}  {parent_name}
// Our server fills them in AFTER a teacher approved the message, so the AI never sees a name.

export const PLACEHOLDERS = ["{student_name}", "{parent_name}"] as const;

export const MESSAGE_LIMITS = { aiMin: 40, aiMax: 700, teacherMax: 1000 } as const;

export const MESSAGE_KIND_LABEL = { PROGRESS_UPDATE: "Progress update", ABSENCE: "Absence", FALLING_BEHIND: "Falling behind" } as const;

// Every {...} in the text must be one of the two placeholders; a stray or misspelled one
// would be shown to the parent as it is.
export function checkPlaceholders(body: string): string | null {
  const braces = body.match(/[{}]/g) ?? [];
  const tokens = body.match(/\{[^{}]*\}/g) ?? [];
  if (braces.length !== tokens.length * 2) return "The message has a stray { or }. Only {student_name} and {parent_name} may be used.";
  const unknown = tokens.find((token) => !(PLACEHOLDERS as readonly string[]).includes(token));
  return unknown ? `${unknown} is not a known placeholder. Only {student_name} and {parent_name} may be used.` : null;
}

// What a message written by the AI must satisfy before it can be saved as a draft.
// `allowedNumbers` are the numbers in this student's computed facts: the message may
// quote those and no others, so it can not invent a statistic.
export function checkAgentMessage(body: string, allowedNumbers: Set<number>): string[] {
  const problems: string[] = [];
  const text = body.trim();
  if (text.length < MESSAGE_LIMITS.aiMin) problems.push(`The message is too short (at least ${MESSAGE_LIMITS.aiMin} characters).`);
  if (text.length > MESSAGE_LIMITS.aiMax) problems.push(`The message is too long (at most ${MESSAGE_LIMITS.aiMax} characters).`);

  const placeholderProblem = checkPlaceholders(text);
  if (placeholderProblem) problems.push(placeholderProblem);
  else if (!text.includes("{student_name}")) problems.push("The message must name the child with {student_name}.");

  if (/@|:\/\/|www\./i.test(text)) problems.push("The message must not contain an email address or a web address.");
  if (/[<>]/.test(text)) problems.push("The message must be plain text.");
  // Anything that looks like a phone number: seven or more digits, with spaces or dashes allowed between them.
  if (/(?:\+?\d[\s().-]?){7,}/.test(text)) problems.push("The message must not contain a phone number or any long number.");
  // The AI writes in English only. This also keeps it from writing any Quran text.
  if (/[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/.test(text)) problems.push("The message must be in English: no Arabic or other scripts.");

  // Every number in the text must be one of this student's recorded numbers.
  const invented = [...text.matchAll(/\d+(?:\.\d+)?/g)].map((m) => Number(m[0])).filter((n) => !allowedNumbers.has(n));
  if (invented.length > 0) problems.push(`The number ${[...new Set(invented)].slice(0, 3).join(", ")} is not one of this student's recorded numbers.`);
  return problems;
}

// What a teacher may save when editing a draft. The teacher is trusted with the wording;
// only the placeholders and the length are checked.
export function checkTeacherMessage(body: string): string | null {
  const text = body.trim();
  if (text.length === 0) return "The message can not be empty.";
  if (text.length > MESSAGE_LIMITS.teacherMax) return `The message is too long (at most ${MESSAGE_LIMITS.teacherMax} characters).`;
  return checkPlaceholders(text);
}

// The text a parent reads: the placeholders replaced by the real names.
export function renderMessage(body: string, names: { studentName: string; parentName: string }): string {
  // One pass, with a function as the replacement: a name containing $& or $1, or even {parent_name}, is shown as typed.
  return body.replace(/\{(student_name|parent_name)\}/g, (_match, key: string) => (key === "student_name" ? names.studentName : names.parentName));
}
