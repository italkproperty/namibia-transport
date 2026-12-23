import "server-only";

import { cache } from "react";
import { and, asc, desc, eq, inArray } from "drizzle-orm";

import { getDb, isDatabaseConfigured } from "@/db";
import { READ_DEADLINE_MS, withDeadline } from "@/lib/deadline";
import { pricingRules, routes, vehicleClasses } from "@/db/schema";
import { CHARTER_ONLY_CLASS_SLUGS } from "@/lib/charter/defaults";
import {
  CATALOG_ROUTES,
  CATALOG_ROUTES_BY_SLUG,
  CATALOG_VEHICLE_CLASSES,
} from "@/lib/catalog";

import type { CatalogSource, RouteView, VehicleClassView } from "./types";

/**
 * Catalogue reads fall back to lib/catalog.ts when no database is reachable,
 * so the marketing site and booking form work before Supabase is provisioned.
 * The fallback is safe because the seed writes those exact rows, IDs included
 * — and it covers reads only. Writing a booking still requires a database, so
 * nothing can be sold at a guessed price.
 */

let warnedAboutFallback = false;

function noteFallback(reason: string) {
  if (!warnedAboutFallback) {
    warnedAboutFallback = true;
    console.warn(
      `[catalog] serving the static catalogue (${reason}). Run \`npm run db:seed\` once a database is configured.`
    );
  }
}

/* ------------------------------------------------------------------ mapping */

type CatalogRoute = (typeof CATALOG_ROUTES)[number];
type CatalogVehicleClass = (typeof CATALOG_VEHICLE_CLASSES)[number];

function catalogRouteToView(route: CatalogRoute): RouteView {
  return {
    id: route.id as string,
    slug: route.slug,
    originLabel: route.originLabel,
    destinationLabel: route.destinationLabel,
    category: route.category,
    fixedPrice: route.fixedPrice as string,
    pricingUnit: route.pricingUnit ?? "per_vehicle",
    defaultDriverPayout: route.defaultDriverPayout as string,
    currency: route.currency ?? "NAD",
    isActive: route.isActive ?? false,
    distanceKm: (route.distanceKm as string | undefined) ?? null,
    durationMin: route.durationMin ?? null,
    seoTitle: route.seoTitle ?? null,
    seoDescription: route.seoDescription ?? null,
    seoBody: route.seoBody ?? null,
    originLat: route.originLat ?? null,
    originLng: route.originLng ?? null,
    destinationLat: route.destinationLat ?? null,
    destinationLng: route.destinationLng ?? null,
    routeGeometry: null,
    vehiclePrices: {},
  };
}

function catalogVehicleClassToView(
  vehicleClass: CatalogVehicleClass
): VehicleClassView {
  return {
    id: vehicleClass.id as string,
    slug: vehicleClass.slug,
    name: vehicleClass.name,
    description: vehicleClass.description ?? null,
    capacity: vehicleClass.capacity,
    luggageCapacity: vehicleClass.luggageCapacity ?? 2,
    priceMultiplier: (vehicleClass.priceMultiplier as string) ?? "1.00",
  };
}

/** Apply active route/class multiplier rules to the route view. */
function applyVehiclePriceRules(
  route: RouteView,
  rules: Array<typeof pricingRules.$inferSelect>,
): RouteView {
  const vehiclePrices = { ...route.vehiclePrices };
  for (const rule of rules) {
    if (!rule.vehicleClassId || rule.ruleType !== "multiplier") continue;
    if (vehiclePrices[rule.vehicleClassId]) continue;
    const multiplier = Number(rule.amount);
    if (!Number.isFinite(multiplier) || multiplier <= 0) continue;
    vehiclePrices[rule.vehicleClassId] = {
      customerPrice: String(Math.round(Number(route.fixedPrice) * multiplier)),
      driverPayout: String(Math.round(Number(route.defaultDriverPayout) * multiplier)),
    };
  }
  return { ...route, vehiclePrices };
}

/* ------------------------------------------------------------------- reads */

async function listRoutesUncached(
  options: { activeOnly?: boolean } = {}
): Promise<{ routes: RouteView[]; source: CatalogSource }> {
  const { activeOnly = true } = options;

  const fallback = () => ({
    routes: CATALOG_ROUTES.map(catalogRouteToView).filter(
      (route) => !activeOnly || route.isActive
    ),
    source: "fallback" as const,
  });

  if (!isDatabaseConfigured()) {
    noteFallback("DATABASE_URL is not set");
    return fallback();
  }

  try {
    let query = getDb()
      .select({ route: routes, rule: pricingRules })
      .from(routes)
      .leftJoin(
        pricingRules,
        and(
          eq(pricingRules.routeId, routes.id),
          eq(pricingRules.ruleType, "multiplier"),
          eq(pricingRules.isActive, true),
        ),
      )
      .$dynamic()
      .orderBy(
        asc(routes.sortOrder),
        desc(pricingRules.priority),
        desc(pricingRules.updatedAt),
      );

    if (activeOnly) query = query.where(eq(routes.isActive, true));

    const rows = await withDeadline("route catalogue", READ_DEADLINE_MS, () => query);

    // An empty table means "not seeded yet", not "no routes exist".
    if (rows.length === 0) {
      noteFallback("the routes table is empty");
      return fallback();
    }

    const byRoute = new Map<string, RouteView>();
    for (const row of rows) {
      const base = byRoute.get(row.route.id) ?? {
        ...row.route,
        vehiclePrices: {},
      } as RouteView;
      byRoute.set(
        row.route.id,
        row.rule
          ? applyVehiclePriceRules(base, [row.rule])
          : base,
      );
    }

    return { routes: [...byRoute.values()], source: "database" };
  } catch (error) {
    noteFallback(`the database is unreachable: ${describe(error)}`);
    return fallback();
  }
}

