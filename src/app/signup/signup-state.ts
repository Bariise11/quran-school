// What the sign-up form shows after it is sent. It never contains a password;
// the other fields are kept so a mistake does not mean typing everything again.
export type SignupFormState = {
  done?: boolean;
  message?: string;
  fieldErrors?: Record<string, string[] | undefined>;
  values: { name: string; email: string; phone: string; role: string };
};

export const initialSignupState: SignupFormState = { values: { name: "", email: "", phone: "", role: "" } };
