"use server";

import { desc, eq } from "drizzle-orm";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { revalidatePath } from "next/cache";
import { getDb, isDatabaseConfigured } from "@/db";
import { charterQuoteVersions, charterQuotes } from "@/db/schema";
import { DeadlineExceeded, READ_DEADLINE_MS, WRITE_DEADLINE_MS, withDeadline } from "@/lib/deadline";
import { getAdminGateState } from "@/lib/admin/auth";
import { benchmarkRunningCost, charterVehicleHireRate, defaultCharterProfile, type RunningCostBenchmark } from "@/lib/charter/defaults";
import { charterChangeBlocked, saveCharterEdit } from "@/lib/charter/edit-save";
import { approvalProblem, readQuoteEconomics, reviseSnapshotPrice } from "@/lib/charter/approval";
import { priceCharterItinerary } from "@/lib/charter/itinerary-costing";
import { charterCostItems, hireRateExpired } from "@/lib/charter/quote-costing";
import { pickConfidentCandidate } from "@/lib/maps/charter-stop-matching";
import { MapboxRouteProvider } from "@/lib/maps/mapbox";
import { findNode } from "@/lib/network/nodes";
import { DRIVER_BASE } from "@/lib/pricing/cost-model";
import { getCharterCostSettings } from "@/lib/charter/settings";
import { listCharterVehicleClasses } from "@/lib/maps";
import { getPricingConfig, profileFor } from "@/lib/pricing/settings";
import { routeCharterItinerary, searchCharterDestinations, type ResolvedDestination } from "@/lib/maps/charter-routing";

export type CharterSearchResult =
  | { ok: true; candidates: Awaited<ReturnType<typeof searchCharterDestinations>> }
  | { ok: false; message: string };

export async function searchCharterDestinationAction(query: string): Promise<CharterSearchResult> {
  const gate = await getAdminGateState();
  if (gate.state !== "signed-in") return { ok: false, message: "Sign in to search destinations." };
  try {
    return { ok: true, candidates: await searchCharterDestinations(query) };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "Destination search failed." };
  }
}

export type ResolvedStop = {
  label: string;
  candidates: Awaited<ReturnType<typeof searchCharterDestinations>>;
  /** The candidate settled on without asking, or null for the operator to pick. */
  chosen: number | null;
};

/**
 * Look up every stop of an itinerary at once, and settle the ones that are
 * not a decision. See lib/maps/charter-stop-matching.ts for what "settled"
 * means. A stop that cannot be found comes back with no candidates rather
 * than failing the rest.
 */
export async function resolveCharterStopsAction(labels: string[]): Promise<
  { ok: true; stops: ResolvedStop[] } | { ok: false; message: string }
> {
  const gate = await getAdminGateState();
  if (gate.state !== "signed-in") return { ok: false, message: "Sign in before looking up destinations." };
  if (!Array.isArray(labels) || labels.length === 0 || labels.length > 10) {
    return { ok: false, message: "Between 1 and 10 stops can be looked up at once." };
  }
  const stops = await Promise.all(
    labels.map(async (raw): Promise<ResolvedStop> => {
      const label = String(raw ?? "").trim().slice(0, 200);
      if (label.length < 3) return { label, candidates: [], chosen: null };
      try {
        const candidates = await searchCharterDestinations(label);
        return { label, candidates, chosen: pickConfidentCandidate(label, candidates)?.index ?? null };
      } catch {
        return { label, candidates: [], chosen: null };
      }
    }),
  );
  return { ok: true, stops };
}

export type CharterDraftRequest = {
  stops: ResolvedDestination[];
  vehicleClassId: string;
  pickupPositioningKm: number;
  postTripPositioningKm: number;
  localKm: number;
  /** Where the two positioning figures came from. */
  positioningSource: "measured" | "entered";
  vehicleHireDays: number;
  /** Null to use the reference tariff for the class and duration. */
  vehicleHireDailyRate: number | null;
  driverDays: number;
  driverDailyRate: number;
  driverRatePerKm: number;
  /** The operator's own price to the customer. Null to use the suggested one. */
  customerPrice: number | null;
  accommodationNights: number;
  accommodationRate: number;
  parkFees: number;
  otherCosts: number;
};

