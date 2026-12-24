import "server-only";

import { findNode } from "@/lib/network/nodes";
import type { RouteView, VehicleClassView } from "@/lib/maps";

import { priceTripLegs } from "./trip";

export type ReturnOffer = {
  fromSlug: string;
  toSlug: string;
  /** The drive back, as the trip page will charge it. */
  returnPrice: string;
  total: string;
};

/**
 * What the drive back costs, for the booking page to state.
 *
 * The booking form used to answer "I also need the return" with "we'll quote
 * it on WhatsApp", which made a traveller ready to pay wait for an operator.
 * The trip page already prices several drives and takes one payment, so this
 * asks the same function it uses, and the figure shown here is the one it
 * will charge.
 *
 * Null whenever that cannot be promised: a route whose ends are not places on
 * the network, a return the model cannot price, or an outward drive the trip
 * page would price differently from this page. In those cases the form keeps
 * its old question and a person answers it.
 */
export async function returnOffer(
  route: Pick<RouteView, "slug">,
  vehicleClass: Pick<VehicleClassView, "id">,
  outwardPrice: string,
): Promise<ReturnOffer | null> {
  const [a, b] = route.slug.split("-to-");
  const from = a ? findNode(a) : undefined;
  const to = b ? findNode(b) : undefined;
  if (!from || !to || from.slug === to.slug) return null;
  try {
    const priced = await priceTripLegs([
      { from: from.slug, to: to.slug, vehicleClassId: vehicleClass.id },
      { from: to.slug, to: from.slug, vehicleClassId: vehicleClass.id },
    ]);
    const [out, back] = priced.legs;
    if (!out?.ok || !back?.ok || !priced.total) return null;
    if (Number(out.price) !== Number(outwardPrice)) return null;
    return { fromSlug: from.slug, toSlug: to.slug, returnPrice: back.price, total: priced.total };
  } catch (error) {
    console.error("[booking] the return could not be priced", error);
    return null;
  }
}
