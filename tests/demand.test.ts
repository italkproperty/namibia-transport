/**
 * The demand record: what enquiries add up to.
 *
 * These figures are meant to steer a vehicle purchase, so the rules that
 * matter are the ones that stop a number being more confident than its
 * source: a country is never guessed from a bare run of digits, a place the
 * road model does not know is listed rather than dropped or renamed, and a
 * round trip does not make its start twice as popular.
 */
import { summariseDemand, type DemandRow } from "@/lib/demand/aggregate";
import { cleanFacts } from "@/lib/demand/extract";
import { countryFromEmail, countryFromPhone, guessCountry } from "@/lib/demand/phone-country";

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

console.log("\ncountry from a phone number");
check("+264 is Namibia", countryFromPhone("+264 81 123 4567") === "NA");
check("0049 is Germany", countryFromPhone("0049 170 1234567") === "DE");
check("+44 is the United Kingdom", countryFromPhone("+44 7700 900123") === "GB");
check("+27 is South Africa", countryFromPhone("+27 82 123 4567") === "ZA");
check("+1 416 is Canada, not the United States", countryFromPhone("+1 (416) 317-7709") === "CA");
check("+1 212 is the United States", countryFromPhone("+1 212 555 0100") === "US");
check("a Namibian number in local form is Namibia", countryFromPhone("081 123 4567") === "NA");
check("THE RULE: a bare run of digits is not guessed at", countryFromPhone("4163177709") === null);
check("nor is a number too short to be one", countryFromPhone("+264") === null);
check("nothing is nothing", countryFromPhone(null) === null && countryFromPhone("") === null);

console.log("\ncountry from an email address, the weaker sign");
check(".de is Germany", countryFromEmail("someone@example.de") === "DE");
check(".co.za is South Africa", countryFromEmail("someone@example.co.za") === "ZA");
check("THE RULE: .com names no country", countryFromEmail("someone@example.com") === null);
{
  const both = guessCountry("+49 170 1234567", "someone@example.co.uk");
  check("the phone number wins over the email address", both?.country === "DE" && both.basis === "phone");
  const emailOnly = guessCountry(null, "someone@example.co.uk");
  check("and an email-only guess is recorded as one", emailOnly?.country === "GB" && emailOnly.basis === "email_domain");
  check("neither is neither", guessCountry("12345", "someone@example.com") === null);
}

console.log("\nwhat the model returns is checked before it is stored");
check("something that is not an object is refused", cleanFacts("no") === null && cleanFacts(null) === null);
check("an answer without the enquiry flag is refused", cleanFacts({ stops: [] }) === null);
{
  const facts = cleanFacts({
    isEnquiry: true,
    customerName: "  A Traveller ",
    phone: "+49 170 1234567",
    passengers: 14.5,
    vehicleRequested: "Spaceship",
    tripKind: "anything",
    travelDate: "next Friday",
    stops: ["Windhoek", "", 7, "Sesriem"],
  })!;
  check("a name is trimmed", facts.customerName === "A Traveller");
  check("a head count that is not a whole number is dropped", facts.passengers === null);
  check("a vehicle outside the list is dropped", facts.vehicleRequested === null);
  check("an unknown kind of trip is a transfer", facts.tripKind === "transfer");
  check("a date that is not a date is dropped", facts.travelDate === null);
  check("only real place names are kept, in order", facts.stops.join("|") === "Windhoek|Sesriem");
}

