import type { Metadata } from "next";
import { eq } from "drizzle-orm";

import { AdminShell } from "@/components/admin/shell";
import { XeroAccountsForm, XeroDisconnectButton, XeroInvoiceRowActions, XeroOrganisationForm, XeroSendButton } from "@/components/admin/xero-forms";
import { getDb, isDatabaseConfigured } from "@/db";
import { xeroConnection } from "@/db/schema";
import { isMissingSchema } from "@/lib/db-error";
import { formatDate } from "@/lib/format";
import { formatNad } from "@/lib/money";
import { xeroCall, XeroError } from "@/lib/xero/client";
import { getXeroConfig, xeroRedirectUri } from "@/lib/xero/config";
import { readXeroAccounts, type XeroAccount } from "@/lib/xero/payload";
import { countInvoicesInXero, listInvoicesLeftOut, listInvoicesNotInXero, type PendingInvoice } from "@/lib/xero/sync";
import type { Invoice } from "@/db/schema";

export const metadata: Metadata = { title: "Xero", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const OUTCOMES: Record<string, { ok: boolean; text: string }> = {
  connected: { ok: true, text: "Xero is connected." },
  keys: { ok: false, text: "The two Xero keys are not set in Vercel yet. Follow the steps below." },
  state: { ok: false, text: "The approval did not come back to the browser that started it. Press Connect Xero again." },
  declined: { ok: false, text: "Xero did not approve the connection. Nothing was changed." },
  "no-organisation": { ok: false, text: "Xero approved the sign-in but gave access to no organisation. Press Connect Xero again and tick the company." },
  migration: { ok: false, text: "The Xero tables are not in the database yet. Run the Xero block of the SQL in Supabase, then connect again." },
  refused: { ok: false, text: "Xero refused the keys. Check the Client ID and Client Secret in Vercel match the app in Xero's developer portal, and that the redirect address below is entered there exactly." },
  failed: { ok: false, text: "The connection could not be saved. Try again." },
  database: { ok: false, text: "No database is configured on this deployment." },
};

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return <section className="min-w-0 space-y-3 rounded-xl border bg-card p-4"><h2 className="font-semibold">{title}</h2>{children}</section>;
}

function Note({ children }: { children: React.ReactNode }) {
  return <div role="alert" className="rounded-lg border border-amber-400/50 bg-amber-50 p-4 text-sm text-amber-950">{children}</div>;
}

