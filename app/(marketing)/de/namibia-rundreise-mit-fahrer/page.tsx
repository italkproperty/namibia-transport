import type { Metadata } from "next";
import Link from "next/link";

import { BrandMark } from "@/components/brand/logo";
import { SiteFooter } from "@/components/marketing/site-footer";
import { getCompanyInfo, whatsappLink } from "@/lib/company";
import { SITE } from "@/lib/site";

const PAGE_URL = `${SITE.url}/de/namibia-rundreise-mit-fahrer`;
const TRIP_HREF =
  "/trip?utm_source=google&utm_medium=cpc&utm_campaign=dach_private_charter&utm_content=multi_stop";
const CHARTER_MESSAGE =
  "Guten Tag Namibia Transport. Ich plane eine mehrtägige Namibia-Rundreise mit privatem Fahrer. Bitte helfen Sie mir mit einem individuellen Charterangebot.";

export const metadata: Metadata = {
  title: "Namibia Rundreise mit privatem Fahrer | Mehrtages-Charter",
  description:
    "Planen Sie Ihre Namibia-Rundreise mit privatem Fahrzeug und Fahrer. Individuelle Mehrtages-Charter, Lodge-Transfers und mehrere Reiseziele in einer Route.",
  alternates: { canonical: PAGE_URL },
  openGraph: {
    type: "website",
    url: PAGE_URL,
    title: "Namibia Rundreise mit privatem Fahrer",
    description:
      "Ein privates Fahrzeug, ein professioneller Fahrer und eine individuell geplante Route durch Namibia.",
    siteName: SITE.name,
    locale: "de_DE",
  },
};

export const revalidate = 3600;

const destinations = [
  {
    number: "01",
    title: "Sossusvlei & Namib-Wüste",
    detail: "Rote Dünen, weite Wüstenlandschaften und Übernachtungen in der Region Sesriem.",
  },
  {
    number: "02",
    title: "Swakopmund & Atlantikküste",
    detail: "Weiterfahrt von der Wüste an die Küste – mit Zeit für Ihre geplanten Aufenthalte.",
  },
  {
    number: "03",
    title: "Damaraland",
    detail: "Lange Landschaftsfahrten und Lodge-Wechsel zwischen den abgelegenen Regionen.",
  },
  {
    number: "04",
    title: "Etosha-Nationalpark",
    detail: "Privater Transfer zu Ihrer Lodge und Weiterfahrt zum nächsten Reiseziel.",
  },
];

const faqs = [
  {
    question: "Kann ich mehrere Reiseziele in einer Anfrage kombinieren?",
    answer:
      "Ja. Teilen Sie uns Ihre geplanten Orte, Lodges, Reisedaten und Aufenthaltsdauer mit. Wir prüfen die Strecke und erstellen ein individuelles Transportangebot.",
  },
  {
    question: "Bleibt derselbe Fahrer während der gesamten Rundreise bei uns?",
    answer:
      "Das hängt von Ihrer Route, den Reisedaten und der vereinbarten Charterleistung ab. Teilen Sie uns mit, ob Sie einen Fahrer wünschen, der Sie während der gesamten Reise begleitet.",
  },
  {
    question: "Sind Unterkunft, Parkgebühren und Aktivitäten enthalten?",
    answer:
      "Unser Angebot bezieht sich auf den vereinbarten Transport. Unterkunft, Parkeintritte, Aktivitäten und Mahlzeiten sind nur enthalten, wenn sie ausdrücklich im Angebot aufgeführt sind.",
  },
  {
    question: "Kann ich mehrere einzelne Fahrten online buchen und einmal bezahlen?",
    answer:
      "Ja. Mit unserem Reiseplaner können Sie mehrere Fahrten hinzufügen, Fahrzeuge und Zeiten auswählen und einen Gesamtpreis für die Fahrten erhalten. Die Zahlung erfolgt einmal für die gesamte Reiseroute.",
  },
];

