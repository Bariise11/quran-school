import { headers } from "next/headers";
import type { AdminResult } from "@/lib/admin-tx";
import { getClientIp } from "@/lib/client-ip";
import type { AdminFormState } from "./admin/users/form-state";

// Small helpers shared by every administrator Server Action file.

export const clientIp = async () => getClientIp(await headers(), process.env.TRUST_PROXY_HEADERS === "true");

// Turns a refusal from the core code into what the form shows.
export function failure(result: Extract<AdminResult, { ok: false }>, values?: Record<string, string>): AdminFormState {
  return result.reason === "invalid_input" ? { fieldErrors: result.fieldErrors, values } : { message: result.message, values };
}
