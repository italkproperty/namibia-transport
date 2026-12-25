import {
  boolean,
  char,
  doublePrecision,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

/**
 * Namibia Transport is a demand-aggregation platform, not a single product.
 * The schema is shaped around that: routes carry a `category` so airport
 * transfers, intercity runs and corporate accounts share one pipeline, and
 * every booking records the full economics (what the customer paid, what the
 * driver is paid, what we keep) so route profitability is queryable from day
 * one. Tables the current UI does not touch yet are defined anyway — growth
 * should be a migration, never a rewrite.
 *
 * Money is `numeric(10, 2)` and surfaces in TypeScript as a string, which keeps
 * NAD amounts exact (no float drift). Parse/format via lib/money.ts.
 */

const timestamps = {
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
};

/** ISO-4217. Namibian dollar for everything we sell today. */
const currency = () => char("currency", { length: 3 }).notNull().default("NAD");

const money = (name: string) => numeric(name, { precision: 10, scale: 2 });

/* -------------------------------------------------------------------------- */
/* Enums                                                                       */
/* -------------------------------------------------------------------------- */

/** What kind of demand a route serves. Drives copy, SEO and reporting. */
export const routeCategoryEnum = pgEnum("route_category", [
  "airport",
  "intercity",
  "city",
  "corporate",
]);

export const bookingStatusEnum = pgEnum("booking_status", [
  "pending_payment",
  "confirmed",
  "assigned",
  "completed",
  "cancelled",
]);

export const customerTypeEnum = pgEnum("customer_type", [
  "tourist",
  "corporate",
]);

export const paymentStatusEnum = pgEnum("payment_status", [
  "pending",
  "authorized",
  "paid",
  "failed",
  "refunded",
  "cancelled",
]);

export const driverStatusEnum = pgEnum("driver_status", [
  "pending",
  "active",
  "suspended",
  "inactive",
]);

export const assignmentStatusEnum = pgEnum("assignment_status", [
  "offered",
  "accepted",
  "declined",
  "cancelled",
  "completed",
]);

export const pricingRuleTypeEnum = pgEnum("pricing_rule_type", [
  "base",
  "per_km",
  "multiplier",
  "flat_surcharge",
]);

export const discountTypeEnum = pgEnum("discount_type", ["percent", "fixed"]);

/** What a corporate lead actually needs, so enquiries can be triaged. */
export const enquiryNeedEnum = pgEnum("enquiry_need", [
  "airport_transfers",
  "conference_event",
  "employee_site_transport",
  "other",
]);

export const enquiryStatusEnum = pgEnum("enquiry_status", [
  "new",
  "contacted",
  "quoted",
  "won",
  "lost",
]);

/**
 * How a route's fixed_price is charged. Private transfers sell the whole
 * vehicle; per_person is reserved for a future genuine shared-shuttle product.
 */
export const pricingUnitEnum = pgEnum("pricing_unit", [
  "per_vehicle",
  "per_person",
]);

/** Corporate quote pipeline — the raw material for the future CRM. */
export const quoteStatusEnum = pgEnum("quote_status", [
  "draft",
  "quoted",
  "sent",
  "negotiating",
  "accepted",
  "rejected",
  "expired",
  "fulfilled",
]);

/* -------------------------------------------------------------------------- */
/* Catalogue                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * A sellable origin→destination pair. Powers fixed pricing, the booking form
 * and the programmatic SEO page at /transfers/[slug]. Rows with is_active
 * false are schema-ready but hidden from customers.
 */
export const routes = pgTable(
  "routes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    slug: text("slug").notNull(),
    originLabel: text("origin_label").notNull(),
    destinationLabel: text("destination_label").notNull(),
    category: routeCategoryEnum("category").notNull(),
    /** Fare for the baseline vehicle class; multipliers scale from here. */
    fixedPrice: money("fixed_price").notNull(),
    /** What one unit of fixed_price buys: the whole vehicle, or one seat. */
    pricingUnit: pricingUnitEnum("pricing_unit")
      .notNull()
      .default("per_vehicle"),
    currency: currency(),
    /** What the partner driver earns; customer_price minus this is our margin. */
    defaultDriverPayout: money("default_driver_payout").notNull(),
    isActive: boolean("is_active").notNull().default(false),
    /** Nullable until Mapbox provides real figures; used for "≈4 hours" copy. */
    distanceKm: numeric("distance_km", { precision: 8, scale: 2 }),
    durationMin: integer("duration_min"),
    sortOrder: smallint("sort_order").notNull().default(0),
    /* Geography. Feeds distance lookups, static route maps and the map pin. */
    originLat: doublePrecision("origin_lat"),
    originLng: doublePrecision("origin_lng"),
    destinationLat: doublePrecision("destination_lat"),
    destinationLng: doublePrecision("destination_lng"),
    /**
     * Encoded polyline of the driven road, cached from Mapbox Directions so
     * route maps draw the real path without an API call per page view.
     */
    routeGeometry: text("route_geometry"),

    seoTitle: text("seo_title"),
    seoDescription: text("seo_description"),
    /** Long-form route copy rendered on the landing page. */
    seoBody: text("seo_body"),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("routes_slug_key").on(t.slug),
    index("routes_is_active_idx").on(t.isActive),
    index("routes_category_idx").on(t.category),
  ],
);

