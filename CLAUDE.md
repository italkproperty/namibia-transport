# CLAUDE.md — Project Context & Working Agreement

## What this is
Namibia Transport is the booking, payment and dispatch layer for ground transport across
Namibia. Three segments share one pipeline: airport transfers, intercity journeys, and
corporate accounts. Independent partner drivers fulfil the trips — we are demand,
software and coordination, not a fleet owner.

The goal is not a transfer website. It is the most capable ground-transport platform in
the country: the operator a traveller trusts before they land, the one a Windhoek company
gives its account to, and the only one that knows what Namibian ground transport actually
costs and where it moves. Judge work against that, not against "does it ship".

Live at namibiatransport.com. Every private transfer is priced per vehicle (WDH→Windhoek
is N$950 for the whole car in a sedan, more in the SUV; operator-set in /admin/pricing, so
treat this as the current figure, not a constant); passenger count and luggage select the vehicle class, never
multiply the fare. Per-person pricing returns only with a genuine scheduled shared
shuttle, which does not exist yet.

## The bar
- **The money path outranks everything.** A traveller must be able to get a price, book,
  pay, and find their booking again. Work that does not serve that comes after work that
  does — and a new surface while the money path is broken is the wrong trade, however
  good the surface. This is the rule most often honoured in the wrong direction.
- **Finish what you start.** A feature that is half-built is worse than one not started —
  it looks like a promise. Ship whole, working units.
- **Decide, then say so.** When something is ambiguous, choose the reading a careful
  colleague would, state the assumption, and keep building. Stop only when proceeding
  either way would waste real money, break live bookings, or be hard to reverse.
- **Verify before claiming.** Run it, look at it, read the logs, look at the rendered
  page. "Should work" is not a result. If something is untested, say which part and why.
  A suite that passes against a schema production does not have has verified nothing.
  Green locally and 404 in production is the shape failure takes here, so the last step
  is loading the page.
- **Craft is measured, not asserted.** Contrast ratios computed, not eyeballed. Layouts
  checked at 360px. Figures traced to the function that produced them. "Looks
  professional" is not a standard; "a reader can check this and we survive the check" is.

## Non-negotiable: money and correctness
- **Pricing is always computed server-side.** The client sends no price, ever. The resolved
  fare, driver payout and contribution are snapshotted onto the booking so later price
  changes never rewrite what someone already agreed to.
- **Money is `numeric(10,2)` and moves as decimal strings.** Parse for arithmetic, format
  for display, never store a float.
- **Never trust a gateway redirect.** A `?status=` in a return URL is attacker-controlled.
  Payment status is only ever re-read from the gateway, and only marked paid when the
  amount matches what we recorded.
- **A trip is paid as a trip.** An itinerary is one agreed figure stored as one booking per
  driving job. Anything that records or confirms payment resolves the whole `group_ref`,
  never the leg whose reference happens to be on the transfer.
- **Only a human marks money received.** A traveller can declare a transfer; only an
  operator behind the admin gate can confirm one. Nothing a traveller clicks may ever
  set a booking to paid.
- **Quotes expire.** An unpaid booking at a public URL is a live price. It dies 45 days
  after it was struck, or when its travel date passes. Enforced server-side, not by
  hiding a button.
- Server Actions are public endpoints. Anything privileged re-checks authorisation itself,
  and every export in a `"use server"` file is a public endpoint whether or not a page
  calls it.

## Non-negotiable: schema and code ship together
This is the rule the project learned the hard way, and it is the one most likely to be
broken again, because nothing enforces it automatically.

Code deploys on `git push`. Schema deploys when a human pastes SQL into Supabase. Those
are two different clocks, and when they drift production breaks in a way that looks like
nothing: the query throws, the catch swallows it, and a booking page returns 404 while
the build is green and every test passes.

- **"`main` is deployable" means it works against the real database**, not that it
  compiles. A commit that adds a column is not done until the column exists in production.
- **A change needing SQL is not finished when it is merged.** It is finished when the
  migration has been run and the affected page has been loaded and seen to work.
- **Degrade loudly, not silently.** A `catch` that turns a missing column into a 404 hides
  exactly the failure an operator needs to see. Log what actually broke, and where a page
  can say "this needs a migration", let it.

**There is one migration file: `db/manual/RUN-ME.sql`.** It is cumulative, idempotent and
wrapped in a single transaction, so pasting the whole thing is always correct whatever
state the database is in. Add new changes to the bottom of it rather than starting
another file. **Always paste the SQL itself into the reply**, never a file path: the
person running it is in the Supabase SQL editor, not in the repository.

## Non-negotiable: credibility
This has cost more rework than anything else. The site sells trust to people who have not
landed yet, and one unearned claim discredits the rest.
- **Never state a capability we do not have.** No "24/7" until someone answers at 03:00.
  No "licensed" or "vetted" drivers until there is a document on file. No invented
  registration numbers, addresses, review counts or years in business.
