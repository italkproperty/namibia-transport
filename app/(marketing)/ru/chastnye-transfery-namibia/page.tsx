import type { Metadata } from "next";
import { LocalizedPrivateTransfersPage } from "@/components/marketing/localized-private-transfers";
import { SITE } from "@/lib/site";

const url = `${SITE.url}/ru/chastnye-transfery-namibia`;

export const metadata: Metadata = {
  title: "Частные трансферы в Намибии | Личный водитель",
  description: "Организуйте частные поездки по Намибии: аэропорт, Виндхук, Этоша, Соссусфлей и лоджи. Узнайте стоимость до подтверждения.",
  alternates: { canonical: url, languages: { ru: url, en: `${SITE.url}/`, "x-default": `${SITE.url}/` } },
  openGraph: { type: "website", url, title: "Частные трансферы в Намибии", description: "Отдельный автомобиль для поездок по Намибии.", siteName: SITE.name, locale: "ru_RU" },
};

export const revalidate = 3600;

export default function Page() {
  return <LocalizedPrivateTransfersPage locale="ru" />;
}
