import type { VehicleCostProfile } from "@/lib/pricing/cost-model";

/**
 * Provisional charter reference assumptions. Fuel prices are the current
 * operator-provided Namibia prices; consumption remains an estimate until
 * measured against actual fleet fuel logs.
 */
export const CHARTER_QUANTUM_CLASS_ID = "b6f2e4a2-5c21-4d6a-8a11-9a7f4d2b6101";

export const DEFAULT_FUEL_PRICES = {
  petrol: 26.57,
  diesel: 29.95,
} as const;

type Consumption = { fuelType: "diesel" | "petrol"; litresPer100Km: number };

/**
 * Reference vehicles, and what each burns at a steady 130 km/h.
 *
 * The operator asked for consumption to be costed at 130 km/h rather than at
 * the manufacturer's combined figure, which is measured mostly below 100 and
 * flatters every vehicle on a Namibian trunk road. Air resistance grows with
 * the square of speed, so the gap is largest for the tallest, bluntest body:
 * the minibus loses far more to speed than the sedan does.
 *
 * - private-sedan: Volkswagen Polo Sedan 1.6 (petrol). About 6.3 combined;
 *   8.5 at 130 with passengers and luggage.
 * - suv-4x4: Toyota Fortuner 2.4/2.8 GD-6 (diesel). About 7.5 combined;
 *   11.5 at 130, loaded.
 * - quantum-14: Toyota Quantum 2.8 GL 14-seater (diesel). About 9 combined;
 *   14.0 at 130 with fourteen aboard.
 *
 * These are engineering estimates from the vehicles' published figures and
 * the speed, NOT measurements from our own fuel receipts. They are set on the
 * high side on purpose: under-estimating fuel loses money on every kilometre,
 * over-estimating it by a litre costs a few rand on a quote. Replace each one
 * with the real figure in Admin → Pricing as soon as a few trips' receipts
 * and odometer readings exist; a saved profile overrides these.
 *
 * 130 is a costing assumption. The limit on Namibian tar is 120 km/h, and on
 * gravel it is lower and consumption is higher still.
 */
export const REFERENCE_VEHICLE_CONSUMPTION: Record<string, Consumption> = {
  "private-sedan": { fuelType: "petrol", litresPer100Km: 8.5 },
  "suv-4x4": { fuelType: "diesel", litresPer100Km: 11.5 },
  "quantum-14": { fuelType: "diesel", litresPer100Km: 14 },
  // Toyota Land Cruiser 70-series safari vehicle (diesel). Heavy, upright and
  // geared for the bush rather than the road: about 11 to 12 combined, 15 at
  // 130 loaded. An estimate like the others, and the one most worth replacing
  // with a measured figure.
  "land-cruiser-4x4": { fuelType: "diesel", litresPer100Km: 15 },
};

const CONSUMPTION_UNKNOWN: Consumption = { fuelType: "diesel", litresPer100Km: 14 };

export type CharterRunningProfile = {
  fuelType: "diesel" | "petrol";
  litresPer100Km: number;
  fuelPricePerLitre: number;
  nonFuelRunningCostPerKm: number;
};

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Fuel plus wear, per kilometre. */
export function charterRunningCostPerKm(profile: CharterRunningProfile): number {
  return round2((profile.litresPer100Km / 100) * profile.fuelPricePerLitre + profile.nonFuelRunningCostPerKm);
}

export function defaultCharterProfile(
  vehicle: { slug: string; name: string },
  publicProfile: VehicleCostProfile,
  fuelPricePerLitre?: number,
): CharterRunningProfile {
  const consumption =
    REFERENCE_VEHICLE_CONSUMPTION[vehicle.slug] ??
    (/suv|4x4/i.test(vehicle.name) ? REFERENCE_VEHICLE_CONSUMPTION["suv-4x4"] : CONSUMPTION_UNKNOWN);
  const resolvedFuelPrice = fuelPricePerLitre ?? DEFAULT_FUEL_PRICES[consumption.fuelType];
  const fuelPerKm = (consumption.litresPer100Km / 100) * resolvedFuelPrice;
  // The tar figure is the floor: a charter never knows how much of its route
  // is gravel, and the benchmark below shows the operator both numbers.
  const wear = Math.max(0, publicProfile.runningCost.tar - fuelPerKm);
  return {
    fuelType: consumption.fuelType,
    litresPer100Km: consumption.litresPer100Km,
    fuelPricePerLitre: resolvedFuelPrice,
    nonFuelRunningCostPerKm: round2(wear),
  };
}

