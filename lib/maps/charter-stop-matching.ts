import gpsReferenced from "@/docs/map-coordinates.json";
import { findNode, PLACE_NODES } from "@/lib/network/nodes";
import { resolvePlace } from "@/lib/network/place-resolution";

import type { DestinationCandidate } from "./charter-routing";

/**
 * Settling a charter's stops without the operator searching each one.
 *
 * An itinerary read out of an email arrives as eight or ten names: "Hotel
 * Uhland, Windhoek", "Okaukuejo", "Hammerstein Lodge". Until this existed
 * the operator pressed Search on every one and picked from a list, which was
 * most of the time a quote took. Most of those picks are not decisions — the
 * search returns exactly the place that was named — so those are made
 * automatically, and the operator is left with only the ones that are
 * genuinely ambiguous.
 *
 * The rule for "not a decision" is deliberately narrow. A wrong pin is a
 * wrong distance and a wrong price, so a stop is only settled when the match
 * is the name that was asked for. Anything else is offered, not chosen.
 */

export function normalisePlaceName(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Words that describe a kind of place and so cannot identify one. */
const GENERIC = new Set([
  "hotel", "lodge", "camp", "campsite", "guest", "farm", "guesthouse", "house",
  "rest", "resort", "the", "at", "in", "of", "and", "namibia", "airport",
  "international", "gate", "park", "national", "estate", "villa", "inn",
]);

function distinctiveWords(name: string): string[] {
  return normalisePlaceName(name).split(" ").filter((word) => word.length > 2 && !GENERIC.has(word));
}

function containsWords(haystack: string, needle: string): boolean {
  return needle.length > 0 && ` ${haystack} `.includes(` ${needle} `);
}

export type StopMatch = { index: number; reason: "exact" | "named" } | null;

/**
 * The candidate to settle on without asking, or null to leave it to the
 * operator.
 *
 * - `exact`: a candidate's name is the name that was typed.
 * - `named`: exactly one candidate has the same distinctive words as the
 *   request ("Hammerstein Lodge" against "Hammerstein Rest Camp").
 *
 * A town offered as a fallback for a named property is never chosen here: it
 * is the wrong pin for a lodge outside it, and the operator should see that
 * the lodge itself was not found.
 */
export function pickConfidentCandidate(
  query: string,
  candidates: Pick<DestinationCandidate, "name" | "featureType">[],
): StopMatch {
  const asked = normalisePlaceName(query);
  // "Hotel Uhland, Windhoek" names a hotel; the town after the comma only says where.
  const askedName = normalisePlaceName(query.split(",")[0] ?? query);
  const specific = candidates
    .map((candidate, index) => ({ candidate, index, name: normalisePlaceName(candidate.name) }))
    .filter((entry) => entry.candidate.featureType !== "town-fallback");
  if (specific.length === 0) {
    // Nothing but the town was found. If the town is what was asked for, use it.
    const town = candidates.findIndex(
      (candidate) => candidate.featureType === "town-fallback" && normalisePlaceName(candidate.name) === askedName,
    );
    return town >= 0 ? { index: town, reason: "exact" } : null;
  }

  const exact = specific.find((entry) => entry.name === askedName || entry.name === asked);
  if (exact) return { index: exact.index, reason: "exact" };

  // The same distinctive words on both sides. One-way was not enough: asked
  // for plain "Windhoek", the only place on file whose name contained it was
  // the Hilton, and the first run of this settled a town on a hotel. So
  // "Hammerstein Lodge" is "Hammerstein Rest Camp", and "Windhoek" is not
  // "Hilton Windhoek".
  const words = distinctiveWords(askedName);
  if (words.length === 0) return null;
  const named = specific.filter((entry) => {
    const theirs = distinctiveWords(entry.candidate.name);
    return (
      theirs.length > 0 &&
      words.every((word) => theirs.includes(word)) &&
      theirs.every((word) => words.includes(word))
    );
  });
  if (named.length === 1) return { index: named[0].index, reason: "named" };
  return null;
}

const GPS_POINTS = gpsReferenced as { name: string; lat: number; lng: number }[];

/**
 * Places with a trusted position we already hold: the points read off a
 * GPS-referenced road map. Matched on the distinctive words of the request,
 * so "Hammerstein Lodge" finds "Hammerstein Rest Camp".
 */
export function gpsReferencedCandidates(query: string): DestinationCandidate[] {
  const words = distinctiveWords(query.split(",")[0] ?? query);
  if (words.length === 0) return [];
  return GPS_POINTS.filter((point) => {
    const name = normalisePlaceName(point.name);
    return words.every((word) => containsWords(name, word));
  })
    .slice(0, 3)
    .map((point) => ({
      id: `gps:${normalisePlaceName(point.name).replace(/ /g, "-")}`,
      name: point.name,
      fullAddress: "Position from a GPS-referenced road map of Namibia",
      coordinates: { lat: point.lat, lng: point.lng },
      featureType: "lodge",
      source: "namibia_destination_catalog" as const,
    }));
}

/**
 * A town, gate or airport of the road model that the request names outright:
 * "Windhoek", "Okaukuejo", "WDH". This is the place asked for, at the
 * position the road model already prices from, so it is a real answer.
 */
export function namedTownCandidate(query: string): DestinationCandidate | null {
  const resolved = resolvePlace(query.split(",")[0] ?? query);
  if (!resolved.slug || (resolved.matchedBy !== "routing_node" && resolved.matchedBy !== "alias")) return null;
  const node = findNode(resolved.slug);
  if (!node || node.verified) return null;
  return {
    id: `town:${node.slug}`,
    // Named as it was asked for, so it matches exactly and reads naturally.
    name: (query.split(",")[0] ?? query).trim(),
    fullAddress: `${node.name}, Namibia`,
    coordinates: { lat: node.lat, lng: node.lng },
    featureType: node.isAirport ? "airport" : "place",
    source: "namibia_destination_catalog" as const,
  };
}

/**
 * The town a request mentions, as a last resort: "Hotel Uhland, Windhoek"
 * when no map service knows the hotel. Marked as a fallback so it is offered
 * and never mistaken for the property itself.
 */
export function townFallbackCandidates(query: string): DestinationCandidate[] {
  const asked = normalisePlaceName(query);
  return PLACE_NODES.filter((node) => {
    const names = [node.shortName ?? "", node.name.replace(/\(.*?\)/g, "")]
      .map(normalisePlaceName)
      .filter((name) => name.length >= 3);
    return names.some((name) => containsWords(asked, name));
  })
    .slice(0, 2)
    .map((node) => ({
      id: `town:${node.slug}`,
      name: node.shortName ?? node.name,
      fullAddress: "Town or airport centre. Use only if the property itself is not listed.",
      coordinates: { lat: node.lat, lng: node.lng },
      featureType: "town-fallback",
      source: "namibia_destination_catalog" as const,
    }));
}

/* ----------------------------------------------- what an itinerary implies */

export type CharterDefaults = {
  /** Calendar days from the first date to the last, inclusive. */
  days: number | null;
  /** Nights the driver is away: one fewer than the days. */
  nights: number | null;
  /** From the party and what was asked for. */
  vehicle: "sedan" | "suv" | "landcruiser" | "minibus" | null;
  /** Something the operator must decide that the numbers cannot. */
  notes: string[];
};

/**
 * The figures an itinerary settles on its own, so nobody types them.
 *
 * A seven-day trip needs the car for seven days and the driver sleeps away
 * six nights; that is arithmetic, and it was being entered by hand on every
 * quote. Vehicle follows the party: up to three in a sedan, up to five in an
 * SUV, more in the minibus, and a request for a 4x4 or a safari vehicle is a
 * request for the SUV whatever the head count.
 */
export function deriveCharterDefaults(intake: {
  requestedStartDate?: string | null;
  requestedEndDate?: string | null;
  passengers?: number | null;
  vehiclePreference?: string | null;
}): CharterDefaults {
  const notes: string[] = [];
  const start = intake.requestedStartDate ? Date.parse(`${intake.requestedStartDate}T00:00:00Z`) : NaN;
  const end = intake.requestedEndDate ? Date.parse(`${intake.requestedEndDate}T00:00:00Z`) : NaN;
  const days =
    Number.isFinite(start) && Number.isFinite(end) && end >= start
      ? Math.floor((end - start) / 86_400_000) + 1
      : null;

  const party = Number(intake.passengers);
  const asked = intake.vehiclePreference ?? "";
  let vehicle: CharterDefaults["vehicle"] = null;
  if (Number.isFinite(party) && party > 5) vehicle = "minibus";
  // Asked for by name, or described the way only it is: a safari vehicle.
  else if (/land ?cruiser|safari vehicle|pop-?up|game ?viewer/i.test(asked)) vehicle = "landcruiser";
  else if (/4x4|suv|safari|fortuner|off-?road/i.test(asked)) vehicle = "suv";
  else if (/minibus|quantum|seater|coach|bus/i.test(asked)) vehicle = "minibus";
  else if (Number.isFinite(party) && party > 3) vehicle = "suv";
  else if (Number.isFinite(party) && party >= 1) vehicle = "sedan";

  if (Number.isFinite(party) && party > 14) {
    notes.push(`${party} passengers is more than one 14-seat minibus carries. Quote two vehicles.`);
  } else if (Number.isFinite(party) && party >= 12) {
    notes.push(
      `${party} passengers fills a 14-seat minibus. With a large case each, luggage needs a trailer or a second vehicle; confirm before quoting.`,
    );
  }

  return { days, nights: days === null ? null : Math.max(0, days - 1), vehicle, notes };
}
