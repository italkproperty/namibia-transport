/*
 * Everything this database needs, in one block.
 *
 * Paste the whole thing into the Supabase SQL editor and run it. It is
 * cumulative and idempotent: it contains every hand-applied change to date,
 * running it twice does nothing the second time, and running it against a
 * database that already has some of the changes applies only the rest.
 *
 * The whole script is one transaction, so if anything fails the database is
 * left exactly as it was.
 *
 * Keep this file as the single thing to run. When a new change is needed, add
 * it to the bottom rather than starting another file — an operator should
 * never have to work out which of several scripts they are missing.
 */
BEGIN;

/* ---------------------------------------------- 6 September 2026 ---------- */

-- Modelled journeys on bookings. Until this exists, every booking insert
-- fails on production.
ALTER TABLE "bookings" ADD COLUMN IF NOT EXISTS "journey_slug" text;
CREATE INDEX IF NOT EXISTS "bookings_journey_idx" ON "bookings" USING btree ("journey_slug");

-- Where each driver is based, so the dispatch calendar can cost a
-- repositioning drive.
ALTER TABLE "drivers" ADD COLUMN IF NOT EXISTS "base_node" text;

-- Per-vehicle pricing everywhere. The code already ignores per_person, so
-- this is data hygiene rather than a behaviour switch.
UPDATE "routes" SET "pricing_unit" = 'per_vehicle' WHERE "pricing_unit" <> 'per_vehicle';

-- Honest luggage capacities. Without this the sedan still claims three large
-- cases and the luggage-based upgrade never fires.
UPDATE "vehicle_classes" SET "luggage_capacity" = 2 WHERE "slug" = 'private-sedan';
UPDATE "vehicle_classes" SET "luggage_capacity" = 4 WHERE "slug" = 'suv-4x4';

/* ---------------------------------------------- 21 September 2026 --------- */

-- A photograph of the driver who is actually coming, so a traveller in
-- arrivals knows the face to look for. Without it the card shows initials.
ALTER TABLE "drivers" ADD COLUMN IF NOT EXISTS "photo_url" text;

/* ---------------------------------------------- 22 September 2026 --------- */

-- Ties the legs of one itinerary together. A Windhoek → Sossusvlei →
-- Swakopmund → airport trip is four driving jobs and one thing the traveller
-- agreed to; the legs stay separate bookings and share this reference.
-- Without it, /admin/quotes/new cannot save a multi-leg quote at all.
ALTER TABLE "bookings" ADD COLUMN IF NOT EXISTS "group_ref" text;
CREATE INDEX IF NOT EXISTS "bookings_group_ref_idx" ON "bookings" USING btree ("group_ref");

/* ---------------------------------------------- 22 September 2026 (later) -- */

-- What only the traveller knows: the exact pick-up spot, their flight, and
-- anything the driver should be told. Kept apart from pickup_label and notes,
-- which are ours — a traveller filling these in must never overwrite the place
-- we priced or the terms we quoted.
ALTER TABLE "bookings" ADD COLUMN IF NOT EXISTS "pickup_detail" text;
ALTER TABLE "bookings" ADD COLUMN IF NOT EXISTS "traveller_notes" text;
ALTER TABLE "bookings" ADD COLUMN IF NOT EXISTS "details_updated_at" timestamptz;

/* ---------------------------------------------- 21 September 2026 (audit) -- */

-- A traveller pressing "I have made the transfer" twice at once used to write
-- two rows, and the operator then saw the same money queued twice. There is
-- only ever one bank transfer per booking, so the database says so — and the
-- code's insert turns into an upsert against this.
--
-- Partial, not a plain unique on (booking_id, provider): a card payment that
-- failed and was retried is a legitimate second row, and this must not stop it.
CREATE UNIQUE INDEX IF NOT EXISTS "payments_one_bank_transfer_idx"
  ON "payments" ("booking_id")
  WHERE "provider" = 'bank_transfer';

