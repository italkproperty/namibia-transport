import "server-only";

import { and, eq, gte } from "drizzle-orm";

import { getDb, isDatabaseConfigured } from "@/db";
import { bookings } from "@/db/schema";
import { findSameTrip, generateGroupRef, RETRY_WINDOW_MS } from "@/lib/admin/itinerary-quote";
import { isUniqueViolation } from "@/lib/db-error";
import { DeadlineExceeded, WRITE_DEADLINE_MS, withDeadline } from "@/lib/deadline";
import { listVehicleClasses, type RouteView, type VehicleClassView } from "@/lib/maps";
import { CLICK_KINDS, isClickId, type ClickKind } from "@/lib/marketing/attribution";
import { isModelledRoute, journeySlug } from "@/lib/network/journey";
import { findNode } from "@/lib/network/nodes";
import { ensureVerifiedPlaces } from "@/lib/places/queries";
import { computeFare } from "@/lib/pricing";

import { resolveCustomer } from "./customer";
import { generateBookingRef } from "./ref";
import { resolveBookableRoute } from "./routes";
import { namibianLocalToInstant } from "./time";
import type { TripFormValues } from "./trip-schema";

/**
 * A trip a traveller builds on the site: several drives, one payment.
 *
 * The enquiry this exists for arrived by email from a concierge — a hotel on
 * the coast to a guest farm by the airport on Monday, the farm to the
 * terminal on Tuesday, two vehicles, "please send one payment link". It took
 * three emails each way and an operator at a keyboard. Every part of it was a
 * journey the site could already price.
 *
 * Each drive is priced exactly as it would be booked on its own, by the same
 * function the single-booking path uses, so a trip never costs something
 * different from its parts and there is no second price list to keep true.
 * The legs are saved as one booking per driving job under one `group_ref`,
 * which is what the quote page, group checkout, the invoice and dispatch
 * already understand.
 */

export type PricedLeg =
  | {
      ok: true;
      fromLabel: string;
      toLabel: string;
      distanceKm: number | null;
      durationMin: number | null;
      vehicleName: string;
      price: string;
    }
  | { ok: false; message: string };

type Resolved = {
  route: RouteView;
  vehicleClass: VehicleClassView;
  fare: ReturnType<typeof computeFare>;
};

async function resolveLeg(
  leg: { from: string; to: string; vehicleClassId: string },
  classes: VehicleClassView[],
): Promise<{ ok: true; value: Resolved } | { ok: false; message: string }> {
  const origin = findNode(leg.from);
  const destination = findNode(leg.to);
  if (!origin || !destination) {
    return {
      ok: false,
      message:
        "One end of this drive is not a place we can price online yet. Ask us for a quote and we will price it for you.",
    };
  }
  if (origin.slug === destination.slug) {
    return { ok: false, message: "This drive starts and ends in the same place." };
  }
  const vehicleClass = classes.find((c) => c.id === leg.vehicleClassId);
  if (!vehicleClass) return { ok: false, message: "Choose a vehicle for this drive." };

  const route = await resolveBookableRoute(journeySlug(origin.slug, destination.slug));
  if (!route || !route.isActive) {
    return { ok: false, message: "We cannot price that drive online. Ask us for a quote." };
  }
  return { ok: true, value: { route, vehicleClass, fare: computeFare(route, vehicleClass) } };
}

/** Price each drive. Never throws: a leg that cannot be priced says why. */
export async function priceTripLegs(
  legs: { from: string; to: string; vehicleClassId: string }[],
): Promise<{ legs: PricedLeg[]; total: string | null }> {
  await ensureVerifiedPlaces();
  const classes = await listVehicleClasses();

  const priced: PricedLeg[] = [];
  let cents = 0;
  let complete = true;
  for (const leg of legs) {
    const resolved = await resolveLeg(leg, classes);
    if (!resolved.ok) {
      priced.push(resolved);
      complete = false;
      continue;
    }
    const { route, vehicleClass, fare } = resolved.value;
    cents += Math.round(Number(fare.customerPrice) * 100);
    priced.push({
      ok: true,
      fromLabel: route.originLabel,
      toLabel: route.destinationLabel,
      distanceKm: route.distanceKm ? Number(route.distanceKm) : null,
      durationMin: route.durationMin,
      vehicleName: vehicleClass.name,
      price: fare.customerPrice,
    });
  }
  return { legs: priced, total: complete ? (cents / 100).toFixed(2) : null };
}

export type SaveTripResult =
  | { ok: true; groupRef: string; refs: string[]; total: string }
  | { ok: false; message: string; legIndex?: number };

function adClick(
  id: string | undefined,
  kind: string | undefined,
): { adClickId: string; adClickKind: ClickKind } | Record<string, never> {
  const value = id?.trim();
  if (!value || !isClickId(value)) return {};
  if (!CLICK_KINDS.includes(kind as ClickKind)) return {};
  return { adClickId: value, adClickKind: kind as ClickKind };
}

/**
 * Save a trip: every leg, or none.
 *
 * The client sends places, times and a vehicle per drive. It sends no price;
 * each fare is derived here and snapshotted onto its booking.
 */