- **A claim reworded is still the claim.** "Reachable whatever the hour" is "24/7" with
  the number filed off. Test the sentence against what happens at 03:00, not against
  whether it uses the forbidden words.
- **Say what we do, not that we are trustworthy.** "Quote your reference and we can see
  your trip, your driver and your flight" beats "a real person on WhatsApp" — describing a
  floor reads as insecurity.
- Support hours, prices, inclusions **and payment timing** are stated in exactly one place
  and read from there, so they cannot drift apart across pages. Payment timing was the
  gap: seven surfaces each phrased it differently, none of them said payment is what
  confirms the vehicle, and a traveller quoted our own page back at us to argue they
  should not have to pay in advance. It now lives in `lib/booking/payment-policy.ts` and
  `tests/payment-policy.test.ts` holds the retired sentences out of the source. The same
  happened with the availability promise: "Reachable throughout your journey, whatever the
  hour" was 24/7 reworded, and it survived a rule written against it because three of four
  surfaces typed the sentence instead of reading `SUPPORT`. `tests/support-claims.test.ts`
  now bans the phrasings across every page and component, not the digits.

## Non-negotiable: Namibian reality
- **Payments.** Stripe and Paddle do not serve Namibian entities — never add them, or any
  subscription-billing library. **PayToday is live.** `PAYMENT_PROVIDER=paytoday` with the
  keys set in production, card payment is offered on the live quote and booking pages, and
  the operator confirms it completes end to end. It was not always so: `initialize()` 403'd
  from 27 August 2026 for weeks, and that history (the header probes, the dead `Origin`
  theory, `PAYTODAY_HEADER_VARIANT`) is in git, not here. Do not reopen it or write that
  the gateway is broken unless a real card payment is observed failing in the Vercel logs.
  Bank transfer remains a parallel channel, confirmed by a human. Any future gateway sits
  behind the `PaymentProvider` adapter; the stub is for tests and unconfigured deployments,
  never production.
- **PayToday keys are server-only.** Shop Key, Shop Handle and Private Key never take a
  `NEXT_PUBLIC_` prefix and never reach a browser bundle. Their guide §3.3 forbids keys in
  client code even though their own React sample does it; we follow the disclaimer and run
  the SDK server-side. Nothing in their guide documents an origin or domain check — that
  was a guess from an earlier session, and it is not a documented requirement.
- **PayToday has no sandbox.** Every transaction is live and charged in real currency
  (refunded in 3–5 business days; immediately for Nedbank accounts). Never wire real
  payment intents into an automated test.
- **Currency.** NAD is the amount owed, always, because we bank in it. The Namibian dollar
  is pegged at par to the rand, so a ZAR figure is exact and needs no hedging. Every other
  currency is an indicative conversion shown beside the fare, dated, rounded, and never
  instead of it. A traveller who cannot tell whether N$6,000 is fifty dollars or five
  hundred is a lost booking, so the conversion belongs wherever a price is shown — above
  all before they decide, not only on the confirmation page. Every fare renders through
  `<Fare>`, so a conversion cannot exist on one page and not another, and the NAD figure
  is server-rendered so the static pages stay static. Rates are operator-set
  (`USD_RATE`, `EUR_RATE`, `GBP_RATE`, `FX_RATE_AS_AT`), each bounded to its own
  plausible band, and baked in at build — so a rate change lands on the next build
  rather than instantly, which is why it is dated on screen.
- **WhatsApp is preferred, never required.** It is how dispatch and driver coordination
  actually work, and it is the best channel we have. It is not universal among inbound
  travellers, so it must never be the thing that blocks a booking: require *a* contact
  channel, ask for WhatsApp first, accept email instead. An operating truth is not an
  acquisition rule.
- **Address data is sparse.** Never make free-text street-address autocomplete the primary
  input. A curated pick-list of known destinations, plus an optional dropped pin, plus a
  free-text landmark note. A landmark helps a Namibian driver more than a street name.
- Currency is N$ with thousands separators. Namibia is **UTC+02:00 all year** — no DST
  since 2017, so the offset is fixed, never inferred from the runtime.

## Tech stack
- Next.js 15 (App Router) · React 19 · TypeScript strict · Tailwind v4 · shadcn/ui (Radix)
- Supabase Postgres via Drizzle ORM · `@supabase/ssr` for auth/storage
- Vercel — every push to `main` auto-deploys. `DATABASE_URL` must be Supabase's
  **transaction pooler** (port 6543, user `postgres.<ref>`); the direct host is IPv6-only
  and unreachable from Vercel functions. One connection pool per instance, cached on
  `globalThis` in production as well as development — the usual Next.js idiom is written
  the other way round and exhausts the pooler.
