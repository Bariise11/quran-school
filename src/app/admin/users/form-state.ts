// What an admin form shows after it is sent. Passwords are never in it.
export type AdminFormState = {
  message?: string;
  fieldErrors?: Record<string, string[] | undefined>;
  // The text fields as they were typed, so a mistake does not mean starting over.
  values?: Record<string, string>;
};

// Shown on the next page after a successful change (the ?done= part of the address).
export const DONE_MESSAGES = {
  created: "The account was created. It is active now.",
  updated: "The details were saved.",
  approved: "The sign-up was approved. The person can sign in now.",
  rejected: "The sign-up was rejected.",
  suspended: "The account was suspended and the person was signed out.",
  removed: "The account was removed and the person was signed out.",
  reactivated: "The account was reactivated.",
} as const;
export type DoneKey = keyof typeof DONE_MESSAGES;
export const isDoneKey = (value: unknown): value is DoneKey => typeof value === "string" && Object.hasOwn(DONE_MESSAGES, value);
