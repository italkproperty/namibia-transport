/**
 * Reading a saved charter quote back into the planner.
 *
 * Until this existed a saved charter could have its price changed and nothing
 * else. A client who asked for a 4x4 instead of the car meant building the
 * whole itinerary again and sending a second quote number. The planner already
 * knows how to cost any combination, so editing is the planner opened with the
 * saved answers in it, saved back onto the same quote as a new version.
 *
 * Everything here is read defensively: snapshots are JSON written by earlier
 * versions of the code, and a quote that cannot be read whole is refused
 * rather than half-filled, because a silently dropped stop is a wrong price.
 */

export type EditableStop = {
  label: string;
  coordinates: { lat: number; lng: number };
  source: "mapbox_geocoding" | "openstreetmap_geocoding" | "namibia_destination_catalog";
  providerId: string;
};

export type CharterEditPrefill = {
  stops: EditableStop[];
  vehicleClassId: string;
  /** Blank where the figure was measured, so it is measured again. */
  pickupPositioningKm: string;
  postTripPositioningKm: string;
  localKm: string;
  vehicleHireDays: string;
  /** Blank where the reference rate was used. */
  vehicleHireDailyRate: string;
  driverDays: string;
  driverDailyRate: string;
  driverRatePerKm: string;
  accommodationNights: string;
  accommodationRate: string;
  parkFees: string;
  otherCosts: string;
  /** The price on the quote now, for the operator to see. Never refilled. */
  currentPrice: number | null;
  /** True when that price was typed by the operator, not suggested. */
  priceWasTyped: boolean;
  customerBrief: Record<string, unknown> | null;
};

const SOURCES = ["mapbox_geocoding", "openstreetmap_geocoding", "namibia_destination_catalog"];

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function text(value: unknown, fallback: string): string {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? String(value) : fallback;
}

function readStop(value: unknown): EditableStop | null {
  const stop = record(value);
  const coordinates = record(stop.coordinates);
  const lat = coordinates.lat;
  const lng = coordinates.lng;
  if (typeof stop.label !== "string" || !stop.label.trim()) return null;
  if (typeof lat !== "number" || typeof lng !== "number" || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  if (typeof stop.source !== "string" || !SOURCES.includes(stop.source)) return null;
  if (typeof stop.providerId !== "string" || !stop.providerId) return null;
  return { label: stop.label, coordinates: { lat, lng }, source: stop.source as EditableStop["source"], providerId: stop.providerId };
}

/** Null when the saved version cannot be reopened whole. */
export function readEditableCharter(snapshot: unknown): CharterEditPrefill | null {
  const saved = record(snapshot);
  const request = record(saved.request);
  const rawStops = Array.isArray(request.stops) ? request.stops : [];
  const stops = rawStops.map(readStop);
  if (stops.length < 2 || stops.length > 10 || stops.some((stop) => stop === null)) return null;
  if (typeof request.vehicleClassId !== "string" || !request.vehicleClassId) return null;

  const measured = request.positioningSource !== "entered";
  const result = record(saved.result);
  const price = Number(result.finalPrice);
  const brief = saved.customerBrief;

  return {
    stops: stops as EditableStop[],
    vehicleClassId: request.vehicleClassId,
    pickupPositioningKm: measured ? "" : text(request.pickupPositioningKm, ""),
    postTripPositioningKm: measured ? "" : text(request.postTripPositioningKm, ""),
    localKm: text(request.localKm, "0"),
    vehicleHireDays: text(request.vehicleHireDays, "1"),
    vehicleHireDailyRate: text(request.vehicleHireDailyRate, ""),
    driverDays: text(request.driverDays, "1"),
    driverDailyRate: text(request.driverDailyRate, "0"),
    driverRatePerKm: text(request.driverRatePerKm, ""),
    accommodationNights: text(request.accommodationNights, "0"),
    accommodationRate: text(request.accommodationRate, ""),
    parkFees: text(request.parkFees, "0"),
    otherCosts: text(request.otherCosts, "0"),
    currentPrice: Number.isFinite(price) && price > 0 ? price : null,
    priceWasTyped: record(result.override).applied === true,
    customerBrief: brief && typeof brief === "object" && !Array.isArray(brief) ? (brief as Record<string, unknown>) : null,
  };
}

/**
 * Whether the customer's link survives an edit.
 *
 * A quote already sent keeps its link when the new price clears the target
 * margin, so the client reading yesterday's email sees the corrected quote
 * and not a dead page. A price below target, or at a loss, has to pass the
 * same reasoned check as any other before a customer sees it, so the link is
 * withdrawn and the quote goes back to a draft to be issued again.
 */
export function linkSurvivesEdit(input: {
  status: string;
  hasToken: boolean;
  validUntil: Date | null;
  belowTargetMargin: boolean;
  now: Date;
}): boolean {
  return (
    input.status === "sent" &&
    input.hasToken &&
    input.validUntil !== null &&
    input.validUntil.getTime() > input.now.getTime() &&
    !input.belowTargetMargin
  );
}