export const vehicleClasses = pgTable(
  "vehicle_classes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    description: text("description"),
    /** Seats we sell, not seats fitted. */
    capacity: smallint("capacity").notNull(),
    luggageCapacity: smallint("luggage_capacity").notNull().default(2),
    /**
     * Legacy. Applied to a route's fixed_price, which multiplied the driver's
     * hours and the overnight allowance along with the fuel — see
     * `lib/pricing/cost-model.ts` for why that is dimensionally wrong. Kept as
     * the bridge for a class that has no per-kilometre costs yet, and as the
     * ceiling on curated routes whose price is published.
     */
    priceMultiplier: numeric("price_multiplier", {
      precision: 4,
      scale: 2,
    })
      .notNull()
      .default("1.00"),
    /**
     * What a kilometre costs this class in fuel, tyres, servicing and
     * depreciation. The only term a bigger vehicle legitimately changes.
     * Null until an operator has costed the class.
     */
    runningCostTar: numeric("running_cost_tar", { precision: 6, scale: 2 }),
    runningCostGravel: numeric("running_cost_gravel", { precision: 6, scale: 2 }),
    /**
     * The floor for this class: below it a driver will not turn out at all.
     * Per class because a scarce vehicle does not leave the yard for a sedan's
     * minimum — a real scarcity cost, unlike a multiplied fuel bill.
     */
    minimumDriverNeed: numeric("minimum_driver_need", { precision: 10, scale: 2 }),
    isActive: boolean("is_active").notNull().default(true),
    sortOrder: smallint("sort_order").notNull().default(0),
    ...timestamps,
  },
  (t) => [uniqueIndex("vehicle_classes_slug_key").on(t.slug)],
);

/**
 * Separate, configurable cost inputs for the new charter quote engine.
 * These values intentionally do not feed the existing public fare model.
 */
export const charterVehicleCostProfiles = pgTable(
  "charter_vehicle_cost_profiles",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    vehicleClassId: uuid("vehicle_class_id")
      .notNull()
      .references(() => vehicleClasses.id, { onDelete: "cascade" }),
    fuelType: text("fuel_type").notNull(),
    litresPer100Km: numeric("litres_per_100_km", {
      precision: 5,
      scale: 2,
    }).notNull(),
    fuelPricePerLitre: numeric("fuel_price_per_litre", {
      precision: 6,
      scale: 2,
    }).notNull(),
    nonFuelRunningCostPerKm: numeric("non_fuel_running_cost_per_km", {
      precision: 6,
      scale: 2,
    }).notNull(),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("charter_vehicle_cost_profiles_vehicle_class_key").on(t.vehicleClassId),
  ],
);

/**
 * Persisted bespoke charter quote. The itinerary and cost/pricing inputs are
 * snapshotted as JSON so later changes to routes, fuel prices, or settings
 * cannot silently rewrite an already prepared offer. Customer-facing tokens
 * are nullable until a quote is explicitly issued.
 */
export const charterQuotes = pgTable(
  "charter_quotes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    quoteNumber: text("quote_number").notNull(),
    publicToken: text("public_token"),
    status: text("status").notNull().default("draft"),
    customerName: text("customer_name").notNull(),
    customerEmail: text("customer_email"),
    customerWhatsapp: text("customer_whatsapp"),
    vehicleClassId: uuid("vehicle_class_id").references(() => vehicleClasses.id, {
      onDelete: "set null",
    }),
    itinerarySnapshot: jsonb("itinerary_snapshot").notNull(),
    costSnapshot: jsonb("cost_snapshot").notNull(),
    pricingSnapshot: jsonb("pricing_snapshot").notNull(),
    total: money("total").notNull(),
    currency: currency(),
    currentVersion: integer("current_version").notNull().default(1),
    validUntil: timestamp("valid_until", { withTimezone: true }),
    issuedAt: timestamp("issued_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("charter_quotes_number_key").on(t.quoteNumber),
    uniqueIndex("charter_quotes_public_token_key").on(t.publicToken),
    index("charter_quotes_status_created_idx").on(t.status, t.createdAt.desc()),
  ],
);

/**
 * Append-only commercial history. Each version captures the exact customer
 * terms and internal cost ledger used for that version; app code only inserts
 * versions and never updates or deletes them.
 */
export const charterQuoteVersions = pgTable(
  "charter_quote_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    quoteId: uuid("quote_id")
      .notNull()
      .references(() => charterQuotes.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    status: text("status").notNull(),
    snapshot: jsonb("snapshot").notNull(),
    total: money("total").notNull(),
    changeReason: text("change_reason"),
    actor: text("actor").notNull().default("admin"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("charter_quote_versions_quote_version_key").on(t.quoteId, t.version),
    index("charter_quote_versions_quote_created_idx").on(t.quoteId, t.createdAt.desc()),
  ],
);

/**
 * Gateway attempts for bespoke charter quotes. Kept separate from booking
 * payments because a charter is priced and accepted as one commercial unit,
 * before dispatchable booking legs are created.
 */
export const charterQuotePayments = pgTable(
  "charter_quote_payments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    quoteId: uuid("quote_id")
      .notNull()
      .references(() => charterQuotes.id, { onDelete: "restrict" }),
    provider: text("provider").notNull(),
    providerReference: text("provider_reference"),
    status: text("status").notNull().default("pending"),
    amount: money("amount").notNull(),
    currency: currency(),
    checkoutUrl: text("checkout_url"),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    raw: jsonb("raw"),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    index("charter_quote_payments_quote_idx").on(t.quoteId, t.createdAt.desc()),
    uniqueIndex("charter_quote_payments_provider_reference_key").on(t.provider, t.providerReference),
    index("charter_quote_payments_status_idx").on(t.status, t.createdAt.desc()),
  ],
);

export const addOns = pgTable(
  "add_ons",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    description: text("description"),
    price: money("price").notNull(),
    currency: currency(),
    isActive: boolean("is_active").notNull().default(true),
    sortOrder: smallint("sort_order").notNull().default(0),
    ...timestamps,
  },
  (t) => [uniqueIndex("add_ons_slug_key").on(t.slug)],
);

