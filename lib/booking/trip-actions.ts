"use server";

import { getCompanyInfo } from "@/lib/company";
import { getMessenger } from "@/lib/messaging";
import { formatNad } from "@/lib/money";
import { SITE } from "@/lib/site";

import { PAYMENT_POLICY } from "./payment-policy";
import { priceTripLegs, saveTrip, type PricedLeg } from "./trip";
import { tripFormSchema, tripPricingSchema } from "./trip-schema";

/**
 * The two public endpoints behind the trip builder.
 *
 * Both are open on purpose and both are safe to call from anywhere: pricing
 * reads nothing private and returns the same fares the public quote page
 * shows; creating a trip writes unpaid bookings at fares derived here from the
 * places and vehicles named, never from a number the caller supplies.
 */

export type TripPriceResult = { legs: PricedLeg[]; total: string | null };

export async function priceTrip(input: unknown): Promise<TripPriceResult> {
  const parsed = tripPricingSchema.safeParse(input);
  if (!parsed.success) {
    return {
      legs: [{ ok: false, message: "Choose both ends and a vehicle for each drive." }],
      total: null,
    };
  }
  return priceTripLegs(parsed.data.legs);
}

export type TripActionResult =
  | { ok: true; groupRef: string; url: string; total: string }
  | { ok: false; message: string; legIndex?: number };

export async function createTrip(input: unknown): Promise<TripActionResult> {
  const parsed = tripFormSchema.safeParse(input);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    const legIndex =
      first?.path[0] === "legs" && typeof first.path[1] === "number"
        ? first.path[1]
        : undefined;
    return {
      ok: false,
      legIndex,
      message: first?.message ?? "Please check the trip and try again.",
    };
  }
  const values = parsed.data;

  const saved = await saveTrip(values);
  if (!saved.ok) return saved;

  const url = `${SITE.url.replace(/\/+$/, "")}/quote/${saved.groupRef}`;

  // Best-effort and outside the failure path: the trip is saved. A dead mail
  // host must not tell a traveller their booking failed when it did not.
  try {
    const messenger = getMessenger();
    const company = getCompanyInfo();
    const total = formatNad(saved.total);
    await messenger.send({
      to: { fullName: values.fullName, email: values.email, whatsapp: values.whatsapp },
      channel: "email",
      subject: `Your trip ${saved.groupRef} with ${SITE.name}`,
      body: [
        `Hello ${values.fullName},`,
        "",
        `Your trip of ${values.legs.length} drives is saved under reference ${saved.groupRef}. The total is ${total}.`,
        "",
        `Review it, add your pickup details and pay here: ${url}`,
        "",
        PAYMENT_POLICY.short,
        "",
        company.whatsapp ? `Questions: WhatsApp ${company.whatsapp}.` : "",
      ]
        .filter((line, index, all) => line !== "" || all[index - 1] !== "")
        .join("\n"),
    });
    await messenger.send({
      to: {
        email:
          process.env.BOOKING_NOTIFICATION_EMAIL?.trim() ||
          "bookings@namibiatransport.com",
      },
      channel: "email",
      subject: `NEW TRIP · ${saved.groupRef} · ${total} · ${values.legs.length} drives, not yet paid`,
      body: [
        "A traveller built a trip on the site. It is not paid yet.",
        "",
        `Reference: ${saved.groupRef}`,
        `Traveller: ${values.fullName} · ${values.whatsapp} · ${values.email}`,
        `Party: ${values.passengers} passengers, ${values.luggageCount} large cases`,
        `Total: ${total}`,
        "",
        `Quote page: ${url}`,
        `Admin: ${SITE.url.replace(/\/+$/, "")}/admin/bookings`,
      ].join("\n"),
    });
  } catch (error) {
    console.error(`[trip] ${saved.groupRef} saved, but the emails did not send`, error);
  }

  return { ok: true, groupRef: saved.groupRef, url, total: saved.total };
}
