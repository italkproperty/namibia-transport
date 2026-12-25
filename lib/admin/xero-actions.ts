"use server";

import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";

import { getDb, isDatabaseConfigured } from "@/db";
import { xeroConnection } from "@/db/schema";
import { getAdminGateState } from "@/lib/admin/auth";
import { xeroCall, XeroError } from "@/lib/xero/client";
import { readXeroAccounts } from "@/lib/xero/payload";
import { getInvoiceForXero, listInvoicesNotInXero, setInvoiceLeftOut, syncInvoiceToXero } from "@/lib/xero/sync";

export type XeroActionState = { ok: boolean; message: string } | null;

/** Which organisation the books are in, when the approval covered several. */
export async function chooseXeroOrganisationAction(previous: XeroActionState, form: FormData): Promise<XeroActionState> {
  void previous;
  const gate = await getAdminGateState();
  if (gate.state !== "signed-in") return { ok: false, message: "Sign in first." };
  if (!isDatabaseConfigured()) return { ok: false, message: "No database is configured." };
  const tenantId = String(form.get("tenantId") ?? "");
  try {
    const db = getDb();
    const [row] = await db.select().from(xeroConnection).where(eq(xeroConnection.id, 1)).limit(1);
    if (!row) return { ok: false, message: "Connect Xero first." };
    const tenants = Array.isArray(row.tenants) ? (row.tenants as { id?: unknown; name?: unknown }[]) : [];
    const chosen = tenants.find((tenant) => tenant.id === tenantId);
    if (!chosen || typeof chosen.name !== "string") return { ok: false, message: "That organisation is not one Xero gave us access to." };
    await db.update(xeroConnection).set({
      tenantId,
      tenantName: chosen.name,
      // Another company's chart of accounts: the old choices mean nothing here.
      ...(row.tenantId === tenantId ? {} : { salesAccountCode: null, cardAccountId: null, bankAccountId: null }),
      updatedAt: new Date(),
    }).where(eq(xeroConnection.id, 1));
    revalidatePath("/admin/xero");
    return { ok: true, message: `Using ${chosen.name}.` };
  } catch (error) {
    console.error("[xero] choosing the organisation failed", error);
    return { ok: false, message: "That could not be saved. Try again." };
  }
}

/**
 * Where income is recorded and which accounts payments land in. The browser
 * sends identifiers only; each is checked against the chart of accounts read
 * from Xero in this request, so nothing can be coded to an account that does
 * not exist or cannot take a payment.
 */
export async function saveXeroAccountsAction(previous: XeroActionState, form: FormData): Promise<XeroActionState> {
  void previous;
  const gate = await getAdminGateState();
  if (gate.state !== "signed-in") return { ok: false, message: "Sign in first." };
  if (!isDatabaseConfigured()) return { ok: false, message: "No database is configured." };
  const salesAccountCode = String(form.get("salesAccountCode") ?? "");
  const cardAccountId = String(form.get("cardAccountId") ?? "");
  const bankAccountId = String(form.get("bankAccountId") ?? "");
  try {
    const accounts = readXeroAccounts(await xeroCall("/Accounts"));
    const sales = accounts.find((account) => account.code === salesAccountCode && account.class === "REVENUE" && account.code);
    const card = accounts.find((account) => account.id === cardAccountId && account.takesPayments);
    const bank = accounts.find((account) => account.id === bankAccountId && account.takesPayments);
    if (!sales) return { ok: false, message: "Choose the income account from the list." };
    if (!card || !bank) return { ok: false, message: "Choose an account for card payments and one for bank transfers from the lists." };
    await getDb().update(xeroConnection).set({ salesAccountCode, cardAccountId, bankAccountId, updatedAt: new Date() }).where(eq(xeroConnection.id, 1));
    revalidatePath("/admin/xero");
    return { ok: true, message: `Saved. Income goes to ${sales.name}; card payments to ${card.name}; bank transfers to ${bank.name}.` };
  } catch (error) {
    console.error("[xero] saving accounts failed", error);
    return { ok: false, message: error instanceof XeroError ? error.message : "That could not be saved. Try again." };
  }
}

/** A few per press, so the request always answers; press again for the rest. */
const BATCH = 6;

