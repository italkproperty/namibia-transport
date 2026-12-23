import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeftIcon } from "lucide-react";

import { AdminShell } from "@/components/admin/shell";
import { AIQuoteAssistant } from "@/components/admin/ai-quote-assistant";
import { ItineraryBuilder } from "@/components/admin/itinerary-builder";
import { QuoteForm } from "@/components/admin/quote-form";
import { pendingMigrations } from "@/lib/admin/migrations";
import { listVehicleClasses } from "@/lib/maps";
import { getPricingConfig, profileFor } from "@/lib/pricing/settings";
import { REGION_LABELS, PLACE_NODES } from "@/lib/network/nodes";
import { isBankTransferConfigured } from "@/lib/payments/bank";
import { listAccountOptions } from "@/lib/accounts/queries";
import { asConversation } from "@/lib/inbox/classify";
import { getInboxMessage } from "@/lib/inbox/queries";
import { ensureVerifiedPlaces } from "@/lib/places/queries";

export const metadata: Metadata = {
  title: "New quote",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";
/**
 * Two minutes, not the thirty seconds the other admin pages get, because the
 * AI quote assistant's server action runs under this page's budget and a
 * Claude call on a long WhatsApp thread can legitimately take a minute. The
 * database work on this page is bounded separately (6s reads, 15s writes),
 * so a dead connection still fails fast; only the model call is allowed the
 * time.
 */
export const maxDuration = 120;

export default async function NewQuotePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  // Opened from the inbox: the email to quote, if there is one.
  const inboxId = (await searchParams).inbox;
  const email = typeof inboxId === "string" ? await getInboxMessage(inboxId) : null;
  // On its own, before the wave below, so that wave stays inside the pool's six sockets.
  const accounts = await listAccountOptions();
  const [vehicleClasses, bankReady, pending, pricing] = await Promise.all([
    listVehicleClasses(),
    Promise.resolve(isBankTransferConfigured()),
    pendingMigrations(),
    getPricingConfig(),
  ]);

  // Each class with the cost profile that prices it, so the quote form can
  // show a sedan and an SUV side by side rather than one baseline figure an
  // operator then has to adjust in their head.
  const quotable = vehicleClasses.map((vehicleClass) => ({
    id: vehicleClass.id,
    name: vehicleClass.name,
    profile: profileFor(pricing, vehicleClass.slug),
    costed: Boolean(
      pricing.profiles.has(vehicleClass.slug) && pricing.stored,
    ),
  }));

  const verified = await ensureVerifiedPlaces();
  // The itinerary builder prices on the server, which knows verified places.
  // The fare reference in the manual form prices in the browser from the
  // built-in model, so it is given the built-in places only.
  const builderPlaces = [
    ...verified.places.map((place) => ({
      slug: place.slug,
      name: place.name,
      region: "Lodges and guest farms",
      isAirport: false,
    })),
    ...PLACE_NODES.map((node) => ({
      slug: node.slug,
      name: node.name,
      region: REGION_LABELS[node.region],
      isAirport: node.isAirport,
    })),
  ];
  const places = PLACE_NODES.map((node) => ({
    slug: node.slug,
    name: node.name,
    region: REGION_LABELS[node.region],
    isAirport: node.isAirport,
  }));

  return (
    <AdminShell active="/admin/quotes">
      <div className="mx-auto max-w-3xl space-y-6">
        <div>
          <Link
            href="/admin/quotes"
            className="text-muted-foreground hover:text-foreground focus-ring inline-flex items-center gap-1.5 rounded-sm text-xs"
          >
            <ArrowLeftIcon className="size-3.5" aria-hidden />
            Quotes
          </Link>
          <h1 className="mt-2 text-xl">Quote a trip</h1>
          <p className="text-muted-foreground mt-1 max-w-xl text-sm text-pretty">
            Any two places in the country, or a whole itinerary with stops. The
            price comes from the road model — distance, surface and the nights a
            driver is away — and comes back as one link to send.
          </p>
          <Link href="/admin/quotes/charter" className="mt-3 inline-flex items-center rounded-md border px-3 py-2 text-sm font-medium hover:bg-muted">
            Open verified charter quote planner
          </Link>
        </div>

        {pending.length > 0 && (
          <div className="border-destructive/30 bg-destructive-subtle/50 rounded-xl border p-4">
            <p className="text-sm font-medium">
              The database is missing{" "}
              {pending.length === 1 ? "a column" : "columns"} this needs
            </p>
            <ul className="text-muted-foreground mt-1.5 grid gap-1 text-sm">
              {pending.map((item) => (
                <li key={item.column}>
                  <code className="text-foreground">{item.column}</code> —{" "}
                  {item.what}
                </li>
              ))}
            </ul>
            <p className="text-muted-foreground mt-2 text-sm leading-snug">
              Run <code className="text-foreground">{pending[0].file}</code> in
              the Supabase SQL editor. It is safe to run twice.
            </p>
          </div>
        )}

        {!bankReady && (
          <div className="border-warning/30 bg-warning-subtle/50 rounded-xl border p-4">
            <p className="text-sm font-medium">
              Bank details are not set on this deployment
            </p>
            <p className="text-muted-foreground mt-1 text-sm leading-snug">
              The quote will show the trip and the fare, but no way to pay. Set{" "}
              <code className="text-foreground">BANK_ACCOUNT_NAME</code>,{" "}
              <code className="text-foreground">BANK_ACCOUNT_NUMBER</code> and{" "}
              <code className="text-foreground">BANK_BRANCH_CODE</code> in
              Vercel, then redeploy.
            </p>
          </div>
        )}

        <AIQuoteAssistant
          initialConversation={email ? asConversation(email) : ""}
          vehicleClasses={vehicleClasses.map((vc) => ({ id: vc.id, name: vc.name }))}
        />

        <ItineraryBuilder places={builderPlaces} accounts={accounts} />

        {/* The builder handles a single leg as a two-stop trip, so this is for
            the other case: a fare already settled on a call, where the model's
            number is not the one that was agreed. */}
        <details className="border-t pt-6">
          <summary className="cursor-pointer text-sm font-semibold">
            Or: one leg at a price already agreed
          </summary>
          <div className="mt-4">
            <QuoteForm
              places={places}
              quotable={quotable}
              constants={pricing.constants}
              vehicleClasses={vehicleClasses.map((vc) => ({
                id: vc.id,
                name: vc.name,
              }))}
            />
          </div>
        </details>
      </div>
    </AdminShell>
  );
}