export const promoCodes = pgTable(
  "promo_codes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    code: text("code").notNull(),
    description: text("description"),
    discountType: discountTypeEnum("discount_type").notNull(),
    /** Percent (0-100) or a fixed NAD amount, per discount_type. */
    discountValue: numeric("discount_value", {
      precision: 10,
      scale: 2,
    }).notNull(),
    minFare: money("min_fare"),
    maxRedemptions: integer("max_redemptions"),
    timesRedeemed: integer("times_redeemed").notNull().default(0),
    validFrom: timestamp("valid_from", { withTimezone: true }),
    validTo: timestamp("valid_to", { withTimezone: true }),
    isActive: boolean("is_active").notNull().default(true),
    ...timestamps,
  },
  (t) => [uniqueIndex("promo_codes_code_key").on(t.code)],
);

/**
 * Modifiers layered on top of a route's fixed price (night surcharge, seasonal
 * uplift, per-km fallback). Applied in `priority` order, lowest first.
 */
export const pricingRules = pgTable(
  "pricing_rules",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    /** Null on either FK means "applies to all". */
    routeId: uuid("route_id").references(() => routes.id, {
      onDelete: "cascade",
    }),
    vehicleClassId: uuid("vehicle_class_id").references(
      () => vehicleClasses.id,
      { onDelete: "cascade" },
    ),
    ruleType: pricingRuleTypeEnum("rule_type").notNull(),
    /** Rands for base/per_km/flat_surcharge; a factor for multiplier. */
    amount: numeric("amount", { precision: 12, scale: 4 }).notNull(),
    priority: smallint("priority").notNull().default(0),
    activeFrom: timestamp("active_from", { withTimezone: true }),
    activeTo: timestamp("active_to", { withTimezone: true }),
    isActive: boolean("is_active").notNull().default(true),
    ...timestamps,
  },
  (t) => [
    index("pricing_rules_route_idx").on(t.routeId),
    index("pricing_rules_vehicle_class_idx").on(t.vehicleClassId),
  ],
);

/* -------------------------------------------------------------------------- */
/* People and fleet                                                            */
/* -------------------------------------------------------------------------- */

export const customers = pgTable(
  "customers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    fullName: text("full_name").notNull(),
    email: text("email"),
    /**
     * E.164. The channel we prefer and ask for first, but not a requirement:
     * WhatsApp is not universal among inbound travellers, and this column
     * being NOT NULL meant a traveller without it could not book at all.
     * A booking requires one channel — this or `email` — which is enforced in
     * `lib/booking/schema.ts`, because "at least one of two columns" is not a
     * constraint Postgres expresses without a CHECK that would also have to
     * know about the admin paths.
     */
    whatsapp: text("whatsapp"),
    customerType: customerTypeEnum("customer_type")
      .notNull()
      .default("tourist"),
    locale: text("locale").notNull().default("en"),
    notes: text("notes"),
    ...timestamps,
  },
  (t) => [
    /**
     * Not unique any more. A couple travelling together share a number, and a
     * PA books for several executives from one handset — under the old unique
     * index the second of those simply failed, with an error neither of them
     * could act on. Deduplication is a judgement about who someone is, not
     * something to enforce by making the booking fail.
     */
    index("customers_whatsapp_idx").on(t.whatsapp),
    index("customers_email_idx").on(t.email),
    index("customers_type_idx").on(t.customerType),
  ],
);

/**
 * The cost constants, in one row.
 *
 * A singleton: `id` is pinned to 1 so there can only ever be one live set of
 * constants. Two rows would mean two answers to "what does a kilometre cost",
 * and the losing one would surface as a fare nobody could reproduce.
 *
 * History is deliberately not kept here. A booking already snapshots its own
 * fare, payout and contribution, so what someone agreed to is never rewritten
 * by a later change — which is the only thing a price history would protect,
 * and it is already protected where it matters.
 */
export const pricingSettings = pgTable("pricing_settings", {
  /** Always 1. Enforced by a CHECK in the migration. */
  id: smallint("id").primaryKey().default(1),
  driverHourly: numeric("driver_hourly", { precision: 10, scale: 2 })
    .notNull()
    .default("110.00"),
  sameDayLimitHours: numeric("same_day_limit_hours", { precision: 5, scale: 2 })
    .notNull()
    .default("10.00"),
  overnightAllowance: numeric("overnight_allowance", { precision: 10, scale: 2 })
    .notNull()
    .default("450.00"),
  handlingHours: numeric("handling_hours", { precision: 5, scale: 2 })
    .notNull()
    .default("1.00"),
  contributionRate: numeric("contribution_rate", { precision: 4, scale: 3 })
    .notNull()
    .default("0.300"),
  priceStep: numeric("price_step", { precision: 8, scale: 2 })
    .notNull()
    .default("50.00"),
  /** Charter-only commercial assumptions; do not affect published route fares. */
  charterTargetContributionMargin: numeric("charter_target_contribution_margin", {
    precision: 4,
    scale: 3,
  }).notNull().default("0.250"),
  charterPaymentFeeRate: numeric("charter_payment_fee_rate", {
    precision: 4,
    scale: 3,
  }).notNull().default("0.048"),
  ...timestamps,
});

