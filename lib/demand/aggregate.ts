import { resolvePlace } from "@/lib/network/place-resolution";
import { findRoad } from "@/lib/network/roads";

import { countryName, type CountryBasis } from "./phone-country";

/**
 * What the enquiries add up to.
 *
 * Pure arithmetic over recorded rows, so every figure on the demand page can
 * be traced to the rows that made it. Places are resolved here, at read time,
 * rather than stored: when the road model learns a new lodge, last month's
 * enquiries for it start counting under the right town without a backfill.
 *
 * A place the road model cannot name is not dropped and not guessed. It is
 * counted under its own words in `unplaced`, which doubles as the list of
 * places worth verifying next.
 */

export type DemandRow = {
  receivedAt: Date;
  fromEmail: string | null;
  country: string | null;
  countryBasis: CountryBasis | null;
  passengers: number | null;
  vehicleRequested: string | null;
  tripKind: string | null;
  travelDate: string | null;
  stops: string[];
  senderType?: string | null;
  organisation?: string | null;
};

export type Count = { label: string; count: number; detail?: string };

export type DemandSummary = {
  total: number;
  perWeek: number;
  repeatSenders: number;
  destinations: Count[];
  routes: Count[];
  unplaced: Count[];
  countriesByPhone: Count[];
  countriesByEmail: Count[];
  countryUnknown: number;
  groupSizes: Count[];
  groupSizeUnknown: number;
  vehiclesRequested: Count[];
  vehicleUnstated: number;
  tripKinds: Count[];
  travelMonths: Count[];
  weekly: Count[];
  /** Businesses against private travellers, and the businesses by name. */
  senderTypes: Count[];
  senderTypeUnknown: number;
  organisations: Count[];
};

export const GROUP_BUCKETS: { label: string; min: number; max: number }[] = [
  { label: "1 to 3 people", min: 1, max: 3 },
  { label: "4 to 6 people", min: 4, max: 6 },
  { label: "7 to 13 people", min: 7, max: 13 },
  { label: "14 or more", min: 14, max: Infinity },
];

