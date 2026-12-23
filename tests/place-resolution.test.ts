import { routeItineraryIntelligence, resolvePlace } from "@/lib/network/place-resolution";

let passed = 0;
let failed = 0;

function check(name: string, condition: boolean, detail = "") {
  if (condition) {
    passed += 1;
    console.log(`  ok   ${name}`);
  } else {
    failed += 1;
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

console.log("\nNamibia place resolution");

const lodge = resolvePlace("Namib Desert Lodge");
check("Namib Desert Lodge resolves", lodge.slug === "solitaire", JSON.stringify(lodge));

const sossus = resolvePlace("Sossusvlei / Deadvlei");
check("Sossusvlei / Deadvlei resolves", sossus.slug === "sossusvlei", JSON.stringify(sossus));

const trip = routeItineraryIntelligence([
  { place: "Solitaire", label: "Namib Desert Lodge" },
  { place: "Sossusvlei", label: "Sossusvlei / Deadvlei" },
  { place: "Solitaire", label: "Namib Desert Lodge" },
]);

check("lodge excursion is routable", trip.routable, JSON.stringify(trip));
check(
  "lodge is anchored to Solitaire",
  trip.stops[0]?.slug === "solitaire" && trip.stops[2]?.slug === "solitaire",
);
check(
  "dunes are anchored to Sossusvlei",
  trip.stops[1]?.slug === "sossusvlei",
);
check(
  "round trip has two real legs",
  trip.legs.length === 2 && trip.legs.every((leg) => leg.routable),
);
check(
  "round trip has a non-zero distance",
  trip.totalKm > 0,
  String(trip.totalKm),
);

const labelsOnly = routeItineraryIntelligence([
  { place: "", label: "Namib Desert Lodge" },
  { place: "", label: "Sossusvlei / Deadvlei" },
  { place: "", label: "Namib Desert Lodge" },
]);

check("AI label-only itinerary remains routable", labelsOnly.routable, JSON.stringify(labelsOnly));
check(
  "AI label-only lodge names resolve to trusted anchors",
  labelsOnly.stops[0]?.slug === "solitaire" &&
    labelsOnly.stops[1]?.slug === "sossusvlei" &&
    labelsOnly.stops[2]?.slug === "solitaire",
  JSON.stringify(labelsOnly.stops),
);

check(
  "round trip has a non-zero driving time",
  trip.totalDrivingMinutes > 0,
  String(trip.totalDrivingMinutes),
);

// --- the places real enquiries named ---------------------------------------
check(
  "letters u and f survive normalising (they were being deleted)",
  resolvePlace("Hosea Kutako Airport").slug === "hosea-kutako" &&
    resolvePlace("Fish River Canyon").slug === "fish-river-canyon",
);
check(
  "Etango Ranch Guest Farm is anchored to the airport, and says so",
  resolvePlace("Etango Ranch Guest Farm").slug === "hosea-kutako" &&
    resolvePlace("Etango Ranch Guest Farm").matchedBy === "alias",
);
check(
  "the Swakopmund Hotel is in Swakopmund",
  resolvePlace("Swakopmund Hotel and Entertainment Centre").slug === "swakopmund",
);
{
  const okonjima = resolvePlace("Okonjima Lodge");
  check(
    "a catalogued lodge with no road is anchored to the nearest node, never to itself",
    okonjima.slug === "otjiwarongo" && okonjima.matchedBy === "nearest_node",
    JSON.stringify(okonjima),
  );
  check(
    "THE RULE: and the gap to the lodge is stated, not swallowed",
    /straight line/.test(okonjima.note ?? "") && okonjima.confidence !== "high",
  );
}
check(
  "a place nobody has catalogued is still not guessed",
  resolvePlace("Somewhere Lodge That Does Not Exist").slug === null,
);

// --- a hotel named with its town (real enquiries, December 2026) ------------
for (const [asked, slug] of [
  ["Hilton Windhoek", "windhoek"],
  ["the Hansa Hotel in Swakopmund", "swakopmund"],
  ["Hotel Uhland, Windhoek", "windhoek"],
  ["Etosha south gate", "etosha-okaukuejo"],
  ["Sesriem Canyon", "sossusvlei"],
  ["WDH", "hosea-kutako"],
] as const) {
  check(`"${asked}" is priced as ${slug}`, resolvePlace(asked).slug === slug, JSON.stringify(resolvePlace(asked)));
}
check(
  "THE RULE: a town read out of a longer name is medium confidence and says so",
  resolvePlace("Hilton Windhoek").confidence === "medium" &&
    /priced as Windhoek/.test(resolvePlace("Hilton Windhoek").note ?? ""),
);
check(
  "the longest name wins: the airport, not the bay",
  resolvePlace("pickup at Walvis Bay Airport arrivals").slug === "walvis-bay-airport",
);
check(
  "a lodge that names no town is still not guessed",
  resolvePlace("Hammerstein Lodge").slug === null && resolvePlace("Neuras Wine & Wildlife Estate").slug === null,
);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
