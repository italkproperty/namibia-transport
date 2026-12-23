import "server-only";

import { desc, eq, inArray } from "drizzle-orm";

import { getDb, isDatabaseConfigured } from "@/db";
import { bookings, customers, inboxMessages, type InboxMessage } from "@/db/schema";
import { isMissingSchema } from "@/lib/db-error";
import { READ_DEADLINE_MS, withDeadline } from "@/lib/deadline";

export type InboxRow = InboxMessage & {
  /** Bookings already held by this sender, newest first: a reply's context. */
  bookings: { ref: string; groupRef: string | null; status: string; pickupLabel: string; dropoffLabel: string }[];
};

export type InboxList =
  | { ok: true; rows: InboxRow[] }
  | { ok: false; needsMigration: boolean };

/** The newest messages, each with what we already know about its sender. */
export async function listInbox(limit = 60): Promise<InboxList> {
  if (!isDatabaseConfigured()) return { ok: false, needsMigration: false };
  try {
    const db = getDb();
    const messages = await withDeadline("inbox list", READ_DEADLINE_MS, () =>
      db.select().from(inboxMessages).orderBy(desc(inboxMessages.receivedAt)).limit(limit),
    );
    const senders = [...new Set(messages.map((message) => message.fromEmail))];
    const known = senders.length
      ? await withDeadline("inbox senders' bookings", READ_DEADLINE_MS, () =>
          db
            .select({
              email: customers.email,
              ref: bookings.ref,
              groupRef: bookings.groupRef,
              status: bookings.status,
              pickupLabel: bookings.pickupLabel,
              dropoffLabel: bookings.dropoffLabel,
            })
            .from(bookings)
            .innerJoin(customers, eq(bookings.customerId, customers.id))
            .where(inArray(customers.email, senders))
            .orderBy(desc(bookings.createdAt))
            .limit(200),
        )
      : [];
    return {
      ok: true,
      rows: messages.map((message) => ({
        ...message,
        bookings: known
          .filter((row) => row.email?.toLowerCase() === message.fromEmail)
          .slice(0, 4)
          .map(({ ref, groupRef, status, pickupLabel, dropoffLabel }) => ({ ref, groupRef, status, pickupLabel, dropoffLabel })),
      })),
    };
  } catch (error) {
    if (!isMissingSchema(error)) console.error("[inbox] list failed", error);
    return { ok: false, needsMigration: isMissingSchema(error) };
  }
}

/** One message, for handing to a quote tool. Null if it is gone or unreadable. */
export async function getInboxMessage(id: string): Promise<InboxMessage | null> {
  if (!isDatabaseConfigured() || !/^[0-9a-f-]{36}$/i.test(id)) return null;
  try {
    const [row] = await withDeadline("inbox message", READ_DEADLINE_MS, () =>
      getDb().select().from(inboxMessages).where(eq(inboxMessages.id, id)).limit(1),
    );
    return row ?? null;
  } catch (error) {
    if (!isMissingSchema(error)) console.error("[inbox] message read failed", error);
    return null;
  }
}
