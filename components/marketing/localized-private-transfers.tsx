import Link from "next/link";

import { BrandMark } from "@/components/brand/logo";
import { SiteFooter } from "@/components/marketing/site-footer";
import { getCompanyInfo, whatsappLink } from "@/lib/company";
import { SITE } from "@/lib/site";

type Locale = "fr" | "nl" | "it" | "ru";

const COPY = {
  fr: {
    label: "Transport privé · Namibie",
    title: "Découvrez la Namibie avec votre propre chauffeur.",
    intro: "Organisez vos transferts privés entre l’aéroport, Windhoek, les lodges et les grandes destinations de Namibie. Un véhicule privé pour votre groupe, avec un devis clair avant confirmation.",
    quote: "Calculer le prix d’un trajet",
    charter: "Demander un devis personnalisé",
    why: "Votre voyage, votre véhicule.",
    points: [
      ["Transferts privés", "Voyagez avec votre groupe, sans partager le véhicule avec d’autres passagers."],
      ["Prix communiqué à l’avance", "Demandez un tarif pour votre trajet avant de confirmer votre réservation."],
      ["Prise en charge planifiée", "Indiquez votre lieu, votre date et l’heure souhaitée pour organiser le transfert."],
      ["Trajets entre destinations", "Organisez les déplacements entre Windhoek, les lodges, les parcs et les villes."],
    ],
    routesTitle: "Explorez les grandes régions de Namibie",
    destinations: [
      ["Windhoek", "Aéroport, hôtels et connexions avec votre itinéraire."],
      ["Etosha", "Transferts privés vers les lodges et les portes du parc."],
      ["Sossusvlei", "Trajets vers Sesriem et la région du désert du Namib."],
      ["Swakopmund", "Liaisons privées entre la côte et les autres destinations."],
    ],
    processTitle: "Comment organiser votre transport",
    steps: [
      ["01", "Partagez votre trajet", "Indiquez les lieux de prise en charge et de destination, la date et le nombre de voyageurs."],
      ["02", "Recevez votre tarif", "Nous vérifions le trajet et le véhicule adapté à votre groupe et à vos bagages."],
      ["03", "Confirmez votre réservation", "Consultez les détails et les modalités de paiement avant de confirmer."],
    ],
    multiTitle: "Vous prévoyez plusieurs étapes ?",
    multiBody: "Pour un itinéraire avec plusieurs lodges ou destinations, envoyez-nous votre programme. Nous pouvons étudier les transferts et préparer une proposition de transport adaptée. Les prestations incluses sont précisées dans le devis.",
    multiCta: "Envoyer mon itinéraire sur WhatsApp",
    faqTitle: "Questions fréquentes",
    faqs: [
      ["Le transfert est-il privé ?", "Oui. Le véhicule réservé est destiné à votre groupe et n’est pas un service de navette partagée."],
      ["Le prix est-il par personne ?", "Le tarif affiché pour un trajet est calculé pour le véhicule et la catégorie sélectionnés, pas comme un billet par siège."],
      ["Puis-je organiser plusieurs trajets ?", "Oui. Utilisez le planificateur pour préparer plusieurs déplacements, ou contactez-nous pour un itinéraire personnalisé."],
      ["L’hébergement et les activités sont-ils inclus ?", "Non, sauf s’ils sont expressément indiqués dans un devis. Le service porte sur le transport convenu."],
    ],
    footer: "Namibia Transport · Transport terrestre privé en Namibie",
  },
  nl: {
    label: "Privévervoer · Namibië",
    title: "Ontdek Namibië met uw eigen chauffeur.",
    intro: "Plan privétransfers tussen de luchthaven, Windhoek, lodges en de belangrijkste bestemmingen van Namibië. Een privévoertuig voor uw reisgezelschap, met een duidelijke offerte voordat u bevestigt.",
    quote: "Prijs van een rit berekenen",
    charter: "Vraag een offerte op maat aan",
    why: "Uw reis, uw eigen voertuig.",
    points: [
      ["Privétransfers", "Reis met uw eigen gezelschap, zonder het voertuig met andere passagiers te delen."],
      ["Prijs vooraf bekend", "Vraag de prijs voor uw rit aan voordat u de reservering bevestigt."],
      ["Ophaalservice op afspraak", "Geef uw ophaallocatie, datum en gewenste tijd door."],
      ["Vervoer tussen bestemmingen", "Plan ritten tussen Windhoek, lodges, nationale parken en steden."],
    ],
    routesTitle: "Ontdek de belangrijkste regio’s van Namibië",
    destinations: [
      ["Windhoek", "Luchthaven, hotels en aansluitingen op uw reisroute."],
      ["Etosha", "Privétransfers naar lodges en toegangspoorten van het park."],
      ["Sossusvlei", "Ritten naar Sesriem en de Namibwoestijn."],
      ["Swakopmund", "Privéverbindingen tussen de kust en andere bestemmingen."],
    ],
    processTitle: "Zo regelt u uw vervoer",
    steps: [
      ["01", "Deel uw ritgegevens", "Geef de ophaal- en afleverlocatie, datum en het aantal reizigers door."],
      ["02", "Ontvang uw prijs", "We bekijken de route en het voertuig dat past bij uw groep en bagage."],
      ["03", "Bevestig uw reservering", "Bekijk de details en betaalvoorwaarden voordat u bevestigt."],
    ],
    multiTitle: "Plant u meerdere tussenstops?",
    multiBody: "Voor een route met meerdere lodges of bestemmingen kunt u uw reisplan naar ons sturen. We beoordelen de transfers en maken een passend vervoersvoorstel. Wat is inbegrepen, staat duidelijk in de offerte.",
    multiCta: "Stuur mijn reisroute via WhatsApp",
    faqTitle: "Veelgestelde vragen",
    faqs: [
      ["Is de transfer privé?", "Ja. Het gereserveerde voertuig is voor uw eigen reisgezelschap en wordt niet gedeeld met andere passagiers."],
      ["Is de prijs per persoon?", "De ritprijs wordt berekend voor het gekozen voertuig en de voertuigklasse, niet als ticket per stoel."],
      ["Kan ik meerdere ritten regelen?", "Ja. Gebruik de reisplanner voor meerdere ritten of neem contact met ons op voor een reisplan op maat."],
      ["Zijn accommodatie en activiteiten inbegrepen?", "Nee, tenzij deze uitdrukkelijk in de offerte staan. De dienst omvat het afgesproken vervoer."],
    ],
    footer: "Namibia Transport · Privévervoer in Namibië",
  },
  it: {
    label: "Trasferimenti privati · Namibia",
    title: "Scopri la Namibia con il tuo autista privato.",
    intro: "Organizza trasferimenti privati tra aeroporto, Windhoek, lodge e le principali destinazioni della Namibia. Un veicolo riservato al tuo gruppo, con un preventivo chiaro prima della conferma.",
    quote: "Calcola il prezzo di un tragitto",
    charter: "Richiedi un preventivo personalizzato",
    why: "Il tuo viaggio, il tuo veicolo.",
    points: [
      ["Trasferimenti privati", "Viaggia con il tuo gruppo senza condividere il veicolo con altri passeggeri."],
      ["Prezzo comunicato in anticipo", "Richiedi la tariffa del tragitto prima di confermare la prenotazione."],
      ["Prelievo programmato", "Indica il luogo, la data e l’orario desiderato per organizzare il trasferimento."],
      ["Collegamenti tra destinazioni", "Organizza gli spostamenti tra Windhoek, lodge, parchi e città."],
    ],
    routesTitle: "Scopri le principali regioni della Namibia",
    destinations: [
      ["Windhoek", "Aeroporto, hotel e collegamenti con il tuo itinerario."],
      ["Etosha", "Trasferimenti privati verso lodge e ingressi del parco."],
      ["Sossusvlei", "Viaggi verso Sesriem e la regione del deserto del Namib."],
      ["Swakopmund", "Collegamenti privati tra la costa e le altre destinazioni."],
    ],
    processTitle: "Come organizzare il trasporto",
    steps: [
      ["01", "Condividi il tragitto", "Indica luogo di partenza e destinazione, data e numero di viaggiatori."],
      ["02", "Ricevi il preventivo", "Verifichiamo il percorso e il veicolo adatto al gruppo e ai bagagli."],
      ["03", "Conferma la prenotazione", "Controlla i dettagli e le modalità di pagamento prima di confermare."],
    ],
    multiTitle: "Hai in programma più tappe?",
    multiBody: "Per un itinerario con diversi lodge o destinazioni, inviaci il programma. Valuteremo i trasferimenti e prepareremo una proposta di trasporto adatta. I servizi inclusi saranno specificati nel preventivo.",
    multiCta: "Invia il mio itinerario su WhatsApp",
    faqTitle: "Domande frequenti",
    faqs: [
      ["Il trasferimento è privato?", "Sì. Il veicolo prenotato è riservato al tuo gruppo e non viene condiviso con altri passeggeri."],
      ["Il prezzo è a persona?", "La tariffa del tragitto è calcolata per il veicolo e la categoria selezionati, non come biglietto per singolo posto."],
      ["Posso organizzare più trasferimenti?", "Sì. Usa il pianificatore per più spostamenti oppure contattaci per un itinerario personalizzato."],
      ["Alloggio e attività sono inclusi?", "No, a meno che non siano indicati espressamente nel preventivo. Il servizio riguarda il trasporto concordato."],
    ],
    footer: "Namibia Transport · Trasporto privato in Namibia",
  },
  ru: {
    label: "Частные поездки · Намибия",
    title: "Откройте Намибию с личным водителем.",
    intro: "Организуйте частные поездки между аэропортом, Виндхуком, лоджами и основными туристическими направлениями Намибии. Отдельный автомобиль для вашей группы и понятная стоимость до подтверждения бронирования.",
    quote: "Рассчитать стоимость поездки",
    charter: "Запросить индивидуальное предложение",
    why: "Ваш маршрут — ваш автомобиль.",
    points: [
      ["Частные трансферы", "Путешествуйте своей группой, не деля автомобиль с другими пассажирами."],
      ["Стоимость заранее", "Уточните цену поездки до подтверждения бронирования."],
      ["Согласованное время подачи", "Сообщите место, дату и желаемое время поездки."],
      ["Поездки между городами и лоджами", "Планируйте маршруты между Виндхуком, лоджами, парками и городами."],
    ],
    routesTitle: "Главные направления Намибии",
    destinations: [
      ["Виндхук", "Аэропорт, отели и начало вашего маршрута."],
      ["Этоша", "Частные поездки к лоджам и въездам в национальный парк."],
      ["Соссусфлей", "Маршруты в Сесрием и регион пустыни Намиб."],
      ["Свакопмунд", "Частные поездки между побережьем и другими направлениями."],
    ],
    processTitle: "Как организовать поездку",
    steps: [
      ["01", "Отправьте маршрут", "Укажите место отправления и назначения, дату и количество пассажиров."],
      ["02", "Получите расчёт", "Мы проверим маршрут и подберём автомобиль с учётом группы и багажа."],
      ["03", "Подтвердите бронирование", "Перед подтверждением ознакомьтесь с деталями и условиями оплаты."],
    ],
    multiTitle: "Планируете маршрут с несколькими остановками?",
    multiBody: "Если в поездке несколько лоджей или направлений, отправьте нам свой план. Мы рассмотрим трансферы и подготовим предложение по транспортному обслуживанию. Все включённые услуги будут перечислены в предложении.",
    multiCta: "Отправить маршрут в WhatsApp",
    faqTitle: "Частые вопросы",
    faqs: [
      ["Это индивидуальный трансфер?", "Да. Забронированный автомобиль предназначен для вашей группы и не используется совместно с другими пассажирами."],
      ["Цена указана за человека?", "Стоимость поездки рассчитывается за выбранный автомобиль и класс, а не за отдельное пассажирское место."],
      ["Можно организовать несколько поездок?", "Да. Используйте планировщик для нескольких поездок или свяжитесь с нами для индивидуального маршрута."],
      ["Проживание и экскурсии включены?", "Нет, если только они прямо не указаны в предложении. Услуга относится к согласованным перевозкам."],
    ],
    footer: "Namibia Transport · Частные перевозки по Намибии",
  },
} as const;

