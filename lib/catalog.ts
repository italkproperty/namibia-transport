import type { NewRoute, NewVehicleClass } from "@/db/schema";

/**
 * The launch catalogue, in one place.
 *
 * This is both the input to `npm run db:seed` and the fallback the app renders
 * from when no database is reachable, so the marketing site and booking form
 * work before Supabase is provisioned. IDs are therefore fixed rather than
 * generated: a seeded row and its fallback twin must be the same row, or a
 * deep link would break the moment the database came online.
 *
 * The database is authoritative once connected. Editing a price here only
 * changes what a fresh seed writes — re-run the seed to publish a change.
 */

export const VEHICLE_CLASS_IDS = {
  sedan: "ee436195-7c01-5604-b31d-de90e000ff07",
  suv: "df7a4870-673c-5036-ab29-80015c3fa66f",
} as const;

export const ROUTE_IDS = {
  wdhWindhoek: "6bbb2bd7-7148-5977-952e-9cd2e38b8aaf",
  windhoekWdh: "a7bb0a1a-4e56-5ef0-90b3-0c1e3cbdad12",
  wdhSwakopmund: "a96d5856-218b-5043-8de1-623b918dadff",
  windhoekSwakopmund: "3257ef79-ee65-5257-979a-6ac229960513",
  wdhWalvisBay: "28b2c171-faaa-5b11-9a18-0292f9fa58ac",
  wdhSossusvlei: "1a05a09a-16ea-5770-91c0-d02545783b35",
  wdhEtosha: "464694f5-0780-582e-ab6b-636027c2ad7e",
  windhoekWalvisBay: "c3ead59c-a2c0-5e2f-b3ef-7715bc1ea9c4",
  corporateWindhoek: "c865481a-6632-5ce1-901c-79d798fc1042",
} as const;

export const CATALOG_VEHICLE_CLASSES: NewVehicleClass[] = [
  {
    id: VEHICLE_CLASS_IDS.sedan,
    slug: "private-sedan",
    name: "Private Car",
    description:
      "Air-conditioned hatchback or sedan for up to 3 passengers. The standard choice for couples, solo travellers and business trips.",
    // Honest, not optimistic: three people off a long-haul flight bring
    // three large cases, and they need the SUV. Advertising a third case
    // here would be discovered at the kerb.
    capacity: 3,
    luggageCapacity: 2,
    priceMultiplier: "1.00",
    sortOrder: 10,
  },
  {
    id: VEHICLE_CLASS_IDS.suv,
    slug: "suv-4x4",
    name: "SUV / 4x4",
    description:
      "Higher-clearance 4x4 for up to 5 passengers, with room for oversized luggage and camera gear.",
    capacity: 5,
    luggageCapacity: 4,
    priceMultiplier: "1.40",
    sortOrder: 20,
  },
];

/**
 * Coordinates for the places the routes join, written once and referenced by
 * name. Airport and town centres rather than exact addresses — these anchor
 * route maps and distance lookups, not the pickup itself.
 */
const PLACES = {
  wdh: { lat: -22.4799, lng: 17.4709 },
  windhoek: { lat: -22.5609, lng: 17.0658 },
  swakopmund: { lat: -22.6792, lng: 14.5272 },
  walvisBay: { lat: -22.9576, lng: 14.5053 },
  sossusvlei: { lat: -24.7272, lng: 15.3444 },
  etosha: { lat: -19.1833, lng: 15.9167 },
} as const;

