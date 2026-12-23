import type { Metadata } from "next";
import { LocalizedPrivateTransfersPage } from "@/components/marketing/localized-private-transfers";
import { SITE } from "@/lib/site";

const url = `${SITE.url}/fr/transferts-prives-namibie`;

export const metadata: Metadata = {
  title: "Transferts privés en Namibie | Chauffeur privé",
  description: "Organisez vos transferts privés en Namibie entre l’aéroport, Windhoek, Etosha, Sossusvlei et les lodges. Demandez un tarif avant de confirmer.",
  alternates: { canonical: url, languages: { fr: url, en: `${SITE.url}/`, "x-default": `${SITE.url}/` } },
  openGraph: { type: "website", url, title: "Transferts privés en Namibie", description: "Votre véhicule privé pour les transferts et trajets en Namibie.", siteName: SITE.name, locale: "fr_FR" },
};

export const revalidate = 3600;

export default function Page() {
  return <LocalizedPrivateTransfersPage locale="fr" />;
}
