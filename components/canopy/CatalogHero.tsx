import Image from "next/image";
import { useTranslations } from "next-intl";
import { AppContainer, Caption, Display, Lead, Overline } from "@/components/ui/index.tsx";

const HERO_CONFIG = {
  media: {
    overline: "mediaOverline",
    title: "mediaTitle",
    description: "mediaDescription",
    support: "mediaSupport",
    privacy: "mediaPrivacy",
    image: "/assets/media-illustration@4x.png",
    height: 1572,
    inlineOnMobile: false,
  },
  pdf: {
    overline: "pdfOverline",
    title: "pdfTitle",
    description: "pdfDescription",
    support: "pdfSupport",
    privacy: "pdfPrivacy",
    image: "/assets/media-illustration@4x.png",
    height: 1572,
    inlineOnMobile: false,
  },
  devtools: {
    overline: "developerOverline",
    title: "developerTitle",
    description: "developerDescription",
    support: "developerSupport",
    privacy: "developerPrivacy",
    image: "/assets/devtools-illustration@4x.png",
    height: 1617,
    inlineOnMobile: true,
  },
  design: {
    overline: "designOverline",
    title: "designTitle",
    description: "designDescription",
    support: "designSupport",
    privacy: "designPrivacy",
    image: "/assets/devtools-illustration@4x.png",
    height: 1617,
    inlineOnMobile: true,
  },
  downloaders: {
    overline: "downloadersOverline",
    title: "downloadersTitle",
    description: "downloadersDescription",
    support: "downloadersSupport",
    privacy: "downloadersPrivacy",
    image: "/assets/media-illustration@4x.png",
    height: 1572,
    inlineOnMobile: false,
  },
} as const;

export function CatalogHero({ suite }: { suite: keyof typeof HERO_CONFIG }) {
  const t = useTranslations("Catalog");
  const cfg = HERO_CONFIG[suite];
  return (
    <section className="bg-muted/50">
      <AppContainer className="grid items-center gap-6 px-6 py-8 sm:px-8 md:grid-cols-2 md:gap-8 lg:px-16">
        <div className="min-w-0 text-start max-md:text-center">
          {/* The suite name opens the heading so the page's H1 names what it offers, not only the slogan. */}
          <Display className="text-[2.5rem] leading-[1.05] tracking-tight lg:text-[3.25rem]">
            <Overline className="mb-3 block text-primary">{t(cfg.overline)}</Overline> {t(cfg.title)}{" "}
            <span className={`mt-3 block text-primary ${cfg.inlineOnMobile ? "max-md:mt-0 max-md:inline" : ""}`}>
              {t("onYourTerms")}
            </span>
          </Display>
          <Lead className="mt-4 text-[1.0625rem] leading-relaxed text-muted-foreground">
            {t(cfg.description)}
            <br className="hidden lg:block" /> {t(cfg.support)}
          </Lead>
          <Caption className="mt-3 block text-muted-foreground">{t(cfg.privacy)}</Caption>
        </div>
        <Image
          alt=""
          aria-hidden="true"
          className="mx-auto h-auto w-full max-w-[560px]"
          fetchPriority="high"
          height={cfg.height}
          priority
          sizes="(min-width: 1280px) 560px, (min-width: 768px) 46vw, 90vw"
          src={cfg.image}
          width={2428}
        />
      </AppContainer>
    </section>
  );
}
