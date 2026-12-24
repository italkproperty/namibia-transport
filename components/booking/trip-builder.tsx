"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { PlusIcon, TrashIcon } from "lucide-react";

import {
  PlacePicker,
  type ExternalPlace,
} from "@/components/booking/journey-planner";
import { Fare } from "@/components/currency/fare";
import { useAttribution } from "@/components/marketing/use-attribution";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PAYMENT_POLICY } from "@/lib/booking/payment-policy";
import {
  createTrip,
  priceTrip,
  type TripPriceResult,
} from "@/lib/booking/trip-actions";
import { MAX_TRIP_LEGS } from "@/lib/booking/trip-schema";
import { formatDuration } from "@/lib/format";
import type { VehicleClassView } from "@/lib/maps";
import { acquisitionSourceFor } from "@/lib/marketing/attribution";
import {
  PLACE_NODES,
  SEARCH_PLACES,
  verifiedNodes,
} from "@/lib/network/nodes";
import {
  applyVerifiedPlaces,
  type VerifiedPlace,
} from "@/lib/network/verified-places";

type Leg = {
  key: number;
  from: string;
  to: string;
  date: string;
  time: string;
  vehicleClassId: string;
  /** A live-search result picked for either end: not priceable online. */
  external: boolean;
};

/**
 * Several drives, one payment, built by the traveller.
 *
 * Every figure on this screen comes back from the server. The browser sends
 * places, a vehicle and a time for each drive and is told what each costs;
 * it never works a fare out itself, so what is shown is what will be charged.
 * The next drive starts where the last one ended, because that is what a trip
 * is, and it can be changed.
 */
