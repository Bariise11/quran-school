import type { MessageKind } from "@/generated/prisma/enums";

// The kinds of message a teacher can ask the AI to draft.
export const MESSAGE_KINDS = ["PROGRESS_UPDATE", "ABSENCE", "FALLING_BEHIND"] as const satisfies readonly MessageKind[];