- Live behind adapters: **Mapbox** (route maps, Directions). `mapbox-gl` is ~230KB and is
  never in the initial bundle — the static image renders first and the library loads only
  when a map scrolls into view.
- Planned behind adapters: a working card gateway, Meta WhatsApp Cloud API, Resend, a
  flight-status API.
- `scripts/cutout.py` lifts a vehicle photograph off its studio backdrop. Run by hand when
  a photograph arrives; needs `pillow numpy scipy`, which are deliberately not project
  dependencies.

**Adding a dependency is your call** when it is the right tool and earns its weight — say
what you added and why. **Replacing a pillar** (framework, ORM, database, host, payment
gateway) is a conversation first.

## Architecture
- ONE Next.js app, App Router route groups:
  - `app/(marketing)/` — SEO pages, programmatic route pages, corporate
  - `app/(booking)/` — booking flow and confirmation
  - `app/(dashboard)/` — internal admin and dispatch, password-gated
  - `app/driver/` — driver PWA, not yet built
  - `app/api/` — route handlers and gateway returns
- A route group needs its own `layout.tsx` to be a boundary Next will render `not-found`
  or `error` from. Without one, `notFound()` falls past the group's file *and* the root's,
  to Next's bare default.
- **Every external service sits behind a thin interface in `lib/`**, with a stub
  implementation, so it can be swapped or fail without touching business logic:
  `lib/payments/` (`PaymentProvider`), `lib/messaging/` (`Messenger`), `lib/maps/`
  (`RouteProvider`).
- **Degrade, never collapse.** The catalogue fallback renders routes when the database is
  unreachable; a gateway failure still saves the booking. A dependency being down must
  cost a feature, not the business.
- Prefer Server Components and Server Actions. TanStack Query only for genuinely live
  surfaces, like the dispatch board.
- **Colour lives in `app/globals.css`.** Components use the tokens and never a hex.
  The four surfaces CSS cannot reach — Mapbox overlays, HTML email, `next/og` images,
  favicons — read `lib/brand-colors.ts`, which holds the same values as literals.
  Those two files are the only place a colour is written down.
- Secrets live in `.env.local` (gitignored) and Vercel. `.env.example` carries placeholders
  and the reasoning. This repository is public: anything that would invite invoice fraud
  or drain an account is server-only and never takes `NEXT_PUBLIC_`.

## Data model
Postgres via Drizzle, defined in full even where the UI uses part of it — growth should be
a migration, not a rewrite. Tables: customers, bookings, routes, vehicle_classes, vehicles,
drivers, pricing_rules, add_ons, booking_add_ons, promo_codes, payments,
dispatch_assignments, flight_status_events, corporate_enquiries, corporate_quotes,
corporate_quote_items, reviews.

Every booking records the full economics — customer price, driver payout, contribution — so
route profitability is queryable from day one. `routes` carries a slug, fixed price, SEO
fields and coordinates, powering fixed pricing, the programmatic SEO pages and route maps.

A booking's state is never inferred from what a screen last did. Whether money arrived is
read from the `payments` table, because a booking's own status is overwritten by
assignment and cancellation and cannot be trusted to remember.

## The road model
49 places and 62 road segments, so any of 2,352 ordered pairs can be priced from cost
rather than a price list. `PLACE_NODES` is those 49 and nothing else. `SEARCH_PLACES` is a
separate catalogue of 77 named lodges and sights with approximate pins and no roads: a
traveller may search them, but none is priced until it is anchored to a node, and the
resolver states the gap rather than swallowing it. The two were once one array, and
everything that assumed "a node can be priced" broke quietly.

A modelled fare pays for three drives: the empty run from the driver base (Windhoek) to
the pickup, the journey, and the empty run home. Each empty run is weighted by the place's
`backhaul`. The first was missing until 23 November 2026 and a fare was sold on it.

**Verified places** are how a lodge becomes priceable. An operator pins one at
`/admin/places`, Directions measures the drive from the nearest node, and the row in the
`places` table becomes a real node with exactly one road: its access drive. They are
applied at runtime by `ensureVerifiedPlaces()` (server) and `applyVerifiedPlaces()`
(browser, from a prop), and deliberately kept out of `PLACE_NODES` so verifying a guest
farm never generates a page. Call `ensureVerifiedPlaces()` at the top of anything new that
prices or resolves a place; forgetting costs that path the lodge, never a wrong price.
Nothing in that table is typed from memory: a distance is measured, or recorded as entered
by an operator. It is the moat, and most of the platform derives from it: the
`/journey` quote surface, the dispatch calendar and its marginal-offer engine, the
self-drive planner, park-gate feasibility from sunrise/sunset, rain-season closures,
160 leg pages at `/drive/<a>-to-<b>`, and 24 destination pages at `/destinations/<place>`.

