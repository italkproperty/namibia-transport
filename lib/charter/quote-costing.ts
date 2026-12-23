import type { CharterCostInput } from "./costing";

/**
 * What a charter costs beyond fuel, as line items.
 *
 * Three decisions are written into this file because each was a way the
 * costing went wrong.
 *
 * **The hire rate covers wear.** The cars are hired: N$950 a day for the
 * sedan, N$1,700 for the SUV, a supplier tariff for the Quantum. The operator
 * confirmed on 23 December 2026 that those rates include maintenance and
 * wear. An earlier version charged the daily hire *and* a per-kilometre wear
 * figure derived from the public fare model, which on a 1,478 km SUV trip was
 * about N$3,200 counted twice. So when a hire rate is charged the caller
 * passes zero for non-fuel running cost, and this module never adds one.
 *
 * **A driver is paid for kilometres and for days.** Paying per kilometre
 * alone prices a driver who waits three days at a lodge at nothing. The two
 * are separate lines so each can be seen and set; a day rate of zero is
 * allowed and is shown as what it is.
 *
 * **Driver kilometres are every kilometre.** The run to fetch the customer
 * and the run home are driven by the same person as the trip.
 */
export type CharterQuoteCostInput = {
  vehicleHireDays: number;
  vehicleHireDailyRate: number;
  /** Passenger, positioning and local kilometres together. */
  totalDrivenKm: number;
  driverRatePerKm: number;
  driverDays: number;
  driverDailyRate: number;
  accommodationNights: number;
  accommodationRate: number;
  parkFees: number;
  otherCosts: number;
};

export function charterCostItems(input: CharterQuoteCostInput): CharterCostInput["items"] {
  return [
    { id: "vehicle-hire", label: "Vehicle hire", quantity: input.vehicleHireDays, unitCost: input.vehicleHireDailyRate, unit: "day" },
    { id: "driver-distance", label: "Driver pay, per kilometre", quantity: input.totalDrivenKm, unitCost: input.driverRatePerKm, unit: "km" },
    { id: "driver-days", label: "Driver pay, per day", quantity: input.driverDays, unitCost: input.driverDailyRate, unit: "day" },
    { id: "accommodation", label: "Driver accommodation", quantity: input.accommodationNights, unitCost: input.accommodationRate, unit: "night" },
    { id: "park-fees", label: "Park and permit fees", quantity: 1, unitCost: input.parkFees, unit: "trip" },
    { id: "other-suppliers", label: "Other supplier costs", quantity: 1, unitCost: input.otherCosts, unit: "trip" },
  ];
}

/** True when a dated supplier tariff has lapsed and must be reconfirmed. */
export function hireRateExpired(rateValidTo: string | undefined, today: Date): boolean {
  if (!rateValidTo) return false;
  // Valid through the end of the stated day, Namibian time (UTC+2, no DST).
  const end = Date.parse(`${rateValidTo}T23:59:59+02:00`);
  return Number.isFinite(end) && today.getTime() > end;
}
