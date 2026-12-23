import type { Metadata } from "next";
import Link from "next/link";

import { ReadEnquiriesButton } from "@/components/admin/demand-read-button";
import { AdminShell } from "@/components/admin/shell";
import { summariseDemand, type Count, type DemandSummary } from "@/lib/demand/aggregate";
import { countryName } from "@/lib/demand/phone-country";
import { loadDemand } from "@/lib/demand/record";
import { formatDateTime } from "@/lib/format";
import { ensureVerifiedPlaces } from "@/lib/places/queries";

export const metadata: Metadata = {
  title: "Demand",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";
/** The "read new enquiries" action runs under this budget and calls a model
 *  once per email. */
export const maxDuration = 120;

const PERIODS = [30, 90, 365] as const;

/**
 * What people ask for, and what was quoted or booked.
 *
 * Two halves kept apart on purpose. "Asked" is every emailed enquiry, read
 * into a record whether or not we could serve it — the half that should steer
 * which vehicle to buy next. "Quoted or booked" is the bookings table — the
 * half that includes WhatsApp, because every quote made there lands in it.
 * Adding them together would count an emailed enquiry that became a booking
 * twice.
 *
 * Every gap is stated as a number beside the figure it weakens, rather than a
 * clean chart drawn over it.
 */
export default async function DemandPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const requested = Number((await searchParams).days);
  const days = PERIODS.includes(requested as (typeof PERIODS)[number]) ? requested : 90;
  // So a verified lodge counts under its own name.
  await ensureVerifiedPlaces();
  const data = await loadDemand(days);
  const asked = data.ok ? summariseDemand(data.asked, days) : null;
  const sold = data.ok ? summariseDemand(data.sold, days) : null;

  return (
    <AdminShell active="/admin/demand">
      <div className="mx-auto max-w-5xl space-y-8">
        <div>
          <h1 className="text-xl font-semibold">Demand</h1>
          <p className="text-muted-foreground mt-1 max-w-2xl text-sm leading-snug">
            What travellers ask for, read from the enquiry emails in the
            inbox, beside what was quoted or booked. Use it to decide which
            vehicle to add next and which places to verify.
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <ReadEnquiriesButton />
          <nav aria-label="Period" className="flex gap-3 text-sm">
            {PERIODS.map((period) => (
              <Link
                key={period}
                href={`/admin/demand?days=${period}`}
                className={period === days ? "font-semibold underline" : "text-muted-foreground underline"}
              >
                {period === 365 ? "12 months" : `${period} days`}
              </Link>
            ))}
          </nav>
        </div>

        {!data.ok && (
          <div className="border-warning/40 bg-warning/10 rounded-lg border p-4 text-sm">
            {data.needsMigration ? (
              <>
                <p className="font-semibold">The demand table is missing or out of date</p>
                <p className="mt-1">
                  Run the demand block at the bottom of <code>db/manual/RUN-ME.sql</code> in the
                  Supabase SQL editor, then reload.
                </p>
              </>
            ) : (
              <p>The demand record did not load. Reload to try again.</p>
            )}
          </div>
        )}

        {asked && (
          <Half
            title="Asked for by email"
            blurb={`${asked.total} ${asked.total === 1 ? "enquiry" : "enquiries"} in the last ${days} days, about ${asked.perWeek} a week. ${asked.repeatSenders} ${asked.repeatSenders === 1 ? "sender" : "senders"} wrote more than once.`}
            summary={asked}
            vehicleHeading="Vehicle named in the email"
            vehicleGap={(n) => `${n} did not name a vehicle.`}
            showUnplaced
          />
        )}

        {sold && (
          <Half
            title="Quoted or booked"
            blurb={`${sold.total} ${sold.total === 1 ? "drive" : "drives"} on quotes and bookings created in the last ${days} days, cancelled ones left out. This includes WhatsApp enquiries you quoted. A trip with several drives counts once per drive.`}
            summary={sold}
            vehicleHeading="Vehicle on the quote"
            vehicleGap={(n) => `${n} in a vehicle class this page does not group.`}
          />
        )}

        {data.ok && data.recent.length > 0 && (
          <section>
            <h2 className="text-base font-semibold">Latest enquiries recorded</h2>
            <div className="mt-2 overflow-x-auto rounded-xl border">
              <table className="w-full min-w-[640px] text-left text-sm">
                <thead className="bg-muted/50 text-xs">
                  <tr>
                    <th className="p-2 font-medium">Received</th>
                    <th className="p-2 font-medium">From</th>
                    <th className="p-2 font-medium">Country</th>
                    <th className="p-2 font-medium">People</th>
                    <th className="p-2 font-medium">Places, in order</th>
                  </tr>
                </thead>
                <tbody>
                  {data.recent.map((row) => (
                    <tr key={row.id} className="border-t align-top">
                      <td className="p-2 whitespace-nowrap">{formatDateTime(row.receivedAt)}</td>
                      <td className="p-2">{row.customerName ?? row.fromEmail}</td>
                      <td className="p-2">
                        {row.country ? countryName(row.country) : "—"}
                        {row.countryBasis === "email_domain" && (
                          <span className="text-muted-foreground block text-xs">from email address</span>
                        )}
                      </td>
                      <td className="p-2 tabular-nums">{row.passengers ?? "—"}</td>
                      <td className="p-2">{(row.stops ?? []).join(" → ") || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </div>
    </AdminShell>
  );
}

function Half({
  title,
  blurb,
  summary,
  vehicleHeading,
  vehicleGap,
  showUnplaced = false,
}: {
  title: string;
  blurb: string;
  summary: DemandSummary;
  vehicleHeading: string;
  vehicleGap: (count: number) => string;
  showUnplaced?: boolean;
}) {
  return (
    <section className="space-y-3">
      <div>
        <h2 className="text-base font-semibold">{title}</h2>
        <p className="text-muted-foreground mt-0.5 max-w-3xl text-sm">{blurb}</p>
      </div>
      {summary.total === 0 ? (
        <p className="text-muted-foreground text-sm">Nothing recorded in this period yet.</p>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          <Bars heading="Places wanted" rows={summary.destinations} note="Each place counted once per enquiry." />
          <Bars heading="Drives wanted" rows={summary.routes} note="Each direction counted once per enquiry. Distance is by road." />
          <Bars
            heading="Group size"
            rows={summary.groupSizes}
            note={summary.groupSizeUnknown > 0 ? `${summary.groupSizeUnknown} did not give a number.` : undefined}
          />
          <Bars
            heading={vehicleHeading}
            rows={summary.vehiclesRequested}
            note={summary.vehicleUnstated > 0 ? vehicleGap(summary.vehicleUnstated) : undefined}
          />
          <Bars
            heading="Country, from the phone number"
            rows={summary.countriesByPhone}
            note={`${summary.countryUnknown + summary.countriesByEmail.reduce((sum, row) => sum + row.count, 0)} gave no number in international form.`}
          />
          {summary.countriesByEmail.length > 0 && (
            <Bars
              heading="Country, from the email address only"
              rows={summary.countriesByEmail}
              note="A weaker sign: it says where the mailbox is registered. Shown apart from the phone figures."
            />
          )}
          {summary.senderTypes.length > 0 && (
            <Bars
              heading="Who is asking"
              rows={summary.senderTypes}
              note={summary.senderTypeUnknown > 0 ? `${summary.senderTypeUnknown} could not be told apart.` : undefined}
            />
          )}
          {summary.organisations.length > 0 && (
            <Bars
              heading="Businesses that asked"
              rows={summary.organisations}
              note="By the name in the email. One that asks repeatedly is an account worth a rate card."
            />
          )}
          <Bars heading="Kind of trip" rows={summary.tripKinds} />
          <Bars heading="Month of travel" rows={summary.travelMonths} keepOrder />
          <Bars heading="Per week, by Monday" rows={summary.weekly} keepOrder />
          {showUnplaced && summary.unplaced.length > 0 && (
            <Bars
              heading="Asked for, not on the road model"
              rows={summary.unplaced}
              note="Named in enquiries but not matched to a town or verified place. The ones that repeat are worth adding in Places."
            />
          )}
        </div>
      )}
    </section>
  );
}

function Bars({ heading, rows, note, keepOrder = false }: { heading: string; rows: Count[]; note?: string; keepOrder?: boolean }) {
  const max = Math.max(1, ...rows.map((row) => row.count));
  const shown = keepOrder ? rows : rows.filter((row) => row.count > 0 || rows.length <= 4);
  return (
    <div className="bg-card rounded-xl border p-4">
      <h3 className="text-sm font-semibold">{heading}</h3>
      {shown.length === 0 ? (
        <p className="text-muted-foreground mt-2 text-sm">None recorded.</p>
      ) : (
        <ul className="mt-2 grid gap-1.5">
          {shown.map((row) => (
            <li key={row.label} className="text-sm">
              <div className="flex items-baseline justify-between gap-3">
                <span className="min-w-0 break-words">
                  {row.label}
                  {row.detail && <span className="text-muted-foreground ml-2 text-xs">{row.detail}</span>}
                </span>
                <span className="font-medium tabular-nums">{row.count}</span>
              </div>
              <div className="bg-muted mt-0.5 h-1.5 rounded-full" aria-hidden>
                <div className="bg-primary h-1.5 rounded-full" style={{ width: `${(row.count / max) * 100}%` }} />
              </div>
            </li>
          ))}
        </ul>
      )}
      {note && <p className="text-muted-foreground mt-2 text-xs leading-snug">{note}</p>}
    </div>
  );
}