A leg page answers a pair; a destination page answers "I am going to Sossusvlei, how do
I get there and what does it cost", which is the question a traveller actually has before
they have a pair. Both are generated, neither describes anybody's lodge — we can state
what it takes to reach a place, not whether the rooms are nice — and
`tests/destinations.test.ts` enforces that against the page source rather than trusting
it.

Two rules protect it. A figure shown to a traveller is produced by the model, not typed
beside it — which is why the homepage hero draws the network itself from `PLACE_NODES`
and `ROAD_EDGES` and cannot drift from the thing that prices the trips. And a judgement
is written down as a judgement: `LEG_DESTINATIONS` is a hand-kept list because dressing
it up as a derived score would encode a confidence the arithmetic does not support.

Page-set filters in `lib/network/legs.ts` exist to stop two of *our own* pages competing
for one query — that is cannibalisation, not caution about rivals. Nothing here avoids
competing with other operators; the whole model exists to beat them on 2,352 routes they
price off a list.

## Reading a database error
Drizzle wraps the driver error, and **its own message is the SQL, not the reason** —
`Failed query: insert into "drivers" (...)`. The constraint name, the SQLSTATE and the
detail are on the *cause*. Every check written against `String(error)` or `error.message`
was therefore dead: four reference-collision retries (the public booking path, both admin
quote engines, the corporate quotation) never retried, and the driver form's "that number
already exists" never fired, so an operator got "Could not save the driver." and nothing
to act on.

**Always ask `lib/db-error.ts`** — `isUniqueViolation`, `violatedConstraint`,
`isMissingSchema`, `describeDbError`. Never pattern-match an error message.

## Working style
- Small, reviewable commits. Explain *why* in the message; the diff already shows what.
- TypeScript strict, no `any` without a comment justifying it.
- Accessible by default: labels, focus states, keyboard nav, AA contrast measured rather
  than assumed.
- Comments explain reasoning and non-obvious constraints, not mechanics. When a fix cost
  three attempts, the two that failed belong in the comment — they are why the third
  looks strange.
- `npm test` runs every suite; the few needing a real Postgres skip themselves without
  `DATABASE_URL`. A guarantee about rows is tested against rows, not against a return
  value.
- **Do not ship a check that can pass a broken result.** If a quality heuristic cannot
  distinguish good from bad, say so and tell a human where to look instead. A green light
  on a ruined output is worse than no light.

## Production definition of done

A feature is not done because TypeScript compiles or Vercel is green. For any booking, quote,
payment or dispatch change, verify the complete operator journey on the rendered production-like
page:

1. **Create** — the record persists once, with all legs belonging to the correct itinerary/group.
2. **Find** — an operator can search for it by booking reference, group reference, customer name or phone.
3. **Share** — the customer-facing URL is visible from the operator's working screen, can be copied,
   opened, and shared without returning to the creation wizard.
4. **Open** — the public URL renders the exact saved fare, itinerary, dates, customer-facing notes and
   payment state; a missing/expired/cancelled quote explains what to do next.
5. **Pay** — the amount recorded by the payment layer reconciles to the whole itinerary, never only
   the first leg.
6. **Dispatch** — each driving leg is independently schedulable and assignable, while the customer
   continues to see one trip.
7. **Complete** — a completed leg is immutable enough to preserve the financial record, and the
   operator can see what remains to run.
8. **Recover** — cancellation, reinstatement, edit, duplicate submission, database timeout and a
   stale/malformed URL each have a deliberate outcome rather than a generic 500/404.

For route changes, add at least one test for the real Namibian place name and one for the network
anchor. Never let an accommodation label silently become a different road node. Where a place such
as a lodge, park gate or attraction has access-road behaviour that differs from the nearest town,
the routing model must represent that distinction explicitly before the distance is customer-facing.

For every schema-dependent feature, the code, cumulative SQL migration, test, and rendered-page
verification are one release unit. A green build with an unapplied Supabase migration is not green.

## Where we are
*Keep this short and current. Three questions only: what works, what is broken, what is
next. The archaeology belongs in git, not here.*

