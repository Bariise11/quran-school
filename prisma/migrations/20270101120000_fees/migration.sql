-- Day 9, Part A: fees. Charges (what a student owes), payments (money received) and
-- allocations (which charges a payment paid). Money is whole cents (integers), in the
-- currency of school_settings (changed from USD to KES here).
--
-- The database itself keeps the money rules, not only the code:
--   - a payment can never be edited or deleted, only voided (with a reason, who and when);
--   - a payment's allocations can never be edited or deleted;
--   - a charge can never be edited or deleted, only cancelled (with a reason), and not
--     while recorded money is on it;
--   - the pieces of a payment add up to exactly the payment (checked at commit);
--   - the money recorded on a charge never goes above the charge (checked at commit,
--     with the charge row locked, so two payments at the same moment can not both fit).
-- The check rules are written by hand (Prisma 7 has no @@check). Nothing existing is
-- changed except the school's currency setting and one new empty column on students.

CREATE TYPE "fee_charge_kind" AS ENUM ('TUITION', 'OTHER');
CREATE TYPE "fee_charge_status" AS ENUM ('ACTIVE', 'CANCELLED');
CREATE TYPE "payment_method" AS ENUM ('CASH', 'BANK_TRANSFER', 'MOBILE_MONEY', 'OTHER');
CREATE TYPE "payment_status" AS ENUM ('RECORDED', 'VOIDED');

-- The school's currency is Kenyan shillings.
ALTER TABLE "school_settings" ALTER COLUMN "currency" SET DEFAULT 'KES';
UPDATE "school_settings" SET "currency" = 'KES' WHERE "id" = 1 AND "currency" = 'USD';

-- The monthly fee of a student, in cents. Empty = not set.
ALTER TABLE "students" ADD COLUMN "monthly_fee_cents" INTEGER;
ALTER TABLE "students" ADD CONSTRAINT "students_monthly_fee_range"
    CHECK ("monthly_fee_cents" IS NULL OR ("monthly_fee_cents" > 0 AND "monthly_fee_cents" <= 1000000000));

-- ---------- charges ----------

CREATE TABLE "fee_charges" (
    "id" SERIAL NOT NULL,
    "student_id" INTEGER NOT NULL,
    "kind" "fee_charge_kind" NOT NULL DEFAULT 'TUITION',
    "label" TEXT NOT NULL,
    "period_start" DATE,
    "amount_cents" INTEGER NOT NULL,
    "due_on" DATE NOT NULL,
    "status" "fee_charge_status" NOT NULL DEFAULT 'ACTIVE',
    "cancelled_at" TIMESTAMPTZ(3),
    "cancelled_by" INTEGER,
    "cancel_reason" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" INTEGER NOT NULL,

    CONSTRAINT "fee_charges_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "fee_charges_amount_range" CHECK ("amount_cents" > 0 AND "amount_cents" <= 1000000000),
    CONSTRAINT "fee_charges_label_not_blank" CHECK (btrim("label") <> ''),
    -- A tuition charge belongs to one month: its period is the first day of that month.
    CONSTRAINT "fee_charges_tuition_period" CHECK ("kind" <> 'TUITION' OR ("period_start" IS NOT NULL AND EXTRACT(DAY FROM "period_start") = 1)),
    -- A cancelled charge says why, who and when; an active one has none of these.
    CONSTRAINT "fee_charges_cancel_consistent" CHECK (
        ("status" = 'ACTIVE' AND "cancelled_at" IS NULL AND "cancelled_by" IS NULL AND "cancel_reason" IS NULL)
        OR ("status" = 'CANCELLED' AND "cancelled_at" IS NOT NULL AND "cancelled_by" IS NOT NULL AND btrim("cancel_reason") <> '')
    )
);

CREATE INDEX "fee_charges_student_id_idx" ON "fee_charges"("student_id");
CREATE INDEX "fee_charges_period_start_idx" ON "fee_charges"("period_start");
CREATE INDEX "fee_charges_created_by_idx" ON "fee_charges"("created_by");
CREATE INDEX "fee_charges_cancelled_by_idx" ON "fee_charges"("cancelled_by");

-- One tuition charge per student per month (a cancelled one does not count).
CREATE UNIQUE INDEX "fee_charges_one_tuition_per_month" ON "fee_charges"("student_id", "period_start") WHERE "kind" = 'TUITION' AND "status" = 'ACTIVE';