-- Reconciliation looks up the latest non-bank attempt for a booking, and the
-- admin queues scan by status. Both were sequential scans of the whole table.
CREATE INDEX IF NOT EXISTS "payments_booking_provider_idx"
  ON "payments" USING btree ("booking_id", "provider", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "payments_provider_status_idx"
  ON "payments" USING btree ("provider", "status");

-- The dispatch board orders by when a driver was put on a trip, and the
-- traveller-details queue by when a traveller last sent something.
CREATE INDEX IF NOT EXISTS "dispatch_assignments_assigned_at_idx"
  ON "dispatch_assignments" USING btree ("assigned_at" DESC);
CREATE INDEX IF NOT EXISTS "bookings_details_updated_at_idx"
  ON "bookings" USING btree ("details_updated_at" DESC);

-- /admin/bookings pages by scheduled date and searches by reference. Without
-- these, both are a full scan that grows with every booking ever taken.
CREATE INDEX IF NOT EXISTS "bookings_scheduled_at_idx"
  ON "bookings" USING btree ("scheduled_at" DESC);
CREATE INDEX IF NOT EXISTS "bookings_status_scheduled_idx"
  ON "bookings" USING btree ("status", "scheduled_at" DESC);

/* ---------------------------------------------- 24 September 2026 --------- */

-- WhatsApp stops being mandatory, and stops being unique.
--
-- Two bookings were impossible before this. A traveller without WhatsApp
-- could not book at all, because the column was NOT NULL — and WhatsApp being
-- how dispatch works is an operating truth, not a reason to turn away an
-- inbound couple who use iMessage. And a couple sharing one number, or a PA
-- booking for two executives from one handset, collided on the unique index:
-- the second insert failed with an error nobody in the conversation could act
-- on.
--
-- A booking still requires one channel — WhatsApp or email — but that is
-- enforced in lib/booking/schema.ts, not here: "at least one of two columns"
-- needs a CHECK that would also have to know about the admin quote paths,
-- and a constraint that fails a booking is the failure mode being removed.
ALTER TABLE "customers" ALTER COLUMN "whatsapp" DROP NOT NULL;
DROP INDEX IF EXISTS "customers_whatsapp_key";
CREATE INDEX IF NOT EXISTS "customers_whatsapp_idx"
  ON "customers" USING btree ("whatsapp");

/* ---------------------------------------------- 24 September 2026 (pricing) */

-- Cost constants an operator can change without a deploy.
--
-- These were literals in lib/network/fare-model.ts, so diesel going up was a
-- code change. One row, pinned to id = 1: two rows would be two answers to
-- "what does a kilometre cost", and the losing one would surface as a fare
-- nobody could reproduce.
--
-- No history table. A booking already snapshots its own fare, payout and
-- contribution, so what somebody agreed to is never rewritten by a later
-- change — which is the only thing a price history would protect.
CREATE TABLE IF NOT EXISTS "pricing_settings" (
  "id"                    smallint PRIMARY KEY DEFAULT 1,
  "driver_hourly"         numeric(10,2) NOT NULL DEFAULT 110.00,
  "same_day_limit_hours"  numeric(5,2)  NOT NULL DEFAULT 10.00,
  "overnight_allowance"   numeric(10,2) NOT NULL DEFAULT 450.00,
  "handling_hours"        numeric(5,2)  NOT NULL DEFAULT 1.00,
  "contribution_rate"     numeric(4,3)  NOT NULL DEFAULT 0.300,
  "price_step"            numeric(8,2)  NOT NULL DEFAULT 50.00,
  "created_at"            timestamptz   NOT NULL DEFAULT now(),
  "updated_at"            timestamptz   NOT NULL DEFAULT now(),
  CONSTRAINT "pricing_settings_singleton" CHECK ("id" = 1)
);

-- Seeded with exactly the values the code shipped with, so running this
-- changes no price anywhere. The row existing is what lets an operator edit.
INSERT INTO "pricing_settings" ("id") VALUES (1) ON CONFLICT ("id") DO NOTHING;

-- Per-kilometre running cost, by vehicle class.
--
-- price_multiplier multiplied the whole fare — the fuel, the driver's hours
-- and the overnight allowance alike. Only the fuel is a function of the car.
-- These columns are the dimension a class is actually allowed to move; they
-- stay NULL until an operator costs the class, and until then the class is
-- priced through the old multiplier so nothing reprices on deploy.
ALTER TABLE "vehicle_classes"
  ADD COLUMN IF NOT EXISTS "running_cost_tar"    numeric(6,2),
  ADD COLUMN IF NOT EXISTS "running_cost_gravel" numeric(6,2),
  ADD COLUMN IF NOT EXISTS "minimum_driver_need" numeric(10,2);

/* ---------------------------------------------- 28 September 2026 (ads) --- */

-- Which ad click paid for this booking, so the money can be reported back.
--
-- Google optimises towards whatever we call a conversion. The conversion that
-- matters here is money received, which for a bank transfer is a human in the
-- admin panel days after the click — so the click has to be carried on the
-- booking and reported later, rather than counted by a pixel at submit time.
--
-- Not named `gclid`, although that is what it usually holds. A click arriving
-- from an iOS in-app browser carries `wbraid` or `gbraid` instead, and
-- Google's upload format has a separate column for each — so the kind is
-- stored beside the value rather than guessed from its shape later.
ALTER TABLE "bookings"
  ADD COLUMN IF NOT EXISTS "ad_click_id"   text,
  ADD COLUMN IF NOT EXISTS "ad_click_kind" text;

-- When this trip's revenue was reported to the ad platform.
--
-- A trip is paid as a trip: an itinerary is one agreed figure across several
-- booking rows sharing a group_ref. Reporting each leg would tell Google we
-- made four sales instead of one, at a quarter of the value each, and the
-- bidding would learn from a figure that never existed. So the export keys on
-- coalesce(group_ref, ref) and stamps every row in the group at once.
--
-- It is also the guard against double counting. A traveller refreshing the
-- confirmation page, or opening the second leg of their own itinerary, must
-- not report a second sale.
ALTER TABLE "bookings"
  ADD COLUMN IF NOT EXISTS "conversion_reported_at" timestamptz;

-- The export reads exactly one slice: attributed trips whose money has
-- arrived and which have not been reported. Partial, because the rows that
-- qualify are a small minority of the table and always will be.
CREATE INDEX IF NOT EXISTS "bookings_ad_click_pending_idx"
  ON "bookings" USING btree ("created_at" DESC)
  WHERE "ad_click_id" IS NOT NULL AND "conversion_reported_at" IS NULL;


/* ---------------------------------------------- 13 October 2026 (airport) -- */
-- Add the reverse airport route and standardise both private-car fares at N$950.
INSERT INTO "routes" ("id","slug","origin_label","destination_label","category","fixed_price","pricing_unit","currency","default_driver_payout","is_active","distance_km","duration_min","sort_order","origin_lat","origin_lng","destination_lat","destination_lng","seo_title","seo_description","seo_body") VALUES (
  'a7bb0a1a-4e56-5ef0-90b3-0c1e3cbdad12','windhoek-to-hosea-kutako','Windhoek CBD','Hosea Kutako International Airport (WDH)','airport',950.00,'per_vehicle','NAD',665.00,true,45.00,45,15,-22.5609,17.0658,-22.4799,17.4709,
  'Windhoek to Hosea Kutako Airport Transfer — Fixed Price Private Car',
  'Book a private transfer from Windhoek CBD to Hosea Kutako International Airport (WDH). Fixed price, professional Namibian drivers and reliable airport drop-off.',
  'A private transfer from Windhoek CBD to Hosea Kutako International Airport is approximately 45 kilometres and takes around 45 minutes in normal traffic. Book in advance for a dependable drop-off at departures. The fare is N$950 for the whole private car, not per passenger.'
) ON CONFLICT ("slug") DO UPDATE SET "origin_label"=EXCLUDED."origin_label","destination_label"=EXCLUDED."destination_label","category"=EXCLUDED."category","fixed_price"=EXCLUDED."fixed_price","pricing_unit"=EXCLUDED."pricing_unit","default_driver_payout"=EXCLUDED."default_driver_payout","is_active"=EXCLUDED."is_active","distance_km"=EXCLUDED."distance_km","duration_min"=EXCLUDED."duration_min","sort_order"=EXCLUDED."sort_order","origin_lat"=EXCLUDED."origin_lat","origin_lng"=EXCLUDED."origin_lng","destination_lat"=EXCLUDED."destination_lat","destination_lng"=EXCLUDED."destination_lng","seo_title"=EXCLUDED."seo_title","seo_description"=EXCLUDED."seo_description","seo_body"=EXCLUDED."seo_body","updated_at"=now();
UPDATE "routes" SET "fixed_price"=950.00,"default_driver_payout"=665.00,"updated_at"=now() WHERE "slug"='hosea-kutako-to-windhoek';
UPDATE "pricing_rules" SET "is_active"=false,"updated_at"=now() WHERE "route_id" IN (SELECT "id" FROM "routes" WHERE "slug" IN ('hosea-kutako-to-windhoek','windhoek-to-hosea-kutako')) AND "rule_type"='multiplier' AND "is_active"=true;


/* ---------------------------------------------- 15 October 2026 (charter) -- */
-- Isolated charter cost assumptions. These columns and profiles do not feed
-- the legacy fare model or alter any published airport-transfer price.
ALTER TABLE "pricing_settings"
  ADD COLUMN IF NOT EXISTS "charter_target_contribution_margin" numeric(4,3) NOT NULL DEFAULT 0.250,
  ADD COLUMN IF NOT EXISTS "charter_payment_fee_rate" numeric(4,3) NOT NULL DEFAULT 0.048;

CREATE TABLE IF NOT EXISTS "charter_vehicle_cost_profiles" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "vehicle_class_id" uuid NOT NULL REFERENCES "vehicle_classes"("id") ON DELETE CASCADE,
  "fuel_type" text NOT NULL CHECK ("fuel_type" IN ('diesel', 'petrol')),
  "litres_per_100_km" numeric(5,2) NOT NULL CHECK ("litres_per_100_km" BETWEEN 2 AND 40),
  "fuel_price_per_litre" numeric(6,2) NOT NULL CHECK ("fuel_price_per_litre" BETWEEN 10 AND 80),
  "non_fuel_running_cost_per_km" numeric(6,2) NOT NULL CHECK ("non_fuel_running_cost_per_km" BETWEEN 0 AND 20),
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "charter_vehicle_cost_profiles_vehicle_class_key" UNIQUE ("vehicle_class_id")
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'pricing_settings_charter_margin_check'
  ) THEN
    ALTER TABLE "pricing_settings"
      ADD CONSTRAINT "pricing_settings_charter_margin_check"
      CHECK ("charter_target_contribution_margin" BETWEEN 0.050 AND 0.750);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'pricing_settings_charter_fee_check'
  ) THEN
    ALTER TABLE "pricing_settings"
      ADD CONSTRAINT "pricing_settings_charter_fee_check"
      CHECK ("charter_payment_fee_rate" BETWEEN 0.000 AND 0.150);
  END IF;
