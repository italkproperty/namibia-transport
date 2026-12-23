import type { MetadataRoute } from "next";

import { GUIDES } from "@/lib/guides";
import { listRoutes } from "@/lib/maps";
import { DESTINATIONS } from "@/lib/network/destinations";
import { LEGS } from "@/lib/network/legs";
import { SITE } from "@/lib/site";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const { routes } = await listRoutes({ activeOnly: true });

  const routePages = routes.map((route) => ({
    url: `${SITE.url}/transfers/${route.slug}`,
    changeFrequency: "weekly" as const,
    priority: 0.9,
  }));

  const guidePages = GUIDES.map((guide) => ({
    url: `${SITE.url}/guides/${guide.slug}`,
    changeFrequency: "monthly" as const,
    priority: 0.7,
  }));

  // One page per place people are going, as opposed to one per pair. These
  // answer a broader question than a leg page and sit above them, just under
  // the curated routes that sell the journey outright.
  const destinationPages = DESTINATIONS.map((destination) => ({
    url: `${SITE.url}/destinations/${destination.slug}`,
    changeFrequency: "monthly" as const,
    priority: 0.8,
  }));

  // One page per leg people actually drive. Below the curated routes and the
  // guides in priority: these answer a narrower question and should not
  // outrank the pages that sell the journey.
  const legPages = LEGS.map((leg) => ({
    url: `${SITE.url}/drive/${leg.slug}`,
    changeFrequency: "monthly" as const,
    priority: 0.6,
  }));

  const localizedTransferPages = [
    "/fr/transferts-prives-namibie",
    "/nl/privevervoer-namibie",
    "/it/trasferimenti-privati-namibia",
    "/ru/chastnye-transfery-namibia",
  ].map((path) => ({
    url: `${SITE.url}${path}`,
    changeFrequency: "monthly" as const,
    priority: 0.9,
  }));

  return [
    { url: SITE.url, changeFrequency: "daily", priority: 1 },
    ...routePages,
    ...guidePages,
    ...destinationPages,
    ...legPages,
    ...localizedTransferPages,
    {
      url: `${SITE.url}/de/namibia-rundreise-mit-fahrer`,
      changeFrequency: "monthly",
      priority: 0.9,
    },
    { url: `${SITE.url}/drive`, changeFrequency: "weekly", priority: 0.8 },
    {
      url: `${SITE.url}/destinations`,
      changeFrequency: "weekly",
      priority: 0.9,
    },
    { url: `${SITE.url}/transfers`, changeFrequency: "weekly", priority: 0.9 },
    { url: `${SITE.url}/journey`, changeFrequency: "weekly", priority: 0.8 },
    {
      url: `${SITE.url}/self-drive`,
      changeFrequency: "monthly",
      priority: 0.9,
    },
    { url: `${SITE.url}/vehicles`, changeFrequency: "monthly", priority: 0.6 },
    { url: `${SITE.url}/corporate`, changeFrequency: "weekly", priority: 0.8 },
    { url: `${SITE.url}/south-african-travellers`, changeFrequency: "monthly", priority: 0.8 },
    {
      url: `${SITE.url}/methodology`,
      changeFrequency: "monthly",
      priority: 0.6,
    },
    { url: `${SITE.url}/about`, changeFrequency: "monthly", priority: 0.5 },
    { url: `${SITE.url}/contact`, changeFrequency: "monthly", priority: 0.5 },
    { url: `${SITE.url}/terms`, changeFrequency: "monthly", priority: 0.3 },
    { url: `${SITE.url}/privacy`, changeFrequency: "monthly", priority: 0.3 },
    { url: `${SITE.url}/payments`, changeFrequency: "monthly", priority: 0.4 },
  ];
}
