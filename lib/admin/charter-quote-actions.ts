"use server";

import { desc, eq } from "drizzle-orm";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { revalidatePath } from "next/cache";
import { getDb, isDatabaseConfigured } from "@/db";
import { charterQuoteVersions, charterQuotes } from "@/db/schema";
import { WRITE_DEADLINE_MS, withDeadline } from "@/lib/deadline";
import { getAdminGateState } from "@/lib/admin/auth";
import { benchmarkRunningCost, charterVehicleHireRate, defaultCharterProfile, type RunningCostBenchmark } from "@/lib/charter/defaults";
import { priceCharterItinerary } from "@/lib/charter/itinerary-costing";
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

export type CharterDraftRequest = {
  stops: ResolvedDestination[];
  vehicleClassId: string;
  pickupPositioningKm: number;
  postTripPositioningKm: number;
  localKm: number;
  vehicleHireDays: number;
  driverDays: number;
  driverRatePerKm: number;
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
  | { ok: true; id: string; quoteNumber: string }
  | { ok: false; message: string }
  | null;

function readNumber(form: FormData, key: string, label: string, max = 100000): number {
  const raw = String(form.get(key) ?? "").trim();
  const value = raw === "" ? 0 : Number(raw);
  if (!Number.isFinite(value) || value < 0 || value > max) throw new Error(`${label} must be between 0 and ${max}.`);
  return value;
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
  const effectiveNonFuelRunningCostPerKm = hire.profile.supplierPackage ? 0 : profile.nonFuelRunningCostPerKm;
  const route = await routeCharterItinerary(request.stops);
  const positioningKm = request.pickupPositioningKm + request.postTripPositioningKm;
  const totalDrivenKm = route.totalDistanceKm + positioningKm + request.localKm;
  const result = priceCharterItinerary({
    route,
    positioningKm,
    localKm: request.localKm,
    fuel: { fuelType: profile.fuelType, litresPer100Km: profile.litresPer100Km, pricePerLitre: profile.fuelPricePerLitre },
    nonFuelRunningCostPerKm: effectiveNonFuelRunningCostPerKm,
    items: [
      { id: "vehicle-hire", label: "Vehicle hire", quantity: request.vehicleHireDays, unitCost: hire.dailyRate, unit: "day" },
      { id: "driver-distance", label: "Driver distance payout", quantity: totalDrivenKm, unitCost: request.driverRatePerKm, unit: "km" },
      { id: "accommodation", label: "Driver accommodation", quantity: request.accommodationNights, unitCost: request.accommodationRate, unit: "night" },
      { id: "park-fees", label: "Park and permit fees", quantity: 1, unitCost: request.parkFees, unit: "trip" },
      { id: "other-suppliers", label: "Other supplier costs", quantity: 1, unitCost: request.otherCosts, unit: "trip" },
    ],
    targetContributionMargin: settings.targetContributionMargin,
    paymentFeeRate: settings.paymentFeeRate,
  });
  return { settings, vehicle, profile, profileSource, benchmark, hire, effectiveNonFuelRunningCostPerKm, route, result };
}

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
  if (payload.version !== 1 || !Number.isFinite(payload.issuedAt) || Date.now() - payload.issuedAt > 15 * 60 * 1000 || payload.issuedAt > Date.now() + 60_000) {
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
    const request: CharterDraftRequest = {
      stops,
      vehicleClassId: String(form.get("vehicleClassId") ?? ""),
      pickupPositioningKm: readNumber(form, "pickupPositioningKm", "Empty kilometres to customer pickup", 100000),
      postTripPositioningKm: readNumber(form, "postTripPositioningKm", "Empty kilometres after customer drop-off", 100000),
      localKm: readNumber(form, "localKm", "Local excursion kilometres", 100000),
      vehicleHireDays: readNumber(form, "vehicleHireDays", "Vehicle hire days", 365),
      driverDays: readNumber(form, "driverDays", "Driver days", 365),
      driverRatePerKm: readNumber(form, "driverRatePerKm", "Driver payout per kilometre", 100),
      accommodationNights: readNumber(form, "accommodationNights", "Accommodation nights", 365),
      accommodationRate: readNumber(form, "accommodationRate", "Accommodation rate"),
      parkFees: readNumber(form, "parkFees", "Park and permit fees"),
      otherCosts: readNumber(form, "otherCosts", "Other supplier costs"),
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
  const ownerApprovalPassword = String(form.get("ownerApprovalPassword") ?? "");
  try {
    const db = getDb();
    const [quote] = await db.select().from(charterQuotes).where(eq(charterQuotes.id, id)).limit(1);
    if (!quote) return { ok: false, message: "The charter draft could not be found." };
    if (quote.status === "paid" || quote.status === "cancelled") {
      return { ok: false, message: "A paid or cancelled quote cannot be issued again." };
    }
    const latest = await db.select().from(charterQuoteVersions)
      .where(eq(charterQuoteVersions.quoteId, id))
      .orderBy(desc(charterQuoteVersions.version)).limit(1);
    if (!latest[0]) return { ok: false, message: "This quote has no saved pricing version. Rebuild or restore the draft before issuing." };

    const saved = latest[0].snapshot && typeof latest[0].snapshot === "object" && !Array.isArray(latest[0].snapshot)
      ? latest[0].snapshot as Record<string, unknown>
      : {};
    const result = saved.result && typeof saved.result === "object" && !Array.isArray(saved.result)
      ? saved.result as Record<string, unknown>
      : {};
    const actual = result.actual && typeof result.actual === "object" && !Array.isArray(result.actual)
      ? result.actual as Record<string, unknown>
      : {};
    const contribution = Number(actual.contribution);
    const belowTarget = Boolean(saved.requiresMarginReview || result.belowTargetMargin);
    if (!Number.isFinite(contribution)) {
      return { ok: false, message: "The saved version does not contain a verifiable contribution calculation. Recalculate the quote before issuing." };
    }
    if ((belowTarget || contribution <= 0) && approvalReason.length < 10) {
      return { ok: false, message: "Enter a meaningful commercial justification of at least 10 characters before approving a below-target quotation." };
    }

    const lossMaking = Number.isFinite(contribution) && contribution <= 0;
    if (lossMaking) {
      const ownerSecret = process.env.CHARTER_OWNER_APPROVAL_PASSWORD?.trim();
      if (!ownerSecret) {
        return { ok: false, message: "This quote is loss-making after payment fees. Configure CHARTER_OWNER_APPROVAL_PASSWORD in Vercel before an owner-approved exception can be issued." };
      }
      const expected = Buffer.from(ownerSecret, "utf8");
      const supplied = Buffer.from(ownerApprovalPassword, "utf8");
      if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) {
        return { ok: false, message: "Owner approval is required for a loss-making quotation. The owner approval credential was not accepted." };
      }
    }

    const token = randomBytes(12).toString("base64url");
    const validUntil = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    const issuedAt = new Date();
    await db.transaction(async (tx) => {
      if (belowTarget || lossMaking) {
        const approvalSnapshot = {
          ...saved,
          commercialApproval: {
            type: lossMaking ? "owner-approved-loss" : "below-target-margin",
            reason: approvalReason,
            approvedBy: lossMaking ? "owner-credential" : "authorised-admin",
            approvedAt: issuedAt.toISOString(),
            contribution,
            contributionMargin: Number(actual.contributionMargin),
            targetContributionMargin: Number((saved.settings as Record<string, unknown> | undefined)?.targetContributionMargin ?? 0.25),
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
          actor: lossMaking ? "owner-approval" : "admin-approval",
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
    });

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
    return { ok: false, message: "The quote could not be issued. No customer link was created; try again or check the server logs." };
  }
}
