"use client";

import { AccountPicker, type PickableAccount } from "@/components/admin/account-picker";
import * as React from "react";
import { PlusIcon, TrashIcon, SearchIcon, RouteIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatNad } from "@/lib/money";
import {
  priceCharterItineraryAction,
  resolveCharterStopsAction,
  saveCharterQuoteDraftAction,
  searchCharterDestinationAction,
  type CharterPriceState,
  type SaveCharterDraftState,
} from "@/lib/admin/charter-quote-actions";
import type { ResolvedDestination, DestinationCandidate } from "@/lib/maps/charter-routing";
import { DRIVER_PAYOUT_PER_KM } from "@/lib/charter/defaults";
import { deriveCharterDefaults } from "@/lib/maps/charter-stop-matching";
import type { CharterEditPrefill } from "@/lib/charter/edit";

/** A saved quote opened to be changed. Saving goes back onto the same quote. */
export type CharterEditing = {
  /** "copy" fills the planner in from the quote but saves a separate new one. */
  mode: "edit" | "copy";
  id: string;
  quoteNumber: string;
  wasSent: boolean;
  customer: { name: string; email: string; whatsapp: string };
  prefill: CharterEditPrefill;
};

type VehicleOption = { id: string; name: string; hasProfile: boolean };

function DestinationField({
  index,
  value,
  initialQuery,
  onSelect,
  onRemove,
  canRemove,
  suggested,
}: {
  index: number;
  value: ResolvedDestination | null;
  initialQuery: string;
  onSelect: (value: ResolvedDestination | null) => void;
  onRemove: () => void;
  canRemove: boolean;
  /** Matches already looked up for this stop, when it could not be settled. */
  suggested?: DestinationCandidate[];
}) {
  const [query, setQuery] = React.useState(value?.label ?? "");
  const [candidates, setCandidates] = React.useState<DestinationCandidate[]>([]);
  const [error, setError] = React.useState("");
  const [pending, startTransition] = React.useTransition();

  React.useEffect(() => setQuery(value?.label ?? initialQuery), [value?.label, initialQuery]);
  // Offered, not chosen: the lookup found more than one plausible place.
  React.useEffect(() => {
    if (suggested && suggested.length > 0 && !value) setCandidates(suggested);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [suggested]);

  const search = () => {
    setError("");
    setCandidates([]);
    startTransition(async () => {
      const result = await searchCharterDestinationAction(query);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setCandidates(result.candidates);
      if (result.candidates.length === 1) setError("One match found. Confirm it below to use its map coordinates.");
    });
  };

  return (
    <div className="rounded-lg border p-3 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-medium">Stop {index + 1}</p>
        {canRemove && <Button type="button" variant="ghost" size="icon" onClick={onRemove} aria-label={`Remove stop ${index + 1}`}><TrashIcon className="size-4" /></Button>}
      </div>
      <div className="flex gap-2">
        <Input value={query} onChange={(event) => { setQuery(event.target.value); onSelect(null); setCandidates([]); }} placeholder="Lodge, town, airport or address" aria-label={`Destination ${index + 1}`} />
        <Button type="button" onClick={search} disabled={pending || query.trim().length < 3}><SearchIcon className="mr-1 size-4" />{pending ? "Searching…" : "Search"}</Button>
      </div>
      {value && <p className="text-xs text-emerald-700">Confirmed location: {value.label} ({value.coordinates.lat.toFixed(5)}, {value.coordinates.lng.toFixed(5)})</p>}
      {error && <p role="status" className="text-xs text-muted-foreground">{error}</p>}
      {candidates.length > 0 && (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">Choose the correct match. A firm price uses the selected map coordinates.</p>
          {candidates.map((candidate) => (
            <button key={candidate.id} type="button" onClick={() => { onSelect({ label: candidate.fullAddress ? `${candidate.name}, ${candidate.fullAddress}` : candidate.name, coordinates: candidate.coordinates, source: candidate.source, providerId: candidate.id }); setQuery(candidate.fullAddress ? `${candidate.name}, ${candidate.fullAddress}` : candidate.name); setCandidates([]); setError(""); }} className="block w-full rounded-md border p-2 text-left hover:bg-muted">
              <span className="block text-sm font-medium">{candidate.name}</span>
              {candidate.fullAddress && <span className="block text-xs text-muted-foreground">{candidate.fullAddress}</span>}
              <span className="block text-[11px] text-muted-foreground">{candidate.coordinates.lat.toFixed(5)}, {candidate.coordinates.lng.toFixed(5)}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function CharterQuotePlanner({
  vehicles,
  defaultAccommodationRate,
  accounts = [],
  editing: source,
}: {
  editing?: CharterEditing;
  vehicles: VehicleOption[];
  /** What a driver's bed costs a night, from Admin → Pricing. */
  defaultAccommodationRate: number;
  /** Saved businesses, to fill the customer in from. */
  accounts?: PickableAccount[];
}) {
  // Only an edit saves back onto the quote. A copy is a new quote from here on.
  const editing = source?.mode === "edit" ? source : undefined;
  const [stops, setStops] = React.useState<(ResolvedDestination | null)[]>(source?.prefill.stops ?? [null, null]);
  const [stopQueries, setStopQueries] = React.useState<string[]>(source?.prefill.stops.map((stop) => stop.label) ?? ["", ""]);
  const [customerName, setCustomerName] = React.useState(source?.customer.name ?? "");
  const [customerEmail, setCustomerEmail] = React.useState(source?.customer.email ?? "");
  const [customerWhatsapp, setCustomerWhatsapp] = React.useState(source?.customer.whatsapp ?? "");
  const [changeReason, setChangeReason] = React.useState("");
  const [aiBrief, setAiBrief] = React.useState<Record<string, unknown> | null>(source?.prefill.customerBrief ?? null);
  const [state, action, pending] = React.useActionState<CharterPriceState, FormData>(priceCharterItineraryAction, null);
  const [savedDraft, saveAction, saving] = React.useActionState<SaveCharterDraftState, FormData>(saveCharterQuoteDraftAction, null);
  const [vehicleClassId, setVehicleClassId] = React.useState(
    (source && vehicles.some((item) => item.id === source.prefill.vehicleClassId) ? source.prefill.vehicleClassId : undefined) ??
      vehicles.find((item) => item.hasProfile)?.id ?? "",
  );
  const [pickupPositioningKm, setPickupPositioningKm] = React.useState(source?.prefill.pickupPositioningKm ?? "");
  const [postTripPositioningKm, setPostTripPositioningKm] = React.useState(source?.prefill.postTripPositioningKm ?? "");
  const [localKm, setLocalKm] = React.useState(source?.prefill.localKm ?? "0");
  const [driverDays, setDriverDays] = React.useState(source?.prefill.driverDays ?? "1");
  const [vehicleHireDays, setVehicleHireDays] = React.useState(source?.prefill.vehicleHireDays ?? "1");
  const [accommodationNights, setAccommodationNights] = React.useState(source?.prefill.accommodationNights ?? "0");
  const [accommodationRate, setAccommodationRate] = React.useState(source?.prefill.accommodationRate || String(defaultAccommodationRate));
  const [suggestions, setSuggestions] = React.useState<(DestinationCandidate[] | undefined)[]>([]);
  const [lookup, setLookup] = React.useState<{ state: "idle" | "working" | "done"; settled: number; total: number; notes: string[] }>({ state: "idle", settled: 0, total: 0, notes: [] });

  const serialisedStops = JSON.stringify(stops.filter((stop): stop is ResolvedDestination => Boolean(stop)));
  const updateStop = (index: number, stop: ResolvedDestination | null) => setStops((current) => current.map((item, i) => i === index ? stop : item));

  React.useEffect(() => {
    const handleIntake = (event: Event) => {
      const detail = (event as CustomEvent<{ intake?: Record<string, unknown> }>).detail;
      const intake = detail?.intake;
      if (!intake) return;
      const itinerary = Array.isArray(intake.itinerary) ? intake.itinerary as { from?: string | null; to?: string | null; details?: string | null; nights?: number | null; dayOrDate?: string | null }[] : [];
      const labels: string[] = [];
      const addLabel = (value: unknown) => {
        const label = typeof value === "string" ? value.trim().replace(/[.;,]+$/, "") : "";
        // Only a repeat of the stop just before is dropped. Removing every
        // repeat lost the return legs: a trip that comes back to Windhoek and
        // then goes to the airport was routed as if it ended at its last new
        // place, and priced several hundred kilometres short.
        if (label && labels[labels.length - 1]?.toLowerCase() !== label.toLowerCase()) labels.push(label);
      };
      // Accommodation names often live in the itinerary's Reservations/details
      // text, not in the town-level from/to fields. Prefer the named property
      // for an overnight stop, while retaining the first origin and final airport.
      if (itinerary.length) addLabel(itinerary[0].from);
      for (const leg of itinerary) {
        const details = typeof leg.details === "string" ? leg.details : "";
        const reservation = details.match(/(?:reservation|stay at|overnight at|accommodation(?: at)?|booked at)\s*[:\-]?\s*([^.;\n]+)/i);
        const lodging = reservation?.[1]?.trim();
        if (lodging && !/^(none|not stated|tbc|to be confirmed)$/i.test(lodging)) {
          addLabel(lodging.replace(/\s+(?:evening|morning|next day|for \d+ nights).*$/i, ""));
        } else if (typeof leg.to === "string") {
          addLabel(leg.to);
        }
      }
      if (itinerary.length) addLabel(itinerary[itinerary.length - 1].to);
      const usableLabels = labels.slice(0, 10);
      if (usableLabels.length >= 2) {
        setStops(usableLabels.map(() => null));
        setStopQueries(usableLabels);
      } else if (usableLabels.length === 1) {
        setStops([null, null]);
        setStopQueries([usableLabels[0], ""]);
      }
      setCustomerName(String(intake.customerName || intake.organisation || ""));
      setCustomerEmail(String(intake.email || ""));
      setCustomerWhatsapp(String(intake.whatsapp || ""));
      // Everything the itinerary settles on its own, so nobody types it: the
      // days the car and driver are out, the nights the driver sleeps away,
      // and the vehicle the party needs.
      const derived = deriveCharterDefaults({
        requestedStartDate: typeof intake.requestedStartDate === "string" ? intake.requestedStartDate : null,
        requestedEndDate: typeof intake.requestedEndDate === "string" ? intake.requestedEndDate : null,
        passengers: typeof intake.passengers === "number" ? intake.passengers : null,
        vehiclePreference: typeof intake.vehiclePreference === "string" ? intake.vehiclePreference : null,
      });
      if (derived.days !== null) {
        setDriverDays(String(derived.days));
        setVehicleHireDays(String(derived.days));
      }
      if (derived.nights !== null) setAccommodationNights(String(derived.nights));
      const wanted =
        derived.vehicle === "minibus"
          ? vehicles.find((item) => /quantum|minibus|seater/i.test(item.name))
          : derived.vehicle === "landcruiser"
            ? // The SUV if the Land Cruiser class has not been set up yet.
              vehicles.find((item) => /land ?cruiser/i.test(item.name)) ?? vehicles.find((item) => /suv|4x4/i.test(item.name))
          : derived.vehicle === "suv"
            ? vehicles.find((item) => /suv|4x4/i.test(item.name) && !/land ?cruiser/i.test(item.name))
            : derived.vehicle === "sedan"
              ? vehicles.find((item) => /car|sedan/i.test(item.name))
              : undefined;
      if (wanted) setVehicleClassId(wanted.id);
      const notes = [...derived.notes];
      if (derived.vehicle === "minibus" && !wanted) {
        notes.push("This party needs a minibus and none is set up as a vehicle class. Run the Quantum block of the SQL migration.");
      }

      // Look every stop up at once and settle the ones that are not a
      // decision, instead of leaving a Search button to press on each.
      const toResolve = usableLabels.length >= 2 ? usableLabels : [];
      setSuggestions([]);
      setLookup({ state: toResolve.length ? "working" : "idle", settled: 0, total: toResolve.length, notes });
      if (toResolve.length) {
        resolveCharterStopsAction(toResolve).then(
          (result) => {
            if (!result.ok) {
              setLookup({ state: "done", settled: 0, total: toResolve.length, notes: [...notes, result.message] });
              return;
            }
            const settled = result.stops.map((stop) => {
              const candidate = stop.chosen === null ? null : stop.candidates[stop.chosen];
              return candidate
                ? {
                    label: candidate.fullAddress ? `${candidate.name}, ${candidate.fullAddress}` : candidate.name,
                    coordinates: candidate.coordinates,
                    source: candidate.source,
                    providerId: candidate.id,
                  } satisfies ResolvedDestination
                : null;
            });
            setStops(settled);
            setSuggestions(result.stops.map((stop, index) => (settled[index] ? undefined : stop.candidates)));
            setLookup({
              state: "done",
              settled: settled.filter(Boolean).length,
              total: toResolve.length,
              notes,
            });
          },
          () => setLookup({ state: "done", settled: 0, total: toResolve.length, notes: [...notes, "The stops could not be looked up. Search each one below."] }),
        );
      }
      setChangeReason("Prepared from AI intake. Confirm dates, route, inclusions and price against the original conversation.");
      setAiBrief(intake);
      document.getElementById("charter-quote-planner")?.scrollIntoView({ behavior: "smooth", block: "start" });
    };
    window.addEventListener("namibia-transport:charter-intake", handleIntake);
    return () => window.removeEventListener("namibia-transport:charter-intake", handleIntake);
  }, [vehicles]);

  return (
    <section id="charter-quote-planner" className="rounded-xl border bg-card p-4 sm:p-5 space-y-5">
      <div>
        <h2 className="flex items-center gap-2 text-base font-semibold"><RouteIcon className="size-5" />{editing ? `Change quote ${editing.quoteNumber}` : source ? `New quote copied from ${source.quoteNumber}` : "Verified charter quote planner"}</h2>
        {source?.mode === "copy" && <p className="mt-2 rounded-md border p-3 text-sm">This starts a separate quote with the same trip filled in. Change what is different, then calculate and save. Quote {source.quoteNumber} stays exactly as it is, with its own link, so the customer can still choose it.</p>}
        {editing && <p className="mt-2 rounded-md border p-3 text-sm">Everything below is as it was saved. Change what the customer asked for, such as the vehicle, a stop or the days, then calculate and save. The quote keeps its number and the earlier version stays in its history.</p>}
        <p className="mt-1 text-sm text-muted-foreground">Use actual lodges, camps, gates and addresses. Select each Mapbox match before pricing; this planner does not use town-centre approximations or alter public transfer fares.</p>
      </div>

      {lookup.state === "working" && <p role="status" className="rounded-md border p-3 text-sm">Looking up {lookup.total} stops…</p>}
      {lookup.state === "done" && (
        <div role="status" className="rounded-md border p-3 text-sm space-y-1">
          <p className="font-medium">{lookup.settled === lookup.total ? `All ${lookup.total} stops found. Check them, then calculate.` : `${lookup.settled} of ${lookup.total} stops found. Pick the right match for the ${lookup.total - lookup.settled} marked below.`}</p>
          <p className="text-xs text-muted-foreground">Days, nights, driver accommodation and the vehicle were filled in from the itinerary. Change anything that is wrong.</p>
          {lookup.notes.map((note) => <p key={note} className="text-amber-900">{note}</p>)}
        </div>
      )}

      <form action={action} className="space-y-5">
        <input type="hidden" name="stops" value={serialisedStops} />
        <div className="space-y-3">
          {stops.map((stop, index) => (
            <DestinationField key={index} index={index} value={stop} initialQuery={stopQueries[index] ?? ""} onSelect={(value) => updateStop(index, value)} suggested={suggestions[index]} canRemove={stops.length > 2} onRemove={() => { setStops((current) => current.filter((_, i) => i !== index)); setStopQueries((current) => current.filter((_, i) => i !== index)); setSuggestions((current) => current.filter((_, i) => i !== index)); }} />
          ))}
          <Button type="button" variant="outline" size="sm" disabled={stops.length >= 10} onClick={() => { setStops((current) => [...current, null]); setStopQueries((current) => [...current, ""]); }}><PlusIcon className="mr-1 size-4" />Add stop</Button>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <label htmlFor="charter-vehicle" className="text-sm font-medium">Vehicle class</label>
            <select id="charter-vehicle" name="vehicleClassId" value={vehicleClassId} onChange={(event) => setVehicleClassId(event.target.value)} className="h-10 w-full rounded-md border bg-background px-3 text-sm">
              {vehicles.map((vehicle) => {
                const fallbackAvailable = /suv|4x4|quantum|land ?cruiser|car|sedan/i.test(vehicle.name);
                const selectable = vehicle.hasProfile || fallbackAvailable;
                return <option key={vehicle.id} value={vehicle.id} disabled={!selectable}>{vehicle.name}{selectable && !vehicle.hasProfile ? " — temporary costing fallback" : vehicle.hasProfile ? "" : " — cost profile required"}</option>;
              })}
            </select>
          </div>
          <div className="space-y-1">
            <label htmlFor="pickupPositioningKm" className="text-sm font-medium">Empty kilometres to customer pickup</label>
            <Input id="pickupPositioningKm" name="pickupPositioningKm" type="number" min="0" step="1" placeholder="Measured from Windhoek" value={pickupPositioningKm} onChange={(event) => setPickupPositioningKm(event.target.value)} />
            <p className="text-xs text-muted-foreground">Leave blank and it is measured by road from Windhoek to the first stop. Type a figure if the car starts somewhere else; type 0 if it is already there.</p>
          </div>
          <div className="space-y-1">
            <label htmlFor="postTripPositioningKm" className="text-sm font-medium">Empty kilometres after final drop-off</label>
            <Input id="postTripPositioningKm" name="postTripPositioningKm" type="number" min="0" step="1" placeholder="Measured back to Windhoek" value={postTripPositioningKm} onChange={(event) => setPostTripPositioningKm(event.target.value)} />
            <p className="text-xs text-muted-foreground">Leave blank and it is measured by road from the last stop back to Windhoek. Type 0 if the car goes straight on to another paying job.</p>
          </div>
          <div className="space-y-1">
            <label htmlFor="localKm" className="text-sm font-medium">Local excursions / driving (km)</label>
            <Input id="localKm" name="localKm" type="number" min="0" step="1" value={localKm} onChange={(event) => setLocalKm(event.target.value)} />
          </div>
        </div>

        <div>
          <h3 className="text-sm font-semibold">Additional trip costs</h3>
          <p className="mb-3 mt-1 text-xs text-muted-foreground">The car is costed as a daily hire, which covers its wear and maintenance, plus fuel on every kilometre driven. The driver is paid per kilometre and, if you set one, per day.</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1"><label htmlFor="vehicleHireDays" className="text-xs font-medium">Vehicle hire days</label><Input id="vehicleHireDays" name="vehicleHireDays" type="number" min="1" max="365" step="1" value={vehicleHireDays} onChange={(event) => setVehicleHireDays(event.target.value)} /><p className="text-xs text-muted-foreground">Every day the car is out, including the days it fetches and returns.</p></div>
            <div className="space-y-1"><label htmlFor="vehicleHireDailyRate" className="text-xs font-medium">Vehicle hire per day (N$)</label><Input id="vehicleHireDailyRate" name="vehicleHireDailyRate" type="number" min="0" step="0.5" placeholder="Reference rate for the class" defaultValue={source?.prefill.vehicleHireDailyRate ?? ""} /><p className="text-xs text-muted-foreground">Leave blank for the reference rate: Polo 950, SUV 1,700, Land Cruiser 3,000, Quantum 3,206.50. Type the figure you were actually quoted to use that.</p></div>
            <div className="space-y-1"><label htmlFor="driverDays" className="text-xs font-medium">Driver days</label><Input id="driverDays" name="driverDays" type="number" min="1" max="365" step="1" value={driverDays} onChange={(event) => setDriverDays(event.target.value)} /></div>
            <div className="space-y-1"><label htmlFor="driverDailyRate" className="text-xs font-medium">Driver pay per day (N$)</label><Input id="driverDailyRate" name="driverDailyRate" type="number" min="0" step="10" defaultValue={source?.prefill.driverDailyRate ?? "0"} /><p className="text-xs text-muted-foreground">Drivers are paid per kilometre, so this stays at 0. Use it only for a trip where you have agreed a day rate as well.</p></div>
            <div className="space-y-1"><label htmlFor="driverRatePerKm" className="text-xs font-medium">Driver payout per driven km (N$)</label><Input id="driverRatePerKm" name="driverRatePerKm" type="number" min="0" max="100" step="0.05" defaultValue={source?.prefill.driverRatePerKm || DRIVER_PAYOUT_PER_KM} /><p className="text-xs text-muted-foreground">Your standard rate. Paid on every kilometre driven: the trip, the run to fetch the customer and the run home.</p></div>
            <div className="space-y-1"><label htmlFor="accommodationNights" className="text-xs font-medium">Driver accommodation nights</label><Input id="accommodationNights" name="accommodationNights" type="number" min="0" step="1" value={accommodationNights} onChange={(event) => setAccommodationNights(event.target.value)} /></div>
            <div className="space-y-1"><label htmlFor="accommodationRate" className="text-xs font-medium">Accommodation per night (N$)</label><Input id="accommodationRate" name="accommodationRate" type="number" min="0" step="1" value={accommodationRate} onChange={(event) => setAccommodationRate(event.target.value)} /></div>
            <div className="space-y-1"><label htmlFor="parkFees" className="text-xs font-medium">Park / permit fees (N$ total)</label><Input id="parkFees" name="parkFees" type="number" min="0" step="1" defaultValue={source?.prefill.parkFees ?? "0"} /></div>
            <div className="space-y-1"><label htmlFor="otherCosts" className="text-xs font-medium">Other supplier costs (N$ total)</label><Input id="otherCosts" name="otherCosts" type="number" min="0" step="1" defaultValue={source?.prefill.otherCosts ?? "0"} /></div>
          </div>
        </div>
        <div className="space-y-1 rounded-lg border p-3"><label htmlFor="customerPrice" className="text-sm font-medium">Your price to the customer (N$)</label><Input id="customerPrice" name="customerPrice" type="number" min="0" step="50" placeholder="Leave blank to use the suggested price" /><p className="text-xs text-muted-foreground">The system suggests a price from the costs and your target margin. Type your own to quote that instead; the margin it earns is shown before you save.</p>{source?.prefill.currentPrice != null && <p className="text-xs font-medium">{source.mode === "copy" ? `Quote ${source.quoteNumber} is at` : "The quote is at"} {formatNad(source.prefill.currentPrice.toFixed(2))} now{source.prefill.priceWasTyped ? ", a price you typed" : ""}. Leave this blank to see what the changed trip should cost, or type the price you want to keep.</p>}</div>
        <Button type="submit" disabled={pending || stops.some((stop) => !stop) || !vehicles.some((vehicle) => vehicle.id === vehicleClassId && (vehicle.hasProfile || /suv|4x4|quantum|land ?cruiser|car|sedan/i.test(vehicle.name)))}>{pending ? "Calculating verified route…" : "Calculate charter cost and price"}</Button>
      </form>

      {state && !state.ok && <p role="alert" className="rounded-md border border-destructive/40 p-3 text-sm text-destructive">{state.message}</p>}
      {state?.ok && (
        <div className="space-y-4 rounded-lg border p-4">
          <div><p className="text-xs uppercase tracking-wide text-muted-foreground">{state.result.override.applied ? "Your customer price" : "Suggested customer price"} · {state.vehicleName}</p><p className="text-3xl font-semibold">{formatNad(state.result.finalPrice.toFixed(2))}</p><p className="text-sm text-muted-foreground">{state.result.route.totalDistanceKm.toFixed(1)} road km · {Math.round(state.result.route.totalDurationMinutes / 60 * 10) / 10} driving hours · {state.result.route.legCount} legs</p></div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-md bg-muted p-3"><p className="text-xs text-muted-foreground">Expected operating cost</p><p className="text-lg font-semibold">{formatNad(state.result.costs.expectedCost.toFixed(2))}</p></div>
            <div className="rounded-md bg-muted p-3"><p className="text-xs text-muted-foreground">Contribution after payment fee</p><p className="text-lg font-semibold">{formatNad(state.result.actual.contribution.toFixed(2))}</p><p className="text-xs text-muted-foreground">{(state.result.actual.contributionMargin * 100).toFixed(1)}% contribution margin</p></div>
          </div>
          <div className="space-y-2 text-sm">
            <div className="flex justify-between gap-3"><span>Fuel ({state.result.costs.fuelLitres.toFixed(2)} L)</span><span>{formatNad(state.result.costs.fuelCost.toFixed(2))}</span></div>
            <div className="flex justify-between gap-3 text-muted-foreground"><span>Kilometres driven: {state.result.costs.passengerKm.toFixed(0)} with the customer, {state.request.pickupPositioningKm.toFixed(0)} to fetch, {state.request.postTripPositioningKm.toFixed(0)} to return{state.request.localKm > 0 ? `, ${state.request.localKm.toFixed(0)} local` : ""}</span><span>{state.result.costs.totalDrivenKm.toFixed(0)} km</span></div>
            {state.result.costs.itemisedCosts.map((item) => <div key={item.id} className="flex justify-between gap-3"><span>{item.label}</span><span>{formatNad(item.amount.toFixed(2))}</span></div>)}
            <div className="flex justify-between gap-3 border-t pt-2"><span>Estimated payment fee</span><span>{formatNad(state.result.suggested.paymentFee.toFixed(2))}</span></div>
            <div className="flex justify-between gap-3 font-medium"><span>Contribution margin target met</span><span>{state.result.belowTargetMargin ? "No — review required" : "Yes"}</span></div>
          </div>
          <p className="text-xs text-muted-foreground">
            Fuel: {state.assumptions.litresPer100Km} L/100 km of {state.assumptions.fuelType} at {formatNad(state.assumptions.fuelPricePerLitre.toFixed(2))} a litre, on every kilometre driven.
            {" "}Vehicle hire: {formatNad(state.assumptions.vehicleHireDailyRate.toFixed(2))} a day for {state.assumptions.vehicleHireDays} day(s), {state.assumptions.vehicleHireRateEntered ? "the rate you entered" : "the reference rate"}. The hire covers wear and maintenance, so none is added per kilometre.
          </p>
          {state.assumptions.positioningSource === "measured" && <p className="text-xs text-muted-foreground">The empty runs were measured by road from Windhoek: {state.request.pickupPositioningKm.toFixed(0)} km to the first stop and {state.request.postTripPositioningKm.toFixed(0)} km back from the last.</p>}
          {state.result.override.applied && <p className="text-xs text-muted-foreground">The system would have suggested {formatNad(state.result.suggested.suggestedPrice.toFixed(2))} for your target margin.</p>}
          {state.assumptions.vehicleHireRateExpired && <p className="rounded-md border border-amber-400/50 bg-amber-50 p-3 text-sm text-amber-900">The reference hire rate for this vehicle was only valid until {state.assumptions.vehicleHireRateValidTo}. Get a current rate from the supplier and type it into the hire-per-day box before you send this.</p>}
          {!state.assumptions.vehicleHireRateExpired && !state.assumptions.vehicleHireRateEntered && state.assumptions.vehicleHireRateValidTo && <p className="text-xs text-muted-foreground">The reference hire rate is a supplier tariff valid until {state.assumptions.vehicleHireRateValidTo}.</p>}
          {state.assumptions.source === "default" && <p className="text-xs text-muted-foreground">Fuel consumption for {state.vehicleName} is a planning estimate, not measured from fuel receipts. Save the real figure under Admin → Pricing when you have it.</p>}
          {state.request.positioningSource === "entered" && state.request.pickupPositioningKm + state.request.postTripPositioningKm === 0 && <p className="rounded-md border border-amber-400/50 bg-amber-50 p-3 text-sm text-amber-900">Both empty runs are set to 0 km, so the drive to fetch the customer and the drive home are not in this cost.</p>}
          {state.result.belowTargetMargin && <p className="rounded-md border border-amber-400/50 bg-amber-50 p-3 text-sm text-amber-900">This price is below your target margin. You can still save and send it; you will be asked for a reason when you issue it.</p>}
          <p className="text-xs text-muted-foreground">Routing source: Mapbox. Retrieved {new Date(state.result.route.retrievedAt).toLocaleString()}. Saving creates a private draft and immutable version-1 cost/price snapshot. It does not approve, issue, or send the quote.</p>
          <form action={saveAction} className="space-y-3 border-t pt-4">
            <input type="hidden" name="signedCalculation" value={state.signedCalculation} />
            <input type="hidden" name="aiBrief" value={aiBrief ? JSON.stringify(aiBrief) : ""} />
            {editing && <input type="hidden" name="quoteId" value={editing.id} />}
            <div>
              <h3 className="text-sm font-semibold">{editing ? `Save the change to ${editing.quoteNumber}` : "Save as a private draft"}</h3>
              <p className="mt-1 text-xs text-muted-foreground">{editing
                ? editing.wasSent
                  ? state.result.belowTargetMargin
                    ? "This price is below your target margin, so the customer's link will be withdrawn and the quote returns to a draft. Issue it again, with a reason, to get a new link."
                    : "The customer's existing link stays the same and will show this version as soon as you save."
                  : "Saves onto the same quote as a new version. It stays a private draft until you issue it."
                : "Saves the signed server-calculated route and price snapshot. Recalculate if you change the itinerary or costs. Enter at least one customer contact method."}</p>
            </div>
            <AccountPicker
              accounts={accounts}
              onPick={(account) => {
                setCustomerName(account.name);
                if (account.email) setCustomerEmail(account.email);
                if (account.whatsapp) setCustomerWhatsapp(account.whatsapp);
              }}
            />
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1"><label htmlFor="draft-customer-name" className="text-sm font-medium">Customer name / organisation</label><Input id="draft-customer-name" name="customerName" value={customerName} onChange={(event) => setCustomerName(event.target.value)} required minLength={2} maxLength={160} placeholder="Customer name" /></div>
              <div className="space-y-1"><label htmlFor="draft-customer-email" className="text-sm font-medium">Email</label><Input id="draft-customer-email" name="customerEmail" type="email" value={customerEmail} onChange={(event) => setCustomerEmail(event.target.value)} maxLength={254} placeholder="name@example.com" /></div>
              <div className="space-y-1"><label htmlFor="draft-customer-whatsapp" className="text-sm font-medium">WhatsApp</label><Input id="draft-customer-whatsapp" name="customerWhatsapp" value={customerWhatsapp} onChange={(event) => setCustomerWhatsapp(event.target.value)} maxLength={40} placeholder="+264…" /></div>
              <div className="space-y-1"><label htmlFor="draft-change-reason" className="text-sm font-medium">{editing ? "What changed" : "Internal note / pricing rationale (optional)"}</label><Input id="draft-change-reason" name="changeReason" value={changeReason} onChange={(event) => setChangeReason(event.target.value)} maxLength={500} required={Boolean(editing)} minLength={editing ? 3 : undefined} placeholder={editing ? "e.g. customer asked for a 4x4" : "e.g. initial quote draft"} /></div>
            </div>
            <Button type="submit" disabled={saving}>{saving ? "Saving…" : editing ? "Save the change" : "Save private quote draft"}</Button>
          </form>
          {savedDraft && !savedDraft.ok && <p role="alert" className="rounded-md border border-destructive/40 p-3 text-sm text-destructive">{savedDraft.message}</p>}
          {savedDraft?.ok && savedDraft.edited && <div role="status" className="rounded-md border border-emerald-500/30 bg-emerald-50 p-3 text-sm text-emerald-950"><p className="font-semibold">Saved as version {savedDraft.edited.version} of {savedDraft.quoteNumber}</p><p className="mt-1">{savedDraft.edited.linkKept ? "The customer's link is unchanged and now shows this version." : savedDraft.edited.wasSent ? "The customer's old link has been withdrawn. Issue the quote again to get a new link to send." : "It is still a private draft. Issue it when you are ready to send it."}</p><p className="mt-2"><a className="font-medium underline underline-offset-4" href={`/admin/quotes/charter/drafts/${savedDraft.id}`}>Open the quote</a></p></div>}
          {savedDraft?.ok && !savedDraft.edited && <div role="status" className="rounded-md border border-emerald-500/30 bg-emerald-50 p-3 text-sm text-emerald-950"><p className="font-semibold">Draft saved: {savedDraft.quoteNumber}</p><p className="mt-1">Version 1 is stored privately. It has not been approved or sent to the customer.</p><p className="mt-2 text-xs">Draft record: {savedDraft.id}</p></div>}
        </div>
      )}
    </section>
  );
}
