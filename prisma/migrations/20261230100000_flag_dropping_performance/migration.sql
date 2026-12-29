-- Day 5: ratings make a new kind of flag possible (performance is dropping).
-- This is its own migration because a new enum value can not be used in the
-- same transaction that adds it.
ALTER TYPE "flag_kind" ADD VALUE 'DROPPING_PERFORMANCE';
