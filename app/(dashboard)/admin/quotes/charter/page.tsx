import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeftIcon } from "lucide-react";

import { AdminShell } from "@/components/admin/shell";
import { CharterQuotePlanner } from "@/components/admin/charter-quote-planner";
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
  // Opened from the inbox: the email to quote, if there is one.
  const inboxId = (await searchParams).inbox;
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
        <CharterAiConversationIntake initialConversation={email ? asConversation(email) : ""} />
        <CharterQuotePlanner accounts={accounts} vehicles={vehicles} defaultAccommodationRate={pricing.constants.overnightAllowance} />
      </div>
    </AdminShell>
  );
}