export function TripBuilder({
  vehicleClasses,
  verifiedPlaces,
  initial,
  initialPassengers,
  initialLuggage,
}: {
  vehicleClasses: VehicleClassView[];
  verifiedPlaces: VerifiedPlace[];
  initial: { from: string; to: string; date?: string; time?: string; vehicleClassId?: string }[];
  initialPassengers?: string;
  initialLuggage?: string;
}) {
  applyVerifiedPlaces(verifiedPlaces);
  const router = useRouter();
  const attribution = useAttribution();

  const pickable = React.useMemo(
    () => [...verifiedNodes(), ...PLACE_NODES, ...SEARCH_PLACES],
    // verifiedNodes() reads what applyVerifiedPlaces just set.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [verifiedPlaces],
  );

  const defaultClass = vehicleClasses[0]?.id ?? "";
  const nextKey = React.useRef(initial.length);
  const [legs, setLegs] = React.useState<Leg[]>(() =>
    initial.map((leg, index) => ({
      key: index,
      from: leg.from,
      to: leg.to,
      date: leg.date ?? "",
      time: leg.time ?? "",
      vehicleClassId: leg.vehicleClassId ?? defaultClass,
      external: false,
    })),
  );
  const [passengers, setPassengers] = React.useState(initialPassengers && initialPassengers !== "0" ? initialPassengers : "2");
  const [luggage, setLuggage] = React.useState(initialLuggage ?? "2");
  const [fullName, setFullName] = React.useState("");
  const [whatsapp, setWhatsapp] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [notes, setNotes] = React.useState("");

  const [prices, setPrices] = React.useState<TripPriceResult | null>(null);
  const [pricing, setPricing] = React.useState(false);
  const [error, setError] = React.useState<{ message: string; legIndex?: number } | null>(null);
  const [saving, setSaving] = React.useState(false);

  const patch = (key: number, change: Partial<Leg>) =>
    setLegs((current) =>
      current.map((leg) => (leg.key === key ? { ...leg, ...change } : leg)),
    );

  // What the fares depend on, and nothing else: changing a date must not
  // re-ask the server for a price that cannot have moved.
  const priceKey = JSON.stringify(
    legs.map((leg) => [leg.from, leg.to, leg.vehicleClassId, leg.external]),
  );
  React.useEffect(() => {
    const ready = legs.filter((leg) => leg.from && leg.to && !leg.external);
    if (ready.length !== legs.length) {
      setPrices(null);
      return;
    }
    let cancelled = false;
    setPricing(true);
    const timer = window.setTimeout(() => {
      priceTrip({
        legs: legs.map(({ from, to, vehicleClassId }) => ({ from, to, vehicleClassId })),
      })
        .then((result) => {
          if (!cancelled) setPrices(result);
        })
        .catch(() => {
          if (!cancelled) setPrices(null);
        })
        .finally(() => {
          if (!cancelled) setPricing(false);
        });
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
    // legs is read through priceKey on purpose.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [priceKey]);

  function addLeg() {
    setLegs((current) => {
      const last = current[current.length - 1];
      return [
        ...current,
        {
          key: nextKey.current++,
          // A trip continues from where it last stopped.
          from: last?.to ?? "",
          to: "",
          date: last?.date ?? "",
          time: "",
          vehicleClassId: last?.vehicleClassId ?? defaultClass,
          external: false,
        },
      ];
    });
  }

  const partyTooBig = (leg: Leg) => {
    const vehicle = vehicleClasses.find((c) => c.id === leg.vehicleClassId);
    if (!vehicle) return null;
    if (Number(passengers) > vehicle.capacity) {
      return `A ${vehicle.name} seats ${vehicle.capacity}.`;
    }
    if (Number(luggage) > vehicle.luggageCapacity) {
      return `A ${vehicle.name} takes ${vehicle.luggageCapacity} large cases.`;
    }
    return null;
  };

  const allPriced = prices !== null && prices.total !== null && prices.legs.length === legs.length;
  const timesSet = legs.every((leg) => leg.date && leg.time);
  const canBook =
    allPriced &&
    timesSet &&
    legs.length >= 2 &&
    !legs.some(partyTooBig) &&
    fullName.trim().length >= 2 &&
    whatsapp.trim().length >= 7 &&
    email.trim().length > 3;

  async function book(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || !canBook) return;
    setSaving(true);
    setError(null);
    try {
      const result = await createTrip({
        legs: legs.map(({ from, to, date, time, vehicleClassId }) => ({
          from,
          to,
          date,
          time,
          vehicleClassId,
        })),
        passengers: Number(passengers),
        luggageCount: Number(luggage),
        fullName,
        whatsapp,
        email,
        notes,
        acquisitionSource: acquisitionSourceFor(attribution) ?? "",
        adClickId: attribution.clickId ?? "",
        adClickKind: attribution.clickKind ?? "",
      });
      if (result.ok) {
        // The quote page is where the trip is reviewed and paid.
        router.push(`/quote/${result.groupRef}`);
        return;
      }
      setError({ message: result.message, legIndex: result.legIndex });
    } catch {
      setError({
        message:
          "The request did not complete. Nothing was charged. Press the button again; you will not be booked twice.",
      });
    }
    setSaving(false);
  }

  const today = new Date(Date.now() + 2 * 3_600_000).toISOString().slice(0, 10);

  return (
    <form onSubmit={book} className="grid gap-5" noValidate>
      <ol className="grid gap-3">
        {legs.map((leg, index) => {
          const priced = prices?.legs[index];
          const tooBig = partyTooBig(leg);
          return (
            <li key={leg.key} className="bg-card grid gap-3 rounded-xl border p-4">
              <div className="flex items-center justify-between">
                <p className="text-sm font-semibold">Drive {index + 1}</p>
                {legs.length > 1 && (
                  <button
                    type="button"
                    onClick={() =>
                      setLegs((current) => current.filter((item) => item.key !== leg.key))
                    }
                    className="press focus-ring text-muted-foreground hover:text-foreground rounded p-1.5"
                    aria-label={`Remove drive ${index + 1}`}
                  >
                    <TrashIcon className="size-4" aria-hidden />
                  </button>
                )}
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <PlacePicker
                  id={`trip-from-${leg.key}`}
                  label="From"
                  value={leg.from}
                  onChange={(slug) => patch(leg.key, { from: slug, external: false })}
                  onExternalChange={(place: ExternalPlace | null) =>
                    patch(leg.key, { external: place !== null, from: "" })
                  }
                  externalValue={null}
                  allNodes={pickable}
                />
                <PlacePicker
                  id={`trip-to-${leg.key}`}
                  label="To"
                  value={leg.to}
                  onChange={(slug) => patch(leg.key, { to: slug, external: false })}
                  onExternalChange={(place: ExternalPlace | null) =>
                    patch(leg.key, { external: place !== null, to: "" })
                  }
                  externalValue={null}
                  allNodes={pickable}
                />
              </div>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                <div className="grid gap-1.5">
                  <Label htmlFor={`trip-date-${leg.key}`}>Date</Label>
                  <Input
                    id={`trip-date-${leg.key}`}
                    type="date"
                    min={today}
                    value={leg.date}
                    onChange={(event) => patch(leg.key, { date: event.target.value })}
                  />
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor={`trip-time-${leg.key}`}>Pickup time</Label>
                  <Input
                    id={`trip-time-${leg.key}`}
                    type="time"
                    value={leg.time}
                    onChange={(event) => patch(leg.key, { time: event.target.value })}
                  />
                </div>
                <div className="col-span-2 grid gap-1.5 sm:col-span-1">
                  <Label htmlFor={`trip-vehicle-${leg.key}`}>Vehicle</Label>
                  <select
                    id={`trip-vehicle-${leg.key}`}
                    className="border-input bg-background focus-ring h-10 rounded-md border px-3 text-sm"
                    value={leg.vehicleClassId}
                    onChange={(event) =>
                      patch(leg.key, { vehicleClassId: event.target.value })
                    }
                  >
                    {vehicleClasses.map((vc) => (
                      <option key={vc.id} value={vc.id}>
                        {vc.name} · seats {vc.capacity}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="border-t pt-3 text-sm" aria-live="polite">
                {leg.external ? (
                  <p>
                    That place is not priced online yet.{" "}
                    <Link href="/contact" className="underline">
                      Ask us for a quote
                    </Link>{" "}
                    and we will price the whole trip for you.
                  </p>
                ) : !leg.from || !leg.to ? (
                  <p className="text-muted-foreground">Choose both ends to see the fare.</p>
                ) : priced?.ok ? (
                  <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                    <p className="text-muted-foreground min-w-0">
                      {priced.distanceKm ? `${Math.round(priced.distanceKm)} km` : ""}
                      {priced.durationMin ? ` · about ${formatDuration(priced.durationMin)}` : ""}
                      {" · "}
                      {priced.vehicleName}
                    </p>
                    <p className="font-semibold">
                      <Fare nad={priced.price} />
                    </p>
                  </div>
                ) : priced && !priced.ok ? (
                  <p>{priced.message}</p>
                ) : (
                  <p className="text-muted-foreground">{pricing ? "Pricing…" : ""}</p>
                )}
                {tooBig && (
                  <p className="text-destructive mt-1">
                    {tooBig} Choose a larger vehicle for this drive.
                  </p>
                )}
                {error?.legIndex === index && (
                  <p className="text-destructive mt-1">{error.message}</p>
                )}
              </div>
            </li>
          );
        })}
      </ol>

      {legs.length < MAX_TRIP_LEGS && (
        <div>
          <Button type="button" variant="outline" onClick={addLeg} className="press">
            <PlusIcon className="size-4" aria-hidden />
            Add another drive
          </Button>
        </div>
      )}

      <div className="bg-card rounded-xl border p-4">
        <p className="text-muted-foreground text-xs">Total for the trip, all in</p>
        <p className="text-brand text-2xl font-semibold" aria-live="polite">
          {allPriced && prices?.total ? <Fare nad={prices.total} /> : "—"}
        </p>
        <p className="text-muted-foreground mt-1 text-xs">
          A fixed price for the whole vehicle on every drive, whether one of
          you travels or the car is full. {PAYMENT_POLICY.short}
        </p>
      </div>

      <fieldset className="grid gap-3 sm:grid-cols-2">
        <legend className="mb-1 text-sm font-semibold">Who is travelling</legend>
        <div className="grid grid-cols-2 gap-3 sm:col-span-2">
          <div className="grid gap-1.5">
            <Label htmlFor="trip-passengers">Passengers</Label>
            <Input
              id="trip-passengers"
              type="number"
              min={1}
              max={12}
              inputMode="numeric"
              value={passengers}
              onChange={(event) => setPassengers(event.target.value)}
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="trip-luggage">Large cases</Label>
            <Input
              id="trip-luggage"
              type="number"
              min={0}
              max={20}
              inputMode="numeric"
              value={luggage}
              onChange={(event) => setLuggage(event.target.value)}
            />
          </div>
        </div>
        <div className="grid gap-1.5 sm:col-span-2">
          <Label htmlFor="trip-name">Lead traveller&apos;s full name</Label>
          <Input
            id="trip-name"
            autoComplete="name"
            value={fullName}
            onChange={(event) => setFullName(event.target.value)}
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="trip-mobile">Mobile or WhatsApp number</Label>
          <Input
            id="trip-mobile"
            type="tel"
            autoComplete="tel"
            placeholder="+44 7700 900123"
            value={whatsapp}
            onChange={(event) => setWhatsapp(event.target.value)}
          />
          <p className="text-muted-foreground text-xs">
            With the country code, so your driver can reach you.
          </p>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="trip-email">Email</Label>
          <Input
            id="trip-email"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
        </div>
        <div className="grid gap-1.5 sm:col-span-2">
          <Label htmlFor="trip-notes">Anything we should know (optional)</Label>
          <Input
            id="trip-notes"
            value={notes}
            maxLength={600}
            onChange={(event) => setNotes(event.target.value)}
          />
        </div>
      </fieldset>

      {error && error.legIndex === undefined && (
        <p className="text-destructive text-sm" role="alert">
          {error.message}
        </p>
      )}

      <div className="grid gap-2">
        <Button type="submit" disabled={saving || !canBook} className="press h-12 text-base">
          {saving ? "Saving your trip…" : "Continue to review and pay"}
        </Button>
        {!canBook && !saving && (
          <p className="text-muted-foreground text-xs">
            {legs.length < 2
              ? "Add a second drive. For a single transfer, use the journey page."
              : !allPriced
                ? "Choose both ends of every drive to see the total."
                : !timesSet
                  ? "Give every drive a date and a pickup time."
                  : "Add the lead traveller's name, mobile number and email."}
          </p>
        )}
        <p className="text-muted-foreground text-xs">
          Nothing is charged on this step. You review the trip on the next page
          and pay there by card or bank transfer.
        </p>
      </div>
    </form>
  );
}
