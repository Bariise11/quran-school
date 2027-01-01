import type { ComponentType } from "react";
import type { Role } from "@/generated/prisma/enums";
import { BookIcon, FlagIcon, GraduationIcon, HomeIcon, SmileIcon, UsersIcon, WalletIcon } from "./icons";

// The menu each kind of person sees. It only hides links; what a person may
// really open is decided on the server, on every page and action.
// (tests/nav.test.tsx checks that every link here leads to a real page.)
export type NavItem = { href: string; label: string; icon: ComponentType<{ className?: string }> };

export const NAV: Record<Role, readonly NavItem[]> = {
  ADMIN: [
    { href: "/dashboard", label: "Dashboard", icon: HomeIcon },
    { href: "/admin/students", label: "Students", icon: GraduationIcon },
    { href: "/admin/classes", label: "Classes", icon: BookIcon },
    { href: "/admin/finance", label: "Finance", icon: WalletIcon },
    { href: "/admin/users", label: "Users", icon: UsersIcon },
  ],
  TEACHER: [
    { href: "/dashboard", label: "Dashboard", icon: HomeIcon },
    { href: "/teacher/classes", label: "My classes", icon: BookIcon },
    { href: "/teacher/flags", label: "Flags", icon: FlagIcon },
  ],
  PARENT: [
    { href: "/dashboard", label: "Dashboard", icon: HomeIcon },
    { href: "/parent/children", label: "My children", icon: SmileIcon },
  ],
};