export const drivers = pgTable(
  "drivers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    fullName: text("full_name").notNull(),
    whatsapp: text("whatsapp"),
    email: text("email"),
    phone: text("phone"),
    /** Namibian PDP / operator licence reference. */
    licenseNumber: text("license_number"),
    licenseExpiresAt: timestamp("license_expires_at", { withTimezone: true }),
    /**
     * A photograph of this driver, so a traveller waiting in arrivals knows
     * who they are looking for. It must be a real photograph of the person who
     * is actually coming — a stock portrait here is not a design placeholder,
     * it is a lie about who will meet a stranger at an airport, and the site
     * falls back to their initials rather than tell it.
     */
    photoUrl: text("photo_url"),
    status: driverStatusEnum("status").notNull().default("pending"),
    /**
     * Where this driver lives, as a slug from the road network — "windhoek",
     * "swakopmund". It is where they start a day and where they go back to,
     * so it decides which of their gaps are idle time we can sell and which
     * are the drive home. Null means Windhoek, which is where the market is
     * and where a driver added before this column existed was assumed to be.
     */
    baseNode: text("base_node"),
    rating: numeric("rating", { precision: 2, scale: 1 }),
    notes: text("notes"),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("drivers_whatsapp_key").on(t.whatsapp),
    index("drivers_status_idx").on(t.status),
  ],
);

export const vehicles = pgTable(
  "vehicles",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    driverId: uuid("driver_id").references(() => drivers.id, {
      onDelete: "set null",
    }),
    vehicleClassId: uuid("vehicle_class_id")
      .notNull()
      .references(() => vehicleClasses.id, { onDelete: "restrict" }),
    make: text("make").notNull(),
    model: text("model").notNull(),
    year: smallint("year"),
    colour: text("colour"),
    registration: text("registration").notNull(),
    seats: smallint("seats"),
    isActive: boolean("is_active").notNull().default(true),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("vehicles_registration_key").on(t.registration),
    index("vehicles_driver_idx").on(t.driverId),
  ],
);

/* -------------------------------------------------------------------------- */
/* Bookings                                                                    */
/* -------------------------------------------------------------------------- */

export const bookings = pgTable(
  "bookings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Short human code shown to the traveller, e.g. NT-7Q4K2M. */
    ref: text("ref").notNull(),
    /**
     * Ties the legs of one multi-day itinerary together.
     *
     * A trip that goes Windhoek → Sossusvlei → Swakopmund → the airport is
     * four driving jobs and one thing the traveller agreed to. Dispatch needs
     * the four — each is a separate car, day and payout — and the traveller
     * needs the one. So the legs stay individual bookings and share this
     * reference, and `/quote/<group_ref>` is where they add back up.
     *
     * Null for an ordinary single-leg booking, which is most of them.
     */
    groupRef: text("group_ref"),
    routeId: uuid("route_id").references(() => routes.id, {
      onDelete: "set null",
    }),
    /**
     * The place pair, for a journey priced from the road network rather than
     * from a curated route: "sossusvlei-to-swakopmund". Null whenever
     * `route_id` is set, and the two are never both null on a booking that
     * came through the form.
     *
     * Without it a modelled booking would be invisible to route reporting —
     * the labels record where the traveller was collected, not which leg of
     * the country they bought — and the whole point of recording economics per
     * booking is that leg profitability is queryable.
     */
    journeySlug: text("journey_slug"),
    vehicleClassId: uuid("vehicle_class_id").references(
      () => vehicleClasses.id,
      { onDelete: "set null" },
    ),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "restrict" }),
    pickupLabel: text("pickup_label").notNull(),
    dropoffLabel: text("dropoff_label").notNull(),
    /**
     * Optional dropped pin. Namibian street addresses are sparse, so the
     * curated pick-list stays the primary input and a pin is the precision
     * upgrade for a guesthouse or home the list does not name.
     */
    pickupLat: doublePrecision("pickup_lat"),
    pickupLng: doublePrecision("pickup_lng"),
    dropoffLat: doublePrecision("dropoff_lat"),
    dropoffLng: doublePrecision("dropoff_lng"),
    scheduledAt: timestamp("scheduled_at", { withTimezone: true }).notNull(),

    /* ----------------------------------- what only the traveller can tell us */
    /**
     * The exact spot, in the traveller's own words: a room number, a gate, the
     * name on the gatepost. Kept apart from `pickup_label`, which is the place
     * we quoted and priced — a traveller correcting the detail must never
     * silently move the leg the fare was computed for.
     */
    pickupDetail: text("pickup_detail"),
    /**
     * Anything else they want the driver to know. Separate from `notes`, which
     * is the operator's note *to* them; one field for both would mean a
     * traveller's message overwriting the terms they were quoted.
     */
    travellerNotes: text("traveller_notes"),
    /** When they last filled the details in, so dispatch can see it is new. */
    detailsUpdatedAt: timestamp("details_updated_at", { withTimezone: true }),
    passengers: smallint("passengers").notNull().default(1),
    luggageCount: smallint("luggage_count").notNull().default(0),
    flightNumber: text("flight_number"),

    /* Economics — all snapshotted, so later price edits never rewrite history. */
    /** What the customer pays. */
    customerPrice: money("customer_price").notNull(),
    /** What the partner driver is paid. */
    driverPayout: money("driver_payout").notNull(),
    /** customer_price - driver_payout, computed server-side and persisted. */
    contribution: money("contribution").notNull(),
    currency: currency(),

    /** Nullable until Mapbox lands. */
    distanceKm: numeric("distance_km", { precision: 8, scale: 2 }),
    durationMin: integer("duration_min"),

    /* Attribution and segmentation. */
    /** UTM campaign or referrer host — which channel produced this booking. */
    acquisitionSource: text("acquisition_source"),
    /**
     * The Google Ads click identifier, so revenue can be reported back to the
     * campaign that bought it. Usually a `gclid`; `wbraid`/`gbraid` arrive
     * from iOS app contexts and upload in a different column, so which one it
     * is is stored rather than inferred from the value later.
     */
    adClickId: text("ad_click_id"),
    adClickKind: text("ad_click_kind"),
    /**
     * When this trip's revenue was reported to the ad platform. Stamped
     * across the whole `group_ref`, because an itinerary is one sale — and it
     * is what stops a refreshed confirmation page reporting a second one.
     */
    conversionReportedAt: timestamp("conversion_reported_at", {
      withTimezone: true,
    }),
    isReturn: boolean("is_return").notNull().default(false),
    isRepeatCustomer: boolean("is_repeat_customer").notNull().default(false),

    status: bookingStatusEnum("status").notNull().default("pending_payment"),
    cancellationReason: text("cancellation_reason"),
    notes: text("notes"),
    promoCodeId: uuid("promo_code_id").references(() => promoCodes.id, {
      onDelete: "set null",
    }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("bookings_ref_key").on(t.ref),
    index("bookings_route_idx").on(t.routeId),
    index("bookings_journey_idx").on(t.journeySlug),
    index("bookings_group_ref_idx").on(t.groupRef),
    index("bookings_customer_idx").on(t.customerId),
    index("bookings_status_idx").on(t.status),
    index("bookings_scheduled_at_idx").on(t.scheduledAt),
    index("bookings_created_at_idx").on(t.createdAt),
    // /admin/bookings pages by date within a status filter.
    index("bookings_status_scheduled_idx").on(t.status, t.scheduledAt.desc()),
    index("bookings_details_updated_at_idx").on(t.detailsUpdatedAt.desc()),
  ],
);