export default function GermanNamibiaCharterPage() {
  const company = getCompanyInfo();
  const whatsappHref = company.whatsapp
    ? whatsappLink(company.whatsapp, CHARTER_MESSAGE)
    : null;

  return (
    <div lang="de" className="bg-background text-foreground flex min-h-svh flex-col">
      <header className="flex items-center justify-between border-b px-4 py-4 sm:px-6">
        <Link href="/de/namibia-rundreise-mit-fahrer" className="flex items-center gap-2" aria-label="Namibia Transport">
          <BrandMark size={34} />
          <span className="font-semibold tracking-tight">Namibia Transport</span>
        </Link>
        <Link
          href={TRIP_HREF}
          className="press bg-brand text-brand-foreground hover:bg-brand-hover rounded-md px-4 py-2 text-sm font-medium"
        >
          Reise planen
        </Link>
      </header>

      <main id="main" className="flex-1">
        <section className="bg-foreground text-background relative overflow-hidden">
          <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-24">
            <p className="text-background/60 font-mono text-xs tracking-[0.18em] uppercase">
              Private Namibia-Charter · Deutschland · Österreich · Schweiz
            </p>
            <h1 className="mt-5 max-w-4xl text-4xl leading-[1.04] font-semibold tracking-tight sm:text-6xl">
              Namibia entdecken.
              <br />
              Mit Ihrem eigenen Fahrer.
            </h1>
            <p className="text-background/75 mt-6 max-w-2xl text-base leading-relaxed sm:text-xl">
              Verbinden Sie Windhoek, Sossusvlei, Swakopmund, Damaraland und
              Etosha zu einer Reise. Wir organisieren Ihren privaten Transport
              zwischen den Reisezielen – passend zu Ihrer Route und Ihren Lodges.
            </p>
            <div className="mt-8 flex flex-col gap-3 sm:flex-row">
              {whatsappHref && (
                <a
                  href={whatsappHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="press bg-brand text-brand-foreground hover:bg-brand-hover inline-flex min-h-12 items-center justify-center rounded-md px-6 text-sm font-semibold"
                >
                  Individuelles Charterangebot anfragen
                </a>
              )}
              <Link
                href={TRIP_HREF}
                className="text-background inline-flex min-h-12 items-center justify-center rounded-md border border-white/25 px-6 text-sm font-semibold hover:bg-white/10"
              >
                Mehrere Fahrten online planen
              </Link>
            </div>
            <p className="text-background/50 mt-5 text-xs">
              Privates Fahrzeug · Keine Sammelfahrten · Individuelle Routen
            </p>
          </div>
        </section>

        <section className="mx-auto grid w-full max-w-6xl gap-10 px-4 py-14 sm:px-6 sm:py-20 lg:grid-cols-[1.1fr_0.9fr]">
          <div>
            <p className="text-brand text-xs font-semibold tracking-[0.16em] uppercase">
              Ihre Reise, Ihre Route
            </p>
            <h2 className="mt-3 text-2xl font-semibold tracking-tight sm:text-3xl">
              Mehr als ein Flughafentransfer.
            </h2>
            <p className="text-muted-foreground mt-4 max-w-xl leading-relaxed">
              Eine Namibia-Rundreise besteht oft aus langen Strecken und mehreren
              Lodge-Wechseln. Statt jede Fahrt einzeln organisieren zu müssen,
              erhalten Sie einen Ansprechpartner für Ihre Transportplanung.
              Teilen Sie uns Ihre Reisedaten und Stopps mit – wir prüfen die
              Route und erstellen ein Angebot für die vereinbarte Leistung.
            </p>
            <ul className="mt-7 grid gap-3 text-sm sm:grid-cols-2">
              {[
                "Privates Fahrzeug für Ihre Reisegruppe",
                "Abholung am Flughafen oder Ihrer Unterkunft",
                "Transfers zwischen mehreren Reisezielen",
                "Abgestimmte Abfahrtszeiten und Reisedaten",
                "Fahrzeug passend zu Personen und Gepäck",
                "Ein Ansprechpartner für Ihre Transportplanung",
              ].map((item) => (
                <li key={item} className="bg-card flex gap-3 rounded-lg border p-4">
                  <span className="text-brand font-semibold">✓</span>
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>
          <aside className="bg-muted/40 rounded-2xl border p-6 sm:p-8">
            <p className="text-muted-foreground text-xs font-semibold tracking-wider uppercase">
              Beispiel einer Rundreise
            </p>
            <h3 className="mt-2 text-xl font-semibold">Der Namibia-Klassiker</h3>
            <ol className="mt-6 space-y-5">
              {[
                ["Windhoek", "Ankunft und Start Ihrer Reise"],
                ["Sossusvlei", "Wüste und Region Sesriem"],
                ["Swakopmund", "Atlantikküste"],
                ["Damaraland", "Landschaft und Lodge-Aufenthalt"],
                ["Etosha", "Safari-Region und Rückreiseplanung"],
                ["Windhoek", "Rückfahrt oder Weiterreise"],
              ].map(([place, note], index) => (
                <li key={place} className="flex gap-4">
                  <span className="bg-brand text-brand-foreground flex size-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold">
                    {index + 1}
                  </span>
                  <span>
                    <span className="block font-medium">{place}</span>
                    <span className="text-muted-foreground mt-0.5 block text-sm">{note}</span>
                  </span>
                </li>
              ))}
            </ol>
            <p className="text-muted-foreground mt-6 border-t pt-4 text-xs leading-relaxed">
              Nur ein Routenvorschlag. Reihenfolge, Stopps und Aufenthaltsdauer
              richten sich nach Ihrer tatsächlichen Reiseplanung.
            </p>
          </aside>
        </section>

        <section className="bg-muted/30 border-y">
          <div className="mx-auto max-w-6xl px-4 py-14 sm:px-6 sm:py-18">
            <p className="text-brand text-xs font-semibold tracking-[0.16em] uppercase">
              Reiseziele verbinden
            </p>
            <h2 className="mt-3 text-2xl font-semibold tracking-tight sm:text-3xl">
              Eine Route. Mehrere unvergessliche Regionen.
            </h2>
            <div className="mt-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {destinations.map((destination) => (
                <article key={destination.number} className="bg-card rounded-xl border p-5">
                  <span className="text-brand font-mono text-xs">{destination.number}</span>
                  <h3 className="mt-3 font-semibold">{destination.title}</h3>
                  <p className="text-muted-foreground mt-2 text-sm leading-relaxed">
                    {destination.detail}
                  </p>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section className="mx-auto max-w-4xl px-4 py-14 sm:px-6 sm:py-20">
          <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">
            So erhalten Sie Ihr Charterangebot
          </h2>
          <ol className="mt-8 grid gap-5 sm:grid-cols-3">
            {[
              ["01", "Reise mitteilen", "Senden Sie uns Ihre Reisedaten, Reiseziele, Lodges und die Anzahl der Reisenden."],
              ["02", "Route abstimmen", "Wir prüfen die Fahrten, den Zeitplan und das passende Fahrzeug."],
              ["03", "Angebot erhalten", "Sie erhalten ein individuelles Angebot mit den vereinbarten Transportleistungen."],
            ].map(([number, title, detail]) => (
              <li key={number} className="rounded-xl border p-5">
                <span className="text-brand font-mono text-sm">{number}</span>
                <h3 className="mt-3 font-semibold">{title}</h3>
                <p className="text-muted-foreground mt-2 text-sm leading-relaxed">{detail}</p>
              </li>
            ))}
          </ol>
          <div className="bg-card mt-8 rounded-xl border p-5 sm:p-7">
            <h3 className="font-semibold">Was wir für die Planung benötigen</h3>
            <p className="text-muted-foreground mt-2 text-sm leading-relaxed">
              Ankunftsdatum, Abreisedatum, Anzahl der Personen, Gepäckmenge,
              gewünschte Stopps und – falls bereits gebucht – die Namen Ihrer
              Lodges. Eine ungefähre Route reicht für den ersten Kontakt.
            </p>
            <div className="mt-5 flex flex-wrap gap-3">
              {whatsappHref && (
                <a href={whatsappHref} target="_blank" rel="noopener noreferrer" className="press bg-brand text-brand-foreground hover:bg-brand-hover inline-flex min-h-11 items-center rounded-md px-5 text-sm font-semibold">
                  Route per WhatsApp senden
                </a>
              )}
              <Link href={TRIP_HREF} className="inline-flex min-h-11 items-center rounded-md border px-5 text-sm font-semibold">
                Fahrten selbst zusammenstellen
              </Link>
            </div>
          </div>
        </section>

        <section className="bg-muted/30 border-y">
          <div className="mx-auto max-w-4xl px-4 py-14 sm:px-6">
            <h2 className="text-2xl font-semibold">Häufige Fragen</h2>
            <dl className="mt-7 space-y-6">
              {faqs.map((faq) => (
                <div key={faq.question}>
                  <dt className="font-semibold">{faq.question}</dt>
                  <dd className="text-muted-foreground mt-2 text-sm leading-relaxed">{faq.answer}</dd>
                </div>
              ))}
            </dl>
          </div>
        </section>

        <section className="bg-foreground text-background">
          <div className="mx-auto max-w-5xl px-4 py-14 text-center sm:px-6 sm:py-18">
            <h2 className="text-3xl font-semibold tracking-tight sm:text-4xl">
              Planen Sie Ihre Namibia-Reise mit uns.
            </h2>
            <p className="text-background/70 mx-auto mt-4 max-w-2xl leading-relaxed">
              Senden Sie uns Ihre Route. Wir kümmern uns um die Transportplanung
              für Ihre Reise durch Namibia.
            </p>
            <div className="mt-7 flex flex-wrap justify-center gap-3">
              {whatsappHref && (
                <a href={whatsappHref} target="_blank" rel="noopener noreferrer" className="press bg-brand text-brand-foreground hover:bg-brand-hover inline-flex min-h-12 items-center rounded-md px-6 text-sm font-semibold">
                  Privates Charterangebot anfragen
                </a>
              )}
              <Link href={TRIP_HREF} className="inline-flex min-h-12 items-center rounded-md border border-white/25 px-6 text-sm font-semibold">
                Mehrere Fahrten online planen
              </Link>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t">
        <div className="text-muted-foreground mx-auto max-w-6xl px-4 py-7 text-xs leading-relaxed sm:px-6">
          <p className="text-foreground font-medium">Namibia Transport</p>
          <p className="mt-1">
            {company.location ?? "Namibia"}
            {company.registration ? ` · ${company.registration}` : ""}
          </p>
          <p className="mt-1">
            {company.email ?? ""}
            {company.phone ? ` · ${company.phone}` : ""}
          </p>
        </div>
      </footer>
    </div>
  );
}