/** The vehicle figures a price was built on, and where they came from. */
export type CharterAssumptions = {
  source: "stored" | "default";
  fuelType: "diesel" | "petrol";
  litresPer100Km: number;
  fuelPricePerLitre: number;
  nonFuelRunningCostPerKm: number;
  vehicleHireDailyRate: number;
  vehicleHireDays: number;
  vehicleHireSupplierPackage: boolean;
  vehicleHireRateValidTo?: string;
  /** True when the reference tariff's validity date has passed. */
  vehicleHireRateExpired: boolean;
  /** True when the operator typed a hire rate over the reference tariff. */
  vehicleHireRateEntered: boolean;
  positioningSource: "measured" | "entered";
  benchmark: RunningCostBenchmark;
};

export type CharterPriceState =
  | {
      ok: true;
      result: ReturnType<typeof priceCharterItinerary>;
      vehicleName: string;
      request: CharterDraftRequest;
      signedCalculation: string;
      assumptions: CharterAssumptions;
    }
  | { ok: false; message: string }
  | null;

export type SaveCharterDraftState =
  | { ok: true; id: string; quoteNumber: string; edited?: { version: number; linkKept: boolean; wasSent: boolean } }
  | { ok: false; message: string }
  | null;

function readNumber(form: FormData, key: string, label: string, max = 100000): number {
  const raw = String(form.get(key) ?? "").trim();
  const value = raw === "" ? 0 : Number(raw);
  if (!Number.isFinite(value) || value < 0 || value > max) throw new Error(`${label} must be between 0 and ${max}.`);
  return value;
}

/** A number the operator may leave blank. Null means "not given". */
function readOptionalNumber(form: FormData, key: string, label: string, max = 100000): number | null {
  const raw = String(form.get(key) ?? "").trim();
  if (raw === "") return null;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0 || value > max) throw new Error(`${label} must be between 0 and ${max}.`);
  return value;
}

/**
 * The empty drive between the driver base and one end of the trip, by road.
 *
 * The operator asked for the run to fetch the customer and the run home to be
 * costed properly. Typed by hand they were left at zero more often than not,
 * and a quote that forgets them forgets hundreds of kilometres of fuel and
 * driver pay. So a blank field is measured from Windhoek with the same
 * Directions service that measures the trip itself.
 */
async function measureFromBase(point: { lat: number; lng: number }, direction: "to" | "from"): Promise<number> {
  const base = findNode(DRIVER_BASE);
  if (!base) throw new Error("The driver base is not configured.");
  const origin = { lat: base.lat, lng: base.lng };
  const leg = direction === "to"
    ? await new MapboxRouteProvider().getLeg(origin, point)
    : await new MapboxRouteProvider().getLeg(point, origin);
  if (!leg || !Number.isFinite(leg.distanceKm) || leg.distanceKm < 0) {
    throw new Error(
      "The empty drive from Windhoek could not be measured. Type the pickup and return kilometres yourself and calculate again.",
    );
  }
  return Math.round(leg.distanceKm);
}

function validateStops(value: unknown): ResolvedDestination[] {
  if (!Array.isArray(value) || value.length < 2 || value.length > 10) {
    throw new Error("Select between 2 and 10 confirmed destinations before pricing.");
  }
  for (const stop of value) {
    if (!stop || typeof stop.label !== "string" || !stop.label.trim() ||
        !stop.coordinates || !Number.isFinite(stop.coordinates.lat) ||
        !Number.isFinite(stop.coordinates.lng) ||
        stop.coordinates.lat < -90 || stop.coordinates.lat > 90 ||
        stop.coordinates.lng < -180 || stop.coordinates.lng > 180 ||
        !["mapbox_geocoding", "openstreetmap_geocoding", "namibia_destination_catalog"].includes(stop.source) || typeof stop.providerId !== "string" || !stop.providerId) {
      throw new Error("One or more stops are invalid. Search and select each destination again.");
    }
  }
  return value as ResolvedDestination[];
}