END $$;


/* ---------------------------------------------- 15 October 2026 (quotes) -- */
-- Persisted charter quote drafts and immutable version snapshots. These tables
-- are additive and are not used by the existing airport-transfer fare flow.
CREATE TABLE IF NOT EXISTS "charter_quotes" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "quote_number" text NOT NULL,
  "public_token" text,
  "status" text NOT NULL DEFAULT 'draft'
    CHECK ("status" IN ('draft', 'approved', 'sent', 'accepted', 'rejected', 'expired', 'cancelled')),
  "customer_name" text NOT NULL,
  "customer_email" text,
  "customer_whatsapp" text,
  "vehicle_class_id" uuid REFERENCES "vehicle_classes"("id") ON DELETE SET NULL,
  "itinerary_snapshot" jsonb NOT NULL,
  "cost_snapshot" jsonb NOT NULL,
  "pricing_snapshot" jsonb NOT NULL,
  "total" numeric(10,2) NOT NULL CHECK ("total" > 0),
  "currency" char(3) NOT NULL DEFAULT 'NAD',
  "current_version" integer NOT NULL DEFAULT 1 CHECK ("current_version" > 0),
  "valid_until" timestamptz,
  "issued_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "charter_quotes_number_key" UNIQUE ("quote_number"),
  CONSTRAINT "charter_quotes_public_token_key" UNIQUE ("public_token")
);
CREATE INDEX IF NOT EXISTS "charter_quotes_status_created_idx"
  ON "charter_quotes" ("status", "created_at" DESC);

