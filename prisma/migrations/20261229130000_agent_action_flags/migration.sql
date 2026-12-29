-- Day 7: checking a student for flags is its own kind of run in agent_logs.
-- This is its own migration because a new enum value can not be used in the
-- same transaction that adds it.
ALTER TYPE "agent_action" ADD VALUE 'GENERATE_FLAGS';
