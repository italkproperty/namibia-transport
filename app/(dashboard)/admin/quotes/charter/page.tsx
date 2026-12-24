import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeftIcon } from "lucide-react";

import { AdminShell } from "@/components/admin/shell";
import { desc, eq } from "drizzle-orm";
import { CharterQuotePlanner, type CharterEditing } from "@/components/admin/charter-quote-planner";
import { getDb, isDatabaseConfigured } from "@/db";
import { charterQuoteVersions, charterQuotes } from "@/db/schema";
import { readEditableCharter } from "@/lib/charter/edit";
import { READ_DEADLINE_MS, withDeadline } from "@/lib/deadline";
import { CharterAiConversationIntake } from "@/components/admin/charter-ai-conversation-intake";
import { listCharterVehicleClasses } from "@/lib/maps";
import { getCharterCostSettings } from "@/lib/charter/settings";
import { listAccountOptions } from "@/lib/accounts/queries";
import { asConversation } from "@/lib/inbox/classify";
import { getInboxMessage } from "@/lib/inbox/queries";
import { getPricingConfig } from "@/lib/pricing/settings";

export const metadata: Metadata = {
  title: "Charter quote planner",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";
/** Two minutes, as on the transfer quote page and for the same reason: the
 *  AI intake's server action runs under this budget, and reading a long
 *  itinerary email can take the better part of a minute. Database work on
 *  this page is bounded separately, so a dead connection still fails fast. */
export const maxDuration = 120;

export default async function CharterQuotePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const query = await searchParams;
  // Opened from a saved quote, to change it.
  // ...or to start a separate quote from it, leaving the original alone.
  const isCopy = typeof query.copy === "string";
  const sourceId = isCopy ? query.copy : query.edit;
  const editId = typeof sourceId === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(sourceId) ? sourceId : null;
  let editing: CharterEditing | undefined;
  let editProblem = "";
  if (editId) {
    if (!isDatabaseConfigured()) {
      editProblem = "The database is not configured on this deployment.";
    } else {
      try {
        const db = getDb();
        const [quote] = await withDeadline("charter edit: quote", READ_DEADLINE_MS, () =>
          db.select().from(charterQuotes).where(eq(charterQuotes.id, editId)).limit(1),
        );
        const [latest] = quote
          ? await withDeadline("charter edit: version", READ_DEADLINE_MS, () =>
              db.select().from(charterQuoteVersions)
                .where(eq(charterQuoteVersions.quoteId, editId))
                .orderBy(desc(charterQuoteVersions.version)).limit(1),
            )
          : [];
        const prefill = latest ? readEditableCharter(latest.snapshot) : null;
        if (!quote) editProblem = "That quote could not be found. It may have been removed.";
        else if (!isCopy && quote.status !== "draft" && quote.status !== "sent") editProblem = `Quote ${quote.quoteNumber} is ${quote.status}, so it can no longer be changed.`;
        else if (!prefill) editProblem = `Quote ${quote.quoteNumber} was saved in an older form that cannot be reopened. Build it again below${isCopy ? "" : "; its price can still be changed on its own page"}.`;
        else editing = {
          mode: isCopy ? "copy" : "edit",
          id: quote.id,
          quoteNumber: quote.quoteNumber,
          wasSent: quote.status === "sent",
          customer: { name: quote.customerName, email: quote.customerEmail ?? "", whatsapp: quote.customerWhatsapp ?? "" },
          prefill,
        };
      } catch (error) {
        console.error("[charter-quote] could not open a quote for editing", error);
        editProblem = "The saved quote could not be loaded just now. Reload the page to try again.";
      }
    }
  }
  // Opened from the inbox: the email to quote, if there is one.
  const inboxId = query.inbox;
  const email = typeof inboxId === "string" ? await getInboxMessage(inboxId) : null;
  // On its own, before the wave below, so that wave stays inside the pool's six sockets.
  const accounts = await listAccountOptions();
  const [classes, settings, pricing] = await Promise.all([
    listCharterVehicleClasses(),
    getCharterCostSettings(),
    // The driver's bed is already a setting on the public fare model; a
    // charter uses the same figure instead of asking for it on every quote.
    getPricingConfig(),
  ]);
  const vehicles = classes.map((vehicle) => ({
    id: vehicle.id,
    name: vehicle.name,
    hasProfile: settings.profiles.some((profile) => profile.vehicleClassId === vehicle.id),
  }));

  return (
    <AdminShell active="/admin/quotes">
      <div className="mx-auto max-w-4xl space-y-6">
        <Link
          href="/admin/quotes/new"
          className="text-muted-foreground hover:text-foreground focus-ring inline-flex items-center gap-1.5 rounded-sm text-xs"
        >
          <ArrowLeftIcon className="size-3.5" aria-hidden />
          Standard quote builder
        </Link>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="mt-2 text-xl">Charter quote planner</h1>
            <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
              A separate route and cost model for bespoke multi-stop charters. This does not change existing public transfer fares.
            </p>
          </div>
          <Link href="/admin/quotes/charter/drafts" className="rounded-md border px-3 py-2 text-sm hover:bg-muted">Saved charter drafts</Link>
        </div>
        {!settings.stored && (
          <div className="rounded-lg border border-amber-400/50 bg-amber-50 p-4 text-sm text-amber-950">
            Charter settings have not been saved yet. Open <Link className="underline font-medium" href="/admin/pricing">Admin → Pricing</Link> and save the charter vehicle profiles before pricing.
          </div>
        )}
        {editProblem && <div role="alert" className="rounded-lg border border-amber-400/50 bg-amber-50 p-4 text-sm text-amber-950">{editProblem}</div>}
        {editing && <Link href={`/admin/quotes/charter/drafts/${editing.id}`} className="text-muted-foreground hover:text-foreground text-sm underline underline-offset-4">Back to {editing.quoteNumber}{editing.mode === "edit" ? " without changing it" : ""}</Link>}
        {!editing && <CharterAiConversationIntake initialConversation={email ? asConversation(email) : ""} />}
        <CharterQuotePlanner key={editing ? `${editing.mode}-${editing.id}` : "new"} editing={editing} accounts={accounts} vehicles={vehicles} defaultAccommodationRate={pricing.constants.overnightAllowance} />
      </div>
    </AdminShell>
  );
}
