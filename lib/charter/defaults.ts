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
 * Reference vehicles:
 * - private-sedan: Volkswagen Polo Sedan (petrol), 8.0 L/100 km
 * - suv-4x4: Toyota Fortuner class (diesel), 10.5 L/100 km
 * - quantum-14: 14-seat Toyota Quantum (diesel), 12.0 L/100 km
 *
 * Consumption is a blended planning assumption, not a manufacturer claim or
 * measured fleet result. Keep the profile visibly provisional until validated
 * from actual odometer and fuel receipts.
 */
export const REFERENCE_VEHICLE_CONSUMPTION: Record<string, Consumption> = {
  "private-sedan": { fuelType: "petrol", litresPer100Km: 8 },
  "suv-4x4": { fuelType: "diesel", litresPer100Km: 10.5 },
  "quantum-14": { fuelType: "diesel", litresPer100Km: 12 },
};

const CONSUMPTION_UNKNOWN: Consumption = { fuelType: "diesel", litresPer100Km: 12 };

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

export const CHARTER_VEHICLE_HIRE_PROFILES: Record<string, CharterVehicleHireProfile> = {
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