**Works.** An invoice follows every confirmed payment: numbered `NT-INV-<year>-<seq>`
from a database sequence, one per paid itinerary, booking or charter, at a private link
like a quote, emailed when there is an address, printed to PDF from the browser. Issued
from all four confirmation paths (operator "money received", gateway reconcile on a booking
and on an itinerary, charter gateway return) and by hand from `/admin/bookings` for anything
paid before it existed. A charter paid by bank transfer can now be marked received on its
draft page — before, only the gateway could mark a charter paid. VAT, once registered, is
carved out of the paid total, never added on top. `tests/invoices.test.ts`. Needs the
invoices block at the bottom of `db/manual/RUN-ME.sql`.
A charter draft and the customer's quote page draw the itinerary on a map — numbered stops,
the road between them — from a polyline compacted to fit a static-map URL.
The itinerary builder prices a trip in every vehicle class at once and saves the
one chosen onto every leg, so a quote can never name a vehicle the fare was not computed
for. Hosea Kutako → Sossusvlei Lodge → Hosea Kutako with three nights: N$14,700 in a
sedan, N$17,950 in the SUV.
A quote can be corrected in place at `/admin/bookings/<REF>/edit`, keeping the
reference and the link so a traveller reading the email you sent an hour ago sees the
correction rather than a dead page and a second email. Refused once money has arrived
against any leg of the trip, and on a cancelled or completed row. Editing does not restart
the 45-day clock, and the form says so on a lapsed quote.
Sossusvlei finally carries a gate deadline — the Sesriem coordinate came off a
GPS-referenced map, paired to its label by position on the page rather than reading order,
which is what had put Sossusvlei a hundred kilometres into the Kalahari on the first try.
Fares are built from per-kilometre cost, per vehicle class, with the constants
set in `/admin/pricing` rather than compiled in. `lib/pricing/cost-model.ts` is the single
model: distance × running cost + hours × driver rate + nights × a bed. A vehicle class
moves the first term and its own turn-out floor, and nothing else — the old whole-fare
`price_multiplier` charged 40% more for the driver's hours and for a bed in Otjiwarongo
because the car had low range, and the error grew with duration. A settings change is
previewed against six reference journeys before it can be saved.
A booking needs one contact channel — WhatsApp or email — not a WhatsApp
number, and two travellers may share one. Where bookings come from, on `/admin/bookings` — `acquisition_source` folded
into channels by `lib/admin/channels.ts`, with the share we genuinely know stated rather
than a clean chart drawn over the gaps. Vercel Analytics is wired into the root layout.
Payment confirms the vehicle; booking holds the fare. Those are different
promises and the site says so in one voice, from one file.
Server-computed per-vehicle fares across 2,352 pairs. The road model and
everything derived from it. The admin quote engine, including multi-leg itineraries priced
as trips. Bank transfer, with confirmation gated behind the admin password. Dispatch,
the fleet calendar, corporate quotations, the reviews admin. 160 leg pages at `/drive`,
24 destination pages at `/destinations`, 11 guides and `/methodology`. Fares in the
reader's own currency on every surface that shows one. Thirty test suites, 1,095 checks — including an end-to-end admin suite that drives the
write paths against a real database, and a guard that fails the build if a new Server
Action ships without an authorisation check.

**Broken, in order of cost.**
0. The manual quote form's "Returning on" date still stores a return as a sentence in the
   notes. It now also takes a real second leg (own date, vehicle and fare, shared
   `group_ref`, one link at `/quote/<group>`), which is the route to use; the return-date
   field should be retired into it.
1. `db/manual/RUN-ME.sql` has a places block (24 November) at the very bottom, without
   which `/admin/places` says so and no lodge is priced to the door. Also possibly unrun: the invoices table and
   sequence (10 November), without which no invoice is issued and the admin says so; and two from 24 September: the
   `customers` change, without which an email-only booking is accepted by the code and
   refused by the database; and `pricing_settings` plus the vehicle-class cost columns,
   without which `/admin/pricing` cannot save. Neither changes a price on its own.
   `/booking/REF` has still not been confirmed against the live page.
2. `/admin/bookings` returned `504 FUNCTION_INVOCATION_TIMEOUT` in production on
   24 September. Root cause unconfirmed — the container cannot reach the live site — but
   three real defects behind it are fixed: no `connect_timeout` on the pool, four
   sequential round trips inside `getAdminSummary`, and reads that failed soft into an
   empty table an operator would read as a quiet week. Every admin read is now behind a
   6s deadline and the page names what did not load. If it recurs, the banner should say
   which read died; check `DATABASE_URL` is the transaction pooler and the project is not
   paused or at its connection limit.
3. Card gateway: LIVE. PayToday is selected (`PAYMENT_PROVIDER=paytoday`) with its keys
   set in production, so the live quote and booking pages serve "Pay securely by card"
   alongside bank transfer, and the operator confirms card payments complete end to end.
   The earlier `initialize()` 403 that blocked it for weeks has cleared — what resolved it
   (keys reprovisioned, domain registered) is in git history, not here. Do NOT re-add
   "gateway is broken / bank transfer only" to these notes or to any customer-facing copy;
   verify against the live payment page before writing anything about payment channels.
   If a card payment ever fails again, read it from the Vercel logs, not from this note.
4. `MAIL_FROM` in Vercel is missing its angle brackets, so Spacemail rejected every
   confirmation email with `553 Sender address rejected`. The code now repairs a malformed
   value at runtime, but the variable is still wrong.