/** Add-ons attached to a booking, with the price snapshotted at purchase. */
export const bookingAddOns = pgTable(
  "booking_add_ons",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    bookingId: uuid("booking_id")
      .notNull()
      .references(() => bookings.id, { onDelete: "cascade" }),
    addOnId: uuid("add_on_id")
      .notNull()
      .references(() => addOns.id, { onDelete: "restrict" }),
    quantity: smallint("quantity").notNull().default(1),
    unitPrice: money("unit_price").notNull(),
    currency: currency(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("booking_add_ons_booking_add_on_key").on(
      t.bookingId,
      t.addOnId,
    ),
  ],
);

export const payments = pgTable(
  "payments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    bookingId: uuid("booking_id")
      .notNull()
      .references(() => bookings.id, { onDelete: "cascade" }),
    /** Adapter that produced this row: "paytoday" live, "stub" without keys. */
    provider: text("provider").notNull(),
    /** PayToday's payment_intent_token — the only handle on the transaction. */
    providerReference: text("provider_reference"),
    status: paymentStatusEnum("status").notNull().default("pending"),
    amount: money("amount").notNull(),
    currency: currency(),
    /** Hosted gateway page, so an unpaid booking can resume the same intent. */
    checkoutUrl: text("checkout_url"),
    /** PayToday intents lapse after 30 minutes; past this, issue a new one. */
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    /** Verbatim gateway payload, for reconciliation and dispute handling. */
    raw: jsonb("raw"),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    index("payments_booking_idx").on(t.bookingId),
    index("payments_provider_reference_idx").on(t.providerReference),
    /**
     * There is only ever one bank transfer per booking — a traveller pressing
     * "I have made the transfer" twice is one person being unsure, not two
     * payments. Two concurrent presses used to write two rows and queue the
     * same money twice for the operator.
     *
     * Partial rather than unique on (booking_id, provider): a card payment
     * that failed and was retried is a legitimate second row.
     */
    uniqueIndex("payments_one_bank_transfer_idx")
      .on(t.bookingId)
      .where(sql`${t.provider} = 'bank_transfer'`),
    index("payments_booking_provider_idx").on(
      t.bookingId,
      t.provider,
      t.createdAt.desc(),
    ),
    index("payments_provider_status_idx").on(t.provider, t.status),
  ],
);

/**
 * A single gateway transaction for a multi-leg itinerary quote.
 *
 * The underlying legs remain separate dispatchable bookings. The group payment
 * is recorded separately so the full itinerary amount is never misrepresented
 * as a payment against only the first leg.
 */
export const bookingGroupPayments = pgTable(
  "booking_group_payments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    groupRef: text("group_ref").notNull(),
    provider: text("provider").notNull(),
    providerReference: text("provider_reference"),
    status: paymentStatusEnum("status").notNull().default("pending"),
    amount: money("amount").notNull(),
    currency: currency(),
    checkoutUrl: text("checkout_url"),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    raw: jsonb("raw"),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    index("booking_group_payments_group_idx").on(t.groupRef, t.createdAt.desc()),
    uniqueIndex("booking_group_payments_provider_reference_key")
      .on(t.provider, t.providerReference)
      .where(sql`${t.providerReference} IS NOT NULL`),
    index("booking_group_payments_status_idx").on(t.status, t.createdAt.desc()),
  ],
);

export const dispatchAssignments = pgTable(
  "dispatch_assignments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    bookingId: uuid("booking_id")
      .notNull()
      .references(() => bookings.id, { onDelete: "cascade" }),
    driverId: uuid("driver_id")
      .notNull()
      .references(() => drivers.id, { onDelete: "restrict" }),
    vehicleId: uuid("vehicle_id").references(() => vehicles.id, {
      onDelete: "set null",
    }),
    status: assignmentStatusEnum("status").notNull().default("offered"),
    payoutAmount: money("payout_amount"),
    currency: currency(),
    assignedAt: timestamp("assigned_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    respondedAt: timestamp("responded_at", { withTimezone: true }),
    notes: text("notes"),
    ...timestamps,
  },
  (t) => [
    index("dispatch_assignments_booking_idx").on(t.bookingId),
    index("dispatch_assignments_driver_idx").on(t.driverId),
    index("dispatch_assignments_assigned_at_idx").on(t.assignedAt.desc()),
  ],
);

