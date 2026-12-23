import type { VehicleCostProfile } from "@/lib/pricing/cost-model";

/**
 * Provisional charter reference assumptions. Fuel prices are the current
 * operator-provided Namibia prices; consumption remains an estimate until
 * measured against actual fleet fuel logs.
 */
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