CREATE TABLE IF NOT EXISTS "charter_quote_versions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "quote_id" uuid NOT NULL REFERENCES "charter_quotes"("id") ON DELETE CASCADE,
  "version" integer NOT NULL CHECK ("version" > 0),
  "status" text NOT NULL
    CHECK ("status" IN ('draft', 'approved', 'sent', 'accepted', 'rejected', 'expired', 'cancelled')),
  "snapshot" jsonb NOT NULL,
  "total" numeric(10,2) NOT NULL CHECK ("total" > 0),
  "change_reason" text,
  "actor" text NOT NULL DEFAULT 'admin',
  "created_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "charter_quote_versions_quote_version_key" UNIQUE ("quote_id", "version")
);
CREATE INDEX IF NOT EXISTS "charter_quote_versions_quote_created_idx"
  ON "charter_quote_versions" ("quote_id", "created_at" DESC);


/* Charter quote gateway attempts: one payment belongs to one quote total. */
CREATE TABLE IF NOT EXISTS "charter_quote_payments" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "quote_id" uuid NOT NULL REFERENCES "charter_quotes"("id") ON DELETE RESTRICT,
  "provider" text NOT NULL,
  "provider_reference" text,
  "status" text NOT NULL DEFAULT 'pending'
    CHECK ("status" IN ('pending', 'paid', 'failed', 'cancelled', 'refunded')),
  "amount" numeric(10,2) NOT NULL CHECK ("amount" > 0),
  "currency" char(3) NOT NULL DEFAULT 'NAD',
  "checkout_url" text,
  "expires_at" timestamptz,
  "raw" jsonb,
  "paid_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "charter_quote_payments_provider_reference_key"
    UNIQUE ("provider", "provider_reference")
);
CREATE INDEX IF NOT EXISTS "charter_quote_payments_quote_idx"
  ON "charter_quote_payments" ("quote_id", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "charter_quote_payments_status_idx"
  ON "charter_quote_payments" ("status", "created_at" DESC);

/* Multi-leg quote checkout: one payment covers the entire itinerary. */
CREATE TABLE IF NOT EXISTS public.booking_group_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_ref text NOT NULL,
  provider text NOT NULL,
  provider_reference text,
  status public.payment_status NOT NULL DEFAULT 'pending',
  amount numeric(10,2) NOT NULL CHECK (amount > 0),
  currency char(3) NOT NULL DEFAULT 'NAD' CHECK (currency = 'NAD'),
  checkout_url text,
  expires_at timestamptz,
  raw jsonb,
  paid_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS booking_group_payments_group_idx
  ON public.booking_group_payments (group_ref, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS booking_group_payments_provider_reference_key
  ON public.booking_group_payments (provider, provider_reference)
  WHERE provider_reference IS NOT NULL;
CREATE INDEX IF NOT EXISTS booking_group_payments_status_idx
  ON public.booking_group_payments (status, created_at DESC);

COMMIT;

/*
 * If the unique index above fails, a booking already has two bank_transfer
 * rows. Find them, keep the newest, and re-run:
 *
 *   SELECT booking_id, count(*) FROM payments
 *    WHERE provider = 'bank_transfer' GROUP BY booking_id HAVING count(*) > 1;
 *
 *   DELETE FROM payments p USING payments keep
 *    WHERE p.provider = 'bank_transfer' AND keep.provider = 'bank_transfer'
 *      AND p.booking_id = keep.booking_id
 *      AND (p.status, p.created_at) < (keep.status, keep.created_at);
 */

/*
 * Check it worked — this should return 7.
 *
 *   SELECT count(*) FROM information_schema.columns
 *    WHERE table_schema = 'public'
 *      AND (table_name, column_name) IN (
 *            ('bookings','journey_slug'),
 *            ('bookings','group_ref'),
 *            ('drivers','base_node'),
 *            ('drivers','photo_url'),
 *            ('bookings','pickup_detail'),
 *            ('bookings','traveller_notes'),
 *            ('bookings','details_updated_at')
 *          );
 */

-- ---------------------------------------------------------------------------
-- 10 November 2026 — invoices.
--
-- A tax invoice for money that has arrived: one per paid booking group, single
-- booking or charter, issued when the payment is confirmed, never edited. The
-- number comes from the sequence inside the insert, so no two invoices can
-- share one. Idempotent, like everything above.
-- ---------------------------------------------------------------------------
-- An earlier, hand-made "invoices" table may already exist with other
-- columns (it did in production, from a saved Supabase query). CREATE TABLE
-- IF NOT EXISTS would skip it and the indexes below would then fail on a
-- column it does not have. Set it aside, keeping its rows, when it is not
-- ours — ours is recognised by "public_token".
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'invoices'
  ) AND NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'invoices' AND column_name = 'public_token'
  ) THEN
    EXECUTE 'ALTER TABLE "invoices" RENAME TO "invoices_legacy_20261110"';
  END IF;