export const flightStatusEvents = pgTable(
  "flight_status_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    bookingId: uuid("booking_id").references(() => bookings.id, {
      onDelete: "cascade",
    }),
    flightNumber: text("flight_number").notNull(),
    scheduledArrival: timestamp("scheduled_arrival", { withTimezone: true }),
    estimatedArrival: timestamp("estimated_arrival", { withTimezone: true }),
    actualArrival: timestamp("actual_arrival", { withTimezone: true }),
    /** Provider-reported status string, e.g. "landed", "delayed". */
    status: text("status"),
    source: text("source"),
    raw: jsonb("raw"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("flight_status_events_booking_idx").on(t.bookingId),
    index("flight_status_events_flight_number_idx").on(t.flightNumber),
  ],
);

/**
 * Corporate and group leads. Deliberately separate from bookings: these are
 * quoted by hand and may become many bookings, or none.
 */
export const corporateEnquiries = pgTable(
  "corporate_enquiries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyName: text("company_name").notNull(),
    contactName: text("contact_name").notNull(),
    whatsapp: text("whatsapp"),
    email: text("email"),
    needType: enquiryNeedEnum("need_type").notNull(),
    approxPassengers: integer("approx_passengers"),
    /** Free text — corporate travel dates are rarely a clean range. */
    datesNote: text("dates_note"),
    notes: text("notes"),
    status: enquiryStatusEnum("status").notNull().default("new"),
    acquisitionSource: text("acquisition_source"),
    ...timestamps,
  },
  (t) => [
    index("corporate_enquiries_status_idx").on(t.status),
    index("corporate_enquiries_created_at_idx").on(t.createdAt),
  ],
);

/**
 * A structured corporate quotation, priced by the server from the routes
 * table. One quote may carry many line items and eventually become many
 * bookings — or none. The status pipeline is what turns quoting into demand
 * data: industries asking, routes requested, values, and conversion.
 */
export const corporateQuotes = pgTable(
  "corporate_quotes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Human-facing quotation number, e.g. NT-Q-2026-8H3K2M. */
    quoteNumber: text("quote_number").notNull(),
    companyName: text("company_name").notNull(),
    contactName: text("contact_name").notNull(),
    contactPosition: text("contact_position"),
    email: text("email"),
    whatsapp: text("whatsapp"),
    industry: text("industry"),
    companyRegistration: text("company_registration"),
    billingAddress: text("billing_address"),
    /** Selected service slugs, e.g. ["airport_transfers","site_transport"]. */
    services: jsonb("services").notNull(),
    passengers: integer("passengers"),
    vehicles: smallint("vehicles").notNull().default(1),
    /** Free text — corporate travel dates are rarely a clean range. */
    datesNote: text("dates_note"),
    frequency: text("frequency"),
    tripsCount: integer("trips_count").notNull().default(1),
    includeReturn: boolean("include_return").notNull().default(false),
    notes: text("notes"),
    subtotal: money("subtotal").notNull(),
    vatRate: numeric("vat_rate", { precision: 5, scale: 4 })
      .notNull()
      .default("0"),
    vatAmount: money("vat_amount").notNull().default("0.00"),
    total: money("total").notNull(),
    currency: currency(),
    /** True while any requested service could not be auto-priced. */
    isEstimate: boolean("is_estimate").notNull().default(true),
    status: quoteStatusEnum("status").notNull().default("quoted"),
    validUntil: timestamp("valid_until", { withTimezone: true }),
    acquisitionSource: text("acquisition_source"),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("corporate_quotes_number_key").on(t.quoteNumber),
    index("corporate_quotes_status_idx").on(t.status),
    index("corporate_quotes_created_at_idx").on(t.createdAt),
  ],
);

export const corporateQuoteItems = pgTable(
  "corporate_quote_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    quoteId: uuid("quote_id")
      .notNull()
      .references(() => corporateQuotes.id, { onDelete: "cascade" }),
    description: text("description").notNull(),
    quantity: integer("quantity").notNull().default(1),
    /** Null for items that need manual pricing before the quote is formal. */
    unitPrice: money("unit_price"),
    lineTotal: money("line_total"),
    currency: currency(),
    sortOrder: smallint("sort_order").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("corporate_quote_items_quote_idx").on(t.quoteId)],
);

/**
 * Real customer reviews only. Nothing renders publicly until a row is
 * explicitly published — the site must never show fabricated social proof.
 */
export const reviews = pgTable(
  "reviews",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    bookingId: uuid("booking_id").references(() => bookings.id, {
      onDelete: "set null",
    }),
    authorName: text("author_name").notNull(),
    authorContext: text("author_context"),
    rating: smallint("rating").notNull(),
    body: text("body").notNull(),
    /** Where it came from: "google", "whatsapp", "direct". */
    source: text("source").notNull().default("direct"),
    isPublished: boolean("is_published").notNull().default(false),
    ...timestamps,
  },
  (t) => [index("reviews_published_idx").on(t.isPublished)],
);

/* -------------------------------------------------------------------------- */
/* Invoices                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * A tax invoice for money that has arrived.
 *
 * One row per paid thing — a booking group, a single booking, a charter —
 * issued the moment the payment is confirmed and never edited after. The
 * amounts are copied here rather than read back from the bookings, because
 * an invoice is a record of what was paid on the day, and a booking row is
 * edited, cancelled and re-priced long after. `lines` holds the itemisation
 * as it was printed.
 *
 * `invoice_number` is drawn from `invoice_number_seq` in the insert itself
 * (see lib/invoices/issue.ts), so two confirmations in the same second get
 * different numbers and a gap in the sequence means a transaction rolled
 * back, not that an invoice was deleted — rows here are never deleted.
 */