export async function getRouteBySlug(slug: string): Promise<RouteView | null> {
  const fallback = () => {
    const route = CATALOG_ROUTES_BY_SLUG.get(slug);
    return route ? catalogRouteToView(route) : null;
  };

  if (!isDatabaseConfigured()) {
    noteFallback("DATABASE_URL is not set");
    return fallback();
  }

  try {
    const rows = await withDeadline("route lookup", READ_DEADLINE_MS, () =>
      getDb()
        .select({ route: routes, rule: pricingRules })
        .from(routes)
        .leftJoin(
          pricingRules,
          and(
            eq(pricingRules.routeId, routes.id),
            eq(pricingRules.ruleType, "multiplier"),
            eq(pricingRules.isActive, true),
          ),
        )
        .where(eq(routes.slug, slug))
        .orderBy(desc(pricingRules.priority), desc(pricingRules.updatedAt)),
    );

    if (rows.length === 0) return fallback();

    const route = { ...rows[0].route, vehiclePrices: {} } as RouteView;
    return applyVehiclePriceRules(
      route,
      rows.flatMap((row) => (row.rule ? [row.rule] : [])),
    );
  } catch (error) {
    noteFallback(`the database is unreachable: ${describe(error)}`);
    return fallback();
  }
}

async function listVehicleClassesUncached(): Promise<VehicleClassView[]> {
  const fallback = () =>
    CATALOG_VEHICLE_CLASSES.map(catalogVehicleClassToView);

  if (!isDatabaseConfigured()) {
    return fallback();
  }

  try {
    const rows = await withDeadline("vehicle catalogue", READ_DEADLINE_MS, () =>
      getDb()
        .select()
        .from(vehicleClasses)
        .where(eq(vehicleClasses.isActive, true))
        .orderBy(asc(vehicleClasses.sortOrder)),
    );

    return rows.length > 0 ? rows : fallback();
  } catch {
    return fallback();
  }
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/*
 * Request-scoped de-duplication.
 *
 * Nothing here was cached, so a page that read the catalogue in its body and
 * again in the header ran the same query twice — and with one database
 * connection per instance, ran it twice in series. React's `cache` collapses
 * identical calls within one render or one server action into a single
 * query, and forgets everything when the request ends, so a fare changed in
 * the admin is live on the very next request. The key is the boolean, not the
 * options object: an object literal is a new identity every call and would
 * never hit.
 */
const listRoutesOnce = cache((activeOnly: boolean) =>
  listRoutesUncached({ activeOnly }),
);

export async function listRoutes(
  options: { activeOnly?: boolean } = {},
): Promise<{ routes: RouteView[]; source: CatalogSource }> {
  return listRoutesOnce(options.activeOnly ?? true);
}

export const listVehicleClasses = cache(listVehicleClassesUncached);

/**
 * Admin-only charter vehicle choices. The 14-seat Quantum is deliberately
 * inactive in the public catalogue: it can be selected for a bespoke charter
 * without silently appearing in standard public transfer booking flows.
 */
export async function listCharterVehicleClasses(): Promise<VehicleClassView[]> {
  const activeClasses = await listVehicleClasses();
  if (!isDatabaseConfigured()) return activeClasses;
  try {
    const rows = await withDeadline("charter-only vehicle classes", READ_DEADLINE_MS, () =>
      getDb()
        .select()
        .from(vehicleClasses)
        .where(inArray(vehicleClasses.slug, [...CHARTER_ONLY_CLASS_SLUGS]))
        .orderBy(asc(vehicleClasses.sortOrder)),
    );
    const charterOnly: VehicleClassView[] = rows.map((row) => ({
      id: row.id,
      slug: row.slug,
      name: row.name,
      description: row.description,
      capacity: row.capacity,
      luggageCapacity: row.luggageCapacity,
      priceMultiplier: row.priceMultiplier,
    }));
    const slugs = new Set(charterOnly.map((item) => item.slug));
    return [...activeClasses.filter((item) => !slugs.has(item.slug)), ...charterOnly];
  } catch {
    return activeClasses;
  }
}