END $$;

CREATE SEQUENCE IF NOT EXISTS "invoice_number_seq" START 1;

CREATE TABLE IF NOT EXISTS "invoices" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "invoice_number" text NOT NULL,
  "kind" text NOT NULL CHECK ("kind" IN ('booking', 'charter')),
  "group_ref" text,
  "charter_quote_id" uuid REFERENCES "charter_quotes"("id") ON DELETE RESTRICT,
  "public_token" text NOT NULL,
  "customer_name" text NOT NULL,
  "customer_email" text,
  "customer_whatsapp" text,
  "lines" jsonb NOT NULL,
  "subtotal" numeric(10,2) NOT NULL,
  "vat_rate" numeric(4,3) NOT NULL DEFAULT 0,
  "vat_amount" numeric(10,2) NOT NULL DEFAULT 0,
  "total" numeric(10,2) NOT NULL,
  "currency" char(3) NOT NULL DEFAULT 'NAD',
  "payment_method" text NOT NULL,
  "payment_reference" text,
  "paid_at" timestamptz NOT NULL,
  "issued_at" timestamptz NOT NULL DEFAULT now(),
  "emailed_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS "invoices_number_key" ON "invoices" ("invoice_number");
CREATE UNIQUE INDEX IF NOT EXISTS "invoices_token_key" ON "invoices" ("public_token");
CREATE UNIQUE INDEX IF NOT EXISTS "invoices_group_ref_key" ON "invoices" ("group_ref") WHERE "group_ref" IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "invoices_charter_key" ON "invoices" ("charter_quote_id") WHERE "charter_quote_id" IS NOT NULL;