async function calculateRequest(request: CharterDraftRequest) {
  const [settings, classes, pricing] = await Promise.all([
    getCharterCostSettings(),
    listCharterVehicleClasses(),
    getPricingConfig(),
  ]);
  const vehicle = classes.find((item) => item.id === request.vehicleClassId);
  if (!vehicle) throw new Error("Select a valid vehicle class.");
  const publicProfile = profileFor(pricing, vehicle.slug);
  const configuredProfile = settings.profiles.find((item) => item.vehicleClassId === request.vehicleClassId);
  // Reject obviously malformed stored fuel assumptions. A 1,991 km itinerary
  // at 38.5 L/100 km produces 767 L, which is not a credible default for this
  // SUV costing profile and inflates the customer price dramatically.
  const storedProfile = configuredProfile &&
    configuredProfile.litresPer100Km >= 3 &&
    configuredProfile.litresPer100Km <= 25 &&
    configuredProfile.fuelPricePerLitre > 0 &&
    configuredProfile.fuelPricePerLitre <= 100 &&
    configuredProfile.nonFuelRunningCostPerKm >= 0 &&
    configuredProfile.nonFuelRunningCostPerKm <= 100
      ? configuredProfile
      : null;
  // No saved profile: derive one from the public fare model rather than from
  // a literal. The literal this replaced (6.4 L/100 km, N$0/km wear) costed a
  // 1,478 km Fortuner itinerary at N$2,553 of fuel and nothing else — see
  // lib/charter/defaults.ts. The planner says when defaults are in use.
  const profile = storedProfile ?? defaultCharterProfile(vehicle, publicProfile);
  const profileSource: "stored" | "default" = storedProfile ? "stored" : "default";
  const benchmark = benchmarkRunningCost(profile, publicProfile);
  const hire = charterVehicleHireRate(vehicle, request.vehicleHireDays);
  if (!hire) {
    throw new Error("No vehicle hire cost is configured for this class. Add a verified daily hire rate before pricing.");
  }
  // The hire rate covers wear and maintenance (operator, 23 December 2026), so
  // no per-kilometre wear is added while a hire rate is charged. Charging both
  // counted the car twice. See lib/charter/quote-costing.ts.
  const effectiveNonFuelRunningCostPerKm = 0;
  const hireDailyRate = request.vehicleHireDailyRate ?? hire.dailyRate;
  const route = await routeCharterItinerary(request.stops);
  const positioningKm = request.pickupPositioningKm + request.postTripPositioningKm;
  const totalDrivenKm = route.totalDistanceKm + positioningKm + request.localKm;
  const result = priceCharterItinerary({
    route,
    positioningKm,
    localKm: request.localKm,
    fuel: { fuelType: profile.fuelType, litresPer100Km: profile.litresPer100Km, pricePerLitre: profile.fuelPricePerLitre },
    nonFuelRunningCostPerKm: effectiveNonFuelRunningCostPerKm,
    items: charterCostItems({
      vehicleHireDays: request.vehicleHireDays,
      vehicleHireDailyRate: hireDailyRate,
      totalDrivenKm,
      driverRatePerKm: request.driverRatePerKm,
      driverDays: request.driverDays,
      driverDailyRate: request.driverDailyRate,
      accommodationNights: request.accommodationNights,
      accommodationRate: request.accommodationRate,
      parkFees: request.parkFees,
      otherCosts: request.otherCosts,
    }),
    targetContributionMargin: settings.targetContributionMargin,
    paymentFeeRate: settings.paymentFeeRate,
    sellingPriceOverride: request.customerPrice ?? undefined,
  });
  const hireUsed = { ...hire, dailyRate: hireDailyRate, total: Math.round(hireDailyRate * request.vehicleHireDays * 100) / 100 };
  return { settings, vehicle, profile, profileSource, benchmark, hire: hireUsed, effectiveNonFuelRunningCostPerKm, route, result };
}

/**
 * How long a priced calculation may sit on screen before it must be redone.
 *
 * It was fifteen minutes, and the log for 23 December shows what that cost:
 * two saves refused in a row with "this calculation has expired". Checking a
 * charter against the client's email, or taking a phone call, takes longer
 * than that. Nothing the price depends on changes within a working session —
 * the route is measured, the rates are settings — so two hours is safe, and
 * the signature still stops a calculation from being altered or reused later.
 */
const CALCULATION_TTL_MS = 2 * 60 * 60 * 1000;

type SignedCalculationPayload = {
  version: 1;
  issuedAt: number;
  request: CharterDraftRequest;
  calculated: Awaited<ReturnType<typeof calculateRequest>>;
};

function calculationSigningKey(): string {
  const key = process.env.ADMIN_PASSWORD?.trim();
  if (!key) throw new Error("Admin signing configuration is unavailable. Sign in again and retry.");
  return key;
}

/** Bind the server-verified route and cost snapshot to this admin session. */
function signCalculation(payload: SignedCalculationPayload): string {
  // The route geometry used to be dropped here because Mapbox's full overview
  // for a multi-day itinerary ran to tens of kilobytes. It is now compacted
  // at the source (charter-routing.ts) to a few kilobytes, which is what lets
  // the draft and the customer's quote show the route on a map. Snapped
  // waypoints are still dropped: nothing reads them after pricing.
  const compactPayload: SignedCalculationPayload = {
    ...payload,
    calculated: {
      ...payload.calculated,
      route: {
        ...payload.calculated.route,
        snappedWaypoints: [],
      },
    },
  };
  const encoded = Buffer.from(JSON.stringify(compactPayload)).toString("base64url");
  if (encoded.length > 80_000) {
    throw new Error("This itinerary is too large to save as one quote. Split the route into smaller sections or remove unnecessary stops.");
  }
  const signature = createHmac("sha256", calculationSigningKey()).update(encoded).digest("base64url");
  return `${encoded}.${signature}`;
}

