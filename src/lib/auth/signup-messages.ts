// What EVERY valid sign-up answers, whether the email is new or already taken.
// Saying anything different would let a stranger find out who has an account.
// (Its own file so the sign-up form, which runs in the browser, can import it
// without pulling in the database code.)
export const SIGNUP_RECEIVED_MESSAGE =
  "Thank you. Your request has been received. An administrator must approve it before you can sign in.";
