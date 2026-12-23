import "server-only";

import { and, eq, gte, sql } from "drizzle-orm";

import { getDb, isDatabaseConfigured } from "@/db";
import { bookings, businessAccounts, charterQuotes, customers, inboxMessages, payments, type BusinessAccount } from "@/db/schema";
import { isMissingSchema } from "@/lib/db-error";
import { READ_DEADLINE_MS, withDeadline } from "@/lib/deadline";

import { accountMatches } from "./match";

/** What a quote tool needs to fill in a customer from an account. */
export type AccountOption = {
  id: string;
  name: string;
  contactName: string | null;
  email: string | null;
  emailDomain: string | null;
  whatsapp: string | null;
  discountPercent: string | null;
  terms: string | null;
};

/**
 * Active accounts, for the pickers and for recognising a sender. Fails soft
 * to an empty list: a quote tool without its account list still quotes.
 */
export async function listAccountOptions(): Promise<AccountOption[]> {
  if (!isDatabaseConfigured()) return [];
  try {
    const rows = await withDeadline("account options", READ_DEADLINE_MS, () =>
      getDb().select().from(businessAccounts).where(eq(businessAccounts.isActive, true)).orderBy(businessAccounts.name).limit(500),
    );
    return rows.map(({ id, name, contactName, email, emailDomain, whatsapp, discountPercent, terms }) => ({
      id, name, contactName, email, emailDomain, whatsapp, discountPercent, terms,
    }));
  } catch (error) {
    if (!isMissingSchema(error)) console.error("[accounts] options did not load", error);
    return [];
  }
}

export type AccountActivity = {
  /** Emails in the inbox from this business. */
  emails: number;
  lastEmailAt: Date | null;
  /** Unpaid trip quotes still inside their 45 days. */
  openQuotes: number;
  openValue: number;
  /** Money confirmed received against their bookings. */
  paidValue: number;
  /** Charter quotes, by status. */
  charterQuotes: number;
  charterPaidValue: number;
};

export type AccountWithActivity = BusinessAccount & { activity: AccountActivity };

export type AccountList =
  | { ok: true; rows: AccountWithActivity[]; activityLoaded: boolean }
  | { ok: false; needsMigration: boolean };

/**
 * Every account with what it has brought in.
 *
 * Nothing is linked by hand: activity is whatever carries the account's
 * contact address or its own email domain. Paid money is read from the
 * payments table, never from a booking's status.
 */
export async function listAccountsWithActivity(): Promise<AccountList> {
  if (!isDatabaseConfigured()) return { ok: false, needsMigration: false };
  const db = getDb();
  let accounts: BusinessAccount[];
  try {
    accounts = await withDeadline("accounts", READ_DEADLINE_MS, () =>
      db.select().from(businessAccounts).orderBy(businessAccounts.name).limit(500),
    );
  } catch (error) {
    if (!isMissingSchema(error)) console.error("[accounts] list failed", error);
    return { ok: false, needsMigration: isMissingSchema(error) };
  }
  const empty = (): AccountActivity => ({
    emails: 0, lastEmailAt: null, openQuotes: 0, openValue: 0, paidValue: 0, charterQuotes: 0, charterPaidValue: 0,
  });
  const rows: AccountWithActivity[] = accounts.map((account) => ({ ...account, activity: empty() }));
  if (rows.length === 0) return { ok: true, rows, activityLoaded: true };

  const since = new Date(Date.now() - 45 * 86_400_000);
  try {
    // Four statements, each on a socket of its own: inside the pool's six.
    const [mail, open, paid, charters] = await Promise.all([
      withDeadline("accounts: mail", READ_DEADLINE_MS, () =>
        db
          .select({ email: inboxMessages.fromEmail, n: sql<number>`count(*)::int`, last: sql<Date>`max(${inboxMessages.receivedAt})` })
          .from(inboxMessages)
          .groupBy(inboxMessages.fromEmail),
      ).catch((error) => {
        // The inbox table is newer than accounts may be; its absence costs a column.
        if (!isMissingSchema(error)) throw error;
        return [];
      }),
      withDeadline("accounts: open quotes", READ_DEADLINE_MS, () =>
        db
          .select({
            email: customers.email,
            n: sql<number>`count(distinct coalesce(${bookings.groupRef}, ${bookings.ref}))::int`,
            value: sql<string>`coalesce(sum(${bookings.customerPrice}), 0)::text`,
          })
          .from(bookings)
          .innerJoin(customers, eq(bookings.customerId, customers.id))
          .where(and(eq(bookings.status, "pending_payment"), gte(bookings.createdAt, since)))
          .groupBy(customers.email),
      ),
      withDeadline("accounts: paid", READ_DEADLINE_MS, () =>
        db
          .select({ email: customers.email, value: sql<string>`coalesce(sum(${payments.amount}), 0)::text` })
          .from(payments)
          .innerJoin(bookings, eq(payments.bookingId, bookings.id))
          .innerJoin(customers, eq(bookings.customerId, customers.id))
          .where(eq(payments.status, "paid"))
          .groupBy(customers.email),
      ),
      withDeadline("accounts: charters", READ_DEADLINE_MS, () =>
        db
          .select({
            email: charterQuotes.customerEmail,
            n: sql<number>`count(*)::int`,
            paid: sql<string>`coalesce(sum(${charterQuotes.total}) filter (where ${charterQuotes.status} = 'paid'), 0)::text`,
          })
          .from(charterQuotes)
          .groupBy(charterQuotes.customerEmail),
      ),
    ]);
    for (const row of rows) {
      const mine = <T extends { email: string | null }>(list: T[]) => list.filter((item) => accountMatches(row, item.email));
      for (const item of mine(mail)) {
        row.activity.emails += item.n;
        const last = new Date(item.last);
        if (!row.activity.lastEmailAt || last > row.activity.lastEmailAt) row.activity.lastEmailAt = last;
      }
      for (const item of mine(open)) {
        row.activity.openQuotes += item.n;
        row.activity.openValue += Number(item.value);
      }
      for (const item of mine(paid)) row.activity.paidValue += Number(item.value);
      for (const item of mine(charters)) {
        row.activity.charterQuotes += item.n;
        row.activity.charterPaidValue += Number(item.paid);
      }
    }
    return { ok: true, rows, activityLoaded: true };
  } catch (error) {
    console.error("[accounts] activity did not load", error);
    // The accounts themselves are still worth showing; the page says the
    // figures are missing rather than printing zeros as if they were true.
    return { ok: true, rows, activityLoaded: false };
  }
}
