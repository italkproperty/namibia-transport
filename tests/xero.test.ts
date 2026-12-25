/**
 * The link to Xero.
 *
 * Each invoice the site issues is posted to Xero as a paid sales invoice.
 * This drives the real code against a stand-in for Xero and against real
 * rows. It proves our half: what we send, how we read the answer, and that a
 * retry never doubles an invoice or a payment. It cannot prove Xero's half.
 */
import { createServer } from "node:http";

import { seal, unseal } from "@/lib/xero/crypto";
import { buildXeroInvoice, buildXeroPayment, namibiaDate, readXeroAccounts, readXeroInvoice, xeroMessages, type SiteInvoice } from "@/lib/xero/payload";

let passed = 0;
let failed = 0;
function check(name: string, condition: boolean, detail = "") {
  if (condition) {
    passed += 1;
    console.log(`  ok   ${name}`);
  } else {
    failed += 1;
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

const settings = { salesAccountCode: "200", cardAccountId: "acc-card", bankAccountId: "acc-bank" };
const site = (over: Partial<SiteInvoice> = {}): SiteInvoice => ({
  invoiceNumber: "NT-INV-2026-0003",
  customerName: "Test Traveller",
  customerEmail: "traveller@example.test",
  lines: [{ description: "Windhoek to Swakopmund, 1 Jan 2027", quantity: 1, unitAmount: "4400.00", amount: "4400.00" }],
  total: "4400.00",
  vatAmount: "0.00",
  currency: "NAD",
  paymentMethod: "paytoday",
  paymentReference: "tok-123",
  paidAt: new Date("2026-12-24T13:05:00Z"),
  groupRef: "NT-G-TEST01",
  ...over,
});

console.log("\nwhat Xero is sent");
const built = buildXeroInvoice(site(), settings);
const sent = built.ok ? built.body.Invoices[0] : {};
check("a sales invoice, authorised, in Namibian dollars", sent.Type === "ACCREC" && sent.Status === "AUTHORISED" && sent.CurrencyCode === "NAD");
check("THE RULE: it carries the site's own invoice number", sent.InvoiceNumber === "NT-INV-2026-0003");
check("the trip reference travels with it", sent.Reference === "NT-G-TEST01");
check("no tax on a line while the business is not VAT registered", sent.LineAmountTypes === "NoTax");
check("the line is coded to the chosen income account", (sent.LineItems as { AccountCode: string; LineAmount: number }[])?.[0]?.AccountCode === "200" && (sent.LineItems as { LineAmount: number }[])[0].LineAmount === 4400);
check("once VAT applies, the amount paid already includes it", (() => { const b = buildXeroInvoice(site({ vatAmount: "573.91" }), settings); return b.ok && b.body.Invoices[0].LineAmountTypes === "Inclusive"; })());
const short = buildXeroInvoice(site({ total: "4500.00" }), settings);
check("THE RULE: lines that do not add up to what was paid are never sent", !short.ok && /4400\.00/.test(short.error) && /4500\.00/.test(short.error));
check("an invoice with no readable lines is refused", !buildXeroInvoice(site({ lines: [] }), settings).ok && !buildXeroInvoice(site({ lines: [{ description: "", quantity: 1, unitAmount: "1", amount: "1" }] }), settings).ok);
check("the date is the Namibian one, also just after midnight there", namibiaDate(new Date("2026-12-24T22:30:00Z")) === "2026-12-25" && namibiaDate(new Date("2026-12-24T21:59:00Z")) === "2026-12-24");
check("a card payment goes to the card account", buildXeroPayment(site(), "x-1", settings).Payments[0].Account.AccountID === "acc-card");
check("a bank transfer goes to the bank account", buildXeroPayment(site({ paymentMethod: "bank_transfer" }), "x-1", settings).Payments[0].Account.AccountID === "acc-bank");
check("the payment is for the whole amount, against that invoice", buildXeroPayment(site(), "x-1", settings).Payments[0].Amount === 4400 && buildXeroPayment(site(), "x-1", settings).Payments[0].Invoice.InvoiceID === "x-1");

console.log("\nreading Xero's answers");
check("a voided invoice with the same number is not the invoice", readXeroInvoice({ Invoices: [{ InvoiceID: "old", Status: "VOIDED", Type: "ACCREC" }, { InvoiceID: "live", Status: "AUTHORISED", Type: "ACCREC", Total: 4400, AmountDue: 4400 }] })?.id === "live");
check("a supplier bill with that number is not ours", readXeroInvoice({ Invoices: [{ InvoiceID: "bill", Status: "AUTHORISED", Type: "ACCPAY" }] }) === null);
check("nothing found is nothing", readXeroInvoice({ Invoices: [] }) === null && readXeroInvoice(null) === null);
check("Xero's real reason is found, not its envelope", xeroMessages({ Message: "A validation exception occurred", Elements: [{ ValidationErrors: [{ Message: "Account code '200' is not a valid code for this document." }] }] }).join("|") === "Account code '200' is not a valid code for this document.");
const accounts = readXeroAccounts({ Accounts: [
  { AccountID: "a", Code: "200", Name: "Sales", Type: "REVENUE", Class: "REVENUE", Status: "ACTIVE" },
  { AccountID: "b", Name: "FNB Cheque", Type: "BANK", Class: "ASSET", Status: "ACTIVE" },
  { AccountID: "c", Code: "615", Name: "PayToday clearing", Type: "CURRENT", Class: "ASSET", Status: "ACTIVE", EnablePaymentsToAccount: true },
  { AccountID: "d", Code: "610", Name: "Accounts Receivable", Type: "CURRENT", Class: "ASSET", Status: "ACTIVE" },
  { AccountID: "e", Code: "999", Name: "Old", Type: "BANK", Class: "ASSET", Status: "ARCHIVED" },
] });
check("only a bank account, or one enabled for payments, can take a payment", accounts.filter((a) => a.takesPayments).map((a) => a.id).join() === "b,c");
check("an archived account is not offered", !accounts.some((a) => a.id === "e"));

console.log("\nthe saved sign-in");
const sealed = seal("refresh-token-value", "secret-one");
check("THE RULE: the token is not readable in the database", !sealed.includes("refresh-token-value"));
check("it opens with the app's secret", unseal(sealed, "secret-one") === "refresh-token-value");
check("and with no other", unseal(sealed, "secret-two") === null && unseal("nonsense", "secret-one") === null);

type Call = { method: string; path: string; auth: string; tenant: string; key: string; body: unknown };

async function rows() {
  console.log("\nsent for real, against a stand-in for Xero");
  if (!process.env.DATABASE_URL) {
    console.log("  -- the row checks are skipped, no DATABASE_URL");
    return;
  }
  const calls: Call[] = [];
  const book = new Map<string, { InvoiceID: string; Total: number; AmountDue: number; Status: string; Type: string }>();
  let refreshes = 0;
  let failInvoice = false;
  let wrongTotal = false;
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => {
      const url = new URL(req.url ?? "/", "http://x");
      const json = (status: number, payload: unknown) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(payload)); };
      if (url.pathname === "/connect/token") {
        refreshes += 1;
        return json(200, { access_token: `access-${refreshes}`, refresh_token: `refresh-${refreshes}`, expires_in: 1800 });
      }
      const body = raw ? JSON.parse(raw) : null;
      calls.push({ method: req.method ?? "", path: url.pathname + url.search, auth: String(req.headers.authorization), tenant: String(req.headers["xero-tenant-id"]), key: String(req.headers["idempotency-key"] ?? ""), body });
      if (url.pathname === "/api.xro/2.0/Invoices" && req.method === "GET") {
        const found = book.get(url.searchParams.get("InvoiceNumbers") ?? "");
        return json(200, { Invoices: found ? [found] : [] });
      }
      if (url.pathname === "/api.xro/2.0/Invoices" && req.method === "PUT") {
        if (failInvoice) return json(400, { Message: "A validation exception occurred", Elements: [{ ValidationErrors: [{ Message: "The contact name is too long." }] }] });
        const invoice = body.Invoices[0];
        const total = wrongTotal ? 5060 : invoice.LineItems.reduce((s: number, l: { LineAmount: number }) => s + l.LineAmount, 0);
        const made = { InvoiceID: `xero-${invoice.InvoiceNumber}`, Total: total, AmountDue: total, Status: "AUTHORISED", Type: "ACCREC" };
        book.set(invoice.InvoiceNumber, made);
        return json(200, { Invoices: [made] });
      }
      if (url.pathname === "/api.xro/2.0/Payments" && req.method === "PUT") {
        const payment = body.Payments[0];
        for (const item of book.values()) if (item.InvoiceID === payment.Invoice.InvoiceID) { item.AmountDue -= payment.Amount; item.Status = "PAID"; }
        return json(200, { Payments: [{ PaymentID: "p-1" }] });
      }
      json(404, {});
    });
  });
  await new Promise<void>((resolve) => server.listen(39995, "127.0.0.1", resolve));
  process.env.XERO_CLIENT_ID = "client-id";
  process.env.XERO_CLIENT_SECRET = "client-secret";
  process.env.XERO_TOKEN_URL = "http://127.0.0.1:39995/connect/token";
  process.env.XERO_API_URL = "http://127.0.0.1:39995";

  const { getDb } = await import("@/db");
  const { invoices, xeroConnection, xeroInvoiceSync } = await import("@/db/schema");
  const { syncInvoiceToXero, listInvoicesNotInXero, listInvoicesLeftOut, setInvoiceLeftOut } = await import("@/lib/xero/sync");
  const { eq, like } = await import("drizzle-orm");
  const db = getDb();
  const quiet = { error: console.error, info: console.info };
  try {
    const [already] = await db.select({ id: xeroConnection.id }).from(xeroConnection).limit(1);
    if (already) {
      console.log("  -- skipped: this database holds a real Xero connection, and the test would overwrite it");
      return;
    }
    console.error = () => {};
    console.info = () => {};
    const stamp = Date.now();
    const seed = async (n: number, over: Record<string, unknown> = {}) => {
      const [row] = await db.insert(invoices).values({
        invoiceNumber: `NT-INV-TEST-${stamp}-${n}`, kind: "booking", groupRef: `NT-G-XT${stamp}${n}`, publicToken: `xero-test-${stamp}-${n}`,
        customerName: "Test Traveller", customerEmail: "traveller@example.test",
        lines: [{ description: "Windhoek to Swakopmund", quantity: 1, unitAmount: "4400.00", amount: "4400.00" }],
        subtotal: "4400.00", vatRate: "0", vatAmount: "0.00", total: "4400.00", currency: "NAD",
        paymentMethod: "paytoday", paymentReference: `tok-${n}`, paidAt: new Date("2026-12-24T13:05:00Z"), ...over,
      }).returning();
      return row;
    };
    const connect = (over: Record<string, unknown> = {}) => db.insert(xeroConnection).values({
      id: 1, tenantId: "tenant-nt", tenantName: "Namibia Transportation", tenants: [],
      accessToken: seal("access-old", "client-secret"), refreshToken: seal("refresh-old", "client-secret"),
      expiresAt: new Date(Date.now() - 1000), salesAccountCode: "200", cardAccountId: "acc-card", bankAccountId: "acc-bank", ...over,
    }).onConflictDoUpdate({ target: xeroConnection.id, set: { ...over, updatedAt: new Date() } });
    const syncRow = async (id: string) => (await db.select().from(xeroInvoiceSync).where(eq(xeroInvoiceSync.invoiceId, id)))[0];

    const one = await seed(1);
    check("with nothing connected, nothing is sent and nothing breaks", (await syncInvoiceToXero(one)).ok === false && calls.length === 0);

    await connect({ salesAccountCode: null });
    const unset = await syncInvoiceToXero(one);
    check("without the accounts chosen, nothing is sent", !unset.ok && unset.state === "off" && calls.length === 0);
    await connect({ salesAccountCode: "200" });

    const first = await syncInvoiceToXero(one);
    const [stored] = await db.select().from(xeroConnection);
    check("the invoice is sent", first.ok && first.state === "synced", first.ok ? "" : first.message);
    check("an expired sign-in is renewed first, once, and the new one saved", refreshes === 1 && unseal(stored.refreshToken, "client-secret") === "refresh-1" && stored.expiresAt.getTime() > Date.now());
    check("every call names the company and carries the fresh token", calls.length === 3 && calls.every((c) => c.tenant === "tenant-nt" && c.auth === "Bearer access-1"));
    check("it asks before creating, then creates, then records the payment", calls.map((c) => `${c.method} ${c.path.split("?")[0]}`).join(" > ") === "GET /api.xro/2.0/Invoices > PUT /api.xro/2.0/Invoices > PUT /api.xro/2.0/Payments");
    check("the create and the payment each carry their own retry key", calls[1].key === `invoice-${one.invoiceNumber}` && calls[2].key === `payment-${one.invoiceNumber}`);
    const done = await syncRow(one.id);
    check("it is recorded as in Xero and paid", done?.xeroInvoiceId === `xero-${one.invoiceNumber}` && done.paymentRecorded && done.error === null && done.syncedAt !== null);

    calls.length = 0;
    const again = await syncInvoiceToXero(one);
    check("THE RULE: sending it again sends nothing", again.ok && again.state === "already" && calls.length === 0);

    // The answer to a create was lost: Xero has the invoice, we have no record.
    const two = await seed(2);
    book.set(two.invoiceNumber, { InvoiceID: "xero-lost", Total: 4400, AmountDue: 4400, Status: "AUTHORISED", Type: "ACCREC" });
    calls.length = 0;
    const recovered = await syncInvoiceToXero(two);
    check("THE RULE: an invoice Xero already holds is not created twice", recovered.ok && calls.filter((c) => c.method === "PUT" && c.path.endsWith("/Invoices")).length === 0);
    check("its payment is still recorded", calls.some((c) => c.path.endsWith("/Payments")) && (await syncRow(two.id))?.xeroInvoiceId === "xero-lost");

    const three = await seed(3);
    book.set(three.invoiceNumber, { InvoiceID: "xero-paid", Total: 4400, AmountDue: 0, Status: "PAID", Type: "ACCREC" });
    calls.length = 0;
    const settled = await syncInvoiceToXero(three);
    check("THE RULE: an invoice Xero already shows as paid gets no second payment", settled.ok && !calls.some((c) => c.path.endsWith("/Payments")));

    const four = await seed(4);
    wrongTotal = true;
    calls.length = 0;
    const off = await syncInvoiceToXero(four);
    wrongTotal = false;
    check("THE RULE: if Xero totals it differently, no payment is recorded", !off.ok && /5060\.00/.test(off.message) && !calls.some((c) => c.path.endsWith("/Payments")) && (await syncRow(four.id))?.paymentRecorded === false);

    const five = await seed(5);
    failInvoice = true;
    const refused = await syncInvoiceToXero(five);
    failInvoice = false;
    check("a refusal is kept in Xero's own words", !refused.ok && refused.message === "The contact name is too long." && (await syncRow(five.id))?.error === "The contact name is too long.");
    const waiting = (await listInvoicesNotInXero(500)).filter((p) => p.invoice.invoiceNumber.startsWith(`NT-INV-TEST-${stamp}`)).map((p) => p.invoice.id);
    check("what failed is still listed as waiting, what succeeded is not", waiting.includes(five.id) && waiting.includes(four.id) && !waiting.includes(one.id) && !waiting.includes(two.id));
    check("and sending it again once Xero accepts it works", (await syncInvoiceToXero(five)).ok === true && (await syncRow(five.id))?.error === null);

    const seven = await seed(7);
    await setInvoiceLeftOut(seven.id, true);
    calls.length = 0;
    const kept = await syncInvoiceToXero(seven);
    const listed = (await listInvoicesNotInXero(500)).some((p) => p.invoice.id === seven.id);
    check("THE RULE: an invoice left out is never sent and leaves the waiting list", !kept.ok && calls.length === 0 && !listed && (await listInvoicesLeftOut(500)).some((i) => i.id === seven.id));
    await setInvoiceLeftOut(seven.id, false);
    check("put back, it is sent like any other", (await syncInvoiceToXero(seven)).ok === true);

    const six = await seed(6, { paymentMethod: "bank_transfer" });
    calls.length = 0;
    await syncInvoiceToXero(six);
    const pay = calls.find((c) => c.path.endsWith("/Payments"))?.body as { Payments: { Account: { AccountID: string }; Date: string }[] } | undefined;
    check("a bank transfer is recorded against the bank account, on the Namibian date", pay?.Payments[0].Account.AccountID === "acc-bank" && pay.Payments[0].Date === "2026-12-24");

    await db.delete(invoices).where(like(invoices.invoiceNumber, `NT-INV-TEST-${stamp}-%`));
  } finally {
    console.error = quiet.error;
    console.info = quiet.info;
    await db.delete(xeroConnection).where(eq(xeroConnection.tenantId, "tenant-nt")).catch(() => undefined);
    server.close();
  }
}

rows()
  .catch((error) => {
    failed += 1;
    console.log(`  FAIL crashed — ${error instanceof Error ? error.stack : error}`);
  })
  .finally(() => {
    console.log(`\n${passed} passed, ${failed} failed`);
    process.exit(failed > 0 ? 1 : 0);
  });