ALTER TABLE "fee_charges" ADD CONSTRAINT "fee_charges_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "students"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "fee_charges" ADD CONSTRAINT "fee_charges_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "fee_charges" ADD CONSTRAINT "fee_charges_cancelled_by_fkey" FOREIGN KEY ("cancelled_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------- payments ----------

-- Receipt numbers come from one counter, so two payments can never share one, even when
-- they are recorded at the same moment. A rolled-back payment can leave a gap, never a repeat.
-- The prefix is the receipt prefix in school_settings; the number is padded, never cut.
CREATE SEQUENCE "receipt_no_seq";

CREATE FUNCTION "next_receipt_no"() RETURNS TEXT
    LANGUAGE sql
    AS $$
    SELECT coalesce((SELECT "receipt_prefix" FROM "school_settings" WHERE "id" = 1), 'R')
        || '-' || to_char(now() AT TIME ZONE 'UTC', 'YYYY') || '-'
        || repeat('0', greatest(0, 6 - length(n::text))) || n::text
    FROM (SELECT nextval('receipt_no_seq') AS n) AS counter
$$;

CREATE TABLE "payments" (
    "id" SERIAL NOT NULL,
    "receipt_no" TEXT NOT NULL DEFAULT next_receipt_no(),
    "amount_cents" INTEGER NOT NULL,
    "paid_on" DATE NOT NULL,
    "method" "payment_method" NOT NULL,
    "reference" TEXT,
    "payer_name" TEXT NOT NULL,
    "status" "payment_status" NOT NULL DEFAULT 'RECORDED',
    "voided_at" TIMESTAMPTZ(3),
    "voided_by" INTEGER,
    "void_reason" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" INTEGER NOT NULL,

    CONSTRAINT "payments_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "payments_amount_range" CHECK ("amount_cents" > 0 AND "amount_cents" <= 1000000000),
    CONSTRAINT "payments_payer_not_blank" CHECK (btrim("payer_name") <> ''),
    CONSTRAINT "payments_reference_not_blank" CHECK ("reference" IS NULL OR btrim("reference") <> ''),
    CONSTRAINT "payments_paid_on_sane" CHECK ("paid_on" >= DATE '2000-01-01'),
    -- A voided payment says why, who and when; a recorded one has none of these.
    CONSTRAINT "payments_void_consistent" CHECK (
        ("status" = 'RECORDED' AND "voided_at" IS NULL AND "voided_by" IS NULL AND "void_reason" IS NULL)
        OR ("status" = 'VOIDED' AND "voided_at" IS NOT NULL AND "voided_by" IS NOT NULL AND btrim("void_reason") <> '')
    )
);

CREATE UNIQUE INDEX "payments_receipt_no_key" ON "payments"("receipt_no");
CREATE INDEX "payments_paid_on_idx" ON "payments"("paid_on");
CREATE INDEX "payments_created_by_idx" ON "payments"("created_by");
CREATE INDEX "payments_voided_by_idx" ON "payments"("voided_by");

ALTER TABLE "payments" ADD CONSTRAINT "payments_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "payments" ADD CONSTRAINT "payments_voided_by_fkey" FOREIGN KEY ("voided_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------- allocations ----------

CREATE TABLE "payment_allocations" (
    "payment_id" INTEGER NOT NULL,
    "charge_id" INTEGER NOT NULL,
    "amount_cents" INTEGER NOT NULL,

    CONSTRAINT "payment_allocations_pkey" PRIMARY KEY ("payment_id", "charge_id"),
    CONSTRAINT "payment_allocations_amount_range" CHECK ("amount_cents" > 0 AND "amount_cents" <= 1000000000)
);

CREATE INDEX "payment_allocations_charge_id_idx" ON "payment_allocations"("charge_id");

ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_charge_id_fkey" FOREIGN KEY ("charge_id") REFERENCES "fee_charges"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------- the rules the database keeps ----------

-- A payment can only change from RECORDED to VOIDED, and nothing else about it may change. It can not be deleted.
CREATE FUNCTION "payments_guard"() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'payments_immutable: a payment can not be deleted, void it instead';
    END IF;
    IF OLD."status" = 'RECORDED' AND NEW."status" = 'VOIDED'
        AND NEW."id" = OLD."id" AND NEW."receipt_no" = OLD."receipt_no" AND NEW."amount_cents" = OLD."amount_cents"
        AND NEW."paid_on" = OLD."paid_on" AND NEW."method" = OLD."method" AND NEW."reference" IS NOT DISTINCT FROM OLD."reference"
        AND NEW."payer_name" = OLD."payer_name" AND NEW."created_at" = OLD."created_at" AND NEW."created_by" = OLD."created_by" THEN
        RETURN NEW;
    END IF;
    RAISE EXCEPTION 'payments_immutable: a payment can only be voided, never edited';
END
$$;
CREATE TRIGGER "payments_guard" BEFORE UPDATE OR DELETE ON "payments" FOR EACH ROW EXECUTE FUNCTION "payments_guard"();

CREATE FUNCTION "payment_allocations_guard"() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    RAISE EXCEPTION 'payment_allocations_immutable: an allocation can not be edited or deleted';
END
$$;
CREATE TRIGGER "payment_allocations_guard" BEFORE UPDATE OR DELETE ON "payment_allocations" FOR EACH ROW EXECUTE FUNCTION "payment_allocations_guard"();

-- A charge can only change from ACTIVE to CANCELLED, and not while recorded money is on it. It can not be deleted.
CREATE FUNCTION "fee_charges_guard"() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'fee_charges_immutable: a charge can not be deleted, cancel it instead';
    END IF;
    IF OLD."status" = 'ACTIVE' AND NEW."status" = 'CANCELLED'
        AND NEW."id" = OLD."id" AND NEW."student_id" = OLD."student_id" AND NEW."kind" = OLD."kind" AND NEW."label" = OLD."label"
        AND NEW."period_start" IS NOT DISTINCT FROM OLD."period_start" AND NEW."amount_cents" = OLD."amount_cents"
        AND NEW."due_on" = OLD."due_on" AND NEW."created_at" = OLD."created_at" AND NEW."created_by" = OLD."created_by" THEN
        IF EXISTS (
            SELECT 1 FROM "payment_allocations" a JOIN "payments" p ON p."id" = a."payment_id"
            WHERE a."charge_id" = OLD."id" AND p."status" = 'RECORDED'
        ) THEN
            RAISE EXCEPTION 'fee_charges_paid: a charge with recorded payments can not be cancelled, void those payments first';
        END IF;
        RETURN NEW;
    END IF;
    RAISE EXCEPTION 'fee_charges_immutable: a charge can only be cancelled, never edited';
END
$$;
CREATE TRIGGER "fee_charges_guard" BEFORE UPDATE OR DELETE ON "fee_charges" FOR EACH ROW EXECUTE FUNCTION "fee_charges_guard"();

-- At commit: the pieces of a payment add up to exactly the payment. (A payment with no pieces fails too.)
CREATE FUNCTION "check_payment_total"() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
    v_payment_id INTEGER;
    v_total BIGINT;
    v_pieces BIGINT;
BEGIN
    IF TG_TABLE_NAME = 'payments' THEN v_payment_id := NEW."id"; ELSE v_payment_id := NEW."payment_id"; END IF;
    SELECT "amount_cents" INTO v_total FROM "payments" WHERE "id" = v_payment_id;
    SELECT coalesce(sum("amount_cents"), 0) INTO v_pieces FROM "payment_allocations" WHERE "payment_id" = v_payment_id;
    IF v_pieces <> v_total THEN
        RAISE EXCEPTION 'payment_allocations_total: the pieces of payment % add up to % but the payment is %', v_payment_id, v_pieces, v_total;
    END IF;
    RETURN NULL;
END
$$;
CREATE CONSTRAINT TRIGGER "payments_total_check" AFTER INSERT ON "payments" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "check_payment_total"();
CREATE CONSTRAINT TRIGGER "allocations_total_check" AFTER INSERT ON "payment_allocations" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "check_payment_total"();

-- At commit: the money recorded on a charge is not above the charge, and the charge is active. The charge row is
-- locked first, so a second payment for the same charge waits until the first is committed and then sees it.
CREATE FUNCTION "check_charge_not_overpaid"() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
    v_amount BIGINT;
    v_status "fee_charge_status";
    v_paid BIGINT;
BEGIN
    SELECT "amount_cents", "status" INTO v_amount, v_status FROM "fee_charges" WHERE "id" = NEW."charge_id" FOR UPDATE;
    IF v_status <> 'ACTIVE' THEN
        RAISE EXCEPTION 'payment_allocations_charge_cancelled: charge % is cancelled', NEW."charge_id";
    END IF;
    SELECT coalesce(sum(a."amount_cents"), 0) INTO v_paid
    FROM "payment_allocations" a JOIN "payments" p ON p."id" = a."payment_id"
    WHERE a."charge_id" = NEW."charge_id" AND p."status" = 'RECORDED';
    IF v_paid > v_amount THEN
        RAISE EXCEPTION 'payment_allocations_charge_total: charge % is % but % is recorded on it', NEW."charge_id", v_amount, v_paid;
    END IF;
    RETURN NULL;
END
$$;
CREATE CONSTRAINT TRIGGER "allocations_charge_check" AFTER INSERT ON "payment_allocations" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "check_charge_not_overpaid"();
