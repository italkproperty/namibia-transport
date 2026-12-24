import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { and, desc, eq } from "drizzle-orm";

import { AdminShell } from "@/components/admin/shell";
import { getDb, isDatabaseConfigured } from "@/db";
import { charterQuoteVersions, charterQuotes } from "@/db/schema";
import { READ_DEADLINE_MS, withDeadline } from "@/lib/deadline";
import { formatDate } from "@/lib/format";
import { formatNad } from "@/lib/money";
import { IssueCharterQuoteForm } from "@/components/admin/issue-charter-quote-form";
import { ReviseCharterPriceForm } from "@/components/admin/revise-charter-price-form";
import { readQuoteEconomics } from "@/lib/charter/approval";
import { CharterRouteMap } from "@/components/charter/charter-route-map";
import { ConfirmCharterTransferButton } from "@/components/invoices/invoice-controls";
import { invoiceLinkForCharter } from "@/lib/invoices/issue";
import { charterQuotePayments } from "@/db/schema";

export const metadata: Metadata = {
  title: "Charter quote detail",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";
/** Fail inside half a minute, not at the platform's five: a page that has
 *  not answered by then is stuck behind a dead connection, and the
 *  operator needs an error they can act on, not a 504 later. */
export const maxDuration = 30;

type StopSnapshot = { label?: string; coordinates?: { lat?: number; lng?: number } };
type QuoteSnapshot = {
  schemaVersion?: number;
  request?: {
    positioningKm?: number;
    localKm?: number;
    driverDays?: number;
    driverDailyRate?: number;
    accommodationNights?: number;
    accommodationRate?: number;
    parkFees?: number;
    otherCosts?: number;
  };
  route?: { totalDistanceKm?: number; totalDurationMinutes?: number; geometry?: string | null; legs?: { distanceKm?: number; durationMinutes?: number }[] };
  vehicle?: { name?: string };
  settings?: { targetContributionMargin?: number; paymentFeeRate?: number };
  result?: {
    finalPrice?: number;
    belowTargetMargin?: boolean;
    costs?: {
      fuelCost?: number;
      nonFuelRunningCost?: number;
      expectedCost?: number;
      itemisedCosts?: { id?: string; label?: string; amount?: number; unit?: string }[];
      excludedIncludedElsewhere?: { id?: string; label?: string }[];
    };
    suggested?: { suggestedPrice?: number; contribution?: number; contributionMargin?: number };
    actual?: { contribution?: number; contributionMargin?: number };
  };
  requiresMarginReview?: boolean;
  customer?: { name?: string; email?: string | null; whatsapp?: string | null };
  changeReason?: string | null;
  customerBrief?: {
    summary?: string;
    requestedStartDate?: string | null;
    requestedEndDate?: string | null;
    itineraryStartDate?: string | null;
    passengers?: number | null;
    customerBudget?: string | null;
    priceAgreed?: string | null;
    itinerary?: { dayOrDate?: string | null; from?: string | null; to?: string | null; details?: string | null; nights?: number | null }[];
    inclusionsRequested?: string[];
    preferences?: string[];
    unresolvedQuestions?: string[];
    dateConflicts?: string[];
  } | null;
  calculatedAt?: string;
};

function readObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function amount(value: unknown): string {
  const number = Number(value);
  return Number.isFinite(number) ? formatNad(number) : "—";
}

function minutes(value: unknown): string {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) return "—";
  const hours = Math.floor(number / 60);
  const mins = Math.round(number % 60);
  return hours ? `${hours}h ${mins}m` : `${mins}m`;
}

