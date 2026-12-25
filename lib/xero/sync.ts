import "server-only";

import { and, asc, eq, isNull, or, sql } from "drizzle-orm";

import { getDb, isDatabaseConfigured } from "@/db";
import { invoices, xeroConnection, xeroInvoiceSync, type Invoice } from "@/db/schema";
import { isMissingSchema } from "@/lib/db-error";

import { xeroCall, XeroError } from "./client";
import { getXeroConfig } from "./config";
import { buildXeroInvoice, buildXeroPayment, readXeroInvoice, type XeroSettings } from "./payload";

/**
 * Posting an issued invoice into Xero as a paid sales invoice.
 *
 * It follows the site's invoice, never the other way round: the site decides
 * what was paid, and Xero is told. Safe to run twice. Xero is asked for the
 * invoice number first, the create and the payment each carry an idempotency
 * key, and a payment is only applied while Xero still shows money owing, so a
 * retry after a lost answer finds what the first attempt made.
 *
 * Nothing here throws into a payment path, and nothing here can mark anything
 * paid on the site. A failure is written beside the invoice in words, for the
 * Xero page to show and retry.
 */
export type XeroSyncResult =
  | { ok: true; state: "synced" | "already" }
  | { ok: false; state: "off" | "failed"; message: string };

async function readSettings(): Promise<XeroSettings | string> {
  const [row] = await getDb().select({
    tenantId: xeroConnection.tenantId,
    salesAccountCode: xeroConnection.salesAccountCode,
    cardAccountId: xeroConnection.cardAccountId,
    bankAccountId: xeroConnection.bankAccountId,
  }).from(xeroConnection).where(eq(xeroConnection.id, 1)).limit(1);
  if (!row) return "Xero is not connected yet.";
  if (!row.tenantId) return "Choose which Xero organisation to use.";
  if (!row.salesAccountCode || !row.cardAccountId || !row.bankAccountId) {
    return "Choose the income account and the accounts payments land in, on the Xero page.";
  }
  return { salesAccountCode: row.salesAccountCode, cardAccountId: row.cardAccountId, bankAccountId: row.bankAccountId };
}

async function record(invoiceId: string, values: { xeroInvoiceId?: string; paymentRecorded?: boolean; error: string | null; done: boolean }) {
  const now = new Date();
  const set = {
    ...(values.xeroInvoiceId ? { xeroInvoiceId: values.xeroInvoiceId } : {}),
    ...(values.paymentRecorded !== undefined ? { paymentRecorded: values.paymentRecorded } : {}),
    error: values.error,
    ...(values.done ? { syncedAt: now } : {}),
    updatedAt: now,
  };
  await getDb().insert(xeroInvoiceSync)
    .values({ invoiceId, attempts: 1, ...set })
    .onConflictDoUpdate({ target: xeroInvoiceSync.invoiceId, set: { ...set, attempts: sql`${xeroInvoiceSync.attempts} + 1` } });
}

export async function syncInvoiceToXero(invoice: Invoice): Promise<XeroSyncResult> {
  if (!getXeroConfig() || !isDatabaseConfigured()) return { ok: false, state: "off", message: "Xero is not set up on this deployment." };
  let settings: XeroSettings | string;
  try {
    settings = await readSettings();
  } catch (error) {
    if (!isMissingSchema(error)) console.error("[xero] could not read the connection", error);
    return { ok: false, state: "off", message: "Xero is not set up yet." };
  }
  if (typeof settings === "string") return { ok: false, state: "off", message: settings };

  try {
    const [done] = await getDb().select().from(xeroInvoiceSync).where(eq(xeroInvoiceSync.invoiceId, invoice.id)).limit(1);
    if (done?.xeroInvoiceId && done.paymentRecorded) return { ok: true, state: "already" };
    if (done?.skipped) return { ok: false, state: "off", message: "This invoice has been left out of Xero." };

    const built = buildXeroInvoice(invoice, settings);
    if (!built.ok) {
      await record(invoice.id, { error: built.error, done: false });
      return { ok: false, state: "failed", message: built.error };
    }

    // Ask before creating: an earlier attempt may have got through and lost its answer.
    let inXero = readXeroInvoice(await xeroCall(`/Invoices?InvoiceNumbers=${encodeURIComponent(invoice.invoiceNumber)}`));
    if (!inXero) {
      inXero = readXeroInvoice(await xeroCall("/Invoices", { method: "PUT", body: built.body, idempotencyKey: `invoice-${invoice.invoiceNumber}` }));
      if (!inXero) throw new XeroError("Xero accepted the invoice but did not say which one it created.");
    }
    if (Math.round(inXero.total * 100) !== Math.round(Number(invoice.total) * 100)) {
      const message = `Xero holds ${invoice.invoiceNumber} at ${inXero.total.toFixed(2)} but ${invoice.total} was paid. No payment was recorded; correct or void it in Xero, then send it again.`;
      await record(invoice.id, { xeroInvoiceId: inXero.id, error: message, done: false });
      return { ok: false, state: "failed", message };
    }
    await record(invoice.id, { xeroInvoiceId: inXero.id, error: null, done: false });

    if (inXero.amountDue > 0.004) {
      await xeroCall("/Payments", { method: "PUT", body: buildXeroPayment(invoice, inXero.id, settings), idempotencyKey: `payment-${invoice.invoiceNumber}` });
    }
    await record(invoice.id, { xeroInvoiceId: inXero.id, paymentRecorded: true, error: null, done: true });
    console.info(`[xero] ${invoice.invoiceNumber} is in Xero as paid`);
    return { ok: true, state: "synced" };
  } catch (error) {
    const message = error instanceof XeroError ? error.message : "The invoice could not be sent to Xero. Try again.";
    console.error(`[xero] ${invoice.invoiceNumber} was not sent`, error);
    await record(invoice.id, { error: message, done: false }).catch(() => undefined);
    return { ok: false, state: "failed", message };
  }
}