console.log("\nadding the enquiries up");
const row = (over: Partial<DemandRow>): DemandRow => ({
  receivedAt: new Date("2026-12-21T10:00:00Z"),
  fromEmail: "a@example.test",
  country: null,
  countryBasis: null,
  passengers: null,
  vehicleRequested: null,
  tripKind: "transfer",
  travelDate: null,
  stops: [],
  ...over,
});
{
  const summary = summariseDemand(
    [
      row({ stops: ["Windhoek", "Swakopmund"], passengers: 2, country: "DE", countryBasis: "phone", travelDate: "2027-01-01" }),
      row({ stops: ["Windhoek", "Swakopmund", "Windhoek"], passengers: 5, country: "GB", countryBasis: "email_domain", fromEmail: "b@example.test" }),
      row({ stops: ["Hosea Kutako International Airport", "Windhoek", "Sesriem", "Windhoek"], passengers: 14, vehicleRequested: "minibus", tripKind: "multi_day", travelDate: "2027-08-15" }),
      row({ stops: ["Windhoek", "Zebra Moon Lodge That Does Not Exist"], fromEmail: "c@example.test" }),
    ],
    28,
  );
  const count = (list: { label: string; count: number }[], label: string) => list.find((item) => item.label === label)?.count ?? 0;
  check("four enquiries in four weeks is one a week", summary.total === 4 && summary.perWeek === 1);
  check("a sender who wrote twice is one repeat sender", summary.repeatSenders === 1, String(summary.repeatSenders));
  check(
    "THE RULE: a round trip counts its start once, not twice",
    count(summary.destinations, "Windhoek") === 4,
    String(count(summary.destinations, "Windhoek")),
  );
  check("Swakopmund was wanted twice", count(summary.destinations, "Swakopmund") === 2);
  check("the real Namibian name resolves to its network anchor", count(summary.destinations, "Sossusvlei (Sesriem)") === 1);
  check("Windhoek to Swakopmund was wanted twice", count(summary.routes, "Windhoek → Swakopmund") === 2);
  check("and the way back once, as its own direction", count(summary.routes, "Swakopmund → Windhoek") === 1);
  check(
    "a drive carries its road distance",
    /km$/.test(summary.routes.find((item) => item.label === "Windhoek → Swakopmund")?.detail ?? ""),
  );
  check(
    "THE RULE: a place the road model does not know is listed under its own words",
    count(summary.unplaced, "Zebra Moon Lodge That Does Not Exist") === 1 &&
      !summary.destinations.some((item) => /zebra/i.test(item.label)),
  );
  check("group sizes fall in their bands", count(summary.groupSizes, "1 to 3 people") === 1 && count(summary.groupSizes, "4 to 6 people") === 1 && count(summary.groupSizes, "14 or more") === 1);
  check("and a missing head count is counted as missing", summary.groupSizeUnknown === 1);
  check("a named vehicle is counted, an unnamed one is a gap", count(summary.vehiclesRequested, "Minibus") === 1 && summary.vehicleUnstated === 3);
  check(
    "THE RULE: a country from an email address is kept apart from phone countries",
    count(summary.countriesByPhone, "Germany") === 1 &&
      count(summary.countriesByPhone, "United Kingdom") === 0 &&
      count(summary.countriesByEmail, "United Kingdom") === 1 &&
      summary.countryUnknown === 2,
  );
  check("months of travel are in calendar order", summary.travelMonths.map((m) => m.label).join(",") === "Jan,Aug");
  check("multi-day trips are told from transfers", count(summary.tripKinds, "Multi-day trip with a driver") === 1);
}
console.log("\nwho is asking");
{
  check(
    "a business keeps its name, a traveller has none",
    cleanFacts({ isEnquiry: true, senderType: "business", organisation: " Example Tours " })?.organisation === "Example Tours" &&
      cleanFacts({ isEnquiry: true, senderType: "private", organisation: "Example Tours" })?.organisation === null,
  );
  check(
    "THE RULE: an answer outside the list is unknown, never guessed as business",
    cleanFacts({ isEnquiry: true, senderType: "probably a company" })?.senderType === "unknown",
  );
  const summary = summariseDemand(
    [
      row({ senderType: "business", organisation: "Example Tours" }),
      row({ senderType: "business", organisation: "Example Tours" }),
      row({ senderType: "private" }),
      row({ senderType: "unknown" }),
      row({}),
    ],
    30,
  );
  const count = (list: { label: string; count: number }[], label: string) => list.find((item) => item.label === label)?.count ?? 0;
  check("businesses and travellers are counted apart", count(summary.senderTypes, "Companies, agencies and tour operators") === 2 && count(summary.senderTypes, "Travellers asking for themselves") === 1);
  check("what could not be told apart is a stated gap", summary.senderTypeUnknown === 2);
  check("a business that asks twice shows twice", count(summary.organisations, "Example Tours") === 2);
}

check("no enquiries is a summary of nothing, not a crash", summariseDemand([], 90).total === 0);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
