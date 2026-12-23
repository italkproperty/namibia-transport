import type { Metadata } from "next";

import { AccountActiveButton, AccountForm } from "@/components/admin/account-form";
import { AdminShell } from "@/components/admin/shell";
import { Badge } from "@/components/ui/badge";
import { ACCOUNT_KINDS } from "@/lib/accounts/match";
import { listAccountsWithActivity } from "@/lib/accounts/queries";
import { formatDate } from "@/lib/format";
import { formatNad } from "@/lib/money";

export const metadata: Metadata = {
  title: "Business accounts",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";
export const maxDuration = 30;

/**
 * Tour operators, agencies and companies, saved once.
 *
 * An account is recognised by its email, so its enquiries, quotes and
 * payments collect here without anybody linking them. Figures are what the
 * records carry under that email and nothing estimated.
 */
export default async function AccountsPage() {
  const accounts = await listAccountsWithActivity();
  const kindLabel = (kind: string) => ACCOUNT_KINDS.find((item) => item.value === kind)?.label ?? "Other";

  return (
    <AdminShell active="/admin/accounts">
      <div className="mx-auto max-w-4xl space-y-6">
        <div>
          <h1 className="text-xl font-semibold">Business accounts</h1>
          <p className="text-muted-foreground mt-1 max-w-2xl text-sm leading-snug">
            Save a tour operator, agency or company once. Pick it when you
            quote and its details are filled in; its emails are flagged in the
            inbox; and what it has asked for and paid shows here.
          </p>
        </div>

        {!accounts.ok && (
          <div className="border-warning/40 bg-warning/10 rounded-lg border p-4 text-sm">
            {accounts.needsMigration ? (
              <>
                <p className="font-semibold">The accounts table does not exist yet</p>
                <p className="mt-1">
                  Run the business accounts block at the bottom of <code>db/manual/RUN-ME.sql</code> in the
                  Supabase SQL editor, then reload.
                </p>
              </>
            ) : (
              <p>The accounts did not load. Reload to try again.</p>
            )}
          </div>
        )}

        <section className="bg-card rounded-xl border p-4">
          <h2 className="mb-3 text-sm font-semibold">Add a business</h2>
          <AccountForm />
        </section>

        {accounts.ok && !accounts.activityLoaded && (
          <p className="border-destructive/40 bg-destructive/10 rounded-lg border p-3 text-sm">
            The activity figures did not load, so none are shown. Reload to try again.
          </p>
        )}

        {accounts.ok && (
          <section>
            <h2 className="text-sm font-semibold">Saved businesses ({accounts.rows.length})</h2>
            {accounts.rows.length === 0 && (
              <p className="text-muted-foreground mt-2 text-sm">None yet. Add the agencies that write to you most.</p>
            )}
            <ul className="mt-2 grid gap-3">
              {accounts.rows.map((account) => (
                <li key={account.id} className={`bg-card rounded-xl border p-4 ${account.isActive ? "" : "opacity-70"}`}>
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <p className="font-medium">{account.name}</p>
                    <div className="flex flex-wrap gap-1.5">
                      <Badge variant="secondary">{kindLabel(account.kind)}</Badge>
                      {account.discountPercent && <Badge variant="outline">{Number(account.discountPercent)}% agreed</Badge>}
                      {!account.isActive && <Badge variant="outline">not offered</Badge>}
                    </div>
                  </div>
                  <p className="text-muted-foreground mt-1 text-sm break-words">
                    {[account.contactName, account.email, account.whatsapp, account.emailDomain ? `anyone @${account.emailDomain}` : null]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                  {account.terms && <p className="mt-1 text-sm">Terms: {account.terms}</p>}
                  {account.notes && <p className="text-muted-foreground mt-1 text-sm">{account.notes}</p>}

                  {accounts.activityLoaded && (
                    <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-4">
                      <Figure label="Emails received" value={String(account.activity.emails)} detail={account.activity.lastEmailAt ? `last ${formatDate(account.activity.lastEmailAt)}` : undefined} />
                      <Figure label="Trip quotes not paid" value={String(account.activity.openQuotes)} detail={account.activity.openQuotes > 0 ? formatNad(account.activity.openValue.toFixed(2)) : undefined} />
                      <Figure label="Paid on bookings" value={formatNad(account.activity.paidValue.toFixed(2))} />
                      <Figure label="Charter quotes" value={String(account.activity.charterQuotes)} detail={account.activity.charterPaidValue > 0 ? `${formatNad(account.activity.charterPaidValue.toFixed(2))} paid` : undefined} />
                    </dl>
                  )}

                  <details className="mt-3">
                    <summary className="focus-ring cursor-pointer rounded text-xs font-medium">Edit</summary>
                    <div className="mt-3">
                      <AccountForm account={account} />
                    </div>
                  </details>
                  <div className="mt-2">
                    <AccountActiveButton id={account.id} active={account.isActive} />
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </AdminShell>
  );
}

function Figure({ label, value, detail }: { label: string; value: string; detail?: string }) {
  return (
    <div>
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className="font-medium tabular-nums">{value}</dd>
      {detail && <dd className="text-muted-foreground text-xs">{detail}</dd>}
    </div>
  );
}