export async function saveTrip(values: TripFormValues): Promise<SaveTripResult> {
  if (!isDatabaseConfigured()) {
    return {
      ok: false,
      message: "Bookings are not being accepted right now. Please contact us on WhatsApp.",
    };
  }

  await ensureVerifiedPlaces();
  const classes = await listVehicleClasses();

  const resolved: (Resolved & { scheduledAt: Date })[] = [];
  for (const [index, leg] of values.legs.entries()) {
    const result = await resolveLeg(leg, classes);
    if (!result.ok) return { ok: false, message: result.message, legIndex: index };
    const { vehicleClass } = result.value;

    // A party the vehicle cannot carry must never get as far as a price.
    if (values.passengers > vehicleClass.capacity) {
      return {
        ok: false,
        legIndex: index,
        message: `A ${vehicleClass.name} seats ${vehicleClass.capacity}. Choose a larger vehicle for drive ${index + 1}, or reduce the party.`,
      };
    }
    if (values.luggageCount > vehicleClass.luggageCapacity) {
      return {
        ok: false,
        legIndex: index,
        message: `A ${vehicleClass.name} takes ${vehicleClass.luggageCapacity} large cases. Choose a larger vehicle for drive ${index + 1}.`,
      };
    }

    let scheduledAt: Date;
    try {
      scheduledAt = namibianLocalToInstant(leg.date, leg.time);
    } catch {
      return { ok: false, legIndex: index, message: `Give drive ${index + 1} a date and a pickup time.` };
    }
    if (scheduledAt.getTime() <= Date.now()) {
      return { ok: false, legIndex: index, message: `Drive ${index + 1} is in the past. Choose a pickup time in the future.` };
    }
    const previous = resolved[index - 1];
    if (previous) {
      // One traveller cannot start a drive before the last one has arrived.
      const earliest =
        previous.scheduledAt.getTime() + (previous.route.durationMin ?? 0) * 60_000;
      if (scheduledAt.getTime() < earliest) {
        return {
          ok: false,
          legIndex: index,
          message: `Drive ${index + 1} starts before drive ${index} has arrived. Move it later.`,
        };
      }
    }
    resolved.push({ ...result.value, scheduledAt });
  }

  const totalCents = resolved.reduce(
    (sum, leg) => sum + Math.round(Number(leg.fare.customerPrice) * 100),
    0,
  );
  const total = (totalCents / 100).toFixed(2);
  const source = values.acquisitionSource?.trim().slice(0, 180) || null;

  const db = getDb();
  const groupRef = generateGroupRef();

  try {
    const saved = await withDeadline("save traveller trip", WRITE_DEADLINE_MS, () =>
      db.transaction(async (tx) => {
        const { customer, isRepeat } = await resolveCustomer(tx, {
          fullName: values.fullName,
          whatsapp: values.whatsapp || null,
          email: values.email || null,
          customerType: "tourist",
        });

        // A second press of "Book this trip", or a retry after a lost reply,
        // returns the trip already saved instead of a second one to pay for.
        const recent = await tx
          .select({
            ref: bookings.ref,
            groupRef: bookings.groupRef,
            scheduledAt: bookings.scheduledAt,
            customerPrice: bookings.customerPrice,
            journeySlug: bookings.journeySlug,
          })
          .from(bookings)
          .where(
            and(
              eq(bookings.customerId, customer.id),
              eq(bookings.status, "pending_payment"),
              gte(bookings.createdAt, new Date(Date.now() - RETRY_WINDOW_MS)),
            ),
          );
        const existing = findSameTrip(recent, {
          legSlugs: resolved.map((leg) => tripLegSlug(leg.route)),
          firstDeparture: resolved[0].scheduledAt,
          total: totalCents / 100,
        });
        if (existing) return existing;

        const refs: string[] = [];
        for (const [index, leg] of resolved.entries()) {
          let row;
          for (let attempt = 0; attempt < 5; attempt += 1) {
            try {
              // A savepoint: a reference collision must not abort the trip.
              [row] = await tx.transaction((sp) =>
                sp
                  .insert(bookings)
                  .values({
                    ref: generateBookingRef(),
                    groupRef,
                    routeId: isModelledRoute(leg.route) ? null : leg.route.id,
                    // Always recorded, curated or modelled: it is how a retry
                    // recognises this trip, and how legs are counted by road.
                    journeySlug: tripLegSlug(leg.route),
                    vehicleClassId: leg.vehicleClass.id,
                    customerId: customer.id,
                    pickupLabel: leg.route.originLabel,
                    dropoffLabel: leg.route.destinationLabel,
                    scheduledAt: leg.scheduledAt,
                    passengers: values.passengers,
                    luggageCount: values.luggageCount,
                    customerPrice: leg.fare.customerPrice,
                    driverPayout: leg.fare.driverPayout,
                    contribution: leg.fare.contribution,
                    currency: leg.fare.currency,
                    distanceKm: leg.route.distanceKm,
                    durationMin: leg.route.durationMin,
                    acquisitionSource: source ?? "site-trip",
                    ...adClick(values.adClickId, values.adClickKind),
                    isRepeatCustomer: isRepeat,
                    status: "pending_payment",
                    notes: index === 0 ? values.notes?.trim() || null : null,
                  })
                  .returning(),
              );
              break;
            } catch (error) {
              if (!isUniqueViolation(error, "bookings_ref_key") || attempt === 4) throw error;
            }
          }
          if (!row) throw new Error("Could not allocate a booking reference.");
          refs.push(row.ref);
        }
        return { groupRef, refs };
      }),
    );

    return { ok: true, groupRef: saved.groupRef, refs: saved.refs, total };
  } catch (error) {
    console.error("[trip] could not save a traveller-built trip", error);
    return {
      ok: false,
      message:
        error instanceof DeadlineExceeded
          ? "That took too long and we could not confirm your trip was saved. Nothing was charged. Please press the button again; you will not be booked twice."
          : "Something went wrong saving your trip. Nothing was charged. Please try again.",
    };
  }
}

/** The road a leg drives, whether its fare came from the catalogue or the model. */
function tripLegSlug(route: RouteView): string {
  return route.slug;
}
