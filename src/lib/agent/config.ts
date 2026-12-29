// Settings and limits of the AI agent. The API key comes only from the
// environment (ANTHROPIC_API_KEY) and is read only here, on the server.

export const DEFAULT_MODEL = "claude-haiku-4-5-20251001"; // the cheapest current model
export const DEFAULT_MAX_RUNS_PER_DAY = 30;

export const LIMITS = {
  maxTurns: 8, // calls to the API in one run
  maxSubmitAttempts: 3, // how many times the agent may hand in a plan that fails the checks
  maxTokensPerCall: 2000, // a plan is small; this also caps the cost of one call
  requestTimeoutMs: 30_000, // one call
  totalTimeoutMs: 90_000, // the whole run
  staleRunMinutes: 5, // a run still "running" after this long is treated as abandoned
  runWindowHours: 24, // "per day" is counted over the last 24 hours
} as const;

export type AgentConfig = { apiKey: string; model: string; maxRunsPerDay: number };

// null means the agent is not set up (no key, or the placeholder from .env.example).
export function readAgentConfig(env: Record<string, string | undefined> = process.env): AgentConfig | null {
  const apiKey = env.ANTHROPIC_API_KEY?.trim();
  if (!apiKey || apiKey === "CHANGE_ME") return null;
  const cap = Number(env.AGENT_MAX_RUNS_PER_DAY);
  return {
    apiKey,
    model: env.AGENT_MODEL?.trim() || DEFAULT_MODEL,
    maxRunsPerDay: Number.isInteger(cap) && cap > 0 ? cap : DEFAULT_MAX_RUNS_PER_DAY,
  };
}