export default async function XeroPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const outcome = OUTCOMES[String((await searchParams).xero ?? "")];
  const config = getXeroConfig();
  const redirectUri = xeroRedirectUri();

  let connection: typeof xeroConnection.$inferSelect | undefined;
  let needsMigration = false;
  let loadProblem = "";
  let pending: PendingInvoice[] = [];
  let inXero = 0;
  let leftOut: Invoice[] = [];
  if (isDatabaseConfigured()) {
    try {
      [connection] = await getDb().select().from(xeroConnection).where(eq(xeroConnection.id, 1)).limit(1);
      pending = await listInvoicesNotInXero(100);
      inXero = await countInvoicesInXero();
      leftOut = await listInvoicesLeftOut();
    } catch (error) {
      if (isMissingSchema(error)) needsMigration = true;
      else {
        console.error("[xero] page could not load", error);
        loadProblem = "The Xero details could not be loaded just now. Reload the page.";
      }
    }
  }

  let accounts: XeroAccount[] = [];
  let accountsProblem = "";
  if (config && connection?.tenantId) {
    try {
      accounts = readXeroAccounts(await xeroCall("/Accounts"));
    } catch (error) {
      console.error("[xero] could not read the chart of accounts", error);
      accountsProblem = error instanceof XeroError ? error.message : "Xero's list of accounts could not be read just now.";
    }
  }
  const sales = accounts.filter((account) => account.class === "REVENUE" && account.code);
  const payments = accounts.filter((account) => account.takesPayments);
  const organisations = Array.isArray(connection?.tenants)
    ? (connection.tenants as { id?: unknown; name?: unknown }[]).flatMap((tenant) => typeof tenant.id === "string" && typeof tenant.name === "string" ? [{ value: tenant.id, label: tenant.name }] : [])
    : [];
  const ready = Boolean(connection?.tenantId && connection.salesAccountCode && connection.cardAccountId && connection.bankAccountId);

  return (
    <AdminShell active="/admin/xero">
      <div className="mx-auto w-full min-w-0 max-w-3xl space-y-5">
        <div>
          <h1 className="text-xl">Xero</h1>
          <p className="mt-1 text-sm text-muted-foreground">Every invoice this website issues is posted to Xero as a paid sales invoice, with the same invoice number. Xero is told what was paid here; nothing in Xero changes a booking.</p>
        </div>

        {outcome && <div role={outcome.ok ? "status" : "alert"} className={outcome.ok ? "rounded-lg border border-emerald-500/30 bg-emerald-50 p-4 text-sm text-emerald-950" : "rounded-lg border border-amber-400/50 bg-amber-50 p-4 text-sm text-amber-950"}>{outcome.text}</div>}
        {!isDatabaseConfigured() && <Note>No database is configured on this deployment.</Note>}
        {needsMigration && <Note>The Xero tables are not in the database yet. Run the Xero block at the bottom of the SQL in Supabase, then reload this page. Invoices are still issued as before in the meantime.</Note>}
        {loadProblem && <Note>{loadProblem}</Note>}

        {!config && (
          <Panel title="Step 1: create the Xero app and add its two keys">
            <ol className="list-decimal space-y-2 pl-5 text-sm">
              <li>Sign in at developer.xero.com, open My Apps and create a new app of the type Web app.</li>
              <li>Where it asks for a redirect address, enter exactly: <code className="break-all rounded bg-muted px-1.5 py-0.5">{redirectUri}</code></li>
              <li>Copy the app&apos;s Client ID, and generate and copy a Client Secret.</li>
              <li>In Vercel, add them to this project as <code className="rounded bg-muted px-1.5 py-0.5">XERO_CLIENT_ID</code> and <code className="rounded bg-muted px-1.5 py-0.5">XERO_CLIENT_SECRET</code>, then redeploy.</li>
            </ol>
            <p className="text-xs text-muted-foreground">The secret opens your books. Put it in Vercel only; never send it in a message or an email.</p>
          </Panel>
        )}

        {config && !needsMigration && !connection && (
          <Panel title="Step 2: connect your Xero company">
            <p className="text-sm">You will be sent to Xero to approve. If you have more than one company there, tick the one this website&apos;s income belongs to.</p>
            <a href="/api/xero/connect" className="inline-flex rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90">Connect Xero</a>
            <p className="text-xs text-muted-foreground">Redirect address registered with Xero must be exactly: <span className="break-all">{redirectUri}</span></p>
          </Panel>
        )}

        {config && connection && (
          <>
            <Panel title="Connection">
              <p className="text-sm">{connection.tenantName ? <>Connected to <strong>{connection.tenantName}</strong>.</> : "Connected, but no company has been chosen yet."} <span className="text-muted-foreground">Last approved {formatDate(connection.updatedAt)}.</span></p>
              {(organisations.length > 1 || !connection.tenantId) && organisations.length > 0 && <XeroOrganisationForm organisations={organisations} current={connection.tenantId ?? ""} />}
              <div className="flex flex-wrap items-start gap-3">
                <a href="/api/xero/connect" className="inline-flex h-9 items-center rounded-md border px-4 text-sm font-medium hover:bg-muted">Approve again</a>
                <XeroDisconnectButton />
              </div>
            </Panel>

            {connection.tenantId && (
              <Panel title="Where the money is recorded">
                {accountsProblem && <Note>{accountsProblem}</Note>}
                {!accountsProblem && payments.length === 0 && <Note>This Xero company has no bank account yet, so a payment has nowhere to be recorded. In Xero, add the bank account your customers pay into (Accounting, then Bank accounts, then Add Bank Account), and reload this page.</Note>}
                {!accountsProblem && sales.length > 0 && payments.length > 0 && (
                  <XeroAccountsForm
                    sales={sales.map((account) => ({ value: account.code, label: `${account.code} · ${account.name}` }))}
                    payments={payments.map((account) => ({ value: account.id, label: account.code ? `${account.code} · ${account.name}` : account.name }))}
                    current={{ sales: connection.salesAccountCode ?? "", card: connection.cardAccountId ?? "", bank: connection.bankAccountId ?? "" }}
                  />
                )}
                <p className="text-xs text-muted-foreground">PayToday pays card money into your bank a few days later and keeps its fee. If you want that tracked exactly, create a separate &quot;PayToday clearing&quot; account in Xero with payments enabled, and choose it for card payments.</p>
              </Panel>
            )}

            <Panel title="Invoices">
              <p className="text-sm">{inXero} in Xero. {pending.length === 0 ? "None waiting." : `${pending.length} not in Xero yet.`}{leftOut.length > 0 ? ` ${leftOut.length} left out.` : ""}</p>
              <p className="text-sm text-muted-foreground">A new invoice is sent by itself the moment a payment is confirmed. The list below is what was issued before Xero was connected, or could not be sent. Press <strong>Leave out</strong> on anything that should not be in your books: a test payment you refunded, or income you already entered in Xero by hand.</p>
              {!ready && pending.length > 0 && <p className="text-sm text-muted-foreground">Choose the accounts above before sending.</p>}
              {ready && <XeroSendButton count={pending.length} />}
              {pending.length > 0 && (
                <div className="relative overflow-x-auto">
                  <table className="w-full min-w-[36rem] text-sm">
                    <thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="py-2 pr-3 font-medium">Invoice</th><th className="py-2 pr-3 font-medium">Customer</th><th className="py-2 pr-3 font-medium">Paid</th><th className="py-2 text-right font-medium">Total</th><th className="py-2" aria-label="Actions" /></tr></thead>
                    <tbody>
                      {pending.map(({ invoice, error }) => (
                        <tr key={invoice.id} className="border-b align-top last:border-0">
                          <td className="py-2 pr-3 font-medium whitespace-nowrap">{invoice.invoiceNumber}</td>
                          <td className="py-2 pr-3">{invoice.customerName}{error && <span className="mt-1 block text-xs text-amber-900">{error}</span>}</td>
                          <td className="py-2 pr-3 whitespace-nowrap text-muted-foreground">{formatDate(invoice.paidAt)}</td>
                          <td className="py-2 text-right tabular-nums whitespace-nowrap">{formatNad(invoice.total)}</td>
                          <td className="py-2 pl-2"><XeroInvoiceRowActions invoiceId={invoice.id} canSend={ready} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {leftOut.length > 0 && (
                <details>
                  <summary className="cursor-pointer text-sm text-muted-foreground">Left out of Xero ({leftOut.length})</summary>
                  <ul className="mt-2 space-y-2">
                    {leftOut.map((invoice) => (
                      <li key={invoice.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                        <span>{invoice.invoiceNumber} · {invoice.customerName} · {formatNad(invoice.total)}</span>
                        <XeroInvoiceRowActions invoiceId={invoice.id} canSend={false} leftOut />
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </Panel>
          </>
        )}
      </div>
    </AdminShell>
  );
}
