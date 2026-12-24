import "server-only";

import { and, desc, eq, gt } from "drizzle-orm";

import type { getDb } from "@/db";
import { charterQuotePayments, charterQuoteVersions, charterQuotes } from "@/db/schema";
import { linkSurvivesEdit } from "@/lib/charter/edit";

type Db = ReturnType<typeof getDb>;

export type CharterEditInput = {
  id: string;
  customerName: string;
  customerEmail: string | null;
  customerWhatsapp: string | null;
  vehicleClassId: string;
  itinerarySnapshot: Record<string, unknown>;
  costSnapshot: Record<string, unknown>;
  pricingSnapshot: Record<string, unknown>;
  /** The whole version snapshot, as a new draft would record it. */
  snapshot: Record<string, unknown>;
  total: string;
  belowTargetMargin: boolean;
  changeReason: string;
};

export type CharterEditResult =
  | { ok: true; quoteNumber: string; version: number; linkKept: boolean; wasSent: boolean }
  | { ok: false; message: string };

/**
 * Why a quote cannot be changed right now, or null when it can.
 *
 * Shared by the full edit and the price-only change: both alter what the
 * customer owes. A card page opened at the old price stays payable for half
 * an hour, and a payment made on it would be recorded as the whole trip, so
 * nothing changes underneath an open one.
 */
export async function charterChangeBlocked(
  tx: Pick<Db, "select">,
  quote: { id: string; status: string },
  now: Date,
): Promise<string | null> {
  if (quote.status !== "draft" && quote.status !== "sent") {
    return `This quote is ${quote.status}, so it can no longer be changed.`;
  }
  const [paid] = await tx.select({ id: charterQuotePayments.id }).from(charterQuotePayments)
    .where(and(eq(charterQuotePayments.quoteId, quote.id), eq(charterQuotePayments.status, "paid"))).limit(1);
  if (paid) return "Money has been received against this quote, so it can no longer be changed.";
  const [open] = await tx.select({ expiresAt: charterQuotePayments.expiresAt }).from(charterQuotePayments)
    .where(and(
      eq(charterQuotePayments.quoteId, quote.id),
      eq(charterQuotePayments.status, "pending"),
      gt(charterQuotePayments.expiresAt, now),
    )).limit(1);
  if (open?.expiresAt) {
    const until = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Windhoek" }).format(open.expiresAt);
    return `The customer has the card payment page open at the current price. It closes at ${until}; change the quote after that, or once they have paid.`;
  }
  return null;
}

/**
 * Save an edited charter onto the quote it came from.
 *
 * The quote number never changes. Every edit appends a version, so what the
 * customer was shown before is still on record. The caller holds the deadline.
 */
export async function saveCharterEdit(db: Db, input: CharterEditInput, now = new Date()): Promise<CharterEditResult> {
  return db.transaction(async (tx) => {
    const [quote] = await tx.select().from(charterQuotes).where(eq(charterQuotes.id, input.id)).limit(1);
    if (!quote) return { ok: false as const, message: "That quote no longer exists." };
    const blocked = await charterChangeBlocked(tx, quote, now);
    if (blocked) return { ok: false as const, message: blocked };

    const [latest] = await tx.select({ version: charterQuoteVersions.version }).from(charterQuoteVersions)
      .where(eq(charterQuoteVersions.quoteId, input.id))
      .orderBy(desc(charterQuoteVersions.version)).limit(1);
    const version = Math.max(latest?.version ?? 0, quote.currentVersion) + 1;
    const wasSent = quote.status === "sent";
    const linkKept = linkSurvivesEdit({
      status: quote.status,
      hasToken: Boolean(quote.publicToken),
      validUntil: quote.validUntil,
      belowTargetMargin: input.belowTargetMargin,
      now,
    });

    await tx.insert(charterQuoteVersions).values({
      quoteId: input.id,
      version,
      status: linkKept ? "sent" : "draft",
      snapshot: input.snapshot,
      total: input.total,
      changeReason: input.changeReason,
      actor: "admin",
    });
    await tx.update(charterQuotes).set({
      customerName: input.customerName,
      customerEmail: input.customerEmail,
      customerWhatsapp: input.customerWhatsapp,
      vehicleClassId: input.vehicleClassId,
      itinerarySnapshot: input.itinerarySnapshot,
      costSnapshot: input.costSnapshot,
      pricingSnapshot: input.pricingSnapshot,
      total: input.total,
      currentVersion: version,
      // Editing does not restart the clock: the link keeps the expiry it had.
      ...(linkKept ? {} : { status: "draft", publicToken: null, validUntil: null }),
      updatedAt: now,
    }).where(eq(charterQuotes.id, input.id));

    return { ok: true as const, quoteNumber: quote.quoteNumber, version, linkKept, wasSent };
  });
}
