import "server-only";

import { and, desc, eq, gte, sql } from "drizzle-orm";

import { getDb, isDatabaseConfigured } from "@/db";
import { bookings, charterQuotes, customers } from "@/db/schema";
import { isMissingSchema } from "@/lib/db-error";
import { READ_DEADLINE_MS, withDeadline } from "@/lib/deadline";

/**
 * Every open quote, whichever tool wrote it.
 *
 * A quote lived in one of three places depending on how it was made — a trip
 * in the bookings table, a charter among the charter drafts, a corporate
 * rate-card quotation in its own list — and the Quotes page showed only the
 * third. An operator asking "what have I sent that is not paid yet" had to
 * look in three screens. These two reads plus the corporate list answer it on
 * one.
 */

export type OpenTripQuote = {
  ref: string;
  isGroup: boolean;
  customerName: string | null;
  firstLeg: string;
  legs: number;
  total: string;
  travelAt: Date | null;
  createdAt: Date;
};

export type CharterQuoteRow = {
  id: string;
  quoteNumber: string;
  customerName: string;
  status: string;
  total: string;
  createdAt: Date;
  publicToken: string | null;
};

export type Loaded<T> = { ok: true; rows: T[] } | { ok: false };

/** How long an unpaid quote stays a live price. */
const QUOTE_LIFETIME_DAYS = 45;

/** Unpaid trips still inside their 45 days, one row per itinerary. */
export async function listOpenTripQuotes(limit = 15): Promise<Loaded<OpenTripQuote>> {
  if (!isDatabaseConfigured()) return { ok: false };
  const since = new Date(Date.now() - QUOTE_LIFETIME_DAYS * 86_400_000);
  const key = sql<string>`coalesce(${bookings.groupRef}, ${bookings.ref})`;
  try {
    const rows = await withDeadline("open trip quotes", READ_DEADLINE_MS, () =>
      getDb()
        .select({
          ref: key,
          isGroup: sql<boolean>`bool_or(${bookings.groupRef} is not null)`,
          customerName: sql<string | null>`max(${customers.fullName})`,
          firstLeg: sql<string>`(array_agg(${bookings.pickupLabel} || ' → ' || ${bookings.dropoffLabel} order by ${bookings.scheduledAt}))[1]`,
          legs: sql<number>`count(*)::int`,
          total: sql<string>`sum(${bookings.customerPrice})::text`,
          travelAt: sql<Date | null>`min(${bookings.scheduledAt})`,
          createdAt: sql<Date>`max(${bookings.createdAt})`,
        })
        .from(bookings)
        .leftJoin(customers, eq(bookings.customerId, customers.id))
        .where(and(eq(bookings.status, "pending_payment"), gte(bookings.createdAt, since)))
        .groupBy(key)
        .orderBy(desc(sql`max(${bookings.createdAt})`))
        .limit(limit),
    );
    return {
      ok: true,
      rows: rows.map((row) => ({
        ...row,
        travelAt: row.travelAt ? new Date(row.travelAt) : null,
        createdAt: new Date(row.createdAt),
      })),
    };
  } catch (error) {
    console.error("[quotes] open trip quotes did not load", error);
    return { ok: false };
  }
}

/** The latest charter quotes, drafts and sent alike. */
export async function listCharterQuoteRows(limit = 15): Promise<Loaded<CharterQuoteRow>> {
  if (!isDatabaseConfigured()) return { ok: false };
  try {
    const rows = await withDeadline("charter quotes", READ_DEADLINE_MS, () =>
      getDb()
        .select({
          id: charterQuotes.id,
          quoteNumber: charterQuotes.quoteNumber,
          customerName: charterQuotes.customerName,
          status: charterQuotes.status,
          total: charterQuotes.total,
          createdAt: charterQuotes.createdAt,
          publicToken: charterQuotes.publicToken,
        })
        .from(charterQuotes)
        .orderBy(desc(charterQuotes.createdAt))
        .limit(limit),
    );
    return { ok: true, rows };
  } catch (error) {
    if (!isMissingSchema(error)) console.error("[quotes] charter quotes did not load", error);
    return { ok: false };
  }
}
