import type { Metadata } from "next";
import Link from "next/link";

import { TripBuilder } from "@/components/booking/trip-builder";
import { SiteFooter } from "@/components/marketing/site-footer";
import { SiteHeader } from "@/components/marketing/site-header";
import { listVehicleClasses } from "@/lib/maps";
import { findNode } from "@/lib/network/nodes";
import { ensureVerifiedPlaces } from "@/lib/places/queries";
import { SITE } from "@/lib/site";

export const metadata: Metadata = {
  title: "Plan a trip with several drives",
  description: `Build a trip of several private transfers across Namibia, see one fixed total and pay once, with ${SITE.name}.`,
  alternates: { canonical: "/trip" },
};

export const maxDuration = 30;

type PageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

function one(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/**
 * Several drives, one payment.
 *
 * The journey page answers "what does A to B cost". A real trip is A to B on
 * Monday and B to C on Tuesday, and until this page existed that meant an
 * email and a wait. `?from=&to=` carries a pair over from the journey page so
 * the first drive is already filled in.
 */
export default async function TripPage({ searchParams }: PageProps) {
  const [vehicleClasses, params, verified] = await Promise.all([
    listVehicleClasses(),
    searchParams,
    ensureVerifiedPlaces(),
  ]);

  const from = findNode(one(params.from) ?? "")?.slug ?? "";
  const to = findNode(one(params.to) ?? "")?.slug ?? "";
  const initial =
    from && to && from !== to
      ? [
          { from, to },
          { from: to, to: "" },
        ]
      : [
          { from: "", to: "" },
          { from: "", to: "" },
        ];

  return (
    <div className="flex min-h-svh flex-col">
      <SiteHeader />
      <main id="main" className="flex-1">
        <div className="mx-auto max-w-2xl px-4 py-8 sm:px-6 sm:py-12">
          <h1 className="text-2xl sm:text-3xl">Plan a trip with several drives</h1>
          <p className="text-muted-foreground mt-2 text-sm sm:text-base">
            Add each drive, choose a vehicle for it, and see one fixed total.
            You pay once, and each drive gets its own driver booking.
          </p>
          <div className="mt-6">
            <TripBuilder
              vehicleClasses={vehicleClasses}
              verifiedPlaces={verified.places}
              initial={initial}
            />
          </div>
          <p className="text-muted-foreground mt-8 text-xs">
            Only one drive?{" "}
            <Link href="/journey" className="underline">
              Price a single journey
            </Link>
            . A driver who stays with you for several days is a private
            charter:{" "}
            <Link href="/contact" className="underline">
              ask us for a quote
            </Link>
            .
          </p>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
