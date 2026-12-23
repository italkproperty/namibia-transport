"use server";

import { revalidatePath } from "next/cache";

import gpsReferenced from "@/docs/map-coordinates.json";
import { getDb, isDatabaseConfigured } from "@/db";
import { places } from "@/db/schema";
import { getAdminGateState } from "@/lib/admin/auth";
import { describeDbError, isMissingSchema } from "@/lib/db-error";
import { WRITE_DEADLINE_MS, withDeadline } from "@/lib/deadline";
import { isMapboxConfigured, MapboxRouteProvider } from "@/lib/maps/mapbox";
import { measurementLooksRight, placeCandidates, type GpsPoint } from "@/lib/places/candidates";
import { forgetVerifiedPlaces, listAllPlaces } from "@/lib/places/queries";

export type MeasuredCandidate = {
  slug: string;
  name: string;
  lat: number;
  lng: number;
  anchorSlug: string;
  anchorName: string;
  straightKm: number;
  measuredKm: number | null;
  measuredMin: number | null;
  /** True when the measurement can be accepted without a second look. */
  looksRight: boolean;
};

export type MeasureCandidatesState =
  | { ok: true; rows: MeasuredCandidate[] }
  | { ok: false; message: string }
  | null;

const PER_ROUTE_TIMEOUT_MS = 8_000;
const AT_ONCE = 6;

/**
 * Measure, by road, every position from the GPS-referenced map that is not
 * priced yet. Saves nothing: the operator sees each drive and chooses.
 */
export async function measureCandidatesAction(
  previous: MeasureCandidatesState,
  form: FormData,
): Promise<MeasureCandidatesState> {
  void previous;
  void form;
  const gate = await getAdminGateState();
  if (gate.state !== "signed-in") return { ok: false, message: "Sign in first." };
  if (!isMapboxConfigured()) {
    return { ok: false, message: "Mapbox is not configured on this deployment, so drives cannot be measured. Verify places one at a time above and enter the distance yourself." };
  }
  const existing = await listAllPlaces();
  if (!existing.ok) {
    return {
      ok: false,
      message: existing.needsMigration
        ? "The places table does not exist yet. Run the places block at the bottom of db/manual/RUN-ME.sql first."
        : "The list of saved places did not load. Try again.",
    };
  }
  const candidates = placeCandidates(gpsReferenced as GpsPoint[], existing.rows.map((row) => row.slug));
  if (candidates.length === 0) return { ok: true, rows: [] };

  const provider = new MapboxRouteProvider();
  const rows: MeasuredCandidate[] = [];
  for (let start = 0; start < candidates.length; start += AT_ONCE) {
    const batch = candidates.slice(start, start + AT_ONCE);
    const legs = await Promise.all(
      batch.map((candidate) =>
        Promise.race([
          provider.getLeg({ lat: candidate.anchor.lat, lng: candidate.anchor.lng }, { lat: candidate.lat, lng: candidate.lng }),
          new Promise<null>((resolve) => setTimeout(() => resolve(null), PER_ROUTE_TIMEOUT_MS)),
        ]).catch(() => null),
      ),
    );
    batch.forEach((candidate, index) => {
      const leg = legs[index];
      const measuredKm = leg && leg.distanceKm > 0 ? Math.round(leg.distanceKm * 10) / 10 : null;
      rows.push({
        slug: candidate.slug,
        name: candidate.name,
        lat: candidate.lat,
        lng: candidate.lng,
        anchorSlug: candidate.anchor.slug,
        anchorName: candidate.anchor.name,
        straightKm: candidate.straightKm,
        measuredKm,
        measuredMin: leg && measuredKm !== null ? Math.round(leg.durationMin) : null,
        looksRight: measurementLooksRight(candidate.straightKm, measuredKm),
      });
    });
  }
  return { ok: true, rows };
}

export type SaveCandidatesState = { ok: boolean; message: string } | null;

/**
 * Save the measured places the operator ticked.
 *
 * The form sends only slugs. Position, anchor and name are taken again from
 * the map file on the server, and the distance must be a number the operator
 * was shown, so a saved row is always a real position with a real drive.
 */
export async function saveCandidatesAction(
  previous: SaveCandidatesState,
  form: FormData,
): Promise<SaveCandidatesState> {
  void previous;
  const gate = await getAdminGateState();
  if (gate.state !== "signed-in") return { ok: false, message: "Sign in first." };
  if (!isDatabaseConfigured()) return { ok: false, message: "No database is configured." };

  const picked = new Set(form.getAll("slug").map((value) => String(value)));
  if (picked.size === 0) return { ok: false, message: "Tick at least one place." };

  const existing = await listAllPlaces();
  if (!existing.ok) return { ok: false, message: "The list of saved places did not load. Try again." };
  const candidates = placeCandidates(gpsReferenced as GpsPoint[], existing.rows.map((row) => row.slug));

  const values: (typeof places.$inferInsert)[] = [];
  for (const candidate of candidates) {
    if (!picked.has(candidate.slug)) continue;
    const km = Number(String(form.get(`km:${candidate.slug}`) ?? ""));
    if (!Number.isFinite(km) || km <= 0 || km > 300) continue;
    values.push({
      slug: candidate.slug,
      name: candidate.name,
      lat: candidate.lat.toFixed(6),
      lng: candidate.lng.toFixed(6),
      anchorSlug: candidate.anchor.slug,
      accessKm: km.toFixed(2),
      // Unknown, so the dearer assumption: an access road to a lodge is
      // gravel far more often than not, and a tar one costs us nothing.
      accessSurface: "gravel",
      measuredBy: "mapbox",
      minimumFare: null,
      isActive: true,
    });
  }
  if (values.length === 0) return { ok: false, message: "None of the ticked places had a measured distance to save." };

  try {
    await withDeadline("save places in bulk", WRITE_DEADLINE_MS, () =>
      getDb().insert(places).values(values).onConflictDoNothing({ target: places.slug }),
    );
  } catch (error) {
    console.error("[places] bulk save failed", error);
    if (isMissingSchema(error)) return { ok: false, message: "The places table does not exist yet. Run the places block at the bottom of db/manual/RUN-ME.sql first." };
    return { ok: false, message: describeDbError(error, "Could not save the places.") };
  }
  forgetVerifiedPlaces();
  revalidatePath("/admin/places");
  revalidatePath("/journey");
  return { ok: true, message: `${values.length} ${values.length === 1 ? "place is" : "places are"} now priced to the door.` };
}
