/**
 * A trip a traveller builds on the site: several drives, one payment.
 *
 * The guarantees are about rows, so they are tested against rows. The ones
 * that matter: the total the traveller is shown is exactly the sum of the
 * legs saved; a trip is saved whole or not at all; a retry never books it
 * twice; and nothing about the price comes from the caller.
 */
import { eq, inArray } from "drizzle-orm";

import { tripFormSchema } from "@/lib/booking/trip-schema";

let passed = 0;
let failed = 0;

function check(name: string, condition: boolean, detail = "") {
  if (condition) {
    passed += 1;
    console.log(`  ok   ${name}`);
  } else {
    failed += 1;
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

const VEHICLE = "ee436195-7c01-5604-b31d-de90e000ff07";
const TAG = `trip-test-${Date.now()}`;

/** A date safely in the future, as yyyy-mm-dd. */
function daysAhead(days: number): string {
  return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
}

const base = {
  legs: [
    { from: "swakopmund", to: "hosea-kutako", date: daysAhead(20), time: "15:00", vehicleClassId: VEHICLE },
    { from: "hosea-kutako", to: "windhoek", date: daysAhead(21), time: "07:45", vehicleClassId: VEHICLE },
  ],
  passengers: 1,
  luggageCount: 1,
  fullName: "Trip Test Traveller",
  whatsapp: "+14165550100",
  email: `${TAG}@example.test`,
  notes: "",
  acquisitionSource: "",
  adClickId: "",
  adClickKind: "" as const,
};

console.log("\nwhat the form accepts");
check("two drives with a traveller is a trip", tripFormSchema.safeParse(base).success);
check(
  "one drive is not a trip, and says where to go instead",
  (() => {
    const r = tripFormSchema.safeParse({ ...base, legs: base.legs.slice(0, 1) });
    return !r.success && /single transfer/.test(r.error.issues[0]?.message ?? "");
  })(),
);
check(
  "seven drives is past what the page takes",
  !tripFormSchema.safeParse({ ...base, legs: Array(7).fill(base.legs[0]) }).success,
);
check(
  "THE RULE: the form has no price field to send",
  !("price" in tripFormSchema.shape) && !("total" in tripFormSchema.shape),
);
check(
  "a trip needs a mobile number and an email, like any card booking",
  !tripFormSchema.safeParse({ ...base, email: "" }).success &&
    !tripFormSchema.safeParse({ ...base, whatsapp: "" }).success,
);

async function withDatabase() {
  if (!process.env.DATABASE_URL) {
    console.log("\n  -- the row checks are skipped, no DATABASE_URL");
    return;
  }
  const { getDb } = await import("@/db");
  const { bookings, customers, vehicleClasses } = await import("@/db/schema");
  const { priceTripLegs, saveTrip } = await import("@/lib/booking/trip");
  const db = getDb();

  const [seeded] = await db.select({ id: vehicleClasses.id }).from(vehicleClasses).limit(1);
  if (!seeded) {
    console.log("\n  -- the row checks are skipped, no vehicle classes are seeded");
    return;
  }
  const withVehicle = <T extends { legs: typeof base.legs }>(input: T): T => ({
    ...input,
    legs: input.legs.map((leg) => ({ ...leg, vehicleClassId: seeded.id })),
  });
  const trip = withVehicle(base);

  try {
    console.log("\npricing");
    const priced = await priceTripLegs(trip.legs);
    check("every drive is priced", priced.legs.every((leg) => leg.ok));
    check(
      "THE RULE: the total is the legs added, to the cent",
      priced.total ===
        (
          priced.legs.reduce((sum, leg) => sum + (leg.ok ? Math.round(Number(leg.price) * 100) : 0), 0) / 100
        ).toFixed(2),
      String(priced.total),
    );
    const unknown = await priceTripLegs([{ ...trip.legs[0], to: "no-such-place" }]);
    check(
      "a place we cannot price says so, and there is no total",
      !unknown.legs[0].ok && unknown.total === null,
    );

    console.log("\nsaving");
    const saved = await saveTrip(trip);
    check("the trip saves", saved.ok, saved.ok ? "" : saved.message);
    if (!saved.ok) throw new Error("cannot continue without a saved trip");

    const rows = await db.select().from(bookings).where(eq(bookings.groupRef, saved.groupRef));
    check("one booking per drive, under one reference", rows.length === 2, String(rows.length));
    check(
      "THE RULE: the rows add up to the total the traveller was shown",
      (rows.reduce((sum, row) => sum + Math.round(Number(row.customerPrice) * 100), 0) / 100).toFixed(2) ===
        priced.total && saved.total === priced.total,
      `${saved.total} vs ${priced.total}`,
    );
    check(
      "payout and contribution reconcile on every leg",
      rows.every(
        (row) =>
          Math.round((Number(row.driverPayout) + Number(row.contribution)) * 100) ===
          Math.round(Number(row.customerPrice) * 100),
      ),
    );
    check("every leg is unpaid and waiting", rows.every((row) => row.status === "pending_payment"));
    check(
      "each leg carries its own pickup time",
      new Set(rows.map((row) => row.scheduledAt.getTime())).size === 2,
    );

    console.log("\na second press does not book it twice");
    const again = await saveTrip(trip);
    check(
      "THE RULE: the same trip returns the same reference",
      again.ok && again.groupRef === saved.groupRef,
      again.ok ? again.groupRef : again.message,
    );
    const afterRetry = await db
      .select({ ref: bookings.ref })
      .from(bookings)
      .innerJoin(customers, eq(bookings.customerId, customers.id))
      .where(eq(customers.email, trip.email));
    check("and no extra rows were written", afterRetry.length === 2, String(afterRetry.length));

    console.log("\nwhat is refused whole");
    const backwards = await saveTrip({
      ...trip,
      legs: [trip.legs[0], { ...trip.legs[1], date: trip.legs[0].date, time: "15:30" }],
    });
    check(
      "a drive that starts before the last one arrives",
      !backwards.ok && backwards.legIndex === 1,
      backwards.ok ? "saved" : backwards.message,
    );
    const past = await saveTrip({
      ...trip,
      legs: [{ ...trip.legs[0], date: "2020-01-01" }, trip.legs[1]],
    });
    check("a drive in the past", !past.ok && past.legIndex === 0);
    const crowd = await saveTrip({ ...trip, passengers: 12 });
    check("a party the vehicle cannot carry", !crowd.ok && /seats/.test(crowd.message));
    const halfKnown = await saveTrip({
      ...trip,
      email: `other-${trip.email}`,
      legs: [trip.legs[0], { ...trip.legs[1], to: "no-such-place" }],
    });
    const orphans = await db
      .select({ ref: bookings.ref })
      .from(bookings)
      .innerJoin(customers, eq(bookings.customerId, customers.id))
      .where(eq(customers.email, `other-${trip.email}`));
    check(
      "THE RULE: a trip with one unpriceable drive saves nothing at all",
      !halfKnown.ok && orphans.length === 0,
      String(orphans.length),
    );
  } finally {
    const mine = await db
      .select({ id: customers.id })
      .from(customers)
      .where(inArray(customers.email, [trip.email, `other-${trip.email}`]));
    const ids = mine.map((row) => row.id);
    if (ids.length > 0) {
      await db.delete(bookings).where(inArray(bookings.customerId, ids));
      await db.delete(customers).where(inArray(customers.id, ids));
    }
  }
}

withDatabase()
  .catch((error) => {
    failed += 1;
    console.log(`  FAIL the row checks crashed — ${error instanceof Error ? error.message : error}`);
  })
  .finally(() => {
    console.log(`\n${passed} passed, ${failed} failed`);
    process.exit(failed > 0 ? 1 : 0);
  });