/*
 * Check it worked — this should return 1.
 *
 *   SELECT count(*) FROM information_schema.tables
 *    WHERE table_schema = 'public' AND table_name = 'invoices';
 */


/* ---------------------------------------------------------------------------
 * 24 November 2026 — verified places.
 *
 * Lodges, guest farms and hotels an operator has pinned and measured, so they
 * are priced to the door. Without this table /admin/places says so and the
 * site prices exactly as it did before: towns, gates and airports only.
 * ------------------------------------------------------------------------- */

CREATE TABLE IF NOT EXISTS "places" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "slug" text NOT NULL,
  "name" text NOT NULL,
  "lat" numeric(9,6) NOT NULL,
  "lng" numeric(9,6) NOT NULL,
  "anchor_slug" text NOT NULL,
  "access_km" numeric(7,2) NOT NULL,
  "access_surface" text NOT NULL DEFAULT 'gravel',
  "measured_by" text NOT NULL DEFAULT 'operator',
  "minimum_fare" numeric(10,2),
  "is_active" boolean NOT NULL DEFAULT true,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "places_access_km_positive" CHECK ("access_km" > 0),
  CONSTRAINT "places_surface_known" CHECK ("access_surface" IN ('tar', 'gravel'))
);

CREATE UNIQUE INDEX IF NOT EXISTS "places_slug_key" ON "places" ("slug");