export const CATALOG_ROUTES: NewRoute[] = [
  /* ---------------------------------------------------------------- active */
  {
    id: ROUTE_IDS.wdhWindhoek,
    slug: "hosea-kutako-to-windhoek",
    originLat: PLACES.wdh.lat,
    originLng: PLACES.wdh.lng,
    destinationLat: PLACES.windhoek.lat,
    destinationLng: PLACES.windhoek.lng,
    originLabel: "Hosea Kutako International Airport (WDH)",
    destinationLabel: "Windhoek CBD",
    category: "airport",
    /**
     * Per vehicle, like every other private transfer. This fare was born
     * per-person and corrected in September 2026: nothing in the cost base
     * scales with the party size. The published commercial fare is N$850 per
     * vehicle; the cost model remains a separate N$650 operating baseline used
     * for costing and recommendations. per_person returns only with a genuine
     * scheduled shared shuttle.
     */
    pricingUnit: "per_vehicle",
    fixedPrice: "950.00",
    defaultDriverPayout: "665.00",
    isActive: true,
    distanceKm: "45.00",
    durationMin: 45,
    sortOrder: 10,
    seoTitle:
      "Hosea Kutako Airport to Windhoek Transfer — Fixed Price Private Car",
    seoDescription:
      "Book a private transfer from Hosea Kutako International Airport (WDH) to Windhoek CBD. Fixed price, meet & greet in arrivals, flight monitoring and professional Namibian drivers.",
    seoBody:
      "Hosea Kutako International Airport sits about 45 kilometres east of Windhoek, a straight 45-minute run into the city on the B6. There is no train and no reliable scheduled shuttle, so a pre-booked private car is how most visitors make the trip. Your driver has your flight number, waits in the arrivals hall with a name board, and helps with luggage — so a delayed landing costs you nothing and there is no queue to join at midnight.",
  },
  {
    id: ROUTE_IDS.windhoekWdh,
    slug: "windhoek-to-hosea-kutako",
    originLat: PLACES.windhoek.lat,
    originLng: PLACES.windhoek.lng,
    destinationLat: PLACES.wdh.lat,
    destinationLng: PLACES.wdh.lng,
    originLabel: "Windhoek CBD",
    destinationLabel: "Hosea Kutako International Airport (WDH)",
    category: "airport",
    pricingUnit: "per_vehicle",
    fixedPrice: "950.00",
    defaultDriverPayout: "665.00",
    isActive: true,
    distanceKm: "45.00",
    durationMin: 45,
    sortOrder: 15,
    seoTitle: "Windhoek to Hosea Kutako Airport Transfer — Fixed Price Private Car",
    seoDescription: "Book a private transfer from Windhoek CBD to Hosea Kutako International Airport (WDH). Fixed price, professional Namibian drivers and reliable airport drop-off.",
    seoBody: "A private transfer from Windhoek CBD to Hosea Kutako International Airport is approximately 45 kilometres and takes around 45 minutes in normal traffic. Book in advance for a dependable drop-off at departures. The fare is N$950 for the whole private car, not per passenger.",
  },
  {
    id: ROUTE_IDS.wdhSwakopmund,
    slug: "hosea-kutako-to-swakopmund",
    originLat: PLACES.wdh.lat,
    originLng: PLACES.wdh.lng,
    destinationLat: PLACES.swakopmund.lat,
    destinationLng: PLACES.swakopmund.lng,
    originLabel: "Hosea Kutako International Airport (WDH)",
    destinationLabel: "Swakopmund",
    category: "airport",
    // Repriced 29 November 2026 to what the cost model says the trip takes
    // to run with the coast returning a paying fare 30% of the time.
    fixedPrice: "5000.00",
    defaultDriverPayout: "3500.00",
    isActive: true,
    distanceKm: "400.00",
    durationMin: 270,
    sortOrder: 20,
    seoTitle: "Hosea Kutako Airport to Swakopmund Transfer — Private Car",
    seoDescription:
      "Private door-to-door transfer from Hosea Kutako International Airport (WDH) to Swakopmund. One fixed price for the car, comfort stops en route, and professional Namibian drivers.",
    seoBody:
      "Swakopmund lies roughly 400 kilometres west of the airport, about four and a half hours of open road through the Khomas Hochland and across the Namib. Landing and driving straight to the coast is a common opening move for a Namibian itinerary, and it is far easier in a private vehicle than with a hire car after a long-haul flight. The price is for the whole car, not per seat, and includes comfort stops along the way.",
  },
  {
    id: ROUTE_IDS.windhoekSwakopmund,
    slug: "windhoek-to-swakopmund",
    originLat: PLACES.windhoek.lat,
    originLng: PLACES.windhoek.lng,
    destinationLat: PLACES.swakopmund.lat,
    destinationLng: PLACES.swakopmund.lng,
    originLabel: "Windhoek",
    destinationLabel: "Swakopmund",
    category: "intercity",
    // Repriced 29 November 2026 to what the cost model says the trip takes
    // to run with the coast returning a paying fare 30% of the time.
    fixedPrice: "4400.00",
    defaultDriverPayout: "3080.00",
    isActive: true,
    distanceKm: "360.00",
    durationMin: 240,
    sortOrder: 30,
    seoTitle: "Windhoek to Swakopmund Private Transfer — Fixed Price",
    seoDescription:
      "Private car from Windhoek to Swakopmund on the B2. Fixed price for the whole vehicle, hotel pickup, comfort stops and professional Namibian drivers.",
    seoBody:
      "The B2 from Windhoek to Swakopmund is a four-hour drive of about 360 kilometres, climbing out of the highlands and dropping through Karibib and Usakos before the coastal fog takes over near the sea. We collect you from your Windhoek hotel or guesthouse at a time you choose. Because the fare covers the vehicle rather than each seat, it works out well for couples, families and small groups alike.",
  },

  /* ------------------------------------ long-distance and special routes */
  {
    id: ROUTE_IDS.wdhWalvisBay,
    slug: "hosea-kutako-to-walvis-bay",
    originLat: PLACES.wdh.lat,
    originLng: PLACES.wdh.lng,
    destinationLat: PLACES.walvisBay.lat,
    destinationLng: PLACES.walvisBay.lng,
    originLabel: "Hosea Kutako International Airport (WDH)",
    destinationLabel: "Walvis Bay",
    category: "airport",
    // Repriced 29 November 2026 to what the cost model says the trip takes
    // to run with the coast returning a paying fare 30% of the time.
    fixedPrice: "5400.00",
    defaultDriverPayout: "3780.00",
    isActive: true,
    distanceKm: "430.00",
    durationMin: 285,
    sortOrder: 40,
    seoTitle:
      "Hosea Kutako Airport to Walvis Bay Transfer — Fixed Price Private Car",
    seoDescription:
      "Private transfer from Hosea Kutako International Airport (WDH) to Walvis Bay — harbour, lagoon and cruise terminal. One fixed price for the vehicle, comfort stops, professional Namibian drivers.",
    seoBody:
      "Walvis Bay is about 430 kilometres west of the airport — roughly four and three quarter hours on the B2 through Okahandja, Karibib and Usakos, then the last stretch down the coast past Swakopmund. It is a long way to drive straight off a long-haul flight, which is why most people book the car rather than collect a rental at midnight. The lagoon, the harbour and the cruise terminal are all within a few minutes of each other, so tell us which you need and the driver takes you to the door. Comfort stops are built into the drive.",
  },
  {
    id: ROUTE_IDS.wdhSossusvlei,
    slug: "hosea-kutako-to-sossusvlei",
    originLat: PLACES.wdh.lat,
    originLng: PLACES.wdh.lng,
    destinationLat: PLACES.sossusvlei.lat,
    destinationLng: PLACES.sossusvlei.lng,
    originLabel: "Hosea Kutako International Airport (WDH)",
    destinationLabel: "Sossusvlei",
    category: "airport",
    // 7,300 from 23 November 2026: the published 6,500 sat 11% under what the
    // cost model says the trip takes to run.
    fixedPrice: "7300.00",
    defaultDriverPayout: "5110.00",
    isActive: true,
    distanceKm: "380.00",
    durationMin: 330,
    sortOrder: 50,
    seoTitle: "Hosea Kutako Airport to Sossusvlei Transfer — Private 4x4",
    seoDescription:
      "Private 4x4 transfer from Hosea Kutako International Airport (WDH) to the Sossusvlei lodges via the Spreetshoogte or Remhoogte pass. Fixed price for the vehicle, door-to-door at your lodge.",
    seoBody:
      "Sossusvlei is around 380 kilometres from the airport but takes about five and a half hours, because the second half is gravel — south through Rehoboth, then west over the Spreetshoogte or Remhoogte pass and down onto the Namib plain. The passes are steep and the district roads are corrugated in places, so this route runs in the SUV or 4x4 rather than the small car. Most lodges sit near the Sesriem gate; give us the lodge name when you book and the driver takes you to reception rather than to a junction. If you are flying in and driving straight out, plan to arrive in daylight — the last section is not a road to meet for the first time after dark.",
  },
  {
    id: ROUTE_IDS.wdhEtosha,
    slug: "hosea-kutako-to-etosha",
    originLat: PLACES.wdh.lat,
    originLng: PLACES.wdh.lng,
    destinationLat: PLACES.etosha.lat,
    destinationLng: PLACES.etosha.lng,
    originLabel: "Hosea Kutako International Airport (WDH)",
    destinationLabel: "Etosha National Park",
    category: "airport",
    fixedPrice: "6900.00",
    defaultDriverPayout: "4830.00",
    isActive: true,
    distanceKm: "450.00",
    durationMin: 330,
    sortOrder: 60,
    seoTitle:
      "Hosea Kutako Airport to Etosha Transfer — Private Car, Both Gates",
    seoDescription:
      "Private transfer from Hosea Kutako International Airport (WDH) to Etosha National Park, routed to the Andersson or Von Lindequist gate for your camp. Fixed price, planned around gate closing time.",
    seoBody:
      "Etosha is about 450 kilometres north of the airport, five and a half hours on the B1 through Okahandja and Otjiwarongo. Which gate you want matters: Andersson Gate in the south serves Okaukuejo and the camps around it, while Von Lindequist in the east is the one for Namutoni. They are hours apart, so tell us your camp and we route accordingly. Park gates close at sunset and are strict about it, so we plan the departure backwards from that rather than from your landing time — if your flight lands late in the day, an overnight in Windhoek or Otjiwarongo is usually the sensible call and we will say so.",
  },
  {
    id: ROUTE_IDS.windhoekWalvisBay,
    slug: "windhoek-to-walvis-bay",
    originLat: PLACES.windhoek.lat,
    originLng: PLACES.windhoek.lng,
    destinationLat: PLACES.walvisBay.lat,
    destinationLng: PLACES.walvisBay.lng,
    originLabel: "Windhoek",
    destinationLabel: "Walvis Bay",
    category: "intercity",
    // Repriced 29 November 2026 to what the cost model says the trip takes
    // to run with the coast returning a paying fare 30% of the time.
    fixedPrice: "4800.00",
    defaultDriverPayout: "3360.00",
    isActive: true,
    distanceKm: "395.00",
    durationMin: 260,
    sortOrder: 70,
    seoTitle: "Windhoek to Walvis Bay Private Transfer — Fixed Price",
    seoDescription:
      "Private car from Windhoek to Walvis Bay on the B2. Fixed price for the whole vehicle, hotel pickup, comfort stops and professional Namibian drivers.",
    seoBody:
      "The B2 from Windhoek to Walvis Bay is about 395 kilometres and a little over four hours, out through Okahandja and Karibib, past the Erongo mountains and into the coastal fog that sits over the last fifty kilometres for much of the year. We collect you from your Windhoek hotel or guesthouse at a time you choose. The fare covers the whole vehicle rather than each seat, so it works out the same for one traveller or four, and we can drop at the lagoon, the waterfront or the cruise terminal.",
  },
  {
    id: ROUTE_IDS.corporateWindhoek,
    slug: "corporate-windhoek-city",
    originLat: PLACES.windhoek.lat,
    originLng: PLACES.windhoek.lng,
    destinationLat: PLACES.windhoek.lat,
    destinationLng: PLACES.windhoek.lng,
    originLabel: "Windhoek CBD",
    destinationLabel: "Greater Windhoek",
    category: "corporate",
    fixedPrice: "550.00",
    defaultDriverPayout: "385.00",
    isActive: false,
    distanceKm: "20.00",
    durationMin: 30,
    sortOrder: 80,
    seoTitle: "Corporate Ground Transport in Windhoek",
    seoDescription:
      "Account-based ground transport for Windhoek businesses: staff runs, client collections and monthly billing.",
  },
];

/** Slug -> route, for O(1) fallback lookups. */
export const CATALOG_ROUTES_BY_SLUG = new Map(
  CATALOG_ROUTES.map((route) => [route.slug, route]),
);