function verifySignedCalculation(token: string): SignedCalculationPayload {
  if (!token || token.length > 100000) throw new Error("The quote calculation is missing or too large. Calculate the route again.");
  const [encoded, suppliedSignature, extra] = token.split(".");
  if (!encoded || !suppliedSignature || extra) throw new Error("The quote calculation could not be verified. Calculate the route again.");
  const expected = createHmac("sha256", calculationSigningKey()).update(encoded).digest();
  let supplied: Buffer;
  try { supplied = Buffer.from(suppliedSignature, "base64url"); } catch { throw new Error("The quote calculation could not be verified. Calculate the route again."); }
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
    throw new Error("The quote calculation has changed or could not be verified. Calculate the route again.");
  }
  let payload: SignedCalculationPayload;
  try { payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as SignedCalculationPayload; }
  catch { throw new Error("The quote calculation could not be read. Calculate the route again."); }
  if (payload.version !== 1 || !Number.isFinite(payload.issuedAt) || Date.now() - payload.issuedAt > CALCULATION_TTL_MS || payload.issuedAt > Date.now() + 60_000) {
    throw new Error("This calculation has expired. Calculate the route again before saving.");
  }
  if (!payload.request || !payload.calculated?.route || !payload.calculated?.result || !payload.calculated?.vehicle || !Array.isArray(payload.request.stops)) {
    throw new Error("The verified calculation is incomplete. Calculate the route again.");
  }
  return payload;
}

export async function priceCharterItineraryAction(_previous: CharterPriceState, form: FormData): Promise<CharterPriceState> {
  const gate = await getAdminGateState();
  if (gate.state !== "signed-in") return { ok: false, message: "Sign in before calculating a charter quote." };
  try {
    const stops = validateStops(JSON.parse(String(form.get("stops") ?? "[]")));
    const enteredPickup = readOptionalNumber(form, "pickupPositioningKm", "Empty kilometres to customer pickup");
    const enteredReturn = readOptionalNumber(form, "postTripPositioningKm", "Empty kilometres after customer drop-off");
    // Blank means "measure it". A typed zero means zero: the car is already
    // there, or it goes on to another paying job.
    const [pickupPositioningKm, postTripPositioningKm] = await Promise.all([
      enteredPickup ?? measureFromBase(stops[0].coordinates, "to"),
      enteredReturn ?? measureFromBase(stops[stops.length - 1].coordinates, "from"),
    ]);
    const customerPrice = readOptionalNumber(form, "customerPrice", "Your price to the customer", 10_000_000);
    const request: CharterDraftRequest = {
      stops,
      vehicleClassId: String(form.get("vehicleClassId") ?? ""),
      pickupPositioningKm,
      postTripPositioningKm,
      positioningSource: enteredPickup === null || enteredReturn === null ? "measured" : "entered",
      localKm: readNumber(form, "localKm", "Local excursion kilometres", 100000),
      vehicleHireDays: readNumber(form, "vehicleHireDays", "Vehicle hire days", 365),
      vehicleHireDailyRate: readOptionalNumber(form, "vehicleHireDailyRate", "Vehicle hire per day"),
      driverDays: readNumber(form, "driverDays", "Driver days", 365),
      driverDailyRate: readNumber(form, "driverDailyRate", "Driver pay per day"),
      driverRatePerKm: readNumber(form, "driverRatePerKm", "Driver payout per kilometre", 100),
      accommodationNights: readNumber(form, "accommodationNights", "Accommodation nights", 365),
      accommodationRate: readNumber(form, "accommodationRate", "Accommodation rate"),
      parkFees: readNumber(form, "parkFees", "Park and permit fees"),
      otherCosts: readNumber(form, "otherCosts", "Other supplier costs"),
      customerPrice: customerPrice !== null && customerPrice > 0 ? customerPrice : null,
    };
    const calculated = await calculateRequest(request);
    const signedCalculation = signCalculation({ version: 1, issuedAt: Date.now(), request, calculated });
    return {
      ok: true,
      result: calculated.result,
      vehicleName: calculated.vehicle.name,
      request,
      signedCalculation,
      assumptions: {
        source: calculated.profileSource,
        fuelType: calculated.profile.fuelType,
        litresPer100Km: calculated.profile.litresPer100Km,
        fuelPricePerLitre: calculated.profile.fuelPricePerLitre,
        nonFuelRunningCostPerKm: calculated.effectiveNonFuelRunningCostPerKm,
        vehicleHireDailyRate: calculated.hire.dailyRate,
        vehicleHireDays: request.vehicleHireDays,
        vehicleHireSupplierPackage: calculated.hire.profile.supplierPackage,
        vehicleHireRateValidTo: calculated.hire.profile.rateValidTo,
        vehicleHireRateExpired:
          request.vehicleHireDailyRate === null &&
          hireRateExpired(calculated.hire.profile.rateValidTo, new Date()),
        vehicleHireRateEntered: request.vehicleHireDailyRate !== null,
        positioningSource: request.positioningSource,
        benchmark: calculated.benchmark,
      },
    };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "The charter itinerary could not be priced." };
  }
}

