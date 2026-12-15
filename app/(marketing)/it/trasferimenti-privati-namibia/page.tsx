import type { Metadata } from "next";
import { LocalizedPrivateTransfersPage } from "@/components/marketing/localized-private-transfers";
import { SITE } from "@/lib/site";

const url = `${SITE.url}/it/trasferimenti-privati-namibia`;

export const metadata: Metadata = {
  title: "Trasferimenti privati in Namibia | Autista privato",
  description: "Organizza trasferimenti privati in Namibia tra aeroporto, Windhoek, Etosha, Sossusvlei e lodge. Ricevi un preventivo prima di confermare.",
  alternates: { canonical: url, languages: { it: url, en: `${SITE.url}/`, "x-default": `${SITE.url}/` } },
  openGraph: { type: "website", url, title: "Trasferimenti privati in Namibia", description: "Il tuo veicolo privato per trasferimenti e viaggi in Namibia.", siteName: SITE.name, locale: "it_IT" },
};

export const revalidate = 3600;

export default function Page() {
  return <LocalizedPrivateTransfersPage locale="it" />;
}