/**
 * Called the moment an invoice is issued. Bounded and silent: the traveller
 * who has just paid is waiting on this request, and Xero being slow or down
 * must cost them nothing. Whatever is missed shows on the Xero page.
 */
export async function pushNewInvoiceToXero(invoice: Invoice): Promise<void> {
  if (!getXeroConfig()) return;
  try {
    await Promise.race([
      syncInvoiceToXero(invoice),
      new Promise((resolve) => setTimeout(resolve, 9_000)),
    ]);
  } catch (error) {
    console.error(`[xero] push of ${invoice.invoiceNumber} failed`, error);
  }
}

export type PendingInvoice = { invoice: Invoice; error: string | null; attempts: number };

/** Invoices not yet fully in Xero and not left out, oldest first. */
export async function listInvoicesNotInXero(limit = 200): Promise<PendingInvoice[]> {
  const rows = await getDb()
    .select({ invoice: invoices, error: xeroInvoiceSync.error, attempts: xeroInvoiceSync.attempts })
    .from(invoices)
    .leftJoin(xeroInvoiceSync, eq(xeroInvoiceSync.invoiceId, invoices.id))
    .where(or(isNull(xeroInvoiceSync.invoiceId), and(eq(xeroInvoiceSync.paymentRecorded, false), eq(xeroInvoiceSync.skipped, false))))
    .orderBy(asc(invoices.issuedAt))
    .limit(limit);
  return rows.map((row) => ({ invoice: row.invoice, error: row.error, attempts: row.attempts ?? 0 }));
}

/** Invoices the operator chose to keep out of Xero. */
export async function listInvoicesLeftOut(limit = 100): Promise<Invoice[]> {
  const rows = await getDb()
    .select({ invoice: invoices })
    .from(invoices)
    .innerJoin(xeroInvoiceSync, eq(xeroInvoiceSync.invoiceId, invoices.id))
    .where(and(eq(xeroInvoiceSync.skipped, true), eq(xeroInvoiceSync.paymentRecorded, false)))
    .orderBy(asc(invoices.issuedAt))
    .limit(limit);
  return rows.map((row) => row.invoice);
}

/**
 * Keep an invoice out of Xero, or put it back in the queue. For a test
 * payment that was refunded, or income already entered in Xero by hand:
 * neither belongs in the books a second time.
 */
export async function setInvoiceLeftOut(invoiceId: string, skipped: boolean): Promise<void> {
  const now = new Date();
  await getDb().insert(xeroInvoiceSync)
    .values({ invoiceId, skipped, updatedAt: now })
    .onConflictDoUpdate({ target: xeroInvoiceSync.invoiceId, set: { skipped, updatedAt: now } });
}

export async function getInvoiceForXero(invoiceId: string): Promise<Invoice | undefined> {
  const [row] = await getDb().select().from(invoices).where(eq(invoices.id, invoiceId)).limit(1);
  return row;
}

export async function countInvoicesInXero(): Promise<number> {
  const [row] = await getDb().select({ n: sql<number>`count(*)::int` }).from(xeroInvoiceSync).where(eq(xeroInvoiceSync.paymentRecorded, true));
  return row?.n ?? 0;
}
