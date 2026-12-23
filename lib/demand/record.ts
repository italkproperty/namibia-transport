import "server-only";

import { and, desc, eq, gte, isNull, ne, or, sql } from "drizzle-orm";

import { getDb, isDatabaseConfigured } from "@/db";
import { bookings, customers, demandRecords, inboxMessages, vehicleClasses } from "@/db/schema";
import { isMissingSchema } from "@/lib/db-error";
import { READ_DEADLINE_MS, WRITE_DEADLINE_MS, withDeadline } from "@/lib/deadline";
import { asConversation } from "@/lib/inbox/classify";

import type { DemandRow } from "./aggregate";
import { extractEnquiryFacts } from "./extract";
import { countryFromPhone, guessCountry, type CountryBasis } from "./phone-country";

export type RecordResult =
  | { ok: true; read: number; enquiries: number; waiting: number }
  | { ok: false; needsMigration: boolean; message: string };

/**
 * Read enquiry emails that have no record yet, oldest first, a few at a time.
 *
 * Bounded so a run always fits its time budget: the scheduled check does a
 * few after each mailbox sync, and the button on the demand page does a few
 * more. A message whose reading fails is left without a record and tried
 * again next run. Never throws.
 */
export async function recordPendingEnquiries(limit: number): Promise<RecordResult> {
  if (!isDatabaseConfigured()) return { ok: false, needsMigration: false, message: "No database is configured." };
  const db = getDb();
  let pending: (typeof inboxMessages.$inferSelect)[];
  let waiting = 0;
  try {
    // No record yet, or one read before "who is asking" existed: read it
    // once more. A read always stores a sender type, so this cannot loop.
    const unread = and(
      or(isNull(demandRecords.id), isNull(demandRecords.senderType)),
      ne(inboxMessages.kind, "other"),
      ne(inboxMessages.status, "ignored"),
    );
    pending = (
      await withDeadline("demand: pending", READ_DEADLINE_MS, () =>
        db
          .select({ message: inboxMessages })
          .from(inboxMessages)
          .leftJoin(demandRecords, eq(demandRecords.inboxMessageId, inboxMessages.id))
          .where(unread)
          .orderBy(inboxMessages.receivedAt)
          .limit(limit),
      )
    ).map((row) => row.message);
    const [count] = await withDeadline("demand: pending count", READ_DEADLINE_MS, () =>
      db
        .select({ n: sql<number>`count(*)::int` })
        .from(inboxMessages)
        .leftJoin(demandRecords, eq(demandRecords.inboxMessageId, inboxMessages.id))
        .where(unread),
    );
    waiting = count?.n ?? 0;
  } catch (error) {
    if (!isMissingSchema(error)) console.error("[demand] could not list unread enquiries", error);
    return {
      ok: false,
      needsMigration: isMissingSchema(error),
      message: isMissingSchema(error)
        ? "The demand table is missing or out of date. Run the demand block at the bottom of db/manual/RUN-ME.sql."
        : "The database did not answer. Try again.",
    };
  }

  let read = 0;
  let enquiries = 0;
  for (const message of pending) {
    const result = await extractEnquiryFacts(asConversation(message));
    if (!result.ok) {
      // A missing or refused key will fail every message the same way.
      if (result.reason !== "failed") return { ok: false, needsMigration: false, message: result.message };
      continue;
    }
    const facts = result.facts;
    const guess = guessCountry(facts.phone, message.fromEmail);
    try {
      const values = {
        inboxMessageId: message.id,
        receivedAt: message.receivedAt,
        fromEmail: message.fromEmail,
        isEnquiry: facts.isEnquiry,
        customerName: facts.customerName ?? message.fromName,
        phone: facts.phone,
        country: guess?.country ?? null,
        countryBasis: guess?.basis ?? null,
        passengers: facts.passengers,
        vehicleRequested: facts.vehicleRequested,
        tripKind: facts.tripKind,
        travelDate: facts.travelDate,
        stops: facts.stops,
        senderType: facts.senderType,
        organisation: facts.organisation,
      };
      await withDeadline("demand: store", WRITE_DEADLINE_MS, () =>
        db
          .insert(demandRecords)
          .values(values)
          // One record per message: a second read replaces the first.
          .onConflictDoUpdate({ target: demandRecords.inboxMessageId, set: values }),
      );
      read += 1;
      if (facts.isEnquiry) enquiries += 1;
    } catch (error) {
      console.error("[demand] could not store a record", error);
    }
  }
  return { ok: true, read, enquiries, waiting: Math.max(0, waiting - read) };
}