/**
 * Saves a draft by re-running the route and deterministic pricing on the
 * server. The browser's displayed total is never trusted. Each saved draft
 * receives an immutable version-1 snapshot; no public token is issued here.
 *
 * With a `quoteId` it saves onto that quote instead: same number, a new
 * version, every earlier version kept. See lib/charter/edit-save.ts.
 */
export async function saveCharterQuoteDraftAction(_previous: SaveCharterDraftState, form: FormData): Promise<SaveCharterDraftState> {
  const gate = await getAdminGateState();
  if (gate.state !== "signed-in") return { ok: false, message: "Sign in before saving a charter quote." };
  if (!isDatabaseConfigured()) return { ok: false, message: "No database is configured on this deployment." };

  const customerName = String(form.get("customerName") ?? "").trim();
  const customerEmail = String(form.get("customerEmail") ?? "").trim();
  const customerWhatsapp = String(form.get("customerWhatsapp") ?? "").trim();
  const changeReason = String(form.get("changeReason") ?? "").trim();
  const rawAiBrief = String(form.get("aiBrief") ?? "").trim();
  let customerBrief: Record<string, unknown> | null = null;
  if (rawAiBrief) {
    if (rawAiBrief.length > 30000) return { ok: false, message: "The AI intake brief is too large to attach to this quote." };
    try {
      const parsed = JSON.parse(rawAiBrief) as unknown;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Invalid brief");
      customerBrief = parsed as Record<string, unknown>;
    } catch {
      return { ok: false, message: "The AI intake brief could not be read. Reapply it from the intake panel and try again." };
    }
  }
  if (customerName.length < 2 || customerName.length > 160) {
    return { ok: false, message: "Enter the customer's name (2–160 characters)." };
  }
  if (!customerEmail && !customerWhatsapp) {
    return { ok: false, message: "Enter at least one customer contact method: email or WhatsApp." };
  }
  if (customerEmail && (customerEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail))) {
    return { ok: false, message: "Enter a valid customer email address." };
  }
  if (customerWhatsapp.length > 40 || customerName.length > 160 || changeReason.length > 500) {
    return { ok: false, message: "One or more fields exceed the permitted length." };
  }

  try {
    // Reuse the signed server calculation produced by the pricing action.
    // Re-running Mapbox and configuration reads here doubled the work and
    // could exceed Vercel's server-action budget, leaving Save stuck on a 504.
    const signedCalculation = verifySignedCalculation(String(form.get("signedCalculation") ?? ""));
    const trustedRequest = signedCalculation.request;
    const calculated = signedCalculation.calculated;
    const year = new Date().getFullYear();
    const snapshot = {
      schemaVersion: 1,
      request: trustedRequest,
      route: calculated.route,
      vehicle: { id: calculated.vehicle.id, name: calculated.vehicle.name },
      vehicleCostProfile: calculated.profile,
      vehicleHireProfile: calculated.hire.profile,
      vehicleHire: { days: trustedRequest.vehicleHireDays, dailyRate: calculated.hire.dailyRate, total: calculated.hire.total },
      settings: {
        targetContributionMargin: calculated.settings.targetContributionMargin,
        paymentFeeRate: calculated.settings.paymentFeeRate,
      },
      result: calculated.result,
      requiresMarginReview: calculated.result.belowTargetMargin,
      customer: { name: customerName, email: customerEmail || null, whatsapp: customerWhatsapp || null },
      changeReason: changeReason || null,
      customerBrief,
      calculatedAt: new Date().toISOString(),
    };
    const db = getDb();
    const editId = String(form.get("quoteId") ?? "").trim();
    if (editId) {
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(editId)) {
        return { ok: false, message: "The quote reference is invalid." };
      }
      if (changeReason.length < 3) {
        return { ok: false, message: "Say briefly what changed, so the history makes sense later." };
      }
      const edited = await withDeadline("save charter edit", WRITE_DEADLINE_MS, () =>
        saveCharterEdit(db, {
          id: editId,
          customerName,
          customerEmail: customerEmail || null,
          customerWhatsapp: customerWhatsapp || null,
          vehicleClassId: calculated.vehicle.id,
          itinerarySnapshot: { stops: trustedRequest.stops, route: calculated.route, customerBrief },
          costSnapshot: { vehicleCostProfile: calculated.profile, costs: calculated.result.costs },
          pricingSnapshot: { settings: snapshot.settings, suggested: calculated.result.suggested, actual: calculated.result.actual },
          snapshot,
          total: calculated.result.finalPrice.toFixed(2),
          belowTargetMargin: calculated.result.belowTargetMargin,
          changeReason,
        }),
      );
      if (!edited.ok) return edited;
      revalidatePath("/admin/quotes");
      revalidatePath("/admin/quotes/charter/drafts");
      revalidatePath(`/admin/quotes/charter/drafts/${editId}`);
      return { ok: true, id: editId, quoteNumber: edited.quoteNumber, edited: { version: edited.version, linkKept: edited.linkKept, wasSent: edited.wasSent } };
    }
    let created: { id: string; quoteNumber: string } | undefined;
    // A quote-number uniqueness collision is rare, but retry that specific
    // conflict so an otherwise valid draft save does not fail unnecessarily.
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const suffix = randomBytes(8).toString("hex").toUpperCase();
      const quoteNumber = `NT-CQ-${year}-${suffix}`;
      try {
        // Bounded for the same reason as the itinerary save: a write with no
        // deadline hangs the function for five minutes when the pooler stalls.
        created = await withDeadline("save charter draft", WRITE_DEADLINE_MS, () =>
          db.transaction(async (tx) => {
          const [quote] = await tx.insert(charterQuotes).values({
            quoteNumber,
            status: "draft",
            customerName,
            customerEmail: customerEmail || null,
            customerWhatsapp: customerWhatsapp || null,
            vehicleClassId: calculated.vehicle.id,
            itinerarySnapshot: { stops: trustedRequest.stops, route: calculated.route, customerBrief },
            costSnapshot: { vehicleCostProfile: calculated.profile, costs: calculated.result.costs },
            pricingSnapshot: { settings: snapshot.settings, suggested: calculated.result.suggested, actual: calculated.result.actual },
            total: calculated.result.finalPrice.toFixed(2),
            currentVersion: 1,
          }).returning({ id: charterQuotes.id, quoteNumber: charterQuotes.quoteNumber });
          await tx.insert(charterQuoteVersions).values({
            quoteId: quote.id,
            version: 1,
            status: "draft",
            snapshot,
            total: calculated.result.finalPrice.toFixed(2),
            changeReason: changeReason || "Initial draft",
            actor: "admin",
          });
          return quote;
          }),
        );
        break;
      } catch (error) {
        const dbError = error as { code?: string; constraint?: string; cause?: { code?: string; constraint?: string } };
        const code = dbError.code ?? dbError.cause?.code;
        const constraint = dbError.constraint ?? dbError.cause?.constraint;
        if (code === "23505" && constraint === "charter_quotes_number_key" && attempt < 2) continue;
        throw error;
      }
    }
    if (!created) throw new Error("Could not allocate a unique charter quote number. Please try saving again.");
    revalidatePath("/admin/quotes");
    revalidatePath("/admin/quotes/charter/drafts");
    return { ok: true, id: created.id, quoteNumber: created.quoteNumber };
  } catch (error) {
    console.error("[charter-quote] draft save failed", error);
    const message = error instanceof Error ? error.message : "The charter draft could not be saved.";
    if (/charter_quotes|charter_quote_versions|relation .* does not exist/i.test(message)) {
      return { ok: false, message: "The quote tables are not in Supabase yet. Apply the updated db/manual/RUN-ME.sql migration, then try again." };
    }
    return { ok: false, message };
  }
}


