import Link from "next/link";
import { logoutAction } from "../dashboard/actions";
import { LogoutButton } from "../dashboard/logout-button";

// The two things every signed-in person can do about their own account.
// They sit on the right of the green bar.
export function AccountActions() {
  return (
    <div className="flex items-center gap-1 sm:gap-2">
      <Link
        href="/account/password"
        className="flex h-10 items-center rounded-xl px-2 text-sm font-medium text-brand-foreground underline-offset-4 transition hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold"
      >
        Password
      </Link>
      <form action={logoutAction}>
        <LogoutButton />
      </form>
    </div>
  );
}