const VEHICLE_LABELS: Record<string, string> = {
  sedan: "Sedan",
  suv: "SUV",
  "4x4": "4x4",
  minibus: "Minibus",
  bus: "Bus or coach",
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function tally(map: Map<string, number>, key: string) {
  map.set(key, (map.get(key) ?? 0) + 1);
}

function ranked(map: Map<string, number>, limit = 15): Count[] {
  return [...map.entries()]
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
    .slice(0, limit);
}

/** Monday of the week a date falls in, in Namibian time (UTC+2, no DST). */
function weekOf(date: Date): string {
  const local = new Date(date.getTime() + 2 * 3_600_000);
  const day = (local.getUTCDay() + 6) % 7;
  local.setUTCDate(local.getUTCDate() - day);
  return local.toISOString().slice(0, 10);
}

export function summariseDemand(rows: DemandRow[], periodDays: number): DemandSummary {
  const destinations = new Map<string, number>();
  const routes = new Map<string, number>();
  const routeKm = new Map<string, number>();
  const unplaced = new Map<string, number>();
  const byPhone = new Map<string, number>();
  const byEmail = new Map<string, number>();
  const groups = new Map<string, number>();
  const vehicles = new Map<string, number>();
  const kinds = new Map<string, number>();
  const months = new Map<string, number>();
  const weeks = new Map<string, number>();
  const senders = new Map<string, number>();
  const senderTypes = new Map<string, number>();
  const organisations = new Map<string, number>();
  let senderTypeUnknown = 0;
  let countryUnknown = 0;
  let groupSizeUnknown = 0;
  let vehicleUnstated = 0;

  for (const row of rows) {
    tally(weeks, weekOf(row.receivedAt));
    if (row.fromEmail) tally(senders, row.fromEmail.toLowerCase());

    if (row.country && row.countryBasis === "phone") tally(byPhone, countryName(row.country));
    else if (row.country) tally(byEmail, countryName(row.country));
    else countryUnknown += 1;

    const bucket = row.passengers ? GROUP_BUCKETS.find((b) => row.passengers! >= b.min && row.passengers! <= b.max) : null;
    if (bucket) tally(groups, bucket.label);
    else groupSizeUnknown += 1;

    const vehicle = row.vehicleRequested ? VEHICLE_LABELS[row.vehicleRequested] : null;
    if (vehicle) tally(vehicles, vehicle);
    else vehicleUnstated += 1;

    if (row.senderType === "business") {
      tally(senderTypes, "Companies, agencies and tour operators");
      const organisation = row.organisation?.trim();
      if (organisation) tally(organisations, organisation);
    } else if (row.senderType === "private") tally(senderTypes, "Travellers asking for themselves");
    else senderTypeUnknown += 1;

    tally(kinds, row.tripKind === "multi_day" ? "Multi-day trip with a driver" : "Single transfer");

    const month = /^\d{4}-(\d{2})-\d{2}$/.exec(row.travelDate ?? "")?.[1];
    if (month) tally(months, MONTHS[Number(month) - 1]);

    // Each place once per enquiry: a round trip does not make Windhoek twice
    // as wanted. Each directed drive once per enquiry, for the same reason.
    const resolved = row.stops.map((stop) => ({ stop, place: resolvePlace(stop) }));
    const seenPlaces = new Set<string>();
    for (const { stop, place } of resolved) {
      const label = place.nodeName;
      if (!label) {
        const words = stop.trim().replace(/\s+/g, " ");
        if (words && !seenPlaces.has(`?${words.toLowerCase()}`)) {
          seenPlaces.add(`?${words.toLowerCase()}`);
          tally(unplaced, words);
        }
        continue;
      }
      if (seenPlaces.has(label)) continue;
      seenPlaces.add(label);
      tally(destinations, label);
    }
    const seenRoutes = new Set<string>();
    for (let i = 0; i + 1 < resolved.length; i += 1) {
      const from = resolved[i].place;
      const to = resolved[i + 1].place;
      if (!from.slug || !to.slug || from.slug === to.slug) continue;
      const label = `${from.nodeName} → ${to.nodeName}`;
      if (seenRoutes.has(label)) continue;
      seenRoutes.add(label);
      tally(routes, label);
      if (!routeKm.has(label)) {
        const road = findRoad(from.slug, to.slug);
        if (road) routeKm.set(label, Math.round(road.km));
      }
    }
  }

  const weeksInPeriod = Math.max(1, periodDays / 7);
  return {
    total: rows.length,
    perWeek: Math.round((rows.length / weeksInPeriod) * 10) / 10,
    repeatSenders: [...senders.values()].filter((count) => count > 1).length,
    destinations: ranked(destinations),
    routes: ranked(routes).map((route) => ({
      ...route,
      detail: routeKm.has(route.label) ? `${routeKm.get(route.label)!.toLocaleString("en-NA")} km` : undefined,
    })),
    unplaced: ranked(unplaced, 20),
    countriesByPhone: ranked(byPhone),
    countriesByEmail: ranked(byEmail),
    countryUnknown,
    groupSizes: GROUP_BUCKETS.map((bucket) => ({ label: bucket.label, count: groups.get(bucket.label) ?? 0 })),
    groupSizeUnknown,
    vehiclesRequested: ranked(vehicles),
    vehicleUnstated,
    tripKinds: ranked(kinds),
    travelMonths: MONTHS.filter((m) => months.has(m)).map((m) => ({ label: m, count: months.get(m)! })),
    senderTypes: ranked(senderTypes),
    senderTypeUnknown,
    organisations: ranked(organisations, 12),
    weekly: [...weeks.entries()].sort(([a], [b]) => a.localeCompare(b)).slice(-12).map(([label, count]) => ({ label, count })),
  };
}