export type RunningCostBenchmark = {
  /** What this charter charges per driven kilometre, fuel and wear. */
  charterPerKm: number;
  /** What the public fare model charges the same class per kilometre. */
  publicTarPerKm: number;
  publicGravelPerKm: number;
  /** True when the charter recovers less per kilometre than a tar transfer. */
  belowPublic: boolean;
};

export function benchmarkRunningCost(
  profile: CharterRunningProfile,
  publicProfile: VehicleCostProfile,
): RunningCostBenchmark {
  const charterPerKm = charterRunningCostPerKm(profile);
  const publicTarPerKm = round2(publicProfile.runningCost.tar);
  return {
    charterPerKm,
    publicTarPerKm,
    publicGravelPerKm: round2(publicProfile.runningCost.gravel),
    belowPublic: charterPerKm + 0.005 < publicTarPerKm,
  };
}

/**
 * Operator-provided reference hire costs. These are cost inputs, not public
 * customer fares. Quantum supplier prices are the zero-excess tariff supplied
 * by the operator; re-confirm the supplier quote after its stated validity.
 */
/**
 * `supplierPackage` is true for all three: the operator confirmed on
 * 23 December 2026 that the daily hire covers the car's wear and maintenance,
 * so no per-kilometre wear is added on top of it.
 */
export type CharterVehicleHireProfile = {
  rate1To7Days: number;
  rate8PlusDays: number;
  currency: "NAD";
  supplierPackage: boolean;
  includesVat: boolean;
  unlimitedMileage: boolean;
  excess: number;
  rateValidFrom?: string;
  rateValidTo?: string;
};

/** Vehicle classes offered to the charter planner only, never on the public site. */
export const CHARTER_ONLY_CLASS_SLUGS = ["quantum-14", "land-cruiser-4x4"] as const;

export const CHARTER_VEHICLE_HIRE_PROFILES: Record<string, CharterVehicleHireProfile> = {
  // N$3,000 a day is the operator's working assumption (24 December 2026),
  // not a supplier's quoted tariff. Type the real rate on the quote when one
  // is in hand.
  "land-cruiser-4x4": {
    rate1To7Days: 3000,
    rate8PlusDays: 3000,
    currency: "NAD",
    supplierPackage: true,
    includesVat: false,
    unlimitedMileage: false,
    excess: 0,
  },
  "private-sedan": {
    rate1To7Days: 950,
    rate8PlusDays: 950,
    currency: "NAD",
    supplierPackage: true,
    includesVat: false,
    unlimitedMileage: false,
    excess: 0,
  },
  "suv-4x4": {
    rate1To7Days: 1700,
    rate8PlusDays: 1700,
    currency: "NAD",
    supplierPackage: true,
    includesVat: false,
    unlimitedMileage: false,
    excess: 0,
  },
  "quantum-14": {
    rate1To7Days: 3206.5,
    rate8PlusDays: 3091,
    currency: "NAD",
    supplierPackage: true,
    includesVat: true,
    unlimitedMileage: true,
    excess: 0,
    rateValidFrom: "2026-12-23",
    rateValidTo: "2026-12-31",
  },
};

/**
 * What a driver is paid per kilometre driven. Started as a provisional figure
 * and was confirmed by the operator on 23 December 2026 as the standard rate.
 * Drivers are paid per kilometre only; a quote may still override it.
 */
export const DRIVER_PAYOUT_PER_KM = 1.5;

/** Returns the class-specific daily hire rate for the requested duration. */
export function charterVehicleHireRate(
  vehicle: { slug: string; name: string },
  hireDays: number,
): { dailyRate: number; total: number; profile: CharterVehicleHireProfile } | null {
  if (!Number.isFinite(hireDays) || hireDays <= 0 || hireDays > 365) {
    throw new Error("Vehicle hire days must be between 1 and 365.");
  }
  const key = CHARTER_VEHICLE_HIRE_PROFILES[vehicle.slug]
    ? vehicle.slug
    : /land ?cruiser/i.test(vehicle.name)
      ? "land-cruiser-4x4"
    : /quantum/i.test(vehicle.name)
      ? "quantum-14"
      : /suv|4x4|fortuner/i.test(vehicle.name)
        ? "suv-4x4"
        : /polo|sedan|private car/i.test(vehicle.name)
          ? "private-sedan"
          : null;
  if (!key) return null;
  const profile = CHARTER_VEHICLE_HIRE_PROFILES[key];
  const dailyRate = hireDays >= 8 ? profile.rate8PlusDays : profile.rate1To7Days;
  return { dailyRate, total: round2(dailyRate * hireDays), profile };
}
