import { ensureVerifiedPlaces } from "@/lib/places/queries";
import type { Metadata } from "next";
import Link from "next/link";

import { Fare } from "@/components/currency/fare";
import { returnOffer } from "@/lib/booking/return-offer";
import { shortPlace } from "@/lib/format";
import { PencilIcon } from "lucide-react";

import { BookingDetailsForm } from "@/components/booking/booking-details-form";
import { SiteFooter } from "@/components/marketing/site-footer";
import { SiteHeader } from "@/components/marketing/site-header";
import {
  buildTripQuery,
  parseTripParams,
  partyTooLarge,
  TRIP_KEYS,
} from "@/lib/booking/trip-params";
import { nodePairForRoute } from "@/lib/network/journey";
import { findRoad } from "@/lib/network/roads";
import { formatDuration } from "@/lib/format";
import { listRoutes, listVehicleClasses } from "@/lib/maps";
import {
  modelJourneyBySlug,
  withCuratedCeiling,
} from "@/lib/network/journey";
import { formatNad } from "@/lib/money";
import { computeFare } from "@/lib/pricing";
import { dropoffPlaces, pickupPlaces } from "@/lib/places";
import { routeTitle } from "@/lib/route-content";
import { SITE } from "@/lib/site";
import { PAYMENT_POLICY } from "@/lib/booking/payment-policy";

export const metadata: Metadata = {
  title: "Confirm your booking",
  description: `Complete your fixed-price transfer booking with ${SITE.name}.`,
  robots: { index: false, follow: true },
};

type PageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

function firstValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default async function BookPage({ searchParams }: PageProps) {
  const [{ routes }, vehicleClasses, params] = await Promise.all([
    listRoutes({ activeOnly: true }),
    listVehicleClasses(),
    searchParams,
  ]);

  if (routes.length === 0 || vehicleClasses.length === 0) {
    return (
      <div className="flex min-h-svh flex-col">
        <SiteHeader />
        <main className="mx-auto flex max-w-md flex-1 flex-col justify-center px-4 py-16 text-center">
          <h1 className="text-xl">Bookings are not open yet</h1>
          <p className="text-muted-foreground mt-2 text-sm">
            No routes are published. Please check back shortly.
          </p>
          <Link href="/" className="mt-5 text-sm underline underline-offset-4">
            Back to home
          </Link>
        </main>
        <SiteFooter />
      </div>
    );
  }

  /**
   * A slug that is not a curated route may still be a journey between two
   * places the road network knows, priced from it. Adding it to the list the
   * trip is parsed against is all it takes: from here down a modelled journey
   * and a curated route are the same thing, which is the point of giving them
   * the same shape.
   */
  await ensureVerifiedPlaces();
  const requestedSlug = firstValue(params[TRIP_KEYS.route]);
  const journey =
    requestedSlug && !routes.some((r) => r.slug === requestedSlug)
      ? modelJourneyBySlug(requestedSlug)
      : null;
  const modelled = journey
    ? withCuratedCeiling(journey, routes).route
    : undefined;
  const bookable = modelled ? [modelled, ...routes] : routes;

  const trip = parseTripParams(params, bookable, vehicleClasses);
  const route = bookable.find((r) => r.slug === trip.routeSlug) ?? bookable[0];
  const vehicleClass =
    vehicleClasses.find((c) => c.id === trip.vehicleClassId) ?? vehicleClasses[0];

  // A party no vehicle can carry gets an enquiry, never a price — a deep
  // link must not be able to render a fare for a trip we cannot fulfil.
  if (partyTooLarge(trip, vehicleClasses)) {
    return (
      <div className="flex min-h-svh flex-col">
        <SiteHeader />
        <main className="mx-auto flex max-w-md flex-1 flex-col justify-center px-4 py-16 text-center">
          <h1 className="text-xl">That party needs more than one vehicle</h1>
          <p className="text-muted-foreground mt-2 text-sm text-pretty">
            Our largest vehicle seats {Math.max(...vehicleClasses.map((c) => c.capacity))}. For a bigger group — or more
            luggage than one car can take — tell us the trip and we will quote
            it properly, usually with two vehicles or a minibus partner.
          </p>
          <Link
            href="/contact"
            className="text-brand mt-5 text-sm font-medium underline underline-offset-4"
          >
            Get a group quote
          </Link>
        </main>
        <SiteFooter />
      </div>
    );
  }

  // Display only. The Server Action recomputes this before writing anything.
  const fare = computeFare(route, vehicleClass);
  // Null when the drive back cannot be promised at a price; the form then
  // keeps its question and a person answers it.
  const back = await returnOffer(route, vehicleClass, fare.customerPrice);
  const duration = formatDuration(route.durationMin);
  const pair = nodePairForRoute(route);

  return (
    <div className="flex min-h-svh flex-col">
      <SiteHeader />

      <main id="main" className="flex-1">
        <div className="mx-auto max-w-5xl px-4 py-6 sm:px-6 sm:py-8">
          <h1 className="text-xl sm:text-2xl">Confirm your booking</h1>
          <p className="text-muted-foreground mt-1 text-sm">
            One step. {PAYMENT_POLICY.noCardOnSite}
          </p>

          <div className="mt-5 grid gap-5 lg:grid-cols-[20rem_1fr] lg:items-start">
            {/* ------------------------------------------------ trip summary */}
            <aside className="bg-card rounded-xl border p-4 lg:sticky lg:top-20">
              <div className="flex items-start justify-between gap-3">
                <h2 className="text-sm font-semibold">{routeTitle(route)}</h2>
                <Link
                  href={
                    modelled
                      ? `/journey?${buildTripQuery(trip)}`
                      : `/?${buildTripQuery(trip)}#quote`
                  }
                  className="text-muted-foreground hover:text-foreground press inline-flex shrink-0 items-center gap-1 text-xs underline underline-offset-2"
                >
                  <PencilIcon className="size-3" aria-hidden />
                  Change
                </Link>
              </div>

              <dl className="mt-3 space-y-1.5 text-sm">
                <Row label="Pickup">
                  {/* A weekday and a written month: "2026-12-25" makes a traveller
                      count on their fingers, and the day of the week is how
                      they check it against their flight. Noon, +02:00, so the
                      date cannot slip a day in any runtime. */}
                  {new Intl.DateTimeFormat("en-GB", {
                    weekday: "short",
                    day: "numeric",
                    month: "short",
                    year: "numeric",
                    timeZone: "Africa/Windhoek",
                  }).format(new Date(`${trip.date}T12:00:00+02:00`))}{" "}
                  at {trip.time}
                </Row>
                <Row label="Vehicle">{vehicleClass.name}</Row>
                <Row label="Passengers">{trip.passengers}</Row>
                <Row label="Large cases">{trip.luggage}</Row>
                {duration && <Row label="Journey">about {duration}</Row>}
              </dl>

              <div className="mt-4 border-t pt-3">
                <p className="text-muted-foreground text-xs font-medium">
                  Total, all in
                </p>
                <p className="tabular text-brand text-3xl leading-none font-semibold tracking-tight">
                  {formatNad(fare.customerPrice)}
                </p>
                <p className="text-muted-foreground mt-1 text-xs">
                  per vehicle, up to {vehicleClass.capacity} passengers
                </p>
              </div>

              {back && (
                <div className="bg-muted/50 mt-4 rounded-lg border p-3 text-sm">
                  <p className="font-medium">Need the drive back as well?</p>
                  <p className="text-muted-foreground mt-1 leading-snug">
                    {route.destinationLabel} → {shortPlace(route.originLabel)} is{" "}
                    <Fare nad={back.returnPrice} className="text-foreground font-medium" />. Both
                    drives come to <Fare nad={back.total} className="text-foreground font-medium" />,
                    paid once.
                  </p>
                  <Link
                    href={`/trip?${new URLSearchParams({
                      from: back.fromSlug,
                      to: back.toSlug,
                      return: "1",
                      class: vehicleClass.id,
                      date: trip.date,
                      time: trip.time,
                      pax: String(trip.passengers),
                      bags: String(trip.luggage),
                    }).toString()}`}
                    className="text-brand focus-ring mt-2 inline-block rounded-sm font-medium underline underline-offset-4"
                  >
                    Book both drives together
                  </Link>
                </div>
              )}
            </aside>

            {/* -------------------------------------------------- one form */}
            <div className="bg-card rounded-xl border p-4 sm:p-5">
              <BookingDetailsForm
                trip={trip}
                route={route}
                // Resolved here so the client bundle carries the gate maths
                // and the rain notes without the whole road graph.
                destinationNodeSlug={pair?.destination.slug ?? null}
                rainNotes={
                  pair
                    ? (findRoad(pair.origin.slug, pair.destination.slug)
                        ?.rainNotes ?? [])
                    : []
                }
                pickupPlaces={pickupPlaces(route)}
                dropoffPlaces={dropoffPlaces(route)}
                returnPricedAbove={back !== null}
              />
            </div>
          </div>
        </div>
      </main>

      <SiteFooter routes={routes} />
    </div>
  );
}

function Row({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right font-medium">{children}</dd>
    </div>
  );
}