export type IssueCharterQuoteState = { ok: true; url: string; validUntil: string } | { ok: false; message: string } | null;

/** Issue a private draft as a customer-facing, revocable token link. */
export async function issueCharterQuoteAction(
  _previous: IssueCharterQuoteState,
  form: FormData,
): Promise<IssueCharterQuoteState> {
  const gate = await getAdminGateState();
  if (gate.state !== "signed-in") return { ok: false, message: "Sign in before issuing a charter quote." };
  if (!isDatabaseConfigured()) return { ok: false, message: "No database is configured on this deployment." };
  const id = String(form.get("quoteId") ?? "");
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    return { ok: false, message: "The quote reference is invalid." };
  }
  const approvalReason = String(form.get("approvalReason") ?? "").trim();
  const acknowledgedLoss = form.get("acknowledgeLoss") === "on";
  try {
    const db = getDb();
    // Every database step here is bounded. Issuing was the one charter write
    // left without a deadline, and on 23 December it sat on "Issuing…" with
    // nothing in the log: a statement the pooler never answered. A deadline
    // turns that into an answer within seconds and retires the stalled
    // connection, so pressing the button again works.
    const [quote] = await withDeadline("issue charter quote: read", READ_DEADLINE_MS, () =>
      db.select().from(charterQuotes).where(eq(charterQuotes.id, id)).limit(1),
    );
    if (!quote) return { ok: false, message: "The charter draft could not be found." };
    if (quote.status === "paid" || quote.status === "cancelled") {
      return { ok: false, message: "A paid or cancelled quote cannot be issued again." };
    }
    const latest = await withDeadline("issue charter quote: version", READ_DEADLINE_MS, () =>
      db.select().from(charterQuoteVersions)
        .where(eq(charterQuoteVersions.quoteId, id))
        .orderBy(desc(charterQuoteVersions.version)).limit(1),
    );
    if (!latest[0]) return { ok: false, message: "This quote has no saved pricing version. Rebuild or restore the draft before issuing." };

    const saved = latest[0].snapshot && typeof latest[0].snapshot === "object" && !Array.isArray(latest[0].snapshot)
      ? latest[0].snapshot as Record<string, unknown>
      : {};
    const economics = readQuoteEconomics(saved);
    if (!economics) {
      return { ok: false, message: "This version has no price and cost to check. Set the customer price on this page to create a version that does, then issue it." };
    }
    const problem = approvalProblem(economics.level, approvalReason, acknowledgedLoss);
    if (problem) return { ok: false, message: problem };
    const belowTarget = economics.level === "below-target";
    const lossMaking = economics.level === "loss";
    const contribution = economics.contribution;

    const token = randomBytes(12).toString("base64url");
    const validUntil = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    const issuedAt = new Date();
    await withDeadline("issue charter quote: write", WRITE_DEADLINE_MS, () => db.transaction(async (tx) => {
      if (belowTarget || lossMaking) {
        const approvalSnapshot = {
          ...saved,
          commercialApproval: {
            type: lossMaking ? "accepted-loss" : "below-target-margin",
            reason: approvalReason,
            approvedBy: "signed-in operator",
            acknowledgedLoss: lossMaking,
            approvedAt: issuedAt.toISOString(),
            contribution,
            contributionMargin: economics.contributionMargin,
            contributionWithoutCardFee: economics.contributionWithoutFee,
            targetContributionMargin: economics.targetContributionMargin,
          },
        };
        const nextVersion = latest[0].version + 1;
        await tx.insert(charterQuoteVersions).values({
          quoteId: id,
          version: nextVersion,
          status: "sent",
          snapshot: approvalSnapshot,
          total: quote.total,
          changeReason: approvalReason,
          actor: "admin-approval",
        });
        await tx.update(charterQuotes).set({
          currentVersion: nextVersion,
          publicToken: token,
          status: "sent",
          issuedAt,
          validUntil,
          updatedAt: issuedAt,
        }).where(eq(charterQuotes.id, id));
      } else {
        await tx.update(charterQuotes).set({
          publicToken: token,
          status: "sent",
          issuedAt,
          validUntil,
          updatedAt: issuedAt,
        }).where(eq(charterQuotes.id, id));
      }
    }));

    revalidatePath("/admin/quotes/charter/drafts");
    revalidatePath(`/admin/quotes/charter/drafts/${id}`);
    // Use this deployment host for preview links so a token issued against a preview database
    // is not sent to production, where that preview-only quote does not exist.
    const deploymentHost = process.env.VERCEL_URL?.trim();
    const origin = process.env.VERCEL_ENV !== "production" && deploymentHost
      ? `https://${deploymentHost}`
      : process.env.NEXT_PUBLIC_SITE_URL?.trim() || "https://www.namibiatransport.com";
    const cleanOrigin = origin.endsWith("/") ? origin.slice(0, -1) : origin;
    return { ok: true, url: `${cleanOrigin}/q/${token}`, validUntil: validUntil.toISOString() };
  } catch (error) {
    console.error("[charter-quote] issue failed", error);
    if (error instanceof DeadlineExceeded) {
      return { ok: false, message: "The database did not answer in time, so the quote was not issued. Press the button again; it normally works on the second try." };
    }
    return { ok: false, message: "The quote could not be issued. No customer link was created; try again or check the server logs." };
  }
}

