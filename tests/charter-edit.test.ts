/**
 * Changing a charter quote after it was saved.
 *
 * A client changed their mind about the vehicle and the only route was to
 * build the trip again under a new quote number. An edit now reopens the
 * saved quote in the planner and saves back onto it. Held here: the saved
 * answers come back whole or not at all, the quote keeps its number and its
 * history, the customer's link survives only when the new price needs no
 * second look, and nothing changes once money is involved.
 */
import { linkSurvivesEdit, readEditableCharter } from "@/lib/charter/edit";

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

const stop = (label: string, lat: number, lng: number) => ({
  label,
  coordinates: { lat, lng },
  source: "namibia_destination_catalog",
  providerId: `catalog:${label}`,
});

const VEHICLE = "11111111-1111-4111-8111-111111111111";
const snapshot = (overrides: Record<string, unknown> = {}, result: Record<string, unknown> = {}) => ({
  schemaVersion: 1,
  request: {
    stops: [stop("Walvis Bay", -22.957, 14.505), stop("Kulala Desert Lodge", -24.62, 15.7), stop("Walvis Bay", -22.957, 14.505)],
    vehicleClassId: VEHICLE,
    pickupPositioningKm: 396,
    postTripPositioningKm: 396,
    positioningSource: "measured",
    localKm: 40,
    vehicleHireDays: 3,
    vehicleHireDailyRate: null,
    driverDays: 3,
    driverDailyRate: 0,
    driverRatePerKm: 1.5,
    accommodationNights: 2,
    accommodationRate: 450,
    parkFees: 300,
    otherCosts: 0,
    customerPrice: null,
    ...overrides,
  },
  settings: { targetContributionMargin: 0.25, paymentFeeRate: 0.035 },
  result: { finalPrice: 8502, costs: { expectedCost: 6000 }, override: { applied: false }, ...result },
  customerBrief: { summary: "Two nights at Kulala" },
});

console.log("\nreopening a saved quote");
const prefill = readEditableCharter(snapshot());
check("every stop comes back, in order, repeats kept", prefill?.stops.map((s) => s.label).join(" > ") === "Walvis Bay > Kulala Desert Lodge > Walvis Bay");
check("the vehicle is the one saved", prefill?.vehicleClassId === VEHICLE);
check("days, nights and typed costs come back as saved", prefill?.vehicleHireDays === "3" && prefill.accommodationNights === "2" && prefill.parkFees === "300" && prefill.localKm === "40");
check("a measured empty run is left blank, to be measured again", prefill?.pickupPositioningKm === "" && prefill.postTripPositioningKm === "");
check("the reference hire rate is left blank", prefill?.vehicleHireDailyRate === "");
check("the current price is shown, and known to be the suggested one", prefill?.currentPrice === 8502 && prefill.priceWasTyped === false);
check("the customer's brief travels with the quote", prefill?.customerBrief?.summary === "Two nights at Kulala");

const typed = readEditableCharter(snapshot({ positioningSource: "entered", pickupPositioningKm: 0, postTripPositioningKm: 120, vehicleHireDailyRate: 1850 }, { override: { applied: true } }));
check("empty runs the operator typed are kept, a typed zero included", typed?.pickupPositioningKm === "0" && typed.postTripPositioningKm === "120");
check("a hire rate the operator typed is kept", typed?.vehicleHireDailyRate === "1850");
check("a price the operator typed is known as one", typed?.priceWasTyped === true);

check(
  "THE RULE: a quote with one unreadable stop is refused, not reopened short",
  readEditableCharter(snapshot({ stops: [stop("Walvis Bay", -22.957, 14.505), { label: "Somewhere" }, stop("Sesriem", -24.48, 15.8)] })) === null,
);
check("a quote with no vehicle is refused", readEditableCharter(snapshot({ vehicleClassId: "" })) === null);
check("nonsense is refused", readEditableCharter(null) === null && readEditableCharter("x") === null && readEditableCharter({}) === null);

console.log("\nthe customer's link");
const now = new Date("2026-12-24T12:00:00Z");
const later = new Date("2026-12-30T12:00:00Z");
const link = (o: Partial<Parameters<typeof linkSurvivesEdit>[0]>) =>
  linkSurvivesEdit({ status: "sent", hasToken: true, validUntil: later, belowTargetMargin: false, now, ...o });
check("a sent quote keeps its link when the new price clears the target", link({}) === true);
check("THE RULE: a price below target never reaches the customer without a reason", link({ belowTargetMargin: true }) === false);
check("a draft has no link to keep", link({ status: "draft", hasToken: false, validUntil: null }) === false);
check("an expired link is not revived by an edit", link({ validUntil: new Date("2026-12-23T12:00:00Z") }) === false);

