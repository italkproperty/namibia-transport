import { z } from "zod";

import { bookingFormSchema } from "./schema";

/**
 * A trip a traveller builds themselves: several drives, one payment.
 *
 * The contact and party rules are taken from the single-booking form rather
 * than written again, so the two cannot drift: a mobile number and an email
 * (card checkout needs both), and a party a vehicle can carry.
 */
const shape = bookingFormSchema.shape;

export const MAX_TRIP_LEGS = 6;

const tripLeg = z.object({
  /** Slugs of two places the road model can price. Resolved server-side. */
  from: z.string().min(1, "Choose where this drive starts"),
  to: z.string().min(1, "Choose where this drive ends"),
  date: shape.date,
  time: shape.time,
  vehicleClassId: shape.vehicleClassId,
});

export type TripLegInput = z.infer<typeof tripLeg>;

/** Enough to price: the drives and the party, no traveller yet. */
export const tripPricingSchema = z.object({
  legs: z
    .array(tripLeg.pick({ from: true, to: true, vehicleClassId: true }))
    .min(1)
    .max(MAX_TRIP_LEGS),
});

export const tripFormSchema = z.object({
  legs: z
    .array(tripLeg)
    .min(2, "A trip has at least two drives. For one, book it as a single transfer.")
    .max(MAX_TRIP_LEGS, `We can take up to ${MAX_TRIP_LEGS} drives here. For a longer trip, ask us for a quote.`),
  passengers: shape.passengers,
  luggageCount: shape.luggageCount,
  fullName: shape.fullName,
  whatsapp: shape.whatsapp,
  email: shape.email,
  notes: shape.notes,
  acquisitionSource: shape.acquisitionSource,
  adClickId: shape.adClickId,
  adClickKind: shape.adClickKind,
});

export type TripFormValues = z.infer<typeof tripFormSchema>;