export type ReviseCharterPriceState =
  | { ok: true; version: number; total: string; level: "normal" | "below-target" | "loss" }
  | { ok: false; message: string }
  | null;

/**
 * Change the customer price on a saved charter quote.
 *
 * Until this existed a saved draft could be issued or rebuilt and nothing
 * else: a price agreed on the phone meant starting again in the planner.
 * This appends a version at the new price, with the margin recalculated from
 * the costs already recorded, and leaves every earlier version as it was.
 *
 * Refused once money has arrived, because the price a customer paid is not
 * ours to restate. A quote already sent goes back to a draft and its link is
 * withdrawn: a new price has to pass the same check as any other before a
 * customer can see it, and a live link would have let a below-cost price out
 * without the reason that check asks for.
 */
export async function reviseCharterQuotePriceAction(
  _previous: ReviseCharterPriceState,
  form: FormData,
): Promise<ReviseCharterPriceState> {
  const gate = await getAdminGateState();
  if (gate.state !== "signed-in") return { ok: false, message: "Sign in before changing a charter quote." };
  if (!isDatabaseConfigured()) return { ok: false, message: "No database is configured on this deployment." };

  const id = String(form.get("quoteId") ?? "").trim();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    return { ok: false, message: "The quote reference is invalid." };
  }
  const price = Number(String(form.get("customerPrice") ?? "").replace(/[\s,]/g, ""));
  if (!Number.isFinite(price) || price <= 0 || price > 10_000_000) {
    return { ok: false, message: "Enter the new customer price as an amount, like 52000." };
  }
  const reason = String(form.get("reason") ?? "").trim().slice(0, 500);
  if (reason.length < 3) {
    return { ok: false, message: "Say briefly why the price is changing, so the history makes sense later." };
  }

  try {
    const db = getDb();
    const saved = await withDeadline("revise charter price", WRITE_DEADLINE_MS, () =>
      db.transaction(async (tx) => {
        const [quote] = await tx.select().from(charterQuotes).where(eq(charterQuotes.id, id)).limit(1);
        if (!quote) return { ok: false as const, message: "That quote no longer exists." };
        const blocked = await charterChangeBlocked(tx, quote, new Date());
        if (blocked) return { ok: false as const, message: blocked };
        const [latest] = await tx.select().from(charterQuoteVersions)
          .where(eq(charterQuoteVersions.quoteId, id))
          .orderBy(desc(charterQuoteVersions.version)).limit(1);
        if (!latest) return { ok: false as const, message: "This quote has no saved version to revise. Rebuild it in the planner." };

        const revised = reviseSnapshotPrice(latest.snapshot, price, reason, new Date());
        if (!revised) {
          return { ok: false as const, message: "This quote was saved without its costs, so a new margin cannot be worked out. Rebuild it in the planner." };
        }
        const total = revised.economics.price.toFixed(2);
        const version = latest.version + 1;
        await tx.insert(charterQuoteVersions).values({
          quoteId: id,
          version,
          status: "draft",
          snapshot: revised.snapshot,
          total,
          changeReason: reason,
          actor: "admin",
        });
        const pricing = quote.pricingSnapshot && typeof quote.pricingSnapshot === "object" && !Array.isArray(quote.pricingSnapshot)
          ? quote.pricingSnapshot as Record<string, unknown>
          : {};
        await tx.update(charterQuotes).set({
          total,
          currentVersion: version,
          status: "draft",
          publicToken: null,
          validUntil: null,
          pricingSnapshot: {
            ...pricing,
            actual: {
              paymentFee: revised.economics.paymentFee,
              contribution: revised.economics.contribution,
              contributionMargin: revised.economics.contributionMargin,
            },
          },
          updatedAt: new Date(),
        }).where(eq(charterQuotes.id, id));
        return { ok: true as const, version, total, level: revised.economics.level };
      }),
    );
    if (!saved.ok) return saved;
    revalidatePath("/admin/quotes/charter/drafts");
    revalidatePath(`/admin/quotes/charter/drafts/${id}`);
    return saved;
  } catch (error) {
    console.error("[charter-quote] price revision failed", error);
    return { ok: false, message: "The new price was not saved. Nothing changed; try again." };
  }
}