export const invoices = pgTable(
  "invoices",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    invoiceNumber: text("invoice_number").notNull(),
    /** "booking" for transfers and itineraries, "charter" for a charter quote. */
    kind: text("kind").notNull(),
    /** The itinerary, or the single booking's own ref when it has no group. */
    groupRef: text("group_ref"),
    charterQuoteId: uuid("charter_quote_id").references(() => charterQuotes.id, {
      onDelete: "restrict",
    }),
    /** The private URL. Unguessable, like a quote link. */
    publicToken: text("public_token").notNull(),
    customerName: text("customer_name").notNull(),
    customerEmail: text("customer_email"),
    customerWhatsapp: text("customer_whatsapp"),
    /** [{ description, quantity, unitAmount, amount }] as printed. */
    lines: jsonb("lines").notNull(),
    subtotal: money("subtotal").notNull(),
    vatRate: numeric("vat_rate", { precision: 4, scale: 3 }).notNull().default("0"),
    vatAmount: money("vat_amount").notNull().default("0"),
    total: money("total").notNull(),
    currency: currency(),
    /** "bank_transfer" or the gateway's name. */
    paymentMethod: text("payment_method").notNull(),
    paymentReference: text("payment_reference"),
    paidAt: timestamp("paid_at", { withTimezone: true }).notNull(),
    issuedAt: timestamp("issued_at", { withTimezone: true }).notNull().defaultNow(),
    emailedAt: timestamp("emailed_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("invoices_number_key").on(t.invoiceNumber),
    uniqueIndex("invoices_token_key").on(t.publicToken),
    // One invoice per paid thing. Partial, so the nullable column does not
    // collapse every charter onto one row.
    uniqueIndex("invoices_group_ref_key").on(t.groupRef).where(sql`group_ref IS NOT NULL`),
    uniqueIndex("invoices_charter_key").on(t.charterQuoteId).where(sql`charter_quote_id IS NOT NULL`),
  ],
);

/**
 * The link to the Xero organisation the books are kept in. One row.
 *
 * Tokens are stored encrypted (lib/xero/crypto.ts): the refresh token is a
 * standing key to the company's accounts and this repository is public.
 */
export const xeroConnection = pgTable("xero_connection", {
  /** Always 1. There is one set of books. */
  id: smallint("id").primaryKey().default(1),
  tenantId: text("tenant_id"),
  tenantName: text("tenant_name"),
  /** Every organisation the approval covered, when it covered more than one. */
  tenants: jsonb("tenants").notNull().default(sql`'[]'::jsonb`),
  accessToken: text("access_token").notNull(),
  refreshToken: text("refresh_token").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  /** Where income is recorded, e.g. "200". */
  salesAccountCode: text("sales_account_code"),
  /** The Xero account a card payment lands in, and a bank transfer. */
  cardAccountId: text("card_account_id"),
  bankAccountId: text("bank_account_id"),
  ...timestamps,
});

/**
 * What became of each invoice in Xero. Kept beside `invoices`, never as
 * columns on it: a column the live database does not have yet would break
 * every invoice read, and invoices are on the money path.
 */
export const xeroInvoiceSync = pgTable("xero_invoice_sync", {
  invoiceId: uuid("invoice_id")
    .primaryKey()
    .references(() => invoices.id, { onDelete: "cascade" }),
  xeroInvoiceId: text("xero_invoice_id"),
  paymentRecorded: boolean("payment_recorded").notNull().default(false),
  /** Left out on purpose: a test payment, or one already entered by hand. */
  skipped: boolean("skipped").notNull().default(false),
  /** The last thing Xero refused, in words an operator can act on. */
  error: text("error"),
  attempts: integer("attempts").notNull().default(0),
  syncedAt: timestamp("synced_at", { withTimezone: true }),
  ...timestamps,
});

/* -------------------------------------------------------------------------- */
/* Inferred types                                                              */
/* -------------------------------------------------------------------------- */

export type Route = typeof routes.$inferSelect;
export type Invoice = typeof invoices.$inferSelect;
export type NewRoute = typeof routes.$inferInsert;
export type VehicleClass = typeof vehicleClasses.$inferSelect;
export type NewVehicleClass = typeof vehicleClasses.$inferInsert;
export type Customer = typeof customers.$inferSelect;
export type NewCustomer = typeof customers.$inferInsert;
export type Booking = typeof bookings.$inferSelect;
export type NewBooking = typeof bookings.$inferInsert;
export type Payment = typeof payments.$inferSelect;
export type NewPayment = typeof payments.$inferInsert;

export type CharterQuote = typeof charterQuotes.$inferSelect;
export type CharterQuoteVersion = typeof charterQuoteVersions.$inferSelect;

export type CorporateEnquiry = typeof corporateEnquiries.$inferSelect;
export type CorporateQuote = typeof corporateQuotes.$inferSelect;
export type NewCorporateQuote = typeof corporateQuotes.$inferInsert;
export type CorporateQuoteItem = typeof corporateQuoteItems.$inferSelect;
export type Review = typeof reviews.$inferSelect;
export type NewCorporateEnquiry = typeof corporateEnquiries.$inferInsert;

export type RouteCategory = (typeof routeCategoryEnum.enumValues)[number];
export type EnquiryNeed = (typeof enquiryNeedEnum.enumValues)[number];
export type EnquiryStatus = (typeof enquiryStatusEnum.enumValues)[number];
export type PricingUnit = (typeof pricingUnitEnum.enumValues)[number];
export type QuoteStatus = (typeof quoteStatusEnum.enumValues)[number];
export type BookingStatus = (typeof bookingStatusEnum.enumValues)[number];

export type DriverStatus = (typeof driverStatusEnum.enumValues)[number];

export type AssignmentStatus = (typeof assignmentStatusEnum.enumValues)[number];
export type CustomerType = (typeof customerTypeEnum.enumValues)[number];
export type PaymentStatus = (typeof paymentStatusEnum.enumValues)[number];