export async function sendInvoicesToXeroAction(previous: XeroActionState, form: FormData): Promise<XeroActionState> {
  void previous;
  void form;
  const gate = await getAdminGateState();
  if (gate.state !== "signed-in") return { ok: false, message: "Sign in first." };
  if (!isDatabaseConfigured()) return { ok: false, message: "No database is configured." };
  try {
    const pending = await listInvoicesNotInXero(500);
    if (pending.length === 0) return { ok: true, message: "Every invoice is already in Xero." };
    let sent = 0;
    let firstProblem = "";
    for (const { invoice } of pending.slice(0, BATCH)) {
      const result = await syncInvoiceToXero(invoice);
      if (result.ok) sent += 1;
      else {
        firstProblem ||= `${invoice.invoiceNumber}: ${result.message}`;
        // Not connected or not configured: the rest would fail the same way.
        if (result.state === "off") break;
      }
    }
    revalidatePath("/admin/xero");
    const left = pending.length - sent;
    if (firstProblem) return { ok: false, message: `${sent} sent. ${firstProblem}` };
    return { ok: true, message: left > 0 ? `${sent} sent. ${left} still to go; press again.` : `${sent} sent. Every invoice is now in Xero.` };
  } catch (error) {
    console.error("[xero] sending invoices failed", error);
    return { ok: false, message: "The invoices could not be sent. Try again." };
  }
}

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** One invoice, chosen by the operator. */
export async function sendOneInvoiceToXeroAction(previous: XeroActionState, form: FormData): Promise<XeroActionState> {
  void previous;
  const gate = await getAdminGateState();
  if (gate.state !== "signed-in") return { ok: false, message: "Sign in first." };
  if (!isDatabaseConfigured()) return { ok: false, message: "No database is configured." };
  const id = String(form.get("invoiceId") ?? "");
  if (!ID.test(id)) return { ok: false, message: "That invoice could not be found." };
  try {
    const invoice = await getInvoiceForXero(id);
    if (!invoice) return { ok: false, message: "That invoice could not be found." };
    const result = await syncInvoiceToXero(invoice);
    revalidatePath("/admin/xero");
    return result.ok ? { ok: true, message: `${invoice.invoiceNumber} is in Xero as paid.` } : { ok: false, message: result.message };
  } catch (error) {
    console.error("[xero] sending one invoice failed", error);
    return { ok: false, message: "The invoice could not be sent. Try again." };
  }
}

/** Keep an invoice out of Xero (a test payment, or one entered by hand), or put it back. */
export async function leaveInvoiceOutOfXeroAction(previous: XeroActionState, form: FormData): Promise<XeroActionState> {
  void previous;
  const gate = await getAdminGateState();
  if (gate.state !== "signed-in") return { ok: false, message: "Sign in first." };
  if (!isDatabaseConfigured()) return { ok: false, message: "No database is configured." };
  const id = String(form.get("invoiceId") ?? "");
  if (!ID.test(id)) return { ok: false, message: "That invoice could not be found." };
  const leaveOut = form.get("leaveOut") === "1";
  try {
    await setInvoiceLeftOut(id, leaveOut);
    revalidatePath("/admin/xero");
    return { ok: true, message: leaveOut ? "Left out of Xero." : "Back in the list to send." };
  } catch (error) {
    console.error("[xero] leaving an invoice out failed", error);
    return { ok: false, message: "That could not be saved. Try again." };
  }
}

/** Forget the saved sign-in. Invoices already in Xero stay there. */
export async function disconnectXeroAction(previous: XeroActionState, form: FormData): Promise<XeroActionState> {
  void previous;
  void form;
  const gate = await getAdminGateState();
  if (gate.state !== "signed-in") return { ok: false, message: "Sign in first." };
  if (!isDatabaseConfigured()) return { ok: false, message: "No database is configured." };
  try {
    await getDb().delete(xeroConnection).where(eq(xeroConnection.id, 1));
    revalidatePath("/admin/xero");
    return { ok: true, message: "Disconnected. Nothing in Xero was changed." };
  } catch (error) {
    console.error("[xero] disconnect failed", error);
    return { ok: false, message: "That could not be done. Try again." };
  }
}
