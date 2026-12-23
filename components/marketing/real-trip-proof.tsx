"use client";

import * as React from "react";
import Image from "next/image";
import { ArrowRightIcon, ChevronLeftIcon, ChevronRightIcon } from "lucide-react";

import { Button } from "@/components/ui/button";

/**
 * Photographs from trips we actually ran.
 *
 * Each slide carries its own words, and a quotation appears only beside the
 * trip of the people who said it. A second traveller's face next to the first
 * traveller's sentence would be a review nobody gave.
 *
 * No autoplay: a picture that leaves while it is being looked at is worse
 * than one that waits. The strip scrolls natively, so a thumb swipes it and
 * the buttons only ask the browser to scroll.
 */
type Slide = {
  src: string;
  alt: string;
  /** Where the picture's subject sits, so a crop keeps it. */
  position: string;
  route: string;
  eyebrow: string;
  body: React.ReactNode;
};

const SLIDES: Slide[] = [
  {
    src: "/proof/sam-etango.webp",
    alt: "Two men smiling and giving a thumbs-up at a guest farm reception",
    position: "50% 38%",
    route: "Swakopmund → Etango Ranch Guest Farm",
    eyebrow: "Real trip",
    body: (
      <p className="text-lg leading-relaxed text-pretty">
        Sam travelled with us from the coast to Etango Ranch Guest Farm, beside
        the international airport: one car, one driver, door to door.
      </p>
    ),
  },
  {
    src: "/proof/ping-tomo-vehicle.webp",
    alt: "Namibia Transport vehicle on a Namibian mountain road during a customer journey",
    position: "50% 50%",
    route: "Etango Ranch Guest Farm → Namib Desert Lodge",
    eyebrow: "Real trip · October 2026",
    body: (
      <>
        <blockquote className="border-brand border-l-2 pl-4 text-lg leading-relaxed text-pretty sm:text-xl">
          “Our driver was there, communication was easy, and the whole trip was
          seamless.”
        </blockquote>
        <p className="mt-3 text-sm font-medium">— Ping &amp; Tomo, USA</p>
      </>
    ),
  },
  {
    src: "/proof/vehicle-swakopmund-jetty.webp",
    alt: "A Namibia Transport vehicle parked at the beach in Swakopmund, with the jetty behind it",
    position: "30% 60%",
    route: "Swakopmund, at the jetty",
    eyebrow: "On the road",
    body: (
      <p className="text-lg leading-relaxed text-pretty">
        One of the vehicles we drive, parked at the Swakopmund jetty between
        a coast drop-off and the road back to Windhoek.
      </p>
    ),
  },
];

export function RealTripProof() {
  const strip = React.useRef<HTMLDivElement>(null);
  const [index, setIndex] = React.useState(0);
  const slide = SLIDES[index];

  const go = (next: number) => {
    const node = strip.current;
    if (!node) return;
    const target = (next + SLIDES.length) % SLIDES.length;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    node.scrollTo({ left: target * node.clientWidth, behavior: reduce ? "auto" : "smooth" });
  };

  return (
    <section
      aria-labelledby="real-trip-heading"
      aria-roledescription="carousel"
      className="mx-auto mt-14 max-w-5xl px-4 sm:mt-20 sm:px-6"
    >
      <div className="bg-card overflow-hidden rounded-2xl border shadow-sm">
        <div className="grid lg:grid-cols-[1.08fr_0.92fr]">
          <div className="bg-muted relative">
            <div
              ref={strip}
              onScroll={(event) => {
                const node = event.currentTarget;
                const at = Math.round(node.scrollLeft / Math.max(1, node.clientWidth));
                if (at !== index && at >= 0 && at < SLIDES.length) setIndex(at);
              }}
              className="flex h-[360px] snap-x snap-mandatory overflow-x-auto [scrollbar-width:none] lg:h-[470px] [&::-webkit-scrollbar]:hidden"
            >
              {SLIDES.map((item, i) => (
                <div
                  key={item.src}
                  role="group"
                  aria-roledescription="slide"
                  aria-label={`${i + 1} of ${SLIDES.length}: ${item.route}`}
                  className="relative h-full w-full shrink-0 snap-center"
                >
                  <Image
                    src={item.src}
                    alt={item.alt}
                    fill
                    sizes="(max-width: 1024px) 100vw, 54vw"
                    unoptimized
                    loading="lazy"
                    style={{ objectPosition: item.position }}
                    className="object-cover"
                  />
                  <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 via-black/30 to-transparent p-6 pt-24 pb-12 text-white">
                    <p className="font-mono text-[0.68rem] tracking-[0.16em] uppercase">{item.eyebrow}</p>
                    <p className="mt-2 text-lg font-semibold">{item.route}</p>
                  </div>
                </div>
              ))}
            </div>

            <div className="absolute inset-x-0 bottom-0 flex items-center justify-between px-3 pb-2">
              <button
                type="button"
                onClick={() => go(index - 1)}
                aria-label="Previous photograph"
                className="press focus-visible:ring-ring grid size-11 place-items-center rounded-full text-white hover:bg-white/15 focus-visible:ring-[3px] focus-visible:outline-none"
              >
                <ChevronLeftIcon className="size-5" aria-hidden />
              </button>
              <div className="flex gap-1.5" aria-hidden>
                {SLIDES.map((item, i) => (
                  <span
                    key={item.src}
                    className={`h-1.5 rounded-full transition-all ${i === index ? "w-5 bg-white" : "w-1.5 bg-white/50"}`}
                  />
                ))}
              </div>
              <button
                type="button"
                onClick={() => go(index + 1)}
                aria-label="Next photograph"
                className="press focus-visible:ring-ring grid size-11 place-items-center rounded-full text-white hover:bg-white/15 focus-visible:ring-[3px] focus-visible:outline-none"
              >
                <ChevronRightIcon className="size-5" aria-hidden />
              </button>
            </div>
          </div>

          <div className="flex flex-col justify-center p-6 sm:p-8">
            <p className="text-brand font-mono text-[0.68rem] tracking-[0.16em] uppercase">
              Real customers. Real journeys.
            </p>

            <h2
              id="real-trip-heading"
              className="mt-2 max-w-md text-2xl font-semibold tracking-tight sm:text-3xl"
            >
              See what a Namibia Transport journey actually looks like.
            </h2>

            {/* A fixed floor, so the card does not jump as the words change. */}
            <div aria-live="polite" className="mt-6 min-h-[9.5rem]">
              {slide.body}
              <p className="text-muted-foreground mt-2 text-xs">{slide.route}</p>
            </div>

            <Button asChild className="press mt-6 h-11 w-full sm:w-fit">
              <a href="#quote">
                Price your own journey
                <ArrowRightIcon className="size-4" aria-hidden />
              </a>
            </Button>
          </div>
        </div>
      </div>
    </section>
  );
}