/**
 * Places an operator has pinned and measured: lodges, guest farms, hotels.
 *
 * The road model prices between 49 towns, gates and airports. A traveller asks
 * for a lodge. Until now the gap was closed by hand on every enquiry — pick
 * the nearest town, type the lodge's name over it, remember the last stretch.
 * A row here closes it once: the pin, the node the access drive starts from,
 * and the measured length of that drive. From then on the place is priced to
 * the door everywhere a town is.
 *
 * Nothing in this table is typed from memory. `access_km` comes from a
 * Directions measurement of the pin an operator confirmed on a map, or from a
 * figure the operator entered and is recorded as having entered.
 */
export const places = pgTable(
  "places",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    lat: numeric("lat", { precision: 9, scale: 6 }).notNull(),
    lng: numeric("lng", { precision: 9, scale: 6 }).notNull(),
    /** A slug from the built-in road model. Checked in code, not by a key. */
    anchorSlug: text("anchor_slug").notNull(),
    accessKm: numeric("access_km", { precision: 7, scale: 2 }).notNull(),
    /** "tar" or "gravel". Gravel unless the operator says otherwise. */
    accessSurface: text("access_surface").notNull().default("gravel"),
    /** Where `access_km` came from: "mapbox" (measured) or "operator" (entered). */
    measuredBy: text("measured_by").notNull().default("operator"),
    /** No trip to or from here is sold below this. Null for none. */
    minimumFare: money("minimum_fare"),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("places_slug_key").on(t.slug)],
);

export type Place = typeof places.$inferSelect;

/**
 * Enquiries read from the bookings mailbox.
 *
 * The operator's working day began by copying an email out of a mail client
 * and pasting it into the quote planner. This table is the mailbox as the
 * site sees it: one row per message, read over IMAP without marking, moving
 * or deleting anything, so the mail client keeps working exactly as before.
 *
 * A row is a copy for working from, not the record of the correspondence —
 * that stays in the mailbox. Bodies are stored as plain text, trimmed, and
 * are only ever rendered as text.
 */
export const inboxMessages = pgTable(
  "inbox_messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** The Message-ID header, or a hash where a sender omits one. */
    messageId: text("message_id").notNull(),
    /** The server's UID in the inbox: how the next sync knows where to resume. */
    uid: integer("uid").notNull(),
    fromName: text("from_name"),
    fromEmail: text("from_email").notNull(),
    subject: text("subject").notNull().default(""),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull(),
    bodyText: text("body_text").notNull().default(""),
    /** "enquiry", "reply" or "other": a first sort, made without a model. */
    kind: text("kind").notNull().default("other"),
    /** "new", "handled" or "ignored". Only an operator changes it. */
    status: text("status").notNull().default("new"),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("inbox_messages_message_id_key").on(t.messageId),
    index("inbox_messages_received_idx").on(t.receivedAt.desc()),
    index("inbox_messages_from_idx").on(t.fromEmail),
  ],
);

export type InboxMessage = typeof inboxMessages.$inferSelect;

/**
 * What each emailed enquiry asked for: the demand record.
 *
 * One row per inbox message that has been read, whether or not it turned out
 * to be an enquiry (a row with `isEnquiry` false exists so the message is not
 * read twice). It holds what was asked, not what was sold — the sold side is
 * the bookings table — because vehicle acquisition should follow what people
 * want, including the trips we could not serve.
 *
 * Place names are kept as written and resolved against the road model when
 * the figures are drawn, so a lodge verified later counts retroactively.
 */
export const demandRecords = pgTable(
  "demand_records",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    inboxMessageId: uuid("inbox_message_id")
      .notNull()
      .references(() => inboxMessages.id, { onDelete: "cascade" }),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull(),
    fromEmail: text("from_email"),
    isEnquiry: boolean("is_enquiry").notNull(),
    customerName: text("customer_name"),
    phone: text("phone"),
    /** ISO country, and whether it came from the phone number or the email domain. */
    country: text("country"),
    countryBasis: text("country_basis"),
    passengers: integer("passengers"),
    vehicleRequested: text("vehicle_requested"),
    tripKind: text("trip_kind"),
    travelDate: text("travel_date"),
    stops: jsonb("stops").$type<string[]>().notNull().default([]),
    /** "business", "private" or "unknown". Null on a row read before this was asked: it is read again. */
    senderType: text("sender_type"),
    organisation: text("organisation"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("demand_records_message_key").on(t.inboxMessageId),
    index("demand_records_received_idx").on(t.receivedAt.desc()),
  ],
);

/**
 * A business that sends us travellers: a tour operator, an agency, a company.
 *
 * Its details were retyped on every quote, and nothing joined its enquiries,
 * quotes and payments together. An account is recognised by its contact
 * address or by its own email domain (never a shared one such as gmail.com),
 * so nothing has to be linked by hand and no existing table changes.
 *
 * The agreed discount is a record of what was agreed, shown where a quote is
 * written. It is not applied by the system: a price is still set by the
 * operator or computed by the model, and the customer never sends one.
 */
export const businessAccounts = pgTable(
  "business_accounts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    kind: text("kind").notNull().default("other"),
    contactName: text("contact_name"),
    email: text("email"),
    emailDomain: text("email_domain"),
    whatsapp: text("whatsapp"),
    discountPercent: numeric("discount_percent", { precision: 5, scale: 2 }),
    terms: text("terms"),
    notes: text("notes"),
    isActive: boolean("is_active").notNull().default(true),
    ...timestamps,
  },
  (t) => [uniqueIndex("business_accounts_name_key").on(sql`lower(${t.name})`)],
);

export type BusinessAccount = typeof businessAccounts.$inferSelect;

