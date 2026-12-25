/**
 * What an invoice looks like to Xero, and how Xero's answers are read.
 *
 * Pure: no network, no database. Field names and the three `LineAmountTypes`
 * values are from Xero's published OpenAPI description (v21.0.0).
 */

export type SiteInvoice = {
  invoiceNumber: string;
  customerName: string;
  customerEmail: string | null;
  lines: unknown;
  total: string;
  vatAmount: string;
  currency: string;
  paymentMethod: string;
  paymentReference: string | null;
  paidAt: Date;
  groupRef: string | null;
};

export type XeroSettings = {
  salesAccountCode: string;
  cardAccountId: string;
  bankAccountId: string;
};

type Line = { description?: unknown; quantity?: unknown; unitAmount?: unknown; amount?: unknown };

/** Namibia is UTC+02:00 all year, so the date an operator would write is fixed. */
export function namibiaDate(at: Date): string {
  return new Date(at.getTime() + 2 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function cents(value: unknown): number {
  const number = Number(value);
  return Number.isFinite(number) ? Math.round(number * 100) : Number.NaN;
}

export type BuiltInvoice = { ok: true; body: { Invoices: Record<string, unknown>[] } } | { ok: false; error: string };

/**
 * A sales invoice, authorised, carrying the site's own number so the two
 * documents are one. Refused here, before anything is sent, when the lines do
 * not add up to what was paid: an invoice in Xero for a different amount from
 * the bank statement is worse than none.
 */
export function buildXeroInvoice(invoice: SiteInvoice, settings: XeroSettings): BuiltInvoice {
  const lines = Array.isArray(invoice.lines) ? (invoice.lines as Line[]) : [];
  if (lines.length === 0) return { ok: false, error: "The invoice has no lines to send." };
  const items: Record<string, unknown>[] = [];
  let sum = 0;
  for (const line of lines) {
    const quantity = Number(line.quantity);
    const unit = cents(line.unitAmount);
    const amount = cents(line.amount);
    if (typeof line.description !== "string" || !line.description.trim() || !Number.isFinite(quantity) || quantity <= 0 || Number.isNaN(unit) || Number.isNaN(amount)) {
      return { ok: false, error: "One of the invoice's lines could not be read." };
    }
    sum += amount;
    items.push({
      Description: line.description.slice(0, 4000),
      Quantity: quantity,
      UnitAmount: unit / 100,
      LineAmount: amount / 100,
      AccountCode: settings.salesAccountCode,
    });
  }
  if (sum !== cents(invoice.total)) {
    return { ok: false, error: `The lines add up to ${(sum / 100).toFixed(2)} but ${invoice.total} was paid, so nothing was sent.` };
  }
  const date = namibiaDate(invoice.paidAt);
  const contact: Record<string, unknown> = { Name: invoice.customerName.trim().slice(0, 255) };
  if (invoice.customerEmail) contact.EmailAddress = invoice.customerEmail;
  return {
    ok: true,
    body: {
      Invoices: [
        {
          Type: "ACCREC",
          Contact: contact,
          InvoiceNumber: invoice.invoiceNumber,
          Reference: invoice.groupRef ?? invoice.paymentReference ?? "",
          Date: date,
          DueDate: date,
          Status: "AUTHORISED",
          CurrencyCode: invoice.currency,
          // Until the business registers for VAT there is no tax on a line at
          // all. Once it does, the amount paid already includes it, and Xero
          // carves it out at the sales account's own rate.
          LineAmountTypes: cents(invoice.vatAmount) > 0 ? "Inclusive" : "NoTax",
          LineItems: items,
        },
      ],
    },
  };
}

export function buildXeroPayment(invoice: SiteInvoice, xeroInvoiceId: string, settings: XeroSettings) {
  return {
    Payments: [
      {
        Invoice: { InvoiceID: xeroInvoiceId },
        Account: { AccountID: invoice.paymentMethod === "bank_transfer" ? settings.bankAccountId : settings.cardAccountId },
        Date: namibiaDate(invoice.paidAt),
        Amount: cents(invoice.total) / 100,
        Reference: (invoice.paymentReference ?? invoice.invoiceNumber).slice(0, 255),
      },
    ],
  };
}

export type XeroInvoiceAnswer = { id: string; total: number; amountDue: number; status: string };

/** The first usable invoice in an answer, ignoring voided and deleted ones. */
export function readXeroInvoice(answer: unknown): XeroInvoiceAnswer | null {
  const list = (answer as { Invoices?: unknown } | null)?.Invoices;
  if (!Array.isArray(list)) return null;
  for (const raw of list) {
    const item = raw as Record<string, unknown>;
    const status = typeof item.Status === "string" ? item.Status : "";
    if (typeof item.InvoiceID !== "string" || !item.InvoiceID) continue;
    if (status === "VOIDED" || status === "DELETED") continue;
    if (typeof item.Type === "string" && item.Type !== "ACCREC") continue;
    return { id: item.InvoiceID, total: Number(item.Total), amountDue: Number(item.AmountDue), status };
  }
  return null;
}

/** Every reason Xero gave, wherever in the answer it put them. */
export function xeroMessages(answer: unknown): string[] {
  const found = new Set<string>();
  const walk = (value: unknown, depth: number) => {
    if (!value || typeof value !== "object" || depth > 6) return;
    if (Array.isArray(value)) return value.forEach((item) => walk(item, depth + 1));
    for (const [name, inner] of Object.entries(value as Record<string, unknown>)) {
      if ((name === "Message" || name === "Detail" || name === "error" || name === "error_description") && typeof inner === "string" && inner.trim()) {
        found.add(inner.trim());
      } else walk(inner, depth + 1);
    }
  };
  walk(answer, 0);
  // Xero's envelope says only "A validation exception occurred"; the reasons are beside it.
  const specific = [...found].filter((message) => !/validation exception occurred/i.test(message));
  return (specific.length ? specific : [...found]).slice(0, 4);
}

export type XeroAccount = { id: string; code: string; name: string; type: string; class: string; takesPayments: boolean };

export function readXeroAccounts(answer: unknown): XeroAccount[] {
  const list = (answer as { Accounts?: unknown } | null)?.Accounts;
  if (!Array.isArray(list)) return [];
  return list.flatMap((raw) => {
    const item = raw as Record<string, unknown>;
    if (typeof item.AccountID !== "string" || typeof item.Name !== "string") return [];
    if (typeof item.Status === "string" && item.Status !== "ACTIVE") return [];
    const type = typeof item.Type === "string" ? item.Type : "";
    return [{
      id: item.AccountID,
      code: typeof item.Code === "string" ? item.Code : "",
      name: item.Name,
      type,
      class: typeof item.Class === "string" ? item.Class : "",
      takesPayments: type === "BANK" || item.EnablePaymentsToAccount === true,
    }];
  });
}
