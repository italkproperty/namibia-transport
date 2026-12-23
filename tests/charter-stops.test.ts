/**
 * Settling a charter's stops, and the figures an itinerary implies.
 *
 * The names are from real enquiries. The risk on one side is the operator
 * pressing Search ten times per quote; on the other, a stop settled on the
 * wrong pin and a price worked out from it. So a stop is settled only when
 * the match is the place that was named.
 */
import {
  deriveCharterDefaults,
  gpsReferencedCandidates,
  namedTownCandidate,
  pickConfidentCandidate,
  townFallbackCandidates,
} from "@/lib/maps/charter-stop-matching";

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

const c = (name: string, featureType: string | null = "lodge") => ({ name, featureType });

console.log("\nwhen a stop is settled without asking");
check(
  "the name that was asked for",
  pickConfidentCandidate("Hilton Windhoek", [c("Windhoek", "place"), c("Hilton Windhoek", "hotel")])?.index === 1,
);
check(
  "the property before the comma, not the town after it",
  pickConfidentCandidate("Hotel Uhland, Windhoek", [c("Hotel Uhland", "hotel"), c("Windhoek", "town-fallback")])?.index === 0,
);
check(
  "one candidate carrying the distinctive word",
  pickConfidentCandidate("Hammerstein Lodge", [c("Hammerstein Rest Camp")])?.reason === "named",
);
check(
  "a plain town, when the town is what was asked for",
  pickConfidentCandidate("Windhoek", [c("Windhoek", "town-fallback")])?.index === 0,
);

check(
  "THE RULE: a town is not settled on a hotel that has the town in its name",
  pickConfidentCandidate("Windhoek", [c("Hilton Windhoek", "hotel")]) === null,
);
check(
  "a town asked for by name is offered as itself, first",
  namedTownCandidate("Windhoek")?.featureType === "place" &&
    namedTownCandidate("Okaukuejo")?.id === "town:etosha-okaukuejo" &&
    namedTownCandidate("WDH")?.featureType === "airport",
);
check(
  "and is then the exact match",
  pickConfidentCandidate("Windhoek", [namedTownCandidate("Windhoek")!, c("Hilton Windhoek", "hotel")])?.index === 0,
);
check("a hotel is not mistaken for its town", namedTownCandidate("Hotel Uhland, Windhoek") === null);

console.log("\nwhen it is left to the operator");
check(
  "THE RULE: two places share the name",
  pickConfidentCandidate("Okonjima", [c("Okonjima Bush Camp"), c("Okonjima Plains Camp")]) === null,
);
check(
  "THE RULE: only the town was found for a named property",
  pickConfidentCandidate("Neuras Wine & Wildlife Estate, Maltahohe", [c("Maltahöhe", "town-fallback")]) === null,
);
check(
  "one result that shares nothing with the request",
  pickConfidentCandidate("Neuras Wine Estate", [c("Solitaire Country Lodge")]) === null,
);
check("nothing was found", pickConfidentCandidate("Somewhere", []) === null);
check(
  "a request that is only generic words settles nothing",
  pickConfidentCandidate("the lodge", [c("Desert Lodge"), c("River Lodge")]) === null,
);

console.log("\npositions we already hold");
check(
  "a GPS-referenced point is found by its distinctive word",
  gpsReferencedCandidates("Hammerstein Lodge").some((item) => /Hammerstein/.test(item.name)),
  JSON.stringify(gpsReferencedCandidates("Hammerstein Lodge").map((i) => i.name)),
);
check("a place not on that map finds nothing", gpsReferencedCandidates("Hotel Uhland").length === 0);
check(
  "a town named in a request is offered, marked as a fallback",
  townFallbackCandidates("Hotel Uhland, Windhoek")[0]?.featureType === "town-fallback" &&
    /Windhoek/.test(townFallbackCandidates("Hotel Uhland, Windhoek")[0]?.name ?? ""),
);
check("a request naming no town offers none", townFallbackCandidates("Hammerstein Lodge").length === 0);

console.log("\nwhat an itinerary settles on its own");
// A tour group: seven days in August, 14 passengers.
const group = deriveCharterDefaults({ requestedStartDate: "2027-08-15", requestedEndDate: "2027-08-21", passengers: 14, vehiclePreference: "16-18 seat minibus" });
check("seven calendar days", group.days === 7, String(group.days));
check("THE RULE: six nights away — one fewer than the days", group.nights === 6, String(group.nights));
check("fourteen people is a minibus", group.vehicle === "minibus");
check("and the luggage question is raised, not buried", group.notes.some((note) => /luggage/i.test(note)));
// A photographic safari: nine days in September, 3 adults, a Land Cruiser.
const safari = deriveCharterDefaults({ requestedStartDate: "2027-09-16", requestedEndDate: "2027-09-24", passengers: 3, vehiclePreference: "Toyota Land Cruiser 4x4 safari vehicle" });
check("nine days, eight nights", safari.days === 9 && safari.nights === 8);
check("a Land Cruiser asked for by name is the Land Cruiser", safari.vehicle === "landcruiser", String(safari.vehicle));
check(
  "a plain 4x4 request is the SUV whatever the head count",
  deriveCharterDefaults({ passengers: 2, vehiclePreference: "4x4" }).vehicle === "suv",
);
check("one traveller with no preference is a sedan", deriveCharterDefaults({ passengers: 1 }).vehicle === "sedan");
check("four people is an SUV", deriveCharterDefaults({ passengers: 4 }).vehicle === "suv");
check("more than fourteen says two vehicles", deriveCharterDefaults({ passengers: 20 }).notes.some((n) => /two vehicles/.test(n)));
check(
  "no dates means no guessed days",
  deriveCharterDefaults({ passengers: 2 }).days === null && deriveCharterDefaults({ passengers: 2 }).nights === null,
);
check(
  "an end before the start is not a trip",
  deriveCharterDefaults({ requestedStartDate: "2027-08-21", requestedEndDate: "2027-08-15" }).days === null,
);

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
