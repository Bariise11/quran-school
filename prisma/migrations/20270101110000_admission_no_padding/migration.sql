-- Fix for the admission number: lpad() CUTS a number that is longer than the width,
-- so from the 1,000th student on (1000 became "100") two students got the same number.
-- Numbers are now padded with zeros only when they are shorter than 3 digits, and never cut.
CREATE OR REPLACE FUNCTION "next_admission_no"() RETURNS TEXT
    LANGUAGE sql
    AS $$
    SELECT 'QSA-' || to_char(now() AT TIME ZONE 'UTC', 'YYYY') || '-'
        || repeat('0', greatest(0, 3 - length(n::text))) || n::text
    FROM (SELECT nextval('admission_no_seq') AS n) AS counter
$$;
