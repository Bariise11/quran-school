-- Day 6: an agent run is written down BEFORE it calls the API (status RUNNING),
-- so the daily limit is counted correctly even when two runs start together.
-- This is its own migration because a new enum value can not be used in the
-- same transaction that adds it.
ALTER TYPE "agent_log_status" ADD VALUE 'RUNNING';
