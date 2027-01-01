import type { GuardianRelationship } from "@/generated/prisma/enums";
import type { GENDERS, PROGRAMS } from "./validation";

// The words shown for the fixed choices. One place, so a list, a badge and a form say the same thing.

export const GENDER_LABELS: Record<(typeof GENDERS)[number], string> = { MALE: "Male", FEMALE: "Female" };

export const PROGRAM_LABELS: Record<(typeof PROGRAMS)[number], string> = {
  QAIDA: "Qaida",
  NAZRAH: "Nazrah",
  HIFZ: "Hifz",
  TAJWEED: "Tajweed",
  MURAJAAH: "Murajaah",
};

export const RELATIONSHIP_LABELS: Record<GuardianRelationship, string> = { MOTHER: "Mother", FATHER: "Father", GUARDIAN: "Guardian", OTHER: "Other" };
