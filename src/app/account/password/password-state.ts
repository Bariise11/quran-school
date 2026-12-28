// What the "change password" form shows after it is sent. It never holds a password.
export type PasswordFormState = {
  done?: boolean;
  otherSessionsEnded?: number;
  message?: string;
  fieldErrors?: Record<string, string[] | undefined>;
};
