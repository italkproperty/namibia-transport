import type { Metadata } from "next";
import { LocalizedPrivateTransfersPage } from "@/components/marketing/localized-private-transfers";
import { SITE } from "@/lib/site";

const url = `${SITE.url}/nl/privevervoer-namibie`;

export const metadata: Metadata = {
  title: "Privévervoer in Namibië | Privéchauffeur",
  description: "Regel privétransfers in Namibië tussen de luchthaven, Windhoek, Etosha, Sossusvlei en lodges. Ontvang vooraf een prijsopgave.",
  alternates: { canonical: url, languages: { nl: url, en: `${SITE.url}/`, "x-default": `${SITE.url}/` } },
  openGraph: { type: "website", url, title: "Privévervoer in Namibië", description: "Uw eigen voertuig voor transfers en ritten in Namibië.", siteName: SITE.name, locale: "nl_NL" },
};

export const revalidate = 3600;

export default function Page() {
  return <LocalizedPrivateTransfersPage locale="nl" />;
}
