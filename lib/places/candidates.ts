import { isInNamibia } from "@/lib/maps/bounds";
import { NODES_BY_SLUG, type PlaceNode } from "@/lib/network/nodes";
import { nearestRoadNode } from "@/lib/network/place-resolution";

import { placeSlug } from "./slug";

/**
 * Places with a real position that are not priced yet.
 *
 * Verifying lodges one at a time was the bottleneck: fifty-three positions
 * taken from a GPS-referenced road map sat unused because each needed pasting,
 * measuring and saving by hand. A candidate is one of those positions that is
 * not already a town of the road model and not already verified, paired with
 * the node its access road would start from.
 *
 * Nothing here is a saved place. A candidate still has to be measured by road
 * and accepted by an operator; this only decides what is worth measuring.
 */

export type GpsPoint = { name: string; lat: number; lng: number };

export type PlaceCandidate = {
  slug: string;
  name: string;
  lat: number;
  lng: number;
  anchor: Pick<PlaceNode, "slug" | "name" | "lat" | "lng">;
  straightKm: number;
};

export function placeCandidates(points: GpsPoint[], verifiedSlugs: Iterable<string>): PlaceCandidate[] {
  const taken = new Set(verifiedSlugs);
  const seen = new Set<string>();
  const out: PlaceCandidate[] = [];
  for (const point of points) {
    const slug = placeSlug(point.name);
    if (!slug || seen.has(slug) || taken.has(slug) || NODES_BY_SLUG.has(slug)) continue;
    if (!Number.isFinite(point.lat) || !Number.isFinite(point.lng) || !isInNamibia(point)) continue;
    const nearest = nearestRoadNode(point);
    // No town, gate or airport within reach: an access road from nowhere
    // would be a guess, so it is left for an operator to anchor by hand.
    if (!nearest) continue;
    seen.add(slug);
    out.push({
      slug,
      name: point.name,
      lat: point.lat,
      lng: point.lng,
      anchor: { slug: nearest.node.slug, name: nearest.node.name, lat: nearest.node.lat, lng: nearest.node.lng },
      straightKm: Math.round(nearest.km * 10) / 10,
    });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Whether a measured drive is safe to accept without a second look.
 *
 * A drive far longer than the straight line usually means the pin is on the
 * wrong side of a river or fence, or the map has no track to the door and
 * routed to the nearest public road instead. Those are shown but not ticked:
 * a wrong access distance is a wrong price on every quote to that door.
 */
export function measurementLooksRight(straightKm: number, measuredKm: number | null): boolean {
  if (measuredKm === null || !(measuredKm > 0) || measuredKm > 300) return false;
  return measuredKm <= straightKm * 2.5 + 15;
}