5. `USD_RATE`, `EUR_RATE` and `GBP_RATE` are unset in Vercel, so the currency picker
   offers only NAD and ZAR and no traveller has ever seen a dollar price. This failed
   silently twice; `/admin/pricing` now says so in as many words.
6. 53 places from a GPS-referenced road map are extracted to `docs/map-coordinates.json`
   and only one of them is used so far (the Sesriem gate). Most of the rest are lodges
   with real positions — the thing that blocked named lodge pages. Nothing is added to
   `PLACE_NODES` from it yet, because a node also needs road segments with real distances
   and this map's segment distances have not been extracted.

**Human-only.** Running the SQL. Enabling Web Analytics in the Vercel project settings —
the code is deployed but the beacon 404s until the dashboard toggle is on. Verifying
namibiatransport.com in Google Search Console, which is the only thing that will ever
answer "which queries found us". Fixing `MAIL_FROM`. The PayToday domain registration.
Rotating the database password and PayToday keys exposed in chat in an earlier session —
still unconfirmed, and a leaked credential is either rotated or it is live.

**Charter costing, 23 December 2026.** A charter is costed as: daily vehicle hire (Polo 950,
SUV 1,700, Quantum 3,206.50 zero-excess, reference rates in `lib/charter/defaults.ts`,
overridable per quote), fuel on every kilometre driven (petrol 26.57, diesel 29.95), driver
pay per kilometre (the operator pays per kilometre only; a day rate exists per quote and
defaults to 0), and the typed extras. **The hire covers wear**
(operator-confirmed), so no per-kilometre wear is added; charging both counted the car
twice. Blank positioning fields are measured by road from Windhoek. A margin target is
advice, not a lock: `lib/charter/approval.ts` gives three levels, below-target issues with
a reason, a loss with a reason and a tick, and neither changes the recorded figures. A saved
quote's customer price can be changed (`reviseCharterQuotePriceAction`); that appends a
version, returns a sent quote to draft and withdraws its link so the new price passes the
same check. `tests/charter-approval.test.ts`. Still in code, not admin-editable: hire rates,
fuel defaults and the driver per-km rate. The Quantum and the Land Cruiser (N$3,000 a day,
the operator's assumption, not a supplier tariff; 15 L/100 km) are charter-only, inactive
vehicle classes listed in `CHARTER_ONLY_CLASS_SLUGS`; each needs its row from the bottom of
`db/manual/RUN-ME.sql`.

**Charter planner speed, 24 December 2026.** After the AI reads an enquiry, the planner
looks every stop up at once (`resolveCharterStopsAction`) and settles the ones that are not
a decision (`lib/maps/charter-stop-matching.ts`): an exact name, or the only candidate with
the same distinctive words. Anything else is offered, never chosen, because a wrong pin is
a wrong price. The search now also draws on verified places, the GPS-referenced map points
and the road model's towns. Days, nights, driver bed and vehicle are derived from the
itinerary (`deriveCharterDefaults`). Repeat visits are kept, so a trip that returns to
Windhoek is routed in full. Reference fuel consumption is costed at 130 km/h (Polo 8.5,
Fortuner 11.5, Quantum 14.0 L/100 km): engineering estimates, to be replaced from fuel
receipts in Admin → Pricing. `resolvePlace` anchors a hotel named with its town ("Hilton
Windhoek") to that town at medium confidence. `tests/charter-stops.test.ts`.

**The inbox, 24 December 2026.** `/admin/inbox` shows the bookings mailbox. `lib/inbox/sync.ts`
reads it over IMAP with `imapflow` and `mailparser` (added for this), opening the inbox
read-only so nothing is ever marked, moved or deleted; a cron checks every five minutes
and a button checks on demand. It signs in with the SMTP credentials already configured
unless `IMAP_HOST`/`IMAP_USER`/`IMAP_PASSWORD` say otherwise. A first sort into enquiry,
reply or other is made without a model (`lib/inbox/classify.ts`) and only decides what is
shown first. "Quote a transfer" and "Plan a charter" open the quote tools with the email
loaded and read automatically. Nothing replies on its own. Needs the inbox block at the
bottom of `db/manual/RUN-ME.sql` and `CRON_SECRET` set in Vercel. The operator confirmed
on 23 December that the first live sync brought the mailbox's emails in, using the SMTP
credentials already set, and that an email opened in a quote tool is read automatically.
Not yet confirmed live: the five-minute cron.

**The demand record, 24 December 2026.** `/admin/demand` shows what travellers ask for:
places, drives, group size, vehicle named, country, month of travel, enquiries per week.
Each enquiry email in the inbox is read once by the model into a `demand_records` row
(`lib/demand/extract.ts`, three per cron run, more from a button); place names are stored
as written and resolved against the road model when the figures are drawn
(`lib/demand/aggregate.ts`), so a lodge verified later counts retroactively, and a name the
model cannot place is listed as a candidate for `/admin/places`. Country comes from a phone
number in international form only (`lib/demand/phone-country.ts`); an email-domain country
is a weaker sign and shown apart. "Quoted or booked" beside it is the bookings table and is
never added to the emailed figures. Needs the demand block at the bottom of
`db/manual/RUN-ME.sql`. The operator confirmed on 23 December that the live read filled
the page with figures; whether each record matches its email has not been spot-checked.
`tests/demand.test.ts`.

**The operating surface, 24 December 2026.** `/admin/quotes` is now the hub: three doors
(transfer or trip, charter, company account) and every open quote whichever tool wrote it
(`lib/admin/quote-hub.ts`: unpaid trips grouped by `group_ref` with the whole trip's total,
charter quotes, corporate quotations). The menu runs in the order of a day (Inbox, Quotes,
Bookings, Calendar, Drivers), then set-up after a divider. `/admin/places` can measure
every unpriced position from `docs/map-coordinates.json` at once
(`lib/admin/place-bulk-actions.ts`): the drive from the nearest node is measured by
Directions, rows whose drive agrees with the straight line are ticked, and the operator
saves the ticked ones. The save takes slugs only and re-reads positions on the server. The
demand record also keeps who asked (business or private, and the organisation), which
needs two `ALTER TABLE` lines at the bottom of `db/manual/RUN-ME.sql`; older rows are read
once more. The operator confirmed on 24 December that the live bulk measurement returned
a list of drives, saved the ticked rows, and found the price to one of those lodges
sensible. Rows that were flagged or had no road are still unverified.

**Business accounts, 24 December 2026.** `/admin/accounts` saves a tour operator, agency or
company once (`business_accounts`). An account is recognised by its contact address or its
own email domain (`lib/accounts/match.ts`); a shared domain such as gmail.com can never be
claimed, so one agency on Gmail does not collect every Gmail traveller. Nothing is linked
by hand and no existing table changed: activity (emails, unpaid trip quotes, paid money
from the `payments` table, charter quotes) is whatever carries that email
(`lib/accounts/queries.ts`). The itinerary builder and the charter planner have a picker
that fills the customer in, and the inbox flags a known sender. **The agreed discount is a
record shown when quoting, not applied**: the operator still sets the price. Needs the
business accounts block at the bottom of `db/manual/RUN-ME.sql`. The picker in the charter
planner sits behind a calculated route and was not exercised in a browser here.
`tests/accounts.test.ts`.

**Card payment outage, 24 December 2026.** Read from the Vercel logs, not inferred: from at
least 08:36 UTC on 23 December every card payment and every gateway status read failed with
`Could not download the PayToday SDK (HTTP 409)`. The Azure storage account that serves
`paytoday-sdk.js` answers `PublicAccessNotPermitted`; it is PayToday's host, not our code or
keys, and a traveller wrote in that the card link did not work. `lib/payments/paytoday/rest.ts`
makes the script's three calls directly (`/web/configuration/intent/`,
`/web/create/payment/intent/`, `/web/payment/lookup/<token>/` on `admin.today.com.na`), taken
from PayToday's own WooCommerce plugin v1.1.3, and is used only when the script cannot be
loaded. `tests/paytoday-rest.test.ts` holds our half. **Confirmed live at 07:39 UTC on
24 December:** the log shows the fallback taken with no error after it, and the operator saw
PayToday's card page open from a real quote. **Confirmed end to end at 13:05 UTC the same day:** a
traveller paid by card, the direct lookup read it back as paid, invoice `NT-INV-2026-0003`
was issued and the operator alert was emailed. An expired intent answers `410` with
`{"status":"expired"}`, which is logged and leaves the booking unpaid, as it should.

**Editing a charter quote, 24 December 2026.** A saved charter can be changed, not only
repriced: "Edit vehicle, stops or costs" on its page (and "Edit" in the list) opens the planner
at `/admin/quotes/charter?edit=<id>` with the saved answers in it (`lib/charter/edit.ts`), and
saving goes back onto the same quote as a new version (`lib/charter/edit-save.ts`). The quote
number never changes and earlier versions are kept. A sent quote keeps its link and expiry when
the new price clears the target margin; below target, the link is withdrawn and it is issued
again with a reason. Refused once paid, and while the customer has an unexpired card page open
at the old price (that guard now also covers the price-only change). `tests/charter-edit.test.ts`.
`?copy=<id>` opens the same filled-in planner but saves a separate new quote and leaves
the original untouched, for a client who may still want the first one; it works on a paid quote too.
The prefilled screen was checked in a browser; calculate-then-save was not, because pricing
needs Mapbox and this container has no token. The save itself is tested against real rows. The operator confirmed on 24 December
that a copy, changed and saved on the live site, appeared as a new quote beside the old one. An
edit saved back onto a sent quote has not been confirmed live.

**The link to Xero, 25 December 2026.** Every invoice the site issues is posted to Xero as
a paid sales invoice carrying the same number (`lib/xero/`): asked for by number first, then
created, then paid into the account chosen for card or for bank transfer, so a retry never
doubles either. It runs after the response has gone (`after()` in `lib/invoices/issue.ts`)
and can never fail or delay a payment; the site tells Xero, never the reverse. `/admin/xero`
connects (OAuth, `XERO_CLIENT_ID` / `XERO_CLIENT_SECRET`, tokens stored encrypted), picks the
organisation and accounts, lists what is not in Xero yet and lets an operator send it or
leave it out. State lives in `xero_connection` and `xero_invoice_sync`, never as columns on
`invoices`. Needs the Xero block at the bottom of `db/manual/RUN-ME.sql`.
`tests/xero.test.ts` proves our half against a stand-in. **Not yet run against Xero itself:**
the endpoints and field names are from Xero's published OpenAPI description, but the scope
names and token lifetimes could not be checked against its developer pages (unreachable from
the build container), so `XERO_SCOPES` can override the scopes without a code change. The
first live connect and the first posted invoice are the real test. The Xero organisation had
no bank account when this was built, and a payment needs one.

**Next.** `docs/platform-plan.md` holds the audit of 23 November 2026 and the phased plan:
phase 1 (the empty run to the pickup, the node/catalogue split, the resolver, a green test
gate) is done; phase 2 (the verified `places` table, `/admin/places`, lodges priced to the
door on the public quote, the booking path, the builder and the assistant) is built and
live, waiting only on an operator verifying the first places. Phase 3 is built: `/trip`,
where a traveller adds several drives, picks a vehicle for each, sees one server-computed
total and lands on `/quote/<group>` to pay once (`lib/booking/trip.ts`,
`tests/trip.test.ts`). Each drive is priced exactly as it would be booked alone. Phase 4
is operating at volume: driver bases as data, a margin line on admin quotes, uptime alerts. `npm test` now passes end to end — it had been stopping at the fifth of
forty-five suites for weeks, so keep it green: a red suite hides every suite after it.
The public booking form requires a mobile number and an email (card checkout needs both);
operator-written quotes still need only one channel.

*10 November 2026 — the admin "crash when making a quote", found and fixed.* The Vercel
error log had the answer: `Task timed out after 300 seconds` on `/admin/quotes/new`, and
on `/admin/bookings` seven different reads all logging "did not answer within 6000ms" in
the same second. One mechanism: Supabase's pooler hands out a connection that never
answers; the read deadline fires but nothing in postgres.js cancels the query, so the one
socket an instance is allowed (`max: 1`) stays busy; every later query queues behind it,
reads die at their deadlines, and writes — which had none — hang until the platform kills
the function. The instance stayed poisoned for the socket's half-hour lifetime.
Reproduced locally with a proxy that black-holes one connection: before, the request after
the stall took 12 seconds and a save never returned; after, 85 milliseconds and the save
answers. Fixed in `lib/deadline.ts` + `db/index.ts` (a deadline retires the pool),
deadlines on the itinerary and charter saves, `maxDuration = 30` on every admin page and
the public quote page, request-scoped `cache()` on the catalogue and pricing reads, and the
404 page no longer queries the database on every render. `tests/stalled-connection.test.ts`
holds the line. Two more things that fell out: `db/manual/RUN-ME.sql` had `DO $` / `END $;`
(not `$$`) so it failed at line 229 on any database and skipped everything after it; and
the builder could save a price computed for a different trip (change a stop after pricing,
the stale total was carried into "agreed total"). It now puts the price away and disables
Create until the itinerary is priced again.

*Same day, the actual root cause, from a wire-level trace in production.* The retire-on-deadline
above is right but it was treating the symptom. With the fix live, the same three reads on
`/admin/bookings` still died on every request while the reads around them answered in 660ms.
A `debug` hook on postgres.js showed why: **four statements written to one socket in the same
millisecond, and none of them ever answered**. postgres.js pipelines onto a busy connection
(`max_pipeline`, default 100), and Supabase's transaction-mode pooler goes silent when several
statements arrive together. One at a time always answers. `max: 1`, set in October to spare
the pooler, forced every page's parallel reads onto one socket and made it worse. The fix is
`max_pipeline: 1` with `max: 6` in `db/index.ts`; `tests/pool.test.ts` holds it. **Never
pipeline through the transaction pooler** — a future "why do we open six connections" should
read this paragraph before touching `max`.
