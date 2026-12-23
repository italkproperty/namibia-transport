import type { Metadata } from "next";
import Link from "next/link";

import { AdminShell } from "@/components/admin/shell";
import { QuoteStatusSelect } from "@/components/admin/quote-status-select";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  QUOTE_SERVICES,
  type QuoteService,
} from "@/lib/corporate/quote-pricing";
import { listCharterQuoteRows, listOpenTripQuotes } from "@/lib/admin/quote-hub";
import { listCorporateQuotes } from "@/lib/corporate/quote-queries";
import { formatDate } from "@/lib/format";
import { formatNad } from "@/lib/money";

export const metadata: Metadata = {
  title: "Corporate quotes",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";
/** Fail inside half a minute, not at the platform's five: a page that has
 *  not answered by then is stuck behind a dead connection, and the
 *  operator needs an error they can act on, not a 504 later. */
export const maxDuration = 30;

export default async function AdminQuotesPage() {
  // Three reads, each one statement: inside the pool's six sockets.
  const [quotes, trips, charters] = await Promise.all([
    listCorporateQuotes(),
    listOpenTripQuotes(),
    listCharterQuoteRows(),
  ]);

  const pipelineValue = quotes
    .filter((q) => !["rejected", "expired"].includes(q.status))
    .reduce((sum, q) => sum + Number(q.total), 0);
  const acceptedValue = quotes
    .filter((q) => ["accepted", "fulfilled"].includes(q.status))
    .reduce((sum, q) => sum + Number(q.total), 0);

  return (
    <AdminShell active="/admin/quotes">
      <div className="space-y-8">
        <div>
          <h1 className="text-xl">Quotes</h1>
          <p className="text-muted-foreground mt-1 max-w-2xl text-sm text-pretty">
            Start a quote, and see every quote that is out and not paid yet,
            whichever tool wrote it.
          </p>
        </div>

        <div className="grid gap-3 md:grid-cols-3">
          <Door
            href="/admin/quotes/new"
            title="Transfer or trip"
            body="One drive or several, between towns, airports and verified lodges. Paste the conversation and it is read for you. The customer pays at one link."
            cta="Quote a transfer"
          />
          <Door
            href="/admin/quotes/charter"
            title="Charter with a driver"
            body="A vehicle and driver that stay with the group for days. Costed from hire, fuel, driver and extras, with your margin shown before you send."
            cta="Plan a charter"
          />
          <Door
            href="/corporate"
            title="Company account"
            body="Recurring staff or crew transport priced from the corporate rate card. This is the form a company fills in on the site; you can fill it in for them."
            cta="Open the corporate form"
          />
        </div>

        <section>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-base font-semibold">Trips quoted, not paid yet</h2>
            <Link href="/admin/bookings" className="text-sm underline">All bookings</Link>
          </div>
          {!trips.ok ? (
            <p className="text-destructive mt-2 text-sm">This list did not load. Reload to try again.</p>
          ) : trips.rows.length === 0 ? (
            <p className="text-muted-foreground mt-2 text-sm">Nothing waiting for payment in the last 45 days.</p>
          ) : (
            <div className="bg-card mt-2 overflow-x-auto rounded-xl border">
              <table className="w-full min-w-[620px] text-left text-sm">
                <thead className="bg-muted/50 text-xs">
                  <tr>
                    <th className="p-2 font-medium">Reference</th>
                    <th className="p-2 font-medium">Customer</th>
                    <th className="p-2 font-medium">Trip</th>
                    <th className="p-2 font-medium">Travel</th>
                    <th className="p-2 text-right font-medium">Total</th>
                    <th className="p-2 font-medium">Customer link</th>
                  </tr>
                </thead>
                <tbody>
                  {trips.rows.map((row) => (
                    <tr key={row.ref} className="border-t align-top">
                      <td className="p-2">
                        <Link href={`/admin/bookings?q=${encodeURIComponent(row.ref)}`} className="font-mono text-xs underline">
                          {row.ref}
                        </Link>
                      </td>
                      <td className="p-2">{row.customerName ?? "—"}</td>
                      <td className="p-2">
                        {row.firstLeg}
                        {row.legs > 1 && <span className="text-muted-foreground"> + {row.legs - 1} more</span>}
                      </td>
                      <td className="text-muted-foreground p-2 whitespace-nowrap">{row.travelAt ? formatDate(row.travelAt) : "—"}</td>
                      <td className="p-2 text-right tabular-nums">{formatNad(row.total)}</td>
                      <td className="p-2">
                        <Link
                          href={row.isGroup ? `/quote/${encodeURIComponent(row.ref)}` : `/booking/${encodeURIComponent(row.ref)}`}
                          className="underline"
                        >
                          Open
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-base font-semibold">Charter quotes</h2>
            <Link href="/admin/quotes/charter/drafts" className="text-sm underline">All charter quotes</Link>
          </div>
          {!charters.ok ? (
            <p className="text-destructive mt-2 text-sm">This list did not load. Reload to try again.</p>
          ) : charters.rows.length === 0 ? (
            <p className="text-muted-foreground mt-2 text-sm">No charter quotes yet.</p>
          ) : (
            <div className="bg-card mt-2 overflow-x-auto rounded-xl border">
              <table className="w-full min-w-[560px] text-left text-sm">
                <thead className="bg-muted/50 text-xs">
                  <tr>
                    <th className="p-2 font-medium">Quote</th>
                    <th className="p-2 font-medium">Customer</th>
                    <th className="p-2 font-medium">Created</th>
                    <th className="p-2 font-medium">Status</th>
                    <th className="p-2 text-right font-medium">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {charters.rows.map((row) => (
                    <tr key={row.id} className="border-t">
                      <td className="p-2">
                        <Link href={`/admin/quotes/charter/drafts/${row.id}`} className="font-mono text-xs underline">
                          {row.quoteNumber}
                        </Link>
                      </td>
                      <td className="p-2">{row.customerName}</td>
                      <td className="text-muted-foreground p-2 whitespace-nowrap">{formatDate(row.createdAt)}</td>
                      <td className="p-2">
                        <Badge variant={row.status === "paid" ? "default" : "secondary"}>{row.status}</Badge>
                      </td>
                      <td className="p-2 text-right tabular-nums">{formatNad(row.total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <h2 className="text-base font-semibold">Corporate quotations</h2>

        <div className="grid gap-4 sm:grid-cols-3">
          <Stat label="Quotes issued" value={String(quotes.length)} />
          <Stat label="Open pipeline value" value={formatNad(pipelineValue)} />
          <Stat label="Accepted value" value={formatNad(acceptedValue)} />
        </div>

        {quotes.length === 0 ? (
          <p className="text-muted-foreground rounded-xl border border-dashed p-10 text-center text-sm">
            No quotations yet.
          </p>
        ) : (
          <div className="bg-card rounded-xl border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Quote</TableHead>
                  <TableHead>Date</TableHead>
                  <TableHead>Company</TableHead>
                  <TableHead>Industry</TableHead>
                  <TableHead>Contact</TableHead>
                  <TableHead>Services</TableHead>
                  <TableHead>Pax</TableHead>
                  <TableHead>Trips</TableHead>
                  <TableHead>Total</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead>Valid until</TableHead>
                  <TableHead>Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {quotes.map((quote) => (
                  <TableRow key={quote.id}>
                    <TableCell className="font-medium">
                      <Link
                        href={`/corporate/quotes/${quote.quoteNumber}`}
                        className="hover:underline"
                      >
                        {quote.quoteNumber}
                      </Link>
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {formatDate(quote.createdAt)}
                    </TableCell>
                    <TableCell className="max-w-44 truncate">
                      {quote.companyName}
                    </TableCell>
                    <TableCell className="text-muted-foreground max-w-32 truncate">
                      {quote.industry ?? "—"}
                    </TableCell>
                    <TableCell className="max-w-36 truncate">
                      {quote.contactName}
                    </TableCell>
                    <TableCell className="text-muted-foreground max-w-48 truncate">
                      {(quote.services as QuoteService[])
                        .map((service) => QUOTE_SERVICES[service] ?? service)
                        .join(", ")}
                    </TableCell>
                    <TableCell className="tabular">
                      {quote.passengers ?? "—"}
                    </TableCell>
                    <TableCell className="tabular">{quote.tripsCount}</TableCell>
                    <TableCell className="tabular text-brand font-semibold">
                      {formatNad(quote.total)}
                    </TableCell>
                    <TableCell>
                      <Badge variant={quote.isEstimate ? "warning" : "success"}>
                        {quote.isEstimate ? "Estimate" : "Fixed"}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {quote.validUntil ? formatDate(quote.validUntil) : "—"}
                    </TableCell>
                    <TableCell>
                      <QuoteStatusSelect
                        quoteId={quote.id}
                        status={quote.status}
                      />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}

        <p className="text-muted-foreground text-xs">
          Showing up to 500 quotes, newest first. Line items are on each
          quote&rsquo;s public page (linked from the quote number).
        </p>
      </div>
    </AdminShell>
  );
}

function Door({ href, title, body, cta }: { href: string; title: string; body: string; cta: string }) {
  return (
    <div className="bg-card flex flex-col rounded-xl border p-4">
      <h2 className="text-sm font-semibold">{title}</h2>
      <p className="text-muted-foreground mt-1 flex-1 text-sm leading-snug">{body}</p>
      <Button asChild size="sm" className="press mt-3 self-start">
        <Link href={href}>{cta}</Link>
      </Button>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="bg-card rounded-xl border p-4">
      <p className="text-muted-foreground text-xs font-medium tracking-wider uppercase">
        {label}
      </p>
      <p className="tabular mt-1 text-2xl font-semibold tracking-tight">
        {value}
      </p>
    </div>
  );
}