/*
 * Check it worked — this should return 1.
 *
 *   SELECT count(*) FROM information_schema.tables
 *    WHERE table_schema = 'public' AND table_name = 'places';
 */

BEGIN;

/* ---------------------------------------------- 23 December 2026 (charter costing v2) -- */
-- Current operator-confirmed fuel prices for future charter calculations.
-- Existing quote versions remain untouched because each version stores its
-- own fuel price snapshot. These updates only affect the live reusable
-- vehicle cost profiles; petrol and diesel are deliberately updated by type.
UPDATE "charter_vehicle_cost_profiles"
SET "fuel_price_per_litre" = CASE
  WHEN "fuel_type" = 'petrol' THEN 26.57
  WHEN "fuel_type" = 'diesel' THEN 29.95
  ELSE "fuel_price_per_litre"
END,
"updated_at" = now()
WHERE "fuel_type" IN ('petrol', 'diesel')
  AND "fuel_price_per_litre" IS DISTINCT FROM CASE
    WHEN "fuel_type" = 'petrol' THEN 26.57
    WHEN "fuel_type" = 'diesel' THEN 29.95
    ELSE "fuel_price_per_litre"
  END;

-- A Quantum is available to the charter planner only. Keep it inactive in the
-- public vehicle catalogue so the new reference class cannot appear as a
-- standard transfer option with an unconfigured public fare multiplier.
INSERT INTO "vehicle_classes" (
  "id", "slug", "name", "description", "capacity", "luggage_capacity",
  "price_multiplier", "is_active", "sort_order"
) VALUES (
  'b6f2e4a2-5c21-4d6a-8a11-9a7f4d2b6101',
  'quantum-14',
  'Toyota Quantum 14-seater',
  '14-passenger reference minibus for bespoke charter quotations; luggage capacity must be confirmed per vehicle.',
  14,
  0,
  1.00,
  false,
  90
)
ON CONFLICT ("slug") DO UPDATE SET
  "name" = EXCLUDED."name",
  "description" = EXCLUDED."description",
  "capacity" = EXCLUDED."capacity",
  "luggage_capacity" = EXCLUDED."luggage_capacity",
  "updated_at" = now();

COMMIT;


/* ---------------------------------------------------------------------------
 * 24 December 2026 — the Land Cruiser, for charters only.
 *
 * A safari vehicle a client may ask for by name. Inactive, so it is offered in
 * the charter planner and never on the public site. Six seats is the operator's
 * figure (24 December 2026); the luggage count is still a placeholder to
 * confirm against the vehicle actually hired.
 * ------------------------------------------------------------------------- */

INSERT INTO "vehicle_classes" (
  "id", "slug", "name", "description", "capacity", "luggage_capacity",
  "price_multiplier", "is_active", "sort_order"
) VALUES (
  'c7a3f5b3-6d32-4e7b-9b22-0b8a5e3c7202',
  'land-cruiser-4x4',
  'Toyota Land Cruiser 4x4',
  'Safari Land Cruiser for bespoke charter quotations; seats and luggage must be confirmed per vehicle.',
  6,
  6,
  1.00,
  false,
  91
)
ON CONFLICT ("slug") DO UPDATE SET
  "name" = EXCLUDED."name",
  "description" = EXCLUDED."description",
  "updated_at" = now();


/* ---------------------------------------------------------------------------
 * 24 December 2026 — the bookings mailbox, as the site sees it.
 *
 * One row per email read from the inbox, so an enquiry can be turned into a
 * quote without copying and pasting it. Without this table /admin/inbox says
 * so and nothing else changes.
 * ------------------------------------------------------------------------- */

CREATE TABLE IF NOT EXISTS "inbox_messages" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "message_id" text NOT NULL,
  "uid" integer NOT NULL,
  "from_name" text,
  "from_email" text NOT NULL,
  "subject" text NOT NULL DEFAULT '',
  "received_at" timestamptz NOT NULL,
  "body_text" text NOT NULL DEFAULT '',
  "kind" text NOT NULL DEFAULT 'other',
  "status" text NOT NULL DEFAULT 'new',
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "inbox_messages_kind_known" CHECK ("kind" IN ('enquiry', 'reply', 'other')),
  CONSTRAINT "inbox_messages_status_known" CHECK ("status" IN ('new', 'handled', 'ignored'))
);