async function rows() {
  console.log("\nsaved against real rows");
  if (!process.env.DATABASE_URL) {
    console.log("  -- the row checks are skipped, no DATABASE_URL");
    return;
  }
  const { getDb } = await import("@/db");
  const { charterQuotes, charterQuoteVersions, charterQuotePayments, vehicleClasses } = await import("@/db/schema");
  const { saveCharterEdit } = await import("@/lib/charter/edit-save");
  const { asc, eq } = await import("drizzle-orm");
  const db = getDb();
  const classes = await db.select().from(vehicleClasses).limit(2);
  if (classes.length < 2) {
    console.log("  -- skipped, fewer than two vehicle classes in this database");
    return;
  }
  const [car, suv] = classes;
  const made: string[] = [];
  const seed = async (status: "draft" | "sent", suffix: string) => {
    const [quote] = await db.insert(charterQuotes).values({
      quoteNumber: `NT-CQ-TEST-${suffix}-${Date.now()}`,
      status,
      publicToken: status === "sent" ? `tok-${suffix}-${Date.now()}` : null,
      validUntil: status === "sent" ? later : null,
      issuedAt: status === "sent" ? now : null,
      customerName: "Test Traveller",
      customerEmail: "traveller@example.test",
      vehicleClassId: car.id,
      itinerarySnapshot: { stops: [] },
      costSnapshot: {},
      pricingSnapshot: {},
      total: "8502.00",
      currentVersion: 1,
    }).returning();
    await db.insert(charterQuoteVersions).values({ quoteId: quote.id, version: 1, status, snapshot: snapshot(), total: "8502.00", changeReason: "Initial draft" });
    made.push(quote.id);
    return quote;
  };
  const edit = (id: string, total: string, belowTargetMargin = false) =>
    saveCharterEdit(db, {
      id,
      customerName: "Test Traveller",
      customerEmail: "traveller@example.test",
      customerWhatsapp: null,
      vehicleClassId: suv.id,
      itinerarySnapshot: { stops: [{ label: "Walvis Bay" }] },
      costSnapshot: { edited: true },
      pricingSnapshot: { edited: true },
      snapshot: snapshot({ vehicleClassId: suv.id }, { finalPrice: Number(total) }),
      total,
      belowTargetMargin,
      changeReason: "Customer asked for a 4x4",
    }, now);

  try {
    const sent = await seed("sent", "A");
    const first = await edit(sent.id, "11200.00");
    const [after] = await db.select().from(charterQuotes).where(eq(charterQuotes.id, sent.id));
    const versions = await db.select().from(charterQuoteVersions).where(eq(charterQuoteVersions.quoteId, sent.id)).orderBy(asc(charterQuoteVersions.version));
    check("the edit is saved", first.ok === true, first.ok ? "" : first.message);
    check("THE RULE: the quote keeps its number", after.quoteNumber === sent.quoteNumber);
    check("the vehicle and the total are the new ones", after.vehicleClassId === suv.id && after.total === "11200.00");
    check("THE RULE: the earlier version is still on record, untouched", versions.length === 2 && versions[0].total === "8502.00" && versions[0].changeReason === "Initial draft");
    check("the new version says what changed", versions[1]?.version === 2 && versions[1].changeReason === "Customer asked for a 4x4" && after.currentVersion === 2);
    check("a sent quote at a sound price keeps the same link and expiry", first.ok && first.linkKept && after.status === "sent" && after.publicToken === sent.publicToken && after.validUntil?.getTime() === later.getTime());

    const thin = await edit(sent.id, "6100.00", true);
    const [withdrawn] = await db.select().from(charterQuotes).where(eq(charterQuotes.id, sent.id));
    check("THE RULE: a below-target edit withdraws the link and returns the quote to a draft", thin.ok && !thin.linkKept && withdrawn.status === "draft" && withdrawn.publicToken === null && withdrawn.validUntil === null);

    const open = await seed("sent", "B");
    await db.insert(charterQuotePayments).values({ quoteId: open.id, provider: "paytoday", providerReference: `ref-open-${Date.now()}`, status: "pending", amount: "8502.00", expiresAt: new Date(now.getTime() + 20 * 60_000) });
    const blocked = await edit(open.id, "11200.00");
    const [untouched] = await db.select().from(charterQuotes).where(eq(charterQuotes.id, open.id));
    check("THE RULE: nothing changes under an open card payment page", !blocked.ok && /card payment page/.test(blocked.message) && untouched.total === "8502.00" && untouched.currentVersion === 1, blocked.ok ? "saved" : blocked.message);

    const stale = await seed("sent", "C");
    await db.insert(charterQuotePayments).values({ quoteId: stale.id, provider: "paytoday", providerReference: `ref-stale-${Date.now()}`, status: "pending", amount: "8502.00", expiresAt: new Date(now.getTime() - 60_000) });
    check("a card page that has already closed does not block an edit", (await edit(stale.id, "11200.00")).ok === true);

    const paid = await seed("sent", "D");
    await db.insert(charterQuotePayments).values({ quoteId: paid.id, provider: "bank_transfer", providerReference: `ref-paid-${Date.now()}`, status: "paid", amount: "8502.00", paidAt: now });
    const refused = await edit(paid.id, "11200.00");
    const [kept] = await db.select().from(charterQuotes).where(eq(charterQuotes.id, paid.id));
    check("THE RULE: a quote that has been paid cannot be changed", !refused.ok && /Money has been received/.test(refused.message) && kept.total === "8502.00");

    const gone = await edit("00000000-0000-4000-8000-000000000000", "1.00");
    check("a quote that does not exist is an answer, not a crash", !gone.ok && /no longer exists/.test(gone.message));
  } finally {
    for (const id of made) {
      await db.delete(charterQuotePayments).where(eq(charterQuotePayments.quoteId, id));
      await db.delete(charterQuotes).where(eq(charterQuotes.id, id));
    }
  }
}

rows()
  .catch((error) => {
    failed += 1;
    console.log(`  FAIL crashed — ${error instanceof Error ? error.stack : error}`);
  })
  .finally(() => {
    console.log(`\n${passed} passed, ${failed} failed`);
    process.exit(failed > 0 ? 1 : 0);
  });
