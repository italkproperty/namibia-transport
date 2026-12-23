/**
 * Charter costing and approval, after the December 2026 audit.
 *
 * Four things went wrong before these existed, and each is held here:
 * the car was counted twice (daily hire plus per-kilometre wear), a driver
 * waiting at a lodge was paid nothing, a quote below target could not be
 * issued at all, and a saved quote's price could not be changed.
 */
import {
  approvalProblem,
  readQuoteEconomics,
  reviseSnapshotPrice,
} from "@/lib/charter/approval";
import { calculateCharterCost } from "@/lib/charter/costing";
import { CHARTER_VEHICLE_HIRE_PROFILES, DEFAULT_FUEL_PRICES } from "@/lib/charter/defaults";
import { charterCostItems, hireRateExpired } from "@/lib/charter/quote-costing";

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

/* ------------------------------------------------------------ the costing */

console.log("\nwhat a charter costs");

check(
  "fuel is priced at the operator's figures",
  DEFAULT_FUEL_PRICES.petrol === 26.57 && DEFAULT_FUEL_PRICES.diesel === 29.95,
);
check(
  "THE RULE: every hire rate is recorded as covering wear",
  Object.values(CHARTER_VEHICLE_HIRE_PROFILES).every((profile) => profile.supplierPackage),
);

// A seven-day SUV trip: 1,478 km with the customer, 300 km to fetch, 280 back.
const items = charterCostItems({
  vehicleHireDays: 7,
  vehicleHireDailyRate: 1700,
  totalDrivenKm: 1478 + 300 + 280,
  driverRatePerKm: 1.5,
  driverDays: 7,
  driverDailyRate: 400,
  accommodationNights: 6,
  accommodationRate: 450,
  parkFees: 0,
  otherCosts: 0,
});
const cost = calculateCharterCost({
  passengerKm: 1478,
  positioningKm: 580,
  localKm: 0,
  fuel: { fuelType: "diesel", litresPer100Km: 10.5, pricePerLitre: 29.95 },
  // Zero, because the hire covers it. This is the double count, removed.
  nonFuelRunningCostPerKm: 0,
  items,
});
const line = (id: string) => cost.itemisedCosts.find((item) => item.id === id)?.amount ?? 0;

check("fuel is charged on every kilometre driven, empty runs included", cost.totalDrivenKm === 2058);
check(
  "at 10.5 L/100 km and N$29.95 a litre",
  cost.fuelCost === Math.round(2058 * 0.105 * 29.95 * 100) / 100,
  String(cost.fuelCost),
);
check("the car is charged once: seven days of hire", line("vehicle-hire") === 11900);
check("THE RULE: and no wear is added on top of the hire", cost.nonFuelRunningCost === 0);
check("the driver is paid for every kilometre, empty runs included", line("driver-distance") === 3087);
check("THE RULE: and separately for the days away", line("driver-days") === 2800);
check(
  "the total is its parts",
  cost.expectedCost ===
    Math.round((cost.fuelCost + 11900 + 3087 + 2800 + 2700) * 100) / 100,
  String(cost.expectedCost),
);
check(
  "a day rate of zero is allowed and simply costs nothing",
  calculateCharterCost({
    passengerKm: 100,
    positioningKm: 0,
    localKm: 0,
    fuel: { fuelType: "petrol", litresPer100Km: 8, pricePerLitre: 26.57 },
    nonFuelRunningCostPerKm: 0,
    items: charterCostItems({
      vehicleHireDays: 1,
      vehicleHireDailyRate: 950,
      totalDrivenKm: 100,
      driverRatePerKm: 1.5,
      driverDays: 1,
      driverDailyRate: 0,
      accommodationNights: 0,
      accommodationRate: 0,
      parkFees: 0,
      otherCosts: 0,
    }),
  }).expectedCost === Math.round((100 * 0.08 * 26.57 + 950 + 150) * 100) / 100,
);

console.log("\na dated supplier tariff");
check("is good on its last day", !hireRateExpired("2026-12-31", new Date("2026-12-31T20:00:00+02:00")));
check("and lapsed the morning after", hireRateExpired("2026-12-31", new Date("2027-01-01T08:00:00+02:00")));
check("a rate with no end date never lapses", !hireRateExpired(undefined, new Date("2030-01-01T00:00:00Z")));