CREATE UNIQUE INDEX IF NOT EXISTS "inbox_messages_message_id_key" ON "inbox_messages" ("message_id");
CREATE INDEX IF NOT EXISTS "inbox_messages_received_idx" ON "inbox_messages" ("received_at" DESC);
CREATE INDEX IF NOT EXISTS "inbox_messages_from_idx" ON "inbox_messages" ("from_email");


/* ---------------------------------------------------------------------------
 * 24 December 2026 — the demand record.
 *
 * What each emailed enquiry asked for: places, group size, vehicle, country.
 * Without this table /admin/demand says so and nothing else changes.
 * ------------------------------------------------------------------------- */

CREATE TABLE IF NOT EXISTS "demand_records" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "inbox_message_id" uuid NOT NULL REFERENCES "inbox_messages" ("id") ON DELETE CASCADE,
  "received_at" timestamptz NOT NULL,
  "from_email" text,
  "is_enquiry" boolean NOT NULL,
  "customer_name" text,
  "phone" text,
  "country" text,
  "country_basis" text,
  "passengers" integer,
  "vehicle_requested" text,
  "trip_kind" text,
  "travel_date" text,
  "stops" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "created_at" timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS "demand_records_message_key" ON "demand_records" ("inbox_message_id");
CREATE INDEX IF NOT EXISTS "demand_records_received_idx" ON "demand_records" ("received_at" DESC);

-- 24 December 2026: who is asking. A company, agency or tour operator, or a
-- traveller for themselves. Rows read before this are read once more.
ALTER TABLE "demand_records" ADD COLUMN IF NOT EXISTS "sender_type" text;
ALTER TABLE "demand_records" ADD COLUMN IF NOT EXISTS "organisation" text;


/* ---------------------------------------------------------------------------
 * 24 December 2026 — business accounts.
 *
 * Tour operators, agencies and companies, saved once and recognised by their
 * email. Without this table /admin/accounts says so and nothing else changes.
 * ------------------------------------------------------------------------- */

CREATE TABLE IF NOT EXISTS "business_accounts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "name" text NOT NULL,
  "kind" text NOT NULL DEFAULT 'other',
  "contact_name" text,
  "email" text,
  "email_domain" text,
  "whatsapp" text,
  "discount_percent" numeric(5,2),
  "terms" text,
  "notes" text,
  "is_active" boolean NOT NULL DEFAULT true,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "business_accounts_discount_range" CHECK ("discount_percent" IS NULL OR ("discount_percent" > 0 AND "discount_percent" <= 50))
);

CREATE UNIQUE INDEX IF NOT EXISTS "business_accounts_name_key" ON "business_accounts" (lower("name"));



/* ---------------------------------------------------------------------------
 * 25 December 2026 — the link to Xero.
 *
 * Every invoice the site issues is posted to Xero as a paid sales invoice.
 * Without these two tables /admin/xero says so and nothing else changes:
 * invoices are still issued exactly as before.
 * ------------------------------------------------------------------------- */

CREATE TABLE IF NOT EXISTS "xero_connection" (
  "id" smallint PRIMARY KEY DEFAULT 1,
  "tenant_id" text,
  "tenant_name" text,
  "tenants" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "access_token" text NOT NULL,
  "refresh_token" text NOT NULL,
  "expires_at" timestamptz NOT NULL,
  "sales_account_code" text,
  "card_account_id" text,
  "bank_account_id" text,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "xero_connection_single_row" CHECK ("id" = 1)
);

CREATE TABLE IF NOT EXISTS "xero_invoice_sync" (
  "invoice_id" uuid PRIMARY KEY REFERENCES "invoices" ("id") ON DELETE CASCADE,
  "xero_invoice_id" text,
  "payment_recorded" boolean NOT NULL DEFAULT false,
  "skipped" boolean NOT NULL DEFAULT false,
  "error" text,
  "attempts" integer NOT NULL DEFAULT 0,
  "synced_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