export function LocalizedPrivateTransfersPage({ locale }: { locale: Locale }) {
  const copy = COPY[locale];
  const company = getCompanyInfo();
  const message = {
    fr: "Bonjour Namibia Transport. Je souhaite organiser un transfert privé en Namibie. Voici mon itinéraire :",
    nl: "Hallo Namibia Transport. Ik wil privévervoer in Namibië regelen. Dit is mijn reisroute:",
    it: "Buongiorno Namibia Transport. Vorrei organizzare un trasferimento privato in Namibia. Ecco il mio itinerario:",
    ru: "Здравствуйте, Namibia Transport. Я хотел(а) бы организовать частный трансфер по Намибии. Вот мой маршрут:",
  }[locale];
  const whatsappHref = company.whatsapp ? whatsappLink(company.whatsapp, message) : null;

  return (
    <div lang={locale} className="bg-background text-foreground flex min-h-svh flex-col">
      <header className="flex items-center justify-between border-b px-4 py-4 sm:px-6">
        <Link href={locale === "fr" ? "/fr/transferts-prives-namibie" : locale === "nl" ? "/nl/privevervoer-namibie" : locale === "it" ? "/it/trasferimenti-privati-namibia" : "/ru/chastnye-transfery-namibia"} className="flex items-center gap-2" aria-label="Namibia Transport">
          <BrandMark size={34} />
          <span className="font-semibold tracking-tight">Namibia Transport</span>
        </Link>
        <Link href="/journey" className="press bg-brand text-brand-foreground hover:bg-brand-hover rounded-md px-4 py-2 text-sm font-medium">
          {copy.quote}
        </Link>
      </header>

      <main id="main" className="flex-1">
        <section className="bg-foreground text-background relative overflow-hidden">
          <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-24">
            <p className="text-background/60 font-mono text-xs tracking-[0.18em] uppercase">{copy.label}</p>
            <h1 className="mt-5 max-w-4xl text-4xl leading-[1.04] font-semibold tracking-tight sm:text-6xl">{copy.title}</h1>
            <p className="text-background/75 mt-6 max-w-2xl text-base leading-relaxed sm:text-xl">{copy.intro}</p>
            <div className="mt-8 flex flex-col gap-3 sm:flex-row">
              <Link href="/journey" className="press bg-brand text-brand-foreground hover:bg-brand-hover inline-flex min-h-12 items-center justify-center rounded-md px-6 text-sm font-semibold">{copy.quote}</Link>
              {whatsappHref && <a href={whatsappHref} target="_blank" rel="noopener noreferrer" className="text-background inline-flex min-h-12 items-center justify-center rounded-md border border-white/25 px-6 text-sm font-semibold hover:bg-white/10">{copy.charter}</a>}
            </div>
            <p className="text-background/50 mt-5 text-xs">{copy.why}</p>
          </div>
        </section>

        <section className="mx-auto max-w-6xl px-4 py-12 sm:px-6 sm:py-16">
          <div className="grid gap-4 sm:grid-cols-2">
            {copy.points.map(([title, body]) => (
              <article key={title} className="bg-card rounded-xl border p-5">
                <h2 className="font-semibold">{title}</h2>
                <p className="text-muted-foreground mt-2 text-sm leading-relaxed">{body}</p>
              </article>
            ))}
          </div>
        </section>

        <section className="bg-muted/30 border-y">
          <div className="mx-auto max-w-6xl px-4 py-14 sm:px-6">
            <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">{copy.routesTitle}</h2>
            <div className="mt-7 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {copy.destinations.map(([title, body]) => (
                <article key={title} className="bg-card rounded-xl border p-5">
                  <h3 className="font-semibold">{title}</h3>
                  <p className="text-muted-foreground mt-2 text-sm leading-relaxed">{body}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section className="mx-auto max-w-5xl px-4 py-14 sm:px-6 sm:py-16">
          <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">{copy.processTitle}</h2>
          <ol className="mt-8 grid gap-5 sm:grid-cols-3">
            {copy.steps.map(([number, title, body]) => (
              <li key={number} className="rounded-xl border p-5">
                <span className="text-brand font-mono text-sm">{number}</span>
                <h3 className="mt-3 font-semibold">{title}</h3>
                <p className="text-muted-foreground mt-2 text-sm leading-relaxed">{body}</p>
              </li>
            ))}
          </ol>
        </section>

        <section className="bg-muted/30 border-y">
          <div className="mx-auto max-w-4xl px-4 py-14 sm:px-6">
            <h2 className="text-2xl font-semibold tracking-tight">{copy.multiTitle}</h2>
            <p className="text-muted-foreground mt-4 leading-relaxed">{copy.multiBody}</p>
            <div className="mt-6 flex flex-wrap gap-3">
              {whatsappHref && <a href={whatsappHref} target="_blank" rel="noopener noreferrer" className="press bg-brand text-brand-foreground hover:bg-brand-hover inline-flex min-h-11 items-center rounded-md px-5 text-sm font-semibold">{copy.multiCta}</a>}
              <Link href="/trip" className="inline-flex min-h-11 items-center rounded-md border px-5 text-sm font-semibold">{copy.quote}</Link>
            </div>
          </div>
        </section>

        <section className="mx-auto max-w-4xl px-4 py-14 sm:px-6">
          <h2 className="text-2xl font-semibold">{copy.faqTitle}</h2>
          <dl className="mt-7 space-y-6">
            {copy.faqs.map(([question, answer]) => (
              <div key={question}>
                <dt className="font-semibold">{question}</dt>
                <dd className="text-muted-foreground mt-2 text-sm leading-relaxed">{answer}</dd>
              </div>
            ))}
          </dl>
        </section>
      </main>

      <SiteFooter />
    </div>
  );
}

export const LOCALIZED_TRANSFER_URLS = [
  "/fr/transferts-prives-namibie",
  "/nl/privevervoer-namibie",
  "/it/trasferimenti-privati-namibia",
  "/ru/chastnye-transfery-namibia",
] as const;