export type DemandData =
  | { ok: true; asked: DemandRow[]; sold: DemandRow[]; recent: (typeof demandRecords.$inferSelect)[] }
  | { ok: false; needsMigration: boolean };

/** Everything the demand page draws, for the last `days` days. */
export async function loadDemand(days: number): Promise<DemandData> {
  if (!isDatabaseConfigured()) return { ok: false, needsMigration: false };
  const since = new Date(Date.now() - days * 86_400_000);
  const db = getDb();
  try {
    const [records, booked] = await Promise.all([
      withDeadline("demand records", READ_DEADLINE_MS, () =>
        db
          .select()
          .from(demandRecords)
          .where(and(eq(demandRecords.isEnquiry, true), gte(demandRecords.receivedAt, since)))
          .orderBy(desc(demandRecords.receivedAt))
          .limit(5000),
      ),
      // What was actually quoted or booked, from the bookings table: the
      // other half of the picture, and the only half that includes WhatsApp.
      withDeadline("demand: bookings", READ_DEADLINE_MS, () =>
        db
          .select({
            createdAt: bookings.createdAt,
            pickup: bookings.pickupLabel,
            dropoff: bookings.dropoffLabel,
            passengers: bookings.passengers,
            scheduledAt: bookings.scheduledAt,
            vehicle: vehicleClasses.slug,
            email: customers.email,
            whatsapp: customers.whatsapp,
          })
          .from(bookings)
          .leftJoin(customers, eq(bookings.customerId, customers.id))
          .leftJoin(vehicleClasses, eq(bookings.vehicleClassId, vehicleClasses.id))
          .where(and(gte(bookings.createdAt, since), ne(bookings.status, "cancelled")))
          .limit(5000),
      ),
    ]);
    const basis = (value: string | null): CountryBasis | null =>
      value === "phone" || value === "email_domain" ? value : null;
    return {
      ok: true,
      recent: records.slice(0, 25),
      asked: records.map((row) => ({
        receivedAt: row.receivedAt,
        fromEmail: row.fromEmail,
        country: row.country,
        countryBasis: basis(row.countryBasis),
        passengers: row.passengers,
        vehicleRequested: row.vehicleRequested,
        tripKind: row.tripKind,
        travelDate: row.travelDate,
        stops: row.stops ?? [],
        senderType: row.senderType,
        organisation: row.organisation,
      })),
      sold: booked.map((row) => {
        const country = countryFromPhone(row.whatsapp);
        const slug = row.vehicle ?? "";
        return {
          receivedAt: row.createdAt,
          fromEmail: row.email,
          country,
          countryBasis: country ? ("phone" as const) : null,
          passengers: row.passengers,
          vehicleRequested: /sedan/.test(slug) ? "sedan" : /quantum|minibus/.test(slug) ? "minibus" : /cruiser/.test(slug) ? "4x4" : /suv/.test(slug) ? "suv" : null,
          tripKind: "transfer",
          travelDate: row.scheduledAt ? row.scheduledAt.toISOString().slice(0, 10) : null,
          stops: [row.pickup, row.dropoff],
          senderType: null,
          organisation: null,
        };
      }),
    };
  } catch (error) {
    if (!isMissingSchema(error)) console.error("[demand] could not load", error);
    return { ok: false, needsMigration: isMissingSchema(error) };
  }
}