/* ------------------------------------------------------------ the approval */

const snapshot = (price: number, expectedCost: number) => ({
  schemaVersion: 1,
  settings: { targetContributionMargin: 0.25, paymentFeeRate: 0.048 },
  result: {
    finalPrice: price,
    costs: { expectedCost },
    suggested: { suggestedPrice: 110000 },
    actual: { contribution: 999999, contributionMargin: 0.99 },
  },
});

console.log("\nwhether a quote may go out");

const healthy = readQuoteEconomics(snapshot(110000, 70000))!;
check("a quote at target is normal", healthy.level === "normal", healthy.level);
check("and needs nothing to issue", approvalProblem(healthy.level, "", false) === null);

const thin = readQuoteEconomics(snapshot(90000, 70000))!;
check("a quote that earns less than target is below target", thin.level === "below-target", thin.level);
check("it is refused without a reason", approvalProblem(thin.level, "", false) !== null);
check(
  "THE RULE: and issues with one — a target is advice, not a lock",
  approvalProblem(thin.level, "Repeat client, agreed by phone", false) === null,
);

// The quote that started this: N$80,750 against N$80,607.05 of recorded cost.
const stuck = readQuoteEconomics(snapshot(80750, 80607.05))!;
check("the real stuck quote reads as a loss once the card fee is counted", stuck.level === "loss");
check(
  "its card fee is 4.8% of the price",
  stuck.paymentFee === 3876,
  String(stuck.paymentFee),
);
check(
  "and it is shown what it keeps if paid by bank transfer instead",
  stuck.contributionWithoutFee === 142.95,
  String(stuck.contributionWithoutFee),
);
check("a loss is refused on a reason alone", approvalProblem("loss", "Strategic client", false) !== null);
check(
  "THE RULE: and issues with a reason and an acknowledgement, no second password",
  approvalProblem("loss", "Strategic client, supplier package agreed", true) === null,
);
check(
  "the stored margin is not trusted: it is recomputed from price and cost",
  healthy.contribution !== 999999 && Math.abs(healthy.contribution - (110000 - 70000 - 5280)) < 0.01,
  String(healthy.contribution),
);
check(
  "a version with no price or cost cannot be judged, and says so",
  readQuoteEconomics({ result: {} }) === null && readQuoteEconomics(null) === null,
);

/* -------------------------------------------------------- changing a price */

console.log("\nchanging the price on a saved quote");

const at = new Date("2026-12-23T10:00:00Z");
const revised = reviseSnapshotPrice(snapshot(80750, 80607.05), 112000, "Client accepted the revised figure", at)!;
check("the new version carries the new price", revised.economics.price === 112000);
check("the recorded cost is untouched", revised.economics.expectedCost === 80607.05);
check(
  "THE RULE: the margin is recalculated from that unchanged cost",
  Math.abs(revised.economics.contribution - (112000 - 80607.05 - 5376)) < 0.01,
  String(revised.economics.contribution),
);
check("and the quote is no longer a loss", revised.economics.level !== "loss", revised.economics.level);
check(
  "the change is recorded: from, to, why, when",
  JSON.stringify(revised.snapshot.priceRevision) ===
    JSON.stringify({ from: 80750, to: 112000, reason: "Client accepted the revised figure", at: at.toISOString() }),
);
const approved = { ...snapshot(80750, 80607.05), commercialApproval: { reason: "old" } };
check(
  "an approval does not survive a price change — it approved a different price",
  !("commercialApproval" in reviseSnapshotPrice(approved, 90000, "Negotiated", at)!.snapshot),
);
check(
  "the original version is not altered",
  snapshot(80750, 80607.05).result.finalPrice === 80750,
);
check("a zero or negative price is refused", reviseSnapshotPrice(snapshot(80750, 80607.05), 0, "x", at) === null);
check(
  "a quote saved without its costs cannot be re-margined",
  reviseSnapshotPrice({ result: { finalPrice: 50000 } }, 60000, "x", at) === null,
);

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