export default async function CharterQuoteDraftDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) notFound();
  if (!isDatabaseConfigured()) {
    return <AdminShell active="/admin/quotes"><p className="rounded-lg border p-4 text-sm">The database is not configured on this deployment.</p></AdminShell>;
  }

  let quote: typeof charterQuotes.$inferSelect | undefined;
  let versions: (typeof charterQuoteVersions.$inferSelect)[] = [];
  try {
    const db = getDb();
    [quote] = await withDeadline("charter quote detail", READ_DEADLINE_MS, () =>
      db.select().from(charterQuotes).where(eq(charterQuotes.id, id)).limit(1),
    );
    if (quote) {
      versions = await withDeadline("charter quote versions", READ_DEADLINE_MS, () =>
        db.select().from(charterQuoteVersions)
          .where(eq(charterQuoteVersions.quoteId, id))
          .orderBy(desc(charterQuoteVersions.version)),
      );
    }
  } catch (error) {
    console.error("[charter-quotes] detail unavailable", error);
    return (
      <AdminShell active="/admin/quotes">
        <div role="alert" className="rounded-lg border border-amber-400/50 bg-amber-50 p-4 text-sm text-amber-950">
          Quote details could not be loaded. Confirm the charter quote tables have been created in Supabase, then reload this page.
        </div>
      </AdminShell>
    );
  }

  if (!quote) notFound();

  const itinerary = readObject(quote.itinerarySnapshot);
  const stops = Array.isArray(itinerary.stops) ? itinerary.stops as StopSnapshot[] : [];
  const costSnapshot = readObject(quote.costSnapshot);
  const pricingSnapshot = readObject(quote.pricingSnapshot);
  const snapshot = versions[0]?.snapshot as QuoteSnapshot | undefined;
  const route = snapshot?.route ?? readObject(itinerary.route) as QuoteSnapshot["route"];
  const costBreakdown = readObject(snapshot?.result?.costs ?? costSnapshot.costs);
  const itemisedCosts = Array.isArray(costBreakdown.itemisedCosts)
    ? costBreakdown.itemisedCosts as { id?: string; label?: string; amount?: number; unit?: string }[]
    : [];
  const profile = readObject(costSnapshot.vehicleCostProfile);
  const settings = readObject(pricingSnapshot.settings);
  const suggested = readObject(pricingSnapshot.suggested);
  // One reading of the saved version decides everything below: what the quote
  // earns, and what issuing it will ask of the operator.
  const economics = readQuoteEconomics(snapshot);
  const requiresMarginReview = economics !== null && economics.level !== "normal";
  const lossMaking = economics?.level === "loss";
  const rawCustomerBrief = snapshot?.customerBrief ?? itinerary.customerBrief;
  const customerBrief = rawCustomerBrief && typeof rawCustomerBrief === "object" && !Array.isArray(rawCustomerBrief)
    ? rawCustomerBrief as NonNullable<QuoteSnapshot["customerBrief"]>
    : null;
  const briefList = (value: unknown) => Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && item.trim().length > 0) : [];

  const configuredSiteUrl = process.env.NEXT_PUBLIC_SITE_URL?.trim() || "https://www.namibiatransport.com";
  const siteOrigin = process.env.VERCEL_ENV !== "production" && process.env.VERCEL_URL?.trim()
    ? "https://" + process.env.VERCEL_URL.trim()
    : configuredSiteUrl.endsWith("/") ? configuredSiteUrl.slice(0, -1) : configuredSiteUrl;
  const existingCustomerUrl = quote.publicToken && quote.status === "sent" && quote.validUntil && quote.validUntil.getTime() > Date.now()
    ? siteOrigin + "/q/" + quote.publicToken
    : null;

  // Money and paper. Read softly: a missing ledger table must not take the
  // draft page down, it just means nothing can be recorded yet.
  let paidPayment: { provider: string; paidAt: Date | null } | undefined;
  try {
    [paidPayment] = await withDeadline("charter payment state", READ_DEADLINE_MS, () =>
      getDb()
        .select({ provider: charterQuotePayments.provider, paidAt: charterQuotePayments.paidAt })
        .from(charterQuotePayments)
        .where(and(eq(charterQuotePayments.quoteId, quote.id), eq(charterQuotePayments.status, "paid")))
        .orderBy(desc(charterQuotePayments.paidAt))
        .limit(1),
    );
  } catch (error) {
    console.error("[charter] payment ledger unavailable on the draft page", error);
  }
  const invoiceLink = paidPayment ? await invoiceLinkForCharter(quote.id) : null;

  return (
    <AdminShell active="/admin/quotes">
      <div className="space-y-6">
        <div>
          <Link href="/admin/quotes/charter/drafts" className="text-xs text-muted-foreground hover:underline">← All charter drafts</Link>
          <div className="mt-3 flex flex-wrap items-start justify-between gap-3">
            <div>
              <h1 className="text-xl font-semibold">{quote.quoteNumber}</h1>
              <p className="mt-1 text-sm text-muted-foreground">Created {formatDate(quote.createdAt)} · Version {quote.currentVersion}</p>
            </div>
            <span className="rounded-full border px-3 py-1 text-sm capitalize">{quote.status}</span>
          </div>
        </div>

        <section className="grid gap-4 md:grid-cols-2">
          <div className="rounded-xl border bg-card p-4">
            <h2 className="font-semibold">Customer</h2>
            <dl className="mt-3 space-y-2 text-sm">
              <div><dt className="text-muted-foreground">Name / organisation</dt><dd>{quote.customerName}</dd></div>
              <div><dt className="text-muted-foreground">Email</dt><dd>{quote.customerEmail || "—"}</dd></div>
              <div><dt className="text-muted-foreground">WhatsApp</dt><dd>{quote.customerWhatsapp || "—"}</dd></div>
            </dl>
          </div>
          <div className="rounded-xl border bg-card p-4">
            <h2 className="font-semibold">Quote summary</h2>
            <p className="mt-2 text-2xl font-semibold tabular-nums">{formatNad(quote.total)}</p>
            <p className="text-xs text-muted-foreground">{quote.currency} · Version {quote.currentVersion}</p>
            {economics && (
              <dl className="mt-3 space-y-1 text-sm">
                <div className="flex justify-between gap-3"><dt className="text-muted-foreground">Recorded cost</dt><dd className="tabular-nums">{formatNad(economics.expectedCost.toFixed(2))}</dd></div>
                <div className="flex justify-between gap-3"><dt className="text-muted-foreground">Card fee ({(economics.paymentFeeRate * 100).toFixed(1)}%)</dt><dd className="tabular-nums">{formatNad(economics.paymentFee.toFixed(2))}</dd></div>
                <div className="flex justify-between gap-3 font-medium"><dt>You keep, paid by card</dt><dd className="tabular-nums">{formatNad(economics.contribution.toFixed(2))} · {(economics.contributionMargin * 100).toFixed(1)}%</dd></div>
                <div className="flex justify-between gap-3"><dt className="text-muted-foreground">You keep, paid by bank transfer</dt><dd className="tabular-nums">{formatNad(economics.contributionWithoutFee.toFixed(2))}</dd></div>
              </dl>
            )}
            {economics?.level === "below-target" && <p className="mt-3 rounded-md border border-amber-400/50 bg-amber-50 p-3 text-sm text-amber-950">Below your target margin of {(economics.targetContributionMargin * 100).toFixed(0)}%. You can still issue it, with a reason.</p>}
            {economics?.level === "loss" && <p className="mt-3 rounded-md border border-amber-400/50 bg-amber-50 p-3 text-sm text-amber-950">On the recorded costs this quote loses money if paid by card. You can still issue it, with a reason and a confirmation. If the costs are wrong, use the edit button below.</p>}
            {!economics && <p className="mt-3 rounded-md border border-amber-400/50 bg-amber-50 p-3 text-sm text-amber-950">This version was saved without a price and cost that can be checked. Set the customer price below to create a version that can be issued.</p>}
            <p className="mt-3 text-xs text-muted-foreground">{quote.status === "sent" ? "A customer quote link has been issued. This status does not confirm that the link was delivered by email or WhatsApp." : quote.status === "approved" ? "This quote has been approved but a customer link has not been issued." : "This is a private saved draft. It has not been approved or issued to the customer."}</p>
          </div>
        </section>

        <section className="rounded-xl border bg-card p-4">
          <h2 className="font-semibold">Customer itinerary</h2>
          {stops.length >= 2 && (
            <CharterRouteMap
              className="mt-4"
              stops={stops}
              geometry={typeof route?.geometry === "string" ? route.geometry : null}
            />
          )}
          {stops.length ? (
            <ol className="mt-4 space-y-3">
              {stops.map((stop, index) => (
                <li key={`${index}-${stop.label ?? "stop"}`} className="flex gap-3">
                  <span className="flex size-7 shrink-0 items-center justify-center rounded-full border text-xs">{index + 1}</span>
                  <div><p className="text-sm font-medium">{stop.label || "Unnamed stop"}</p>
                    {stop.coordinates && <p className="text-xs text-muted-foreground">{stop.coordinates.lat}, {stop.coordinates.lng}</p>}
                  </div>
                </li>
              ))}
            </ol>
          ) : <p className="mt-2 text-sm text-muted-foreground">No stop labels were found in the saved snapshot.</p>}
          <div className="mt-4 grid gap-3 border-t pt-4 sm:grid-cols-3">
            <Metric label="Road distance" value={Number.isFinite(Number(route?.totalDistanceKm)) ? `${Number(route?.totalDistanceKm).toFixed(1)} km` : "—"} />
            <Metric label="Estimated driving time" value={minutes(route?.totalDurationMinutes)} />
            <Metric label="Vehicle class" value={snapshot?.vehicle?.name || String(profile.vehicleClassName ?? "Saved vehicle profile")} />
          </div>
        </section>

        {customerBrief && (
          <section className="rounded-xl border bg-card p-4">
            <h2 className="font-semibold">AI-extracted customer brief</h2>
            <p className="mt-1 text-sm text-muted-foreground">Saved with this draft for reference. This is extracted context, not independently verified customer terms.</p>
            {customerBrief.summary && <p className="mt-3 text-sm">{customerBrief.summary}</p>}
            <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <Metric label="Requested dates" value={[customerBrief.requestedStartDate, customerBrief.requestedEndDate].filter(Boolean).join(" to ") || "Not stated"} />
              <Metric label="Itinerary start date" value={customerBrief.itineraryStartDate || "Not stated"} />
              <Metric label="Passengers" value={customerBrief.passengers == null ? "Not stated" : String(customerBrief.passengers)} />
              <Metric label="Customer budget" value={customerBrief.customerBudget || "Not stated"} />
              <Metric label="Agreed price in conversation" value={customerBrief.priceAgreed || "Not confirmed"} />
            </div>
            {Array.isArray(customerBrief.itinerary) && customerBrief.itinerary.length > 0 && <div className="mt-4"><h3 className="text-sm font-semibold">Extracted route context</h3><ol className="mt-2 space-y-2">{customerBrief.itinerary.map((leg, index) => <li key={index} className="rounded-md border p-3 text-sm"><p className="font-medium">{leg.dayOrDate || `Leg ${index + 1}`}: {leg.from || "Origin not stated"} → {leg.to || "Destination not stated"}</p>{leg.details && <p className="mt-1 text-muted-foreground">{leg.details}</p>}{leg.nights != null && <p className="mt-1 text-xs text-muted-foreground">Nights: {leg.nights}</p>}</li>)}</ol></div>}
            {(["inclusionsRequested", "preferences", "dateConflicts", "unresolvedQuestions"] as const).map((key) => {
              const items = briefList(customerBrief?.[key]);
              if (!items.length) return null;
              const title = ({ inclusionsRequested: "Requested inclusions", preferences: "Preferences", dateConflicts: "Date conflicts to resolve", unresolvedQuestions: "Open questions" } as const)[key];
              return <div key={key} className="mt-4"><h3 className="text-sm font-semibold">{title}</h3><ul className="mt-1 list-disc space-y-1 pl-5 text-sm">{items.map((item, index) => <li key={index}>{item}</li>)}</ul></div>;
            })}
          </section>
        )}

        <section className="rounded-xl border bg-card p-4">
          <h2 className="font-semibold">Cost and pricing snapshot</h2>
          <p className="mt-1 text-sm text-muted-foreground">These are the assumptions captured when the draft was saved; changing current pricing settings does not rewrite this record.</p>
          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Metric label="Target contribution margin" value={Number.isFinite(Number(settings.targetContributionMargin ?? snapshot?.settings?.targetContributionMargin)) ? `${(Number(settings.targetContributionMargin ?? snapshot?.settings?.targetContributionMargin) * 100).toFixed(1)}%` : "—"} />
            <Metric label="Payment fee" value={Number.isFinite(Number(settings.paymentFeeRate ?? snapshot?.settings?.paymentFeeRate)) ? `${(Number(settings.paymentFeeRate ?? snapshot?.settings?.paymentFeeRate) * 100).toFixed(2)}%` : "—"} />
            <Metric label="Suggested price" value={amount(suggested.suggestedPrice ?? snapshot?.result?.suggested?.suggestedPrice)} />
            <Metric label="Final price" value={formatNad(quote.total)} />
          </div>
          <div className="mt-5 overflow-x-auto">
            <table className="w-full min-w-[30rem] text-sm">
              <thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="py-2 pr-3">Cost item</th><th className="py-2 text-right">Amount</th></tr></thead>
              <tbody>
                <tr className="border-b"><td className="py-2 pr-3">Fuel</td><td className="py-2 text-right tabular-nums">{amount(costBreakdown.fuelCost)}</td></tr>
                <tr className="border-b"><td className="py-2 pr-3">Non-fuel running cost</td><td className="py-2 text-right tabular-nums">{amount(costBreakdown.nonFuelRunningCost)}</td></tr>
                {itemisedCosts.map((cost, index) => (
                  <tr key={`${index}-${cost.label ?? "cost"}`} className="border-b last:border-0">
                    <td className="py-2 pr-3">{cost.label || `Cost item ${index + 1}`}</td>
                    <td className="py-2 text-right tabular-nums">{amount(cost.amount)}</td>
                  </tr>
                ))}
                <tr className="font-semibold"><td className="py-2 pr-3">Total expected operating cost</td><td className="py-2 text-right tabular-nums">{amount(costBreakdown.expectedCost)}</td></tr>
              </tbody>
            </table>
          </div>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <Metric label="Fuel type" value={String(profile.fuelType ?? "—")} />
            <Metric label="Fuel consumption" value={Number.isFinite(Number(profile.litresPer100Km)) ? `${profile.litresPer100Km} L/100 km` : "—"} />
            <Metric label="Fuel price" value={amount(profile.fuelPricePerLitre)} />
            <Metric label="Non-fuel running cost" value={amount(profile.nonFuelRunningCostPerKm)} />
          </div>
          {snapshot?.changeReason && <p className="mt-4 text-sm"><span className="text-muted-foreground">Internal note:</span> {snapshot.changeReason}</p>}
        </section>

        <section className="rounded-xl border bg-card p-4">
          <h2 className="font-semibold">Change this quote</h2>
          {(quote.status === "draft" || quote.status === "sent") && !paidPayment ? (
            <>
              <p className="mt-1 text-sm text-muted-foreground">The customer wants a different vehicle, another stop or different days? <strong>Edit</strong> changes this quote and keeps its number. <strong>Copy</strong> starts a separate quote with the same trip filled in and leaves this one as it is, so the customer can still choose either.</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Link href={`/admin/quotes/charter?edit=${quote.id}`} className="inline-flex rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90">Edit vehicle, stops or costs</Link>
                <Link href={`/admin/quotes/charter?copy=${quote.id}`} className="inline-flex rounded-md border px-4 py-2 text-sm font-medium hover:bg-muted">Copy as a new quote</Link>
              </div>
            </>
          ) : (
            <>
              <p className="mt-1 text-sm text-muted-foreground">This quote can no longer be changed. You can still start a separate quote with the same trip filled in.</p>
              <Link href={`/admin/quotes/charter?copy=${quote.id}`} className="mt-3 inline-flex rounded-md border px-4 py-2 text-sm font-medium hover:bg-muted">Copy as a new quote</Link>
            </>
          )}
        </section>

        {economics && (quote.status === "draft" || quote.status === "sent") && !paidPayment && (
          <ReviseCharterPriceForm
            quoteId={quote.id}
            currentPrice={economics.price}
            expectedCost={economics.expectedCost}
            paymentFeeRate={economics.paymentFeeRate}
            targetMargin={economics.targetContributionMargin}
            wasSent={quote.status === "sent"}
          />
        )}

        <IssueCharterQuoteForm
          quoteId={quote.id}
          existingUrl={existingCustomerUrl}
          requiresMarginReview={requiresMarginReview}
          lossMaking={lossMaking}
        />

        <section className="rounded-xl border bg-card p-4">
          <h2 className="font-semibold">Payment and invoice</h2>
          {paidPayment ? (
            <div className="mt-2 space-y-2 text-sm">
              <p>
                Paid{paidPayment.paidAt ? ` on ${formatDate(paidPayment.paidAt)}` : ""} by {paidPayment.provider === "bank_transfer" ? "bank transfer" : paidPayment.provider}.
              </p>
              {invoiceLink ? (
                <p>
                  Invoice{" "}
                  <a href={invoiceLink.url} target="_blank" rel="noopener noreferrer" className="font-medium underline underline-offset-4">{invoiceLink.invoiceNumber}</a>
                  <span className="text-muted-foreground"> · the customer sees the same link on their quote page</span>
                </p>
              ) : (
                <p className="text-muted-foreground">Paid, but no invoice is on file. Press the button to issue one.</p>
              )}
              {!invoiceLink && <ConfirmCharterTransferButton quoteId={quote.id} />}
            </div>
          ) : quote.status === "sent" ? (
            <div className="mt-2 space-y-3 text-sm">
              <p className="text-muted-foreground">When the transfer shows on the bank statement, record it here. That marks the quote paid for the customer, and issues and emails the invoice.</p>
              <ConfirmCharterTransferButton quoteId={quote.id} />
            </div>
          ) : (
            <p className="mt-2 text-sm text-muted-foreground">A payment can be recorded once the quote has been issued to the customer.</p>
          )}
        </section>

        <section className="rounded-xl border bg-card p-4">
          <h2 className="font-semibold">Version history</h2>
          <p className="mt-1 text-sm text-muted-foreground">Each entry records the snapshot saved for that version. Versions are not editable here.</p>
          {versions.length === 0 ? <p className="mt-3 text-sm text-muted-foreground">No version records found.</p> : (
            <div className="mt-4 space-y-3">
              {versions.map((version) => {
                const versionSnapshot = readObject(version.snapshot);
                return (
                  <div key={version.id} className="rounded-lg border p-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div><p className="font-medium">Version {version.version}</p><p className="text-xs text-muted-foreground">{formatDate(version.createdAt)} · {version.actor}</p></div>
                      <div className="text-right"><p className="font-semibold tabular-nums">{formatNad(version.total)}</p><p className="text-xs capitalize text-muted-foreground">{version.status}</p></div>
                    </div>
                    {version.changeReason && <p className="mt-2 text-sm">{version.changeReason}</p>}
                    <details className="mt-3">
                      <summary className="cursor-pointer text-xs text-muted-foreground">Inspect saved snapshot data</summary>
                      <pre className="mt-2 max-h-96 overflow-auto rounded-md bg-muted p-3 text-xs whitespace-pre-wrap break-words">{JSON.stringify(versionSnapshot, null, 2)}</pre>
                    </details>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </AdminShell>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return <div className="rounded-lg bg-muted/40 p-3"><p className="text-xs text-muted-foreground">{label}</p><p className="mt-1 text-sm font-medium">{value}</p></div>;
}
